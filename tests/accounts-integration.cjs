const assert = require('node:assert/strict');
// Requires a disposable, freshly migrated Postgres and a dedicated empty Redis.
// Run from project root after building backend. No SMTP connection or worker is started.
assert.equal(process.env.PSL_ISOLATED_TEST, '1');
for (const key of ['DATABASE_URL', 'REDIS_URL']) {
  const target = new URL(process.env[key]);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.search, '');
}
process.env.STOREFRONT_URL = 'https://store.example.test';
const { chromium } = require('playwright');
const express = require('../backend/node_modules/express');
const bcrypt = require('../backend/node_modules/bcrypt');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
process.env.NODE_ENV = 'test';
process.env.SMTP_HOST = 'mail.invalid';
const api = require('../backend/dist/app').default;
const { prisma } = require('../backend/dist/config/db');
const { emailQueue } = require('../backend/dist/jobs/email.queue');
const { redis } = require('../backend/dist/config/redis');
const app = express(),
  root = path.resolve(__dirname, '../frontend');
app.use('/admin/materials/', (req, res) => res.sendFile(root + '/admin/index.html'));
app.use('/admin/users/', (req, res) => res.sendFile(root + '/admin/index.html'));
app.use(express.static(root));
app.use(api);
const server = app.listen(0, '127.0.0.1');
let browser;
async function test() {
  await require('node:events').once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, code = 200, token, body, method) => {
    const response = await fetch(url + '/api/' + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, code, path + ' got ' + response.status);
    return (await response.json()).data;
  };
  assert.equal(await prisma.user.count(), 0);
  assert.equal(await prisma.order.count(), 0);
  assert.equal(await emailQueue.getJobCountByTypes('waiting', 'delayed', 'active'), 0);
  assert.equal((await emailQueue.getWorkers()).length, 0);
  const password = randomUUID(),
    email = 'buyer@example.test';
  const admin = await prisma.user.create({
    data: {
      email: 'admin@example.test',
      name: 'Админ',
      role: 'ADMIN',
      passwordHash: await bcrypt.hash(password, 6),
    },
  });
  const staff = await call('auth/login', 200, null, { email: admin.email, password });
  await call('admin/users', 401);
  await call('admin/users/' + admin.id, 409, staff.accessToken, { isBlocked: true }, 'PATCH');
  await call('admin/users/' + admin.id, 422, staff.accessToken, { role: 'OTHER' }, 'PATCH');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }),
    errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(url + '/')
      ? route.continue()
      : route.abort(),
  );
  await page.goto(url + '/auth.html?mode=register');
  await page.locator('.psl-cookie-notice button').click();
  assert.equal(await page.locator('.demo-login-note').count(), 0);
  await page.fill('input[name=name]', 'Иван Тестов');
  await page.fill('input[name=email]', email);
  for (const name of ['password', 'confirm']) await page.fill('input[name=' + name + ']', password);
  await page.locator('[name=consent]').check({ force: true });
  await page.click('[data-login-form] [type=submit]');
  await page.waitForURL(/profile.html/);
  await page.goto(url + '/profile.html?view=account');
  await page.waitForLoadState('networkidle');
  await page.fill('[data-form=contact] [name=company]', 'Тест PSL');
  await page.fill('[data-form=contact] [name=phone]', '+70000000000');
  await page.click('[data-form=contact] button[type=submit]');
  await page.getByText('Изменения сохранены').first().waitFor();
  const buyer = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.equal(buyer.company, 'Тест PSL');
  assert.equal(buyer.role, 'USER');
  const session = await call('auth/login', 200, null, { email, password });
  await call('admin/users', 403, session.accessToken);
  const rotate = () =>
    fetch(url + '/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    }).then((r) => r.status);
  assert.deepEqual((await Promise.all([rotate(), rotate()])).sort(), [200, 401]);
  await page.goto(url + '/auth.html?mode=login&returnTo=' + encodeURIComponent(url + '/admin/users/'));
  await page.fill('input[name=email]', admin.email);
  await page.fill('input[name=password]', password);
  await page.click('[data-login-form] [type=submit]');
  await page.waitForURL(/admin\/users/);
  await page.locator('[data-person]').first().waitFor();
  assert.equal(await page.locator('[data-person]').count(), 2);
  await page.fill('[data-search]', 'Тест PSL');
  await page.waitForFunction(() => document.querySelectorAll('[data-person]').length === 1);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.locator('[data-person]').first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.click('[data-person]');
  await page.selectOption('[data-person-form] [name=role]', 'MANAGER');
  await page.selectOption('[data-person-form] [name=blocked]', 'true');
  page.once('dialog', (d) => d.accept());
  await page.click('[data-person-form] [type=submit]');
  await page.locator('[data-person] .locked').waitFor();
  await call('auth/me', 401, session.accessToken);
  await call('auth/login', 403, null, { email, password });
  const changed = await call('admin/users/' + buyer.id + '/unblock', 200, staff.accessToken, {});
  assert.equal(changed.role, 'MANAGER');
  await call('auth/me', 401, session.accessToken);
  const ticket = await prisma.supportCase.create({
    data: { customerId: admin.id, managerId: buyer.id, status: 'ACTIVE', summary: 'Test' },
  });
  await call('admin/users/' + buyer.id, 200, staff.accessToken, { role: 'USER' }, 'PATCH');
  const released = await prisma.supportCase.findUniqueOrThrow({ where: { id: ticket.id } });
  assert.equal(released.status, 'WAITING');
  assert.equal(released.managerId, null);
  await call('auth/forgot-password', 200, null, { email });
  const reset = (await emailQueue.getJobs(['waiting'])).find((j) => j.data.type === 'reset-password');
  assert.ok(reset);
  const token = new URLSearchParams(new URL(reset.data.resetLink).hash.slice(1)).get('token');
  const next = randomUUID();
  await page.goto(url + '/auth.html?mode=reset#token=' + token);
  await page.fill('input[name=password]', next);
  await page.fill('input[name=confirm]', next);
  await page.click('[data-recovery] [type=submit]');
  await page.getByText('Пароль изменён.', { exact: false }).first().waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await call('auth/reset-password', 400, null, { token, password: next });
  await call('auth/login', 401, null, { email, password });
  const fresh = await call('auth/login', 200, null, { email, password: next });
  await call('auth/logout', 200, null, { refreshToken: fresh.refreshToken });
  await call('auth/me', 401, fresh.accessToken);
  await call('auth/me', 200, staff.accessToken);
  await call('auth/refresh', 401, null, { refreshToken: fresh.refreshToken });
  await call('support/staff/team', 200, staff.accessToken, { email, role: 'MANAGER' }, 'PUT');
  const promoted = await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } });
  assert.equal(promoted.role, 'MANAGER');
  assert.equal(promoted.sessionVersion, buyer.sessionVersion + 5);
  const catalog = await call('admin/catalog-order', 200, staff.accessToken);
  assert.equal(catalog.length, 51);
  const previous = catalog.map((p) => p.id),
    ordered = previous.slice().reverse();
  await call('admin/catalog-order', 200, staff.accessToken, { previous, ordered }, 'PUT');
  await call('admin/catalog-order', 409, staff.accessToken, { previous, ordered }, 'PUT');
  const products = await (await fetch(url + '/api/products/all')).json();
  assert.deepEqual(
    products.map((p) => p.id),
    ordered,
  );
  assert.deepEqual(errors, []);
  console.log('INTEGRATION PASS');
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    await emailQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
    server.close();
  });
