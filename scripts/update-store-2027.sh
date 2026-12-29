#!/usr/bin/env bash
# Run from the checkout with a verified release commit and the server's Compose env file.
set -euo pipefail
umask 022
exec </dev/null

rev=${1:?Передайте полный SHA проверенного релиза}
envfile=${2:?Передайте путь к файлу переменных Compose}
site=https://store.polymer-system.ru
app=psl-marketplace-app-1
fail() { echo "СТОП — $*" >&2; exit 1; }
[[ $rev =~ ^[0-9a-f]{40}$ ]] || fail "Нужен полный SHA релиза"
[[ -s $envfile && -r $envfile ]] || fail "Нет доступа к $envfile"
[[ $(git rev-parse --show-toplevel) == "$PWD" ]] || fail "Перейдите в корень репозитория"
exec 9>/run/lock/psl-store-update.lock
flock -n 9 || fail "Уже идёт обновление"

echo "1/6 Проверка конфигурации и версии"
label() { docker inspect -f "{{index .Config.Labels \"com.docker.compose.$1\"}}" "$app"; }
project=$(label project)
configs=$(label project.config_files)
[[ -n $project && -n $configs ]] || fail "Нет меток Compose у $app"
IFS=, read -ra files <<<"$configs"
dc=(docker compose --env-file "$envfile" -p "$project")
for f in "${files[@]}"; do
  [[ -f $f ]] || fail "Отсутствует конфигурация $f"
  dc+=(-f "$f")
done
c() { "${dc[@]}" "$@"; }

# Validate interpolation before querying containers. Never print expanded config.
c config --quiet || fail "Compose не смог прочитать настройки из $envfile"
running=$(c ps -q app)
expected=$(docker inspect -f '{{.Id}}' "$app")
[[ -n $running && $running == "$expected" ]] || fail "Проект Compose не совпадает с $app"
db=$(c ps -q postgres)
web=$(c ps -q nginx)
[[ -n $db && -n $web && -n $(c ps -q redis) ]] || fail "Нужны работающие postgres, redis и nginx"
before=$(git rev-parse HEAD)
git merge-base --is-ancestor "$before" "$rev" || fail "Невозможно обновление Git через fast-forward"
git diff --quiet "$before" "$rev" -- docker-compose.yml nginx/ || fail "Изменилась конфигурация Docker или nginx"
git diff --quiet HEAD -- frontend backend nginx scripts || fail "Есть локальные правки в коде"
git diff --cached --quiet || fail "Есть подготовленные изменения Git"
curl -fsS --max-time 15 "$site/api/health" -o /dev/null
pg() { docker exec "$db" sh -ec 'exec "$@" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' sh "$@"; }
admins=$(pg psql -XAt -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM users WHERE role='ADMIN' AND NOT is_blocked")
(( admins > 0 )) || fail "Нет активного администратора. Проверьте владельца до отключения демовхода"
uploads=$(docker exec "$app" node -p 'require("path").resolve(process.env.UPLOAD_DIR||"./uploads")')
[[ $uploads == /* && $uploads != / ]] || fail "Проверьте UPLOAD_DIR"
mounted=$(docker inspect -f '{{json .Mounts}}' "$app" | python3 -c '
import sys,json
print(int(any(sys.argv[1] == m["Destination"] or sys.argv[1].startswith(m["Destination"]+"/") for m in json.load(sys.stdin))))
' "$uploads")
has_uploads=$(docker exec "$app" sh -ec 'if test -d "$1"; then echo yes; else echo no; fi' sh "$uploads")

echo "2/6 Сохранение старой версии и сборка новой"
mkdir -p /var/backups
b=$(mktemp -d /var/backups/psl-XXXXXXXX)
echo "Каталог копии — $b"
echo "$before" > "$b/old-commit"
old=$(docker inspect -f '{{.Image}}' "$app")
img=$(docker inspect -f '{{.Config.Image}}' "$app")
docker tag "$old" "psl-backup:${b##*/}"
printf '%s\n' "$old" "$img" > "$b/images"

# Only tracked files enter the build context. Keep production credentials outside it.
mkdir "$b/build"
git archive "$rev:backend" | tar -xf - -C "$b/build"
printf 'services:\n  app:\n    build:\n      context: %s/build\n' "$b" > "$b/build.yml"
c -f "$b/build.yml" build app
c run --rm -T --no-deps app node -e '
const e=process.env, a=e.JWT_ACCESS_SECRET||"", r=e.JWT_REFRESH_SECRET||"";
if(a.trim()===r.trim() || [a,r].some(s=>s.trim().length<32 || /^(dev-|change-me)/i.test(s.trim())))
  throw Error("Проверьте JWT_ACCESS_SECRET и JWT_REFRESH_SECRET");
if(!e.SMTP_HOST || (e.STOREFRONT_URL||e.CORS_ORIGIN||"").replace(/\/$/,"")!==process.argv[1])
  console.warn("Проверьте SMTP и адрес магазина для восстановления пароля");
if(!require("fs").existsSync("prisma/migrations/20261229010000_user_sessions/migration.sql"))
  throw Error("В образе нет миграции аккаунтов");
' "$site"

echo "3/6 Остановка приложения и резервное копирование"
resume_timer=no
resume_app=no
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ $resume_app == yes ]]; then
    echo "Возвращаю прежний контейнер"
    docker start "$running" || echo "Проверьте старый контейнер $running"
  fi
  if [[ $resume_timer == yes ]]; then
    systemctl start psl-deploy.timer || echo "Проверьте psl-deploy.timer"
  fi
  if ((rc)); then echo "Обновление не подтверждено. Проверьте $b"; fi
  exit "$rc"
}
trap cleanup EXIT
if systemctl is-active --quiet psl-deploy.timer 2>/dev/null; then
  systemctl stop psl-deploy.timer
  resume_timer=yes
fi
if systemctl is-active --quiet psl-deploy.service 2>/dev/null; then fail "Идёт автоматическое обновление"; fi
[[ $(git rev-parse HEAD) == "$before" && $(c ps -q app) == "$running" ]] || fail "Версия изменилась во время сборки"
resume_app=yes
c stop app
pg pg_dump -Fc > "$b/db.dump"
docker exec -i "$db" pg_restore -l < "$b/db.dump" > "$b/db.list"
test -s "$b/db.list"
if [[ $has_uploads == yes ]]; then docker cp "$running:$uploads" "$b/uploads"; fi

echo "4/6 Миграции и обновление кода"
c run --rm -T --no-deps app npm run db:migrate
git merge --ff-only "$rev"
resume_app=no

echo "5/6 Запуск приложения"
c up -d --no-deps --no-build --force-recreate app
if [[ $mounted == 0 && $has_uploads == yes ]]; then
  docker exec "$app" mkdir -p "$uploads"
  docker cp "$b/uploads/." "$app:$uploads/"
fi
docker restart "$web" >/dev/null

echo "6/6 Проверка магазина по HTTPS"
curl -fsS --retry 12 --retry-delay 3 --retry-all-errors --max-time 12 "$site/api/health" -o "$b/health.json"
curl -fsS --max-time 20 "$site/api/products/all" -o "$b/products.json"
curl -fsS --max-time 20 "$site/" -o "$b/home.html"
status=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$site/api/admin/users")
[[ $status == 401 ]] || fail "Проверка прав пользователей вернула HTTP $status"
grep -qF 'api.js?v=20261229-users' "$b/home.html" || fail "Старая главная страница"
python3 - "$b" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1])
if json.loads((p/'health.json').read_text())['data']['status']!='ok':
    sys.exit('Ошибка проверки API')
items=json.loads((p/'products.json').read_text())
names={x['name'] for x in items}
print('Карточек в каталоге',len(items))
if len(items)!=51 or not {'WIRON ELS','WIRON EMS'} <= names:
    sys.exit('Проверьте состав каталога')
PY
echo "Готово — $(git rev-parse --short HEAD). Бэкап — $b"
