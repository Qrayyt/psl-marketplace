// Run from the repository root with node tests/catalog-order.cjs after npm ci.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const origin = 'http://localhost:8765';
const root = path.resolve('frontend');
const fixture = ['FIXTILE SE','FIXTILE ELC10','WIRON EP','HILTEX SC'].map((name,i) => ({
  id: 'item-'+i, name, brand:name.split(' ')[0], category:'Материалы', price:100-i, image:''
}));

async function check(browser,width){
  let rows = fixture.slice();
  const page = await browser.newPage({viewport:{width,height:760},reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const user = {id:'test',role:'ADMIN',name:'Test'};
  await page.addInitScript(user => {localStorage.setItem('psl_access_token','fixture');localStorage.setItem('psl_user', JSON.stringify(user));}, user);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (p === '/api/products/all') return route.fulfill({json:rows});
    if (p.startsWith('/api/')) {
      if (p === '/api/admin/catalog-order' && req.method() === 'PUT') {
        const {ordered,previous} = req.postDataJSON();
        if (previous.join() !== rows.map(p=>p.id).join()) {
          return route.fulfill({status:409,json:{success:false,error:{message:'Каталог изменился'}}});
        }
        assert.deepEqual([...ordered].sort(),[...previous].sort());
        rows = ordered.map(id=>rows.find(p=>p.id===id));
      }
      const data = p === '/api/auth/me' ? user : p === '/api/admin/brands' ? [] : rows;
      return route.fulfill({json:{success:true,data,meta:{total:rows.length,page:1,totalPages:1}}});
    }
    const filename = p === '/admin/materials/' ? 'admin/index.html' : p === '/' ? 'index.html' : p.slice(1);
    const file = path.resolve(root, filename);
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
    return route.fulfill({path:file});
  });
  const click = selector => page.locator(selector).click();
  await page.goto(origin+'/admin/materials/');
  await click('[data-edit-order]');
  const dialog = page.locator('.catalog-order');
  await dialog.locator('li').first().waitFor();
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
  assert.equal(await dialog.locator('li').count(),fixture.length);
  const first = () => dialog.locator('li span').first().textContent();
  await click('.catalog-order li:first-child [data-step="1"]');
  assert.equal(await first(),fixture[1].name);
  await click('.catalog-order [data-undo]');
  assert.equal(await first(),fixture[0].name);
  const last = dialog.locator('li input').last();
  await last.fill('1');
  await last.press('Enter');
  assert.equal(await first(),fixture.at(-1).name);
  await click('.catalog-order [data-group]');
  assert.equal(await first(),fixture[0].name);
  await click('.catalog-order li:first-child [data-step="1"]');
  await click('.catalog-order [data-save]');
  await dialog.getByText('Порядок сохранён').waitFor();
  assert.equal(rows[0].id,fixture[1].id);
  rows.reverse();
  await click('.catalog-order li:first-child [data-step="1"]');
  await click('.catalog-order [data-save]');
  await dialog.locator('[data-reload]').waitFor();
  await click('.catalog-order [data-reload]');
  await dialog.getByText('Товаров в каталоге — '+rows.length).waitFor();
  assert.equal(await first(),rows[0].name);
  await click('.catalog-order [data-dismiss]');
  await page.goto(origin+'/');
  const cards = page.locator('.product-card .card-link');
  await cards.first().waitFor();
  const names = () => cards.evaluateAll(links=>links.map(a=>a.getAttribute('aria-label')));
  assert.deepEqual(await names(),rows.map(p=>p.name));
  await page.goto(origin+'/?sort=brand');
  await cards.first().waitFor();
  assert.deepEqual(await names(),rows.slice().sort((a,b)=>a.brand.localeCompare(b.brand,'ru')).map(p=>p.name));
  assert.deepEqual(errors,[]);
  console.log('PASS order editor, undo, grouping, save, conflict, storefront',width,rows.length);
  await page.close();
}

(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  try { for (const width of [1280,375]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
