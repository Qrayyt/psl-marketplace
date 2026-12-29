(function () {
  'use strict';
  const API = window.PSL_API,
    main = document.querySelector('#admin-content'),
    dialog = document.querySelector('.admin-dialog');
  const paths = {
    home: '<path d="m3 10 9-7 9 7v11h-6v-7H9v7H3z"/>',
    cart: '<path d="M2 3h3l3 13h11l3-10H6"/><circle cx="9" cy="21" r="1"/><circle cx="19" cy="21" r="1"/>',
    box: '<path d="m12 2 10 5-10 5L2 7zM2 7v11l10 5 10-5V7M12 12v11"/>',
    user: '<circle cx="12" cy="7" r="4"/><path d="M4 22v-2a8 8 0 0 1 16 0v2"/>',
    users:
      '<circle cx="9" cy="7" r="4"/><path d="M2 22v-3a7 7 0 0 1 14 0v3M16 3a4 4 0 0 1 0 8M19 15a6 6 0 0 1 3 5v2"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1"/><path d="m3 17 6-6 4 4 3-3 5 5"/>',
    settings:
      '<path d="m10 2-.6 3-2 .9L5 4.5 2.5 8l2 2v4l-2 2L5 19.5 7.4 18l2 .9L10 22h4l.6-3.1 2-.9 2.4 1.5 2.5-3.5-2-2v-4l2-2L19 4.5 16.6 6l-2-.9L14 2z"/><circle cx="12" cy="12" r="3"/>',
    search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
    bell: '<path d="M5 10a7 7 0 0 1 14 0c0 8 3 8 3 8H2s3 0 3-8M9 21h6"/>',
    chevron: '<path d="m5 9 7 7 7-7"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    calendar:
      '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6M17 2v6M3 11h18M7 15h2M15 15h2M7 18h2"/>',
    money:
      '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 10c0 4 16 4 16 0M4 15c0 4 16 4 16 0"/>',
    doc: '<path d="M14 2H5v20h14V7zM14 2v5h5M8 11h8M8 15h8M8 18h5"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    edit: '<path d="m16 3 5 5L8 21H3v-5zM13 6l5 5"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    left: '<path d="m14 6-6 6 6 6"/>',
    right: '<path d="m10 6 6 6-6 6"/>',
  };
  const icon = (k) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[k] || paths.doc}</svg>`;
  document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const money = (n) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(n) + ' ₽';
  const titles = {
    overview: 'Панель управления',
    orders: 'Заказы',
    materials: 'Материалы',
    users: 'Пользователи',
    content: 'Контент',
    settings: 'Настройки',
  };
  let timer,
    view = route(),
    query = '',
    filter = 'all',
    page = 1,
    ready = false;
  function routePath(section) {
    return section === 'overview' ? '/admin/' : '/admin/' + section + '/';
  }
  function route() {
    const legacy = location.hash.slice(1);
    const section = location.pathname.split('/')[2];
    const known = (value) => Object.hasOwn(titles, value);
    const current = known(legacy) ? legacy : known(section) ? section : 'overview';
    if (location.pathname !== routePath(current) || known(legacy)) {
      history.replaceState(
        history.state,
        '',
        routePath(current) + location.search + (known(legacy) ? '' : location.hash),
      );
    }
    return current;
  }
  function toast(text) {
    const el = document.querySelector('.toast');
    clearTimeout(timer);
    el.textContent = text;
    el.classList.add('visible');
    timer = setTimeout(() => el.classList.remove('visible'), 3000);
  }
  function nav(next) {
    blocked = '';
    view = Object.hasOwn(titles, next) ? next : 'overview';
    query = '';
    filter = 'all';
    page = 1;
    document.querySelector('[data-search]').value = '';
    if (location.pathname !== routePath(view)) history.pushState(null, '', routePath(view));
    setMenu(false);
    render();
  }
  function setMenu(open) {
    document.body.classList.toggle('menu-open', open);
    document.querySelector('[data-menu]').setAttribute('aria-expanded', String(open));
    if (innerWidth <= 600) document.querySelector('.sidebar').inert = !open;
  }
  function heading(sub, action = '') {
    return `<div class="page-heading"><div><span class="heading-dash" aria-hidden="true"></span><h1>${titles[view]}</h1><p>${sub}</p></div>${action}</div>`;
  }
  function render() {
    if (!ready) return;
    document.body.classList.toggle('compact', localStorage.getItem('psl_admin_compact') === '1');
    document.body.classList.toggle('low-motion', localStorage.getItem('psl_admin_lowMotion') === '1');
    document.title = titles[view] + ' — PSL';
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const pages = { overview, orders, materials, users, content, settings };
    main.innerHTML = '<div class="view-enter">' + pages[view]() + '</div>';
    main.setAttribute('aria-busy', 'false');
  }
  function overview() {
    return (
      heading(
        'Последние заказы покупателей.',
        '<a class="black-button" href="/admin/orders/" data-nav="orders">Все заказы</a>',
      ) + window.PSLOrderAdmin.list({ query, recent: true })
    );
  }
  function orders() {
    const options = Object.entries(window.PSLOrderAdmin.statusLabels)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${filter === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');
    return (
      heading('Заказы, состав и контакты покупателей.') +
      `<div class="toolbar"><label class="field">Статус<select data-status><option value="all">Все статусы</option>${options}</select></label></div>` +
      window.PSLOrderAdmin.list({ query, filter, page })
    );
  }
  function materials() {
    return (
      heading(
        'Материалы и документы на витрине PSL.',
        '<a class="black-button" href="/admin/product/">' + icon('plus') + 'Создать продукт</a>',
      ) + window.PSLCatalogAdmin.catalog(query)
    );
  }
  function modal(title, body, sub = '') {
    dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button data-close-dialog aria-label="Закрыть окно">${icon('close')}</button></div>${sub ? `<p class="dialog-sub">${sub}</p>` : ''}${body}`;
    if (!dialog.open) dialog.showModal();
  }
  const roles = { USER: 'Покупатель', MANAGER: 'Менеджер', ADMIN: 'Администратор' };
  const endpoint = '/api/admin/users';
  const request = window.PSLCatalogAdmin.request;
  let admin,
    listTimer,
    listController,
    blocked = '';
  const options = (role) =>
    Object.entries(roles)
      .map(([v, label]) => `<option value="${v}" ${role === v ? 'selected' : ''}>${label}</option>`)
      .join('');

  function users() {
    clearTimeout(listTimer);
    listController?.abort();
    listTimer = setTimeout(loadUsers, 180);
    return (
      heading('Учётные записи магазина. Ищите по имени, компании, телефону или почте.') +
      `<div class="toolbar user-filters">
        <label class="field">Роль<select data-status><option value="all">Все роли</option>${options(filter)}</select></label>
        <label class="field">Доступ<select data-blocked><option value="">Все аккаунты</option>
          <option value="false" ${blocked === 'false' ? 'selected' : ''}>Активные</option>
          <option value="true" ${blocked === 'true' ? 'selected' : ''}>Заблокированные</option></select></label>
      </div>
      <section class="panel user-list" data-users aria-busy="true"><p class="empty">Загружаем пользователей…</p></section>`
    );
  }
  async function loadUsers() {
    const root = main.querySelector('[data-users]');
    if (!root) return;
    listController?.abort();
    listController = new AbortController();
    const params = new URLSearchParams({ page, limit: 20 });
    if (query) params.set('search', query);
    if (filter !== 'all') params.set('role', filter);
    if (blocked) params.set('blocked', blocked);
    try {
      const { data, meta } = await request(endpoint + '?' + params, { signal: listController.signal });
      if (!root.isConnected) return;
      if (page > 1 && !data.length) {
        page = Math.max(1, meta.totalPages);
        render();
        return;
      }
      root.innerHTML = data.length
        ? data
            .map(
              (u) => `
        <button type="button" class="user-entry" data-person="${esc(u.id)}">
          <span><strong>${esc(u.name)}</strong>${u.id === admin.id ? ' (вы)' : ''}<small>${esc(u.company)}</small></span>
          <span>${esc(u.email)}<small>${esc(u.phone)}</small></span>
          <span>${roles[u.role]}<small class="${u.isBlocked ? 'locked' : ''}">${u.isBlocked ? 'Заблокирован' : 'Активен'}</small></span>
          <span>Заказов — ${u._count.orders}<small>${new Date(u.createdAt).toLocaleDateString('ru-RU')}</small></span>
        </button>`,
            )
            .join('') +
          `
        <div class="pager"><span>Всего ${meta.total}. Страница ${page} из ${meta.totalPages}</span><div>
          <button data-page="${page - 1}" ${page === 1 ? 'disabled' : ''} aria-label="Предыдущая страница">←</button>
          <button data-page="${page + 1}" ${page >= meta.totalPages ? 'disabled' : ''} aria-label="Следующая страница">→</button>
        </div></div>`
        : '<div class="empty">Пользователи не найдены.</div>';
    } catch (error) {
      if (root.isConnected && error.name !== 'AbortError')
        root.innerHTML = `<div class="empty">${esc(error.message)} <button class="white-button" data-users-retry>Повторить</button></div>`;
    } finally {
      root.setAttribute('aria-busy', 'false');
    }
  }

  async function openPerson(id) {
    modal('Пользователь', '<p data-person-loading>Загружаем данные…</p>');
    const target = dialog.querySelector('[data-person-loading]');
    const path = endpoint + '/' + encodeURIComponent(id);
    try {
      const { data: u } = await request(path);
      if (!target.isConnected || !dialog.open) return;
      const self = u.id === admin.id;
      const input = (key, title, max) =>
        `<label class="field full">${title}<input name="${key}" maxlength="${max}" value="${esc(u[key])}" ${key === 'name' ? 'required' : ''}></label>`;
      modal(
        'Пользователь',
        `
        <form data-person-form>
          <div class="fields">
            ${input('name', 'Имя', 100)}${input('company', 'Компания', 150)}${input('phone', 'Телефон', 30)}
            <label class="field">Роль<select name="role" ${self ? 'disabled' : ''}>${options(u.role)}</select></label>
            <label class="field">Доступ<select name="blocked" ${self ? 'disabled' : ''}>
              <option value="false">Активен</option><option value="true" ${u.isBlocked ? 'selected' : ''}>Заблокирован</option>
            </select></label>
          </div>
          <p class="dialog-sub">${self ? 'Собственные права изменить нельзя.' : 'При изменении прав текущие сессии пользователя завершатся.'}</p>
          <p role="status" class="dialog-sub"></p>
          <div class="form-foot"><button class="black-button" type="submit">Сохранить</button></div>
        </form>
        <h3>Последние заказы</h3>
        ${u.orders.map((order) => `<button class="white-button user-order" data-server-order="${esc(order.id)}">${new Date(order.createdAt).toLocaleDateString('ru-RU')} · ${esc(window.PSLOrderAdmin.statusLabels[order.status] || order.status)} · ${money(order.total)}</button>`).join('') || '<p class="dialog-sub">Заказов пока нет.</p>'}
      `,
        esc(u.email),
      );
      const form = dialog.querySelector('[data-person-form]');
      form.onsubmit = async (event) => {
        event.preventDefault();
        const button = form.querySelector('button'),
          status = form.querySelector('[role=status]');
        if (button.disabled) return;
        const changes = {};
        for (const key of ['name', 'phone', 'company']) {
          const value = form.elements[key].value.trim();
          if (value !== (u[key] || '')) changes[key] = value;
        }
        if (!self && u.role !== form.elements.role.value) changes.role = form.elements.role.value;
        if (!self && String(u.isBlocked) !== form.elements.blocked.value)
          changes.isBlocked = form.elements.blocked.value === 'true';
        if (!Object.keys(changes).length) {
          dialog.close();
          return;
        }
        if (changes.role || 'isBlocked' in changes) {
          const role = roles[changes.role || u.role],
            locked = changes.isBlocked ?? u.isBlocked;
          if (
            !confirm(
              `Изменить доступ для ${u.email}?\n${role}, ${locked ? 'заблокирован' : 'активен'}. Пользователю потребуется войти заново.`,
            )
          )
            return;
        }
        button.disabled = true;
        try {
          const { data: updated } = await request(path, { method: 'PATCH', body: JSON.stringify(changes) });
          if (self) {
            admin = updated;
            API.setUser(updated);
            showName();
          }
          if (form.isConnected) dialog.close();
          toast('Данные пользователя сохранены');
          if (view === 'users') render();
        } catch (error) {
          status.textContent = error.message;
          button.disabled = false;
        }
      };
    } catch (error) {
      if (target.isConnected) target.textContent = error.message;
    }
  }

  function content() {
    return (
      heading('Разделы магазина') +
      `<div class="panel user-list">
      <a class="user-entry" href="/">Каталог</a><a class="user-entry" href="/ai-chat.html">Guardex</a>
      <a class="user-entry" href="/documents.html">Документы</a></div>`
    );
  }
  const prefs = ['compact', 'lowMotion'];
  function settings() {
    return (
      heading('Настройки панели в этом браузере') +
      `<div class="panel user-list">
      ${prefs.map((k, i) => `<label class="user-entry"><span>${['Компактный вид', 'Меньше анимации'][i]}</span><input type="checkbox" data-pref="${k}" ${localStorage.getItem('psl_admin_' + k) === '1' ? 'checked' : ''}></label>`).join('')}
      <a class="user-entry" href="/profile.html?view=account">Мой профиль</a></div>`
    );
  }
  function showName() {
    document.querySelector('[data-admin-name]').textContent = admin.name || admin.email;
  }
  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-status]')) {
      filter = e.target.value;
      page = 1;
      render();
    }
    if (e.target.matches('[data-blocked]')) {
      blocked = e.target.value;
      page = 1;
      render();
    }
    if (e.target.dataset.pref) {
      localStorage.setItem('psl_admin_' + e.target.dataset.pref, e.target.checked ? '1' : '0');
      render();
    }
  });
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('button,a,tr[data-open]');
    if (!el) return;
    if (el.dataset.nav) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      nav(el.dataset.nav);
      return;
    }
    if (el.hasAttribute('data-close-dialog')) {
      dialog.close();
      return;
    }
    if (el.hasAttribute('data-menu')) {
      setMenu(!document.body.classList.contains('menu-open'));
      return;
    }
    if (el.hasAttribute('data-close-menu')) {
      setMenu(false);
      return;
    }
    if (el.hasAttribute('data-logout')) {
      await API.logout();
      location.assign(API.authUrl('login'));
      return;
    }
    if (el.dataset.page) {
      page = Math.max(1, Number(el.dataset.page));
      render();
      return;
    }
    if (el.dataset.person) openPerson(el.dataset.person);
    if (el.hasAttribute('data-users-retry')) loadUsers();
  });
  document.querySelector('[data-search]').addEventListener('input', (e) => {
    query = e.target.value.trim();
    page = 1;
    render();
  });
  document.querySelector('.admin-search').addEventListener('submit', (e) => e.preventDefault());
  document.querySelector('.admin-search').addEventListener('reset', (e) => {
    e.preventDefault();
    document.querySelector('[data-search]').value = '';
    query = '';
    page = 1;
    render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setMenu(false);
      document.querySelector('#notifications').hidden = true;
      document.querySelector('[data-bell]').setAttribute('aria-expanded', 'false');
    }
  });
  window.addEventListener('popstate', () => {
    blocked = '';
    view = route();
    query = '';
    filter = 'all';
    page = 1;
    document.querySelector('[data-search]').value = '';
    render();
  });
  let small = innerWidth <= 600;
  window.addEventListener('resize', () => {
    if (small !== innerWidth <= 600) {
      small = innerWidth <= 600;
      setMenu(false);
      if (!small) document.querySelector('.sidebar').inert = false;
      render();
    }
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close();
    }
  });
  async function init() {
    try {
      const { data } = await request('/api/auth/me');
      admin = data;
      API.setUser(admin);
    } catch (error) {
      if (error.status === 401) {
        location.replace(API.authUrl('login', location.href));
        return;
      }
      main.innerHTML =
        '<div class="empty">Не удалось проверить вход. <button class="white-button">Повторить</button></div>';
      main.querySelector('button').onclick = init;
      return;
    }
    if (admin.role !== 'ADMIN') {
      main.innerHTML =
        '<section class="empty"><h2>Недостаточно прав</h2><a href="/">Вернуться в магазин</a></section>';
      main.setAttribute('aria-busy', 'false');
      return;
    }
    showName();
    ready = true;
    setMenu(false);
    render();
  }
  init();
})();
