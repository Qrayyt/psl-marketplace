(function () {
  'use strict';
  const API = window.PSL_API,
    root = document.querySelector('[data-auth-content]');
  const params = new URLSearchParams(location.search);
  const returnTo = API.safeReturn(params.get('returnTo'));
  const known = ['login', 'register', 'forgot', 'reset'];
  const paths = {
    user: '<circle cx="12" cy="7" r="4"/><path d="M4 22v-2a8 8 0 0 1 16 0v2"/>',
    lock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/>',
    arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff:
      '<path d="m3 3 18 18M10 5a13 13 0 0 1 2 0c7 0 10 7 10 7a20 20 0 0 1-3 4M6 6a19 19 0 0 0-4 6s3 7 10 7a13 13 0 0 0 6-2M10 10a3 3 0 0 0 4 4"/>',
  };
  const icon = (k) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[k]}</svg>`;
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  let mode = known.includes(params.get('mode')) ? params.get('mode') : 'login',
    controller = null,
    emailDraft = '',
    busy = false,
    transitionId = 0;
  const back = document.querySelector('[data-back]');
  const destination = new URL(returnTo);
  const requiresLogin = /(?:^|\/)(?:admin(?:\/|$)|dialogs\/?$|support\.html$)/.test(destination.pathname);
  back.href = requiresLogin ? 'index.html' : returnTo;
  document.querySelector('[data-year]').textContent = new Date().getFullYear();
  function field(name, label, type, ico, extra = '') {
    return `<label class="auth-field"><span class="visually-hidden">${label}</span><span class="field-icon">${icon(ico)}</span><input type="${type}" name="${name}" placeholder="${label}" aria-label="${label}" ${extra}>${type === 'password' ? `<button class="password-toggle" type="button" data-password="${name}" aria-label="Показать ${name === 'confirm' ? 'повтор пароля' : 'пароль'}" aria-pressed="false">${icon('eyeOff')}</button>` : ''}</label>`;
  }
  const resetToken = new URLSearchParams(location.hash.slice(1)).get('token');
  if (resetToken) history.replaceState(null, '', location.pathname + location.search);
  function recovery() {
    const reset = mode === 'reset';
    return `<h1>${reset ? 'Новый пароль' : 'Восстановить доступ'}</h1>
      <p class="auth-intro">${reset ? 'Используйте не менее 8 символов.' : 'Укажите почту, с которой вы зарегистрировались в PSL.'}</p>
      <form class="auth-form" data-recovery>
        ${
          reset
            ? field(
                'password',
                'Новый пароль',
                'password',
                'lock',
                'required minlength="8" autocomplete="new-password"',
              ) +
              field(
                'confirm',
                'Повторите пароль',
                'password',
                'lock',
                'required minlength="8" autocomplete="new-password"',
              )
            : field(
                'email',
                'Электронная почта',
                'email',
                'user',
                `required autocomplete="email" value="${esc(emailDraft)}"`,
              )
        }
        <p class="form-status" role="status"></p>
        <button class="auth-submit" type="submit"><span>${reset ? 'Сохранить пароль' : 'Получить ссылку'}</span>${icon('arrow')}</button>
      </form><a class="auth-switch" href="${esc(API.authUrl('login', returnTo))}" data-mode="login">Вернуться ко входу</a>`;
  }
  async function recover(form, data, status, submit) {
    const reset = mode === 'reset';
    if (reset && data.password !== data.confirm) {
      status.textContent = 'Пароли не совпадают.';
      return;
    }
    if (reset && !resetToken) {
      status.textContent = 'Откройте ссылку из письма или запросите новую.';
      return;
    }
    submit.disabled = true;
    try {
      const payload = reset ? { token: resetToken, password: data.password } : { email: data.email.trim() };
      const response = await fetch(API.baseUrl + '/api/auth/' + (reset ? 'reset' : 'forgot') + '-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) {
        status.dataset.error = 'true';
        status.textContent =
          response.status === 429
            ? 'Слишком много попыток. Попробуйте позже.'
            : response.status === 503
              ? 'Почта временно недоступна. Напишите на info@polymer-system.ru.'
              : reset
                ? 'Проверьте пароль и срок действия ссылки.'
                : 'Не удалось отправить запрос.';
        submit.disabled = false;
        return;
      }
      if (reset) {
        API.clearTokens();
        API.clearUser();
      }
      form.replaceChildren(status);
      status.textContent = reset
        ? 'Пароль изменён. Войдите с новым паролем.'
        : 'Если аккаунт существует, ссылка придёт на почту. Она действует один час.';
    } catch {
      submit.disabled = false;
      status.textContent = 'Сервис временно недоступен. Попробуйте позже.';
    }
  }
  function render() {
    controller?.abort();
    controller = null;
    busy = false;
    const reg = mode === 'register',
      help = mode === 'forgot' || mode === 'reset';
    document.title =
      (help ? 'Восстановление доступа' : reg ? 'Создать аккаунт' : 'Вход в аккаунт') + ' — PSL';
    const markup = help
      ? recovery()
      : `<h1>${reg ? 'Создать аккаунт' : 'Вход в аккаунт'}</h1><p class="auth-intro">${reg ? 'Сохраняйте материалы и управляйте запросами в личном кабинете PSL.' : 'Управляйте заказами, сохраняйте материалы<br class="desktop-break"> и отправляйте запросы.'}</p><form class="auth-form" data-login-form>${reg ? field('name', 'Ваше имя', 'text', 'user', 'required autocomplete="name" maxlength="100"') : ''}${field('email', 'Электронная почта', 'email', 'user', `required autocomplete="username" maxlength="254" value="${esc(emailDraft)}"`)}${field('password', reg ? 'Пароль от 8 символов' : 'Пароль', 'password', 'lock', `required autocomplete="${reg ? 'new-password' : 'current-password'}" ${reg ? 'minlength="8"' : ''}`)}${reg ? field('confirm', 'Повторите пароль', 'password', 'lock', 'required autocomplete="new-password" minlength="8"') : ''}<div class="auth-options"><label class="auth-checkbox"><input type="checkbox" name="remember"><span>Запомнить меня</span></label>${!reg ? `<a class="auth-link" href="${esc(API.authUrl('forgot', returnTo))}" data-mode="forgot">Забыли пароль?</a>` : ''}</div>${reg ? '<label class="auth-consent"><input type="checkbox" name="consent" required><span>Даю <a href="/consent.html#registration" target="_blank" rel="noopener">согласие на обработку персональных данных</a> для создания аккаунта. <a href="/privacy.html" target="_blank" rel="noopener">Политика</a></span></label>' : ''}<p class="form-status" role="status" aria-live="polite" data-error="false"></p><button class="auth-submit" type="submit"><span>${reg ? 'Создать аккаунт' : 'Войти'}</span>${icon('arrow')}</button></form><a class="auth-switch" href="${esc(API.authUrl(reg ? 'login' : 'register', returnTo))}" data-mode="${reg ? 'login' : 'register'}">${reg ? 'Уже есть аккаунт? Войти' : 'Создать аккаунт'}</a>`;
    root.innerHTML = '<div class="auth-view">' + markup + '</div>';
  }
  async function switchMode(next, push = true) {
    const email = root.querySelector('[name=email]');
    if (email) emailDraft = email.value;
    const id = ++transitionId;
    controller?.abort();
    controller = null;
    mode = known.includes(next) ? next : 'login';
    if (push) history.pushState(null, '', API.authUrl(mode, returnTo));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced || !root.animate) {
      root.inert = false;
      root.style.overflow = '';
      render();
      return;
    }
    root.getAnimations().forEach((animation) => animation.cancel());
    const oldHeight = root.getBoundingClientRect().height;
    root.inert = true;
    await root
      .animate(
        [
          { opacity: 1, transform: 'translateY(0)' },
          { opacity: 0, transform: 'translateY(-5px)' },
        ],
        { duration: 110, easing: 'ease-in', fill: 'none' },
      )
      .finished.catch(() => {});
    if (id !== transitionId) return;
    render();
    root.inert = false;
    const newHeight = root.getBoundingClientRect().height;
    root.style.overflow = 'hidden';
    await root
      .animate([{ height: oldHeight + 'px' }, { height: newHeight + 'px' }], {
        duration: 280,
        easing: 'cubic-bezier(.2,.75,.25,1)',
      })
      .finished.catch(() => {});
    if (id === transitionId) root.style.overflow = '';
  }

  root.addEventListener('click', (e) => {
    const link = e.target.closest('[data-mode]');
    if (link) {
      e.preventDefault();
      switchMode(link.dataset.mode);
      return;
    }
    const toggle = e.target.closest('[data-password]');
    if (toggle) {
      const input = root.querySelector(`[name="${toggle.dataset.password}"]`),
        show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute(
        'aria-label',
        (show ? 'Скрыть ' : 'Показать ') +
          (toggle.dataset.password === 'confirm' ? 'повтор пароля' : 'пароль'),
      );
      toggle.innerHTML = icon(show ? 'eye' : 'eyeOff');
    }
    if (e.target.closest('[aria-disabled=true]')) e.preventDefault();
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const form = e.target,
      status = form.querySelector('.form-status'),
      submit = form.querySelector('[type=submit]');
    const data = Object.fromEntries(new FormData(form));
    status.textContent = '';
    status.dataset.error = 'false';
    if (form.hasAttribute('data-recovery')) return recover(form, data, status, submit);
    if (mode === 'register' && new TextEncoder().encode(data.password).length > 72) {
      status.textContent = 'Слишком длинный пароль. Используйте до 72 байт.';
      return;
    }
    if (mode === 'register' && !form.elements.consent.checked) {
      status.textContent = 'Подтвердите отдельное согласие на обработку данных.';
      status.dataset.error = 'true';
      return;
    }
    if (mode === 'register' && data.password !== data.confirm) {
      status.textContent = 'Пароли не совпадают.';
      status.dataset.error = 'true';
      form.elements.confirm.focus();
      return;
    }
    if (mode === 'register' && !data.name.trim()) {
      status.textContent = 'Введите имя.';
      status.dataset.error = 'true';
      form.elements.name.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
      status.textContent = 'Введите электронную почту.';
      status.dataset.error = 'true';
      return;
    }
    const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const payload = { email: data.email.trim(), password: data.password };
    if (mode === 'register') {
      payload.name = data.name.trim();
      payload.consent = {
        accepted: form.elements.consent.checked,
        version: '2026-11-18-v1',
        purpose: 'registration',
      };
    }
    const active = new AbortController();
    controller = active;
    const timer = setTimeout(() => active.abort('timeout'), 12000);
    busy = true;
    submit.disabled = true;
    submit.querySelector('span').textContent = mode === 'register' ? 'Создаём аккаунт…' : 'Входим…';
    try {
      const response = await fetch(API.baseUrl + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: active.signal,
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw Error('Сервис входа сейчас недоступен. Попробуйте позже.');
      }
      if (!response.ok || !result.success) {
        throw Error(
          response.status === 403
            ? 'Доступ к аккаунту ограничен. Обратитесь в поддержку.'
            : response.status === 401
              ? 'Неверная почта или пароль.'
              : response.status === 409
                ? 'Аккаунт с этой почтой уже существует.'
                : response.status === 422
                  ? result.error?.message || 'Проверьте поля формы и согласие.'
                  : response.status === 429
                    ? 'Слишком много попыток. Попробуйте позже.'
                    : response.status >= 500
                      ? 'Сервис входа сейчас недоступен. Попробуйте позже.'
                      : 'Не удалось войти. Проверьте введённые данные.',
        );
      }
      const session = result.data;
      if (!session?.accessToken || !session?.refreshToken || !session?.user)
        throw Error('Не удалось получить сессию. Попробуйте ещё раз.');
      if (active.signal.aborted) return;
      try {
        API.setTokens(session.accessToken, session.refreshToken, form.elements.remember.checked);
        API.setUser(session.user);
      } catch (err) {
        API.clearTokens();
        API.clearUser();
        throw err;
      }
      location.replace(returnTo);
    } catch (err) {
      if (controller !== active) return;
      status.dataset.error = 'true';
      status.textContent = active.signal.aborted
        ? 'Сервис не отвечает. Попробуйте ещё раз.'
        : err instanceof TypeError
          ? 'Не удалось подключиться. Проверьте соединение.'
          : err.message;
    } finally {
      clearTimeout(timer);
      if (controller === active) {
        busy = false;
        submit.disabled = false;
        submit.querySelector('span').textContent = mode === 'register' ? 'Создать аккаунт' : 'Войти';
        controller = null;
      }
    }
  });
  window.addEventListener('popstate', () => {
    const next = new URLSearchParams(location.search).get('mode');
    switchMode(next, false);
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) render();
  });
  render();
})();
