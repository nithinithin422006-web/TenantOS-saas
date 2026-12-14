'use strict';
// Runs against a real MongoDB (MONGO_URL). Uses throwaway databases and drops them afterwards.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createDatabases } = require('../src/db');
const { createApp } = require('../src/app');
const { provisionTenant } = require('../src/provision');
const { tenantQuery, parseHost } = require('../src/tenancy');

test('host parsing fails closed', () => {
  const q = (h) => tenantQuery(parseHost(h), 'app.test');
  assert.deepStrictEqual(q('Company-A.app.test:443'), { slug: 'company-a' });
  assert.deepStrictEqual(q('company-a.com'), { domains: 'company-a.com' });
  for (const bad of ['app.test', 'www.app.test', 'a.b.app.test', '', undefined, 'x/..', 'evil@app.test']) {
    assert.strictEqual(q(bad), null, String(bad));
  }
});

test('only db.js can open a database', () => {
  const src = path.join(__dirname, '../src');
  for (const file of fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js') && f !== 'db.js')) {
    const code = fs.readFileSync(path.join(src, file), 'utf8');
    assert.doesNotMatch(code, /require\(['"]mongo(db|ose)['"]\)|MongoClient|\.adminDb\(|companyId/, file);
  }
});

test('tenant isolation and RBAC', async (t) => {
  const config = loadConfig({ ...process.env, APP_DOMAIN: 'app.test', CONTROL_DB: `test_control_${Date.now()}`, SECURE_COOKIES: 'false' });
  const databases = await createDatabases(config);
  const password = 'correct-horse-battery';
  const made = [];
  const create = async (slug, type, domains) => {
    const result = await provisionTenant({ databases, config }, { slug, name: slug, type, ownerEmail: 'owner@x.test', ownerPassword: password, domains });
    made.push(result.dbName);
    return result;
  };
  const server = createApp({ databases, config }).listen(0);
  t.after(async () => {
    server.close();
    for (const name of [...made, config.controlDb]) await databases.adminDb(name).dropDatabase();
    await databases.close();
  });
  const a = await create('company-a', 'car-rental', ['company-a.com']);
  const b = await create('company-b', 'food-delivery');

  const call = (host, method, url, { body, cookie, headers } = {}) => new Promise((resolve, reject) => {
    const data = method === 'GET' ? null : JSON.stringify(body || {});
    const req = http.request({
      port: server.address().port, method, path: `/api${url}`,
      headers: { host, ...(data && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...(cookie && { cookie }), ...headers },
    }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text), cookie: res.headers['set-cookie']?.[0].split(';')[0] }));
    });
    req.on('error', reject);
    req.end(data);
  });
  const A = 'company-a.app.test';
  const B = 'company-b.app.test';
  const login = async (host, email, pw = password) => (await call(host, 'POST', '/login', { body: { email, password: pw } })).cookie;

  const ownerA = await login(A, 'owner@x.test');
  const ownerB = await login(B, 'owner@x.test');
  const billing = (ws) => `/workspaces/${ws}/billing`;
  const members = (ws) => `/workspaces/${ws}/members`;
  const update = { plan: 'team', billingEmail: 'pay@a.test', companyName: 'A secret Ltd' };

  await t.test('data written for A is invisible to B', async () => {
    assert.strictEqual((await call(A, 'PUT', billing(a.workspaceId), { cookie: ownerA, body: update })).status, 200);
    assert.strictEqual((await call(B, 'GET', billing(a.workspaceId), { cookie: ownerB })).status, 404);
    assert.strictEqual((await call(B, 'GET', billing(b.workspaceId), { cookie: ownerB })).body.companyName, '');
  });

  await t.test("A's session is worthless on B", async () => {
    assert.strictEqual((await call(B, 'GET', '/me', { cookie: ownerA })).status, 401);
  });

  await t.test('custom domain reaches the same tenant; unknown hosts get nothing', async () => {
    assert.strictEqual((await call('company-a.com', 'GET', '/tenant')).body.slug, 'company-a');
    assert.strictEqual((await call('nobody.app.test', 'GET', '/tenant')).status, 404);
    const spoof = await call(A, 'GET', '/tenant', { headers: { 'x-forwarded-host': B, 'x-tenant': 'company-b' } });
    assert.strictEqual(spoof.body.slug, 'company-a');
  });

  await t.test('operator injection and cross-tenant writes are rejected', async () => {
    assert.strictEqual((await call(A, 'POST', '/login', { body: { email: { $ne: null }, password } })).status, 400);
    const res = await call(A, 'PUT', billing(a.workspaceId), { cookie: ownerA, body: update, headers: { origin: `http://${B}` } });
    assert.strictEqual(res.status, 403);
  });

  await t.test('roles differ per workspace, escalation is blocked, revocation is immediate', async () => {
    const sales = (await call(A, 'POST', '/workspaces', { cookie: ownerA, body: { name: 'Sales' } })).body.id;
    const lead = (await call(A, 'POST', '/roles', { cookie: ownerA, body: { name: 'Lead', permissions: ['members:manage', 'members:read', 'billing:read'] } })).body.id;
    const added = await call(A, 'PUT', members(a.workspaceId), { cookie: ownerA, body: { email: 'dev@x.test', roleIds: [a.roles['Billing manager']] } });
    const pw = added.body.temporaryPassword;
    await call(A, 'PUT', members(sales), { cookie: ownerA, body: { email: 'dev@x.test', roleIds: [lead] } });
    const dev = await login(A, 'dev@x.test', pw);

    assert.strictEqual((await call(A, 'PUT', billing(a.workspaceId), { cookie: dev, body: update })).status, 200);
    assert.strictEqual((await call(A, 'PUT', billing(sales), { cookie: dev, body: update })).status, 403);
    assert.strictEqual((await call(A, 'GET', members(a.workspaceId), { cookie: dev })).status, 403);
    // cannot hand out more than they hold, or remove someone who holds more
    const grant = await call(A, 'PUT', members(sales), { cookie: dev, body: { email: 'dev@x.test', roleIds: [a.roles.Admin] } });
    assert.strictEqual(grant.status, 403);
    await call(A, 'PUT', members(sales), { cookie: ownerA, body: { email: 'boss@x.test', roleIds: [a.roles.Admin] } });
    const strip = await call(A, 'PUT', members(sales), { cookie: dev, body: { email: 'boss@x.test', roleIds: [] } });
    assert.strictEqual(strip.status, 403);
    assert.strictEqual((await call(A, 'POST', '/roles', { cookie: dev, body: { name: 'x', permissions: [] } })).status, 403);

    await call(A, 'PUT', members(a.workspaceId), { cookie: ownerA, body: { email: 'dev@x.test', roleIds: [] } });
    assert.strictEqual((await call(A, 'GET', billing(a.workspaceId), { cookie: dev })).status, 403);
  });

  await t.test('company-wide roles need company-wide rights', async () => {
    const res = await call(A, 'PUT', members('*'), { cookie: ownerA, body: { email: 'ops@x.test', roleIds: [a.roles.Viewer] } });
    const ops = await login(A, 'ops@x.test', res.body.temporaryPassword);
    assert.strictEqual((await call(A, 'GET', billing(a.workspaceId), { cookie: ops })).status, 200);
    assert.strictEqual((await call(A, 'PUT', members('*'), { cookie: ops, body: { email: 'ops@x.test', roleIds: [a.roles.Admin] } })).status, 403);
    assert.strictEqual((await call(A, 'GET', billing('*'), { cookie: ownerA })).status, 404);
  });

  const soon = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  await t.test('car bookings: priced by the server, never double booked', async () => {
    const car = (await call(A, 'POST', `/workspaces/${a.workspaceId}/fleet`, { cookie: ownerA, body: { name: 'Swift', tag: 'Hatchback', seats: 5, price: 1800 } })).body;
    const body = { workspaceId: a.workspaceId, itemId: car.id, customer: 'Asha', phone: '+91 90000 00000', from: soon(3), to: soon(5), total: 1 };
    const first = await call(A, 'POST', '/store/bookings', { body });
    assert.strictEqual(first.status, 201);
    assert.strictEqual(first.body.total, 3600);
    assert.strictEqual((await call(A, 'POST', '/store/bookings', { body: { ...body, from: soon(4), to: soon(6) } })).status, 409);
    const [booking] = (await call(A, 'GET', `/workspaces/${a.workspaceId}/bookings`, { cookie: ownerA })).body;
    const url = `/workspaces/${a.workspaceId}/bookings/${booking.id}`;
    assert.strictEqual((await call(A, 'PUT', url, { cookie: ownerA, body: { status: 'returned' } })).status, 409);
    assert.strictEqual((await call(A, 'PUT', url, { cookie: ownerA, body: { status: 'cancelled' } })).status, 200);
    assert.strictEqual((await call(A, 'POST', '/store/bookings', { body })).status, 201);
  });

  await t.test('food orders stay in the food company; neither business can use the other', async () => {
    const dish = (await call(B, 'POST', `/workspaces/${b.workspaceId}/menu`, { cookie: ownerB, body: { name: 'Dosa', tag: 'South', price: 120 } })).body;
    const body = { workspaceId: b.workspaceId, customer: 'Kiran', phone: '+91 90000 00000', address: '12 Sample Road', items: [{ id: dish.id, qty: 2, price: 1 }] };
    assert.strictEqual((await call(B, 'POST', '/store/orders', { body })).body.total, 240);
    assert.strictEqual((await call(A, 'POST', '/store/orders', { body })).status, 404);
    assert.strictEqual((await call(A, 'GET', `/workspaces/${a.workspaceId}/orders`, { cookie: ownerA })).status, 403);
    assert.strictEqual((await call(B, 'GET', `/workspaces/${b.workspaceId}/bookings`, { cookie: ownerB })).status, 403);
    const names = (await call(A, 'GET', '/store')).body.items.map((i) => i.name);
    assert.ok(!names.includes('Dosa'));
  });

  await t.test('admin-defined permission can be added to a role', async () => {
    const perm = await call(A, 'POST', '/permissions', { cookie: ownerA, body: { label: 'Can export reports' } });
    assert.strictEqual(perm.body.key, 'custom:can-export-reports');
    const role = await call(A, 'POST', '/roles', { cookie: ownerA, body: { name: 'Exporter', permissions: [perm.body.key] } });
    assert.strictEqual(role.status, 201);
    const other = await call(B, 'POST', '/roles', { cookie: ownerB, body: { name: 'Exporter', permissions: [perm.body.key] } });
    assert.strictEqual(other.status, 400);
  });
});
