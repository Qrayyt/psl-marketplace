(function(){
  'use strict';

  const base = '/api/admin/products';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const path = id => base + '/' + encodeURIComponent(id);
  const imageUrl = item => {
    const image = item.imageUrl || item.imageUrls?.[0] || '';
    if (image.startsWith('assets/')) return '/' + image;
    return /^(?:https?:\/\/|\/[^/\\])/i.test(image) ? image : '';
  };

  async function request(url, options){
    const response = await window.PSL_API.fetch(url, options);
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) {
      const error = new Error(result?.error?.message || 'Сервер каталога недоступен.');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  let search = '';
  let searchTimer;
  let listRequest;
  let brandsRequest;

  function filters(){
    const params = new URLSearchParams(location.search);
    const page = Number(params.get('page'));
    return {
      name: (params.get('name') || '').slice(0, 200),
      brand: (params.get('brand') || '').slice(0, 100),
      page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    };
  }

  function updateUrl(values){
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(values)) {
      if (!value || (key === 'page' && value === 1)) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    history.replaceState(history.state, '', url);
  }

  function scheduleList(delay = 0){
    clearTimeout(searchTimer);
    listRequest?.abort();
    document.querySelector('[data-server-catalog]')?.setAttribute('aria-busy', 'true');
    searchTimer = setTimeout(loadList, delay);
  }

  const orderEndpoint = '/api/admin/catalog-order';
  function editOrder(){
    const dialog = document.createElement('dialog');
    dialog.className = 'catalog-order';
    dialog.setAttribute('aria-labelledby', 'order-title');
    dialog.innerHTML = `
      <div class="order-head"><h2 id="order-title">Порядок на главной</h2>
        <button type="button" class="white-button" data-dismiss>Закрыть</button></div>
      <p>Все активные товары. Измените номер позиции или используйте стрелки.</p>
      <div class="order-actions">
        <button class="white-button" data-group>По брендам</button>
        <button class="white-button" data-undo>Отменить правки</button>
      </div>
      <ol aria-label="Позиции в каталоге"></ol>
      <div class="order-actions"><span role="status"></span>
        <button class="white-button" data-reload hidden>Загрузить заново</button>
        <button class="black-button" data-save>Сохранить</button>
      </div>`;
    document.body.append(dialog);
    const get = selector => dialog.querySelector(selector);
    const list = get('ol'), status = get('[role=status]'), save = get('[data-save]');
    const group = get('[data-group]'), undo = get('[data-undo]'), retry = get('[data-reload]');
    let initial = [], rows = [], pending = false;
    const ids = items => items.map(p => p.id);
    const changed = () => rows.some((p,i) => p.id !== initial[i].id);

    function controls(message){
      save.disabled = pending || !changed() || !retry.hidden;
      undo.disabled = pending || !changed();
      group.disabled = pending || rows.length < 2;
      list.inert = pending;
      status.textContent = message || (changed() ? 'Есть несохранённые изменения' : 'Товаров в каталоге — ' + rows.length);
    }
    function render(message){
      list.innerHTML = rows.map((p,i) => `<li data-index="${i}">
        <input type="number" min="1" max="${rows.length}" value="${i+1}" inputmode="numeric" aria-label="Позиция ${escape(p.name)}">
        <span>${escape(p.name)}</span>
        <button type="button" data-step="-1" aria-label="Выше — ${escape(p.name)}" ${i===0?'disabled':''}>↑</button>
        <button type="button" data-step="1" aria-label="Ниже — ${escape(p.name)}" ${i===rows.length-1?'disabled':''}>↓</button>
      </li>`).join('');
      controls(message);
    }
    async function load(){
      pending = true;
      retry.hidden = true;
      controls('Загружаем товары…');
      try {
        const {data} = await request(orderEndpoint);
        initial = data;
        rows = data.slice();
        pending = false;
        render();
      } catch(error) {
        pending = false;
        retry.hidden = false;
        controls(error.message);
      }
    }
    function move(control,to){
      const from = Number(control.closest('li').dataset.index);
      if (pending || to === from) return;
      if (!Number.isInteger(to) || to < 0 || to >= rows.length) {
        control.value = from + 1;
        controls('Укажите позицию от 1 до ' + rows.length);
        return;
      }
      rows.splice(to,0,rows.splice(from,1)[0]);
      render();
      const row = list.children[to];
      const focus = control.dataset.step ? row.querySelector('[data-step="'+control.dataset.step+'"]:enabled') : null;
      (focus || row.querySelector('input')).focus({preventScroll:true});
      row.scrollIntoView({block:'nearest'});
    }
    list.onclick = e => {
      const button = e.target.closest('[data-step]');
      if (button) move(button, Number(button.closest('li').dataset.index) + Number(button.dataset.step));
    };
    list.onchange = e => { if (e.target.matches('input')) move(e.target, e.target.valueAsNumber - 1); };
    list.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); };
    group.onclick = () => {
      const brands = ['FIXTILE','WIRON','SILFLEX','DOLOTEX','HILTEX','MATRIX'];
      function rank(p){
        const brand = p.name.startsWith('MATRIX ') ? 'MATRIX' : (p.brand || '').trim().toUpperCase();
        const i = brands.indexOf(brand);
        return i >= 0 ? i : brand ? brands.length : brands.length + 1;
      }
      rows.sort((a,b) => rank(a)-rank(b) || (a.brand || '').localeCompare(b.brand || '', 'ru'));
      render();
      list.scrollTop = 0;
    };
    undo.onclick = () => { rows = initial.slice(); render(); };
    retry.onclick = load;
    save.onclick = async () => {
      pending = true;
      controls('Сохраняем…');
      try {
        await request(orderEndpoint, {method:'PUT', body:JSON.stringify({previous:ids(initial), ordered:ids(rows)})});
        initial = rows.slice();
        pending = false;
        controls('Порядок сохранён');
      } catch(error) {
        pending = false;
        retry.hidden = error.status !== 409;
        controls(error.message);
      }
    };
    dialog.onclose = () => dialog.remove();
    dialog.oncancel = e => { if (pending && rows.length) e.preventDefault(); };
    get('[data-dismiss]').onclick = () => { if (!pending || !rows.length) dialog.close(); };
    dialog.showModal();
    load();
  }

  function catalog(query){
    if (query !== search && document.querySelector('[data-catalog-filters]')) updateUrl({page: 1});
    search = query;
    const {name, brand} = filters();
    scheduleList(180);
    setTimeout(loadBrands, 0);
    return `<button type="button" class="white-button catalog-order-open" data-edit-order>Порядок на главной</button>
    <form class="catalog-filters" data-catalog-filters role="search" aria-label="Фильтры материалов">
      <label class="field">Название товара<input type="search" name="name" value="${escape(name)}" maxlength="200" placeholder="Например, GS9"></label>
      <label class="field">Бренд<select name="brand" disabled>
        <option value="">Все бренды</option>${brand ? `<option selected value="${escape(brand)}">${escape(brand)}</option>` : ''}
      </select></label>
      <button class="white-button" type="button" data-catalog-clear ${name || brand ? '' : 'disabled'}>Сбросить</button>
      <div class="catalog-filter-error" data-catalog-brand-error role="status" hidden>Не удалось загрузить бренды. <button class="white-button" type="button" data-catalog-brand-retry>Повторить</button></div>
    </form>
    <section class="panel catalog-list" data-server-catalog aria-busy="true"><p class="empty">Загружаем каталог…</p></section>`;
  }

  async function loadBrands(){
    const form = document.querySelector('[data-catalog-filters]');
    if (!form) return;
    const error = form.querySelector('[data-catalog-brand-error]');
    error.hidden = true;
    try {
      brandsRequest ??= request('/api/admin/brands').catch(error => {
        brandsRequest = undefined;
        throw error;
      });
      const {data} = await brandsRequest;
      if (!form.isConnected) return;
      const select = form.elements.brand;
      const selected = filters().brand;
      const options = data.map(({name}) => new Option(name, name));
      const current = options.find(option => option.value.toLowerCase() === selected.toLowerCase());
      if (selected && !current) options.push(new Option(selected, selected));
      select.replaceChildren(new Option('Все бренды', ''), ...options);
      select.value = current?.value ?? selected;
      select.disabled = false;
    } catch {
      if (form.isConnected) error.hidden = false;
    }
  }

  function applyFilters(form, delay){
    const name = form.elements.name.value.trim();
    const brand = form.elements.brand.value;
    updateUrl({name, brand, page: 1});
    form.querySelector('[data-catalog-clear]').disabled = !name && !brand;
    scheduleList(delay);
  }

  function pagination({total, page, totalPages}){
    const pages = [...new Set([1, page - 1, page, page + 1, totalPages])]
      .filter(n => n >= 1 && n <= totalPages).sort((a, b) => a - b);
    return `<nav class="catalog-pagination" aria-label="Страницы материалов">
      <span>Страница <strong>${page}</strong> из ${totalPages} · Всего ${total}</span>
      <div class="catalog-page-controls">
        <button class="white-button" data-catalog-page="${page-1}" ${page<=1?'disabled':''}>← Назад</button>
        ${pages.map((n,i) => (i && n-pages[i-1]>1 ? '<span aria-hidden="true">…</span>' : '') +
          `<button class="catalog-page-number" data-catalog-page="${n}" aria-label="Страница ${n}" ${n===page?'aria-current="page"':''}>${n}</button>`).join('')}
        <button class="white-button" data-catalog-page="${page+1}" ${page>=totalPages?'disabled':''}>Дальше →</button>
      </div>
    </nav>`;
  }

  function productRow(product){
    const url = imageUrl(product);
    const {page, name, brand} = filters();
    const params = new URLSearchParams({id: product.id, page});
    if (name) params.set('name', name);
    if (brand) params.set('brand', brand);
    const target = '/admin/product/?' + params;
    return `<article class="catalog-list-item">
      <a class="catalog-list-photo" href="${escape(target)}" aria-label="${escape(product.name)}">
        <span aria-hidden="true">Без фото</span>
        ${url ? `<img src="${escape(url)}" alt="" loading="lazy" decoding="async">` : ''}
      </a>
      <div class="catalog-list-name"><a href="${escape(target)}">${escape(product.name)}</a>
        ${product.brand ? `<small>${escape(product.brand)}</small>` : ''}
      </div>
      <div class="catalog-list-price">${product.price > 0 ? escape(product.price.toLocaleString('ru-RU')) + ' ₽' : 'Цена не указана'}</div>
      <a class="white-button catalog-edit-link" href="${escape(target)}">Редактировать <span aria-hidden="true">↗</span></a>
    </article>`;
  }

  async function loadList(){
    const root = document.querySelector('[data-server-catalog]');
    if (!root) return;
    root.setAttribute('aria-busy', 'true');
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    const {page, name, brand} = filters();
    const params = new URLSearchParams({ page, limit: 12, search, name, brand });
    const isCurrent = () => root.isConnected && !controller.signal.aborted;
    try {
      const { data, meta } = await request(base + '?' + params, {signal: controller.signal});
      if (!isCurrent()) return;
      if (meta.totalPages && page > meta.totalPages) {
        updateUrl({page: meta.totalPages});
        await loadList();
        return;
      }
      root.innerHTML = data.length
        ? `${pagination(meta)}<div class="catalog-list-items">${data.map(productRow).join('')}</div>${meta.totalPages > 1 ? pagination(meta) : ''}`
        : '<div class="empty">Материалы не найдены.</div>';
      root.querySelectorAll('.catalog-list-photo img').forEach(img => {
        const hide = () => { img.hidden = true; };
        img.addEventListener('error', hide, { once: true });
        if (img.complete && !img.naturalWidth) hide();
      });
    } catch (error) {
      if (isCurrent()) {
        root.innerHTML = `<div class="empty">${escape(error.message)} <button class="white-button" data-catalog-reload>Повторить</button></div>`;
      }
    } finally {
      if (isCurrent()) root.setAttribute('aria-busy', 'false');
    }
  }

  document.addEventListener('input', event => {
    const input = event.target;
    if (input.name === 'name' && input.form?.hasAttribute('data-catalog-filters')) {
      applyFilters(input.form, 180);
    }
  });

  document.addEventListener('change', event => {
    const select = event.target;
    if (select.name === 'brand' && select.form?.hasAttribute('data-catalog-filters')) {
      applyFilters(select.form, 0);
    }
  });

  document.addEventListener('submit', event => {
    if (!event.target.hasAttribute('data-catalog-filters')) return;
    event.preventDefault();
    applyFilters(event.target, 0);
  });

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-edit-order')) editOrder();
    if (button.dataset.catalogPage) {
      const root = button.closest('[data-server-catalog]');
      if (root.getAttribute('aria-busy') === 'true') return;
      const next = Number(button.dataset.catalogPage);
      if (next === filters().page) return;
      updateUrl({page: Math.max(1, next)});
      if (root.getBoundingClientRect().top < 0) root.scrollIntoView({block:'start', behavior:'instant'});
      scheduleList();
    }
    if (button.hasAttribute('data-catalog-clear')) {
      button.form.elements.name.value = '';
      button.form.elements.brand.value = '';
      applyFilters(button.form, 0);
    }
    if (button.hasAttribute('data-catalog-brand-retry')) loadBrands();
    if (button.hasAttribute('data-catalog-reload')) scheduleList();
  });

  window.PSLCatalogAdmin = { catalog, request, escape, path, imageUrl, base };
})();
