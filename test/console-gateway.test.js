import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { createConsoleGateway } from '../lib/console-gateway.js';
import { createStatusPasswordHash, readStatusPasswordHash } from '../lib/gateway-security.js';
import { CONSOLE_CONFIG_OWNER } from '../lib/console-config.js';

const secret = 'test-only-gateway-secret-abcdefghijklmnopqrstuvwxyz';
const origin = 'https://hik.example.com';

async function listen(app, options = {}) {
  const server = createConsoleGateway(app, { secret, baseUrl: origin, statusPasswordHash: createStatusPasswordHash('gateway-password'), ...options }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise(resolve => server.close(resolve)) };
}
async function login(base, password = 'gateway-password') {
  const response = await fetch(base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

test('网关构造要求合格的 Gateway_Secret 与公网地址，错误不回显密钥', () => {
  assert.throws(() => createConsoleGateway(express(), {}), /网关密钥无效/);
  const short = 'short secret value';
  assert.throws(() => createConsoleGateway(express(), { secret: short, baseUrl: origin }), error => !error.message.includes(short));
  assert.throws(() => createConsoleGateway(express(), { secret }), /HIKCLIP_PUBLIC_BASE_URL/);
  assert.throws(() => createConsoleGateway(express(), { secret, baseUrl: 'http://hik.example.com' }));
});

test('状态看板短密码登录、会话鉴权与改密失效', async () => {
  const firstHash = createStatusPasswordHash('camera-8842');
  assert.equal(readStatusPasswordHash({ HIKCLIP_STATUS_PASSWORD_HASH: firstHash }), firstHash);
  const app = express();
  app.get('/api/devices', (req, res) => res.json({ password: 'private' }));
  const options = statusPasswordHash => ({ baseUrl: `${origin}/zl-camera`, statusPasswordHash, getStatus: () => ({ tasks: [{ taskId: 'task-1' }] }) });
  const first = await listen(app, options(firstHash));
  let second;
  try {
    const response = await fetch(first.base + '/');
    const csp = response.headers.get('content-security-policy');
    for (const directive of [/manifest-src 'self'/, /default-src 'none'/, /script-src 'self'/, /frame-ancestors 'none'/]) assert.match(csp, directive);
    const dashboard = await response.text();
    assert.match(dashboard, /name="mobile-web-app-capable" content="yes"/);
    assert.match(dashboard, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.match(dashboard, /href="\/zl-camera\/console\.css"/);
    assert.match(dashboard, /src="\/zl-camera\/console\.js"/);
    const unauthenticated = await fetch(first.base + '/api/status/overview');
    assert.equal(unauthenticated.status, 401);
    assert.equal((await unauthenticated.json()).code, 'SESSION_REQUIRED');
    const wrong = await fetch(first.base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong-pass' }) });
    assert.equal(wrong.status, 401);
    assert.deepEqual(Object.keys(await wrong.json()).sort(), ['code', 'error', 'success']);
    const cookie = await login(first.base, 'camera-8842');
    assert.deepEqual((await (await fetch(first.base + '/api/status/overview', { headers: { Cookie: cookie } })).json()).tasks, [{ taskId: 'task-1' }]);
    assert.equal((await fetch(first.base + '/api/devices', { headers: { Cookie: cookie } })).status, 404);

    second = await listen(app, options(createStatusPasswordHash('camera-9926')));
    assert.equal((await fetch(second.base + '/api/status/overview', { headers: { Cookie: cookie } })).status, 401);
  } finally { await Promise.all([first, second].filter(Boolean).map(server => server.close())); }
});

test('登录限速：连续 5 次失败后返回 429 RATE_LIMITED 与 Retry-After', async () => {
  const server = await listen(express());
  try {
    let last;
    for (let index = 0; index < 5; index++) {
      last = await fetch(server.base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong-password' }) });
    }
    assert.equal(last.status, 429);
    assert.equal((await last.json()).code, 'RATE_LIMITED');
    const locked = await fetch(server.base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'gateway-password' }) });
    assert.equal(locked.status, 429);
    assert.match(locked.headers.get('retry-after'), /^\d+$/);
  } finally { await server.close(); }
});

test('MCP、OAuth、签名下载与旧接口在网关一律 404 空响应体，且不带跨域头', async () => {
  const app = express();
  app.use((req, res) => res.json({ leaked: true }));
  const server = await listen(app);
  try {
    const cookie = await login(server.base);
    const headers = { Cookie: cookie, Authorization: `Bearer ${secret}`, Origin: origin };
    for (const [method, route] of [['GET', '/mcp'], ['POST', '/mcp'], ['GET', '/.well-known/oauth-protected-resource'], ['GET', '/.well-known/oauth-authorization-server'],
      ['POST', '/oauth/token'], ['GET', '/oauth/authorize'], ['GET', '/media-jobs/11111111-1111-4111-8111-111111111111'], ['GET', '/artifacts/images/x.png'],
      ['GET', '/downloads/x.mp4?expires=9999999999&signature=' + 'a'.repeat(64)], ['GET', '/api/devices'], ['GET', '/api/runtime-health'],
      ['OPTIONS', '/console/api/bootstrap'], ['HEAD', '/console/api/bootstrap'], ['POST', '/console/api/bootstrap'], ['GET', '/app.js']]) {
      const response = await fetch(server.base + route, { method, headers });
      assert.equal(response.status, 404, `${method} ${route}`);
      assert.equal(await response.text(), '', `${method} ${route}`);
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
  } finally { await server.close(); }
});

test('网关直接托管 PWA 静态白名单与字体，不依赖 coreApp 的静态目录', async () => {
  const app = express();
  app.use((req, res) => res.status(500).end());
  const server = await listen(app);
  try {
    for (const file of ['console.js', 'console.css', 'site-v2.webmanifest', 'console-icon-v2-192.png', 'apple-touch-icon-v2.png', 'fonts/jetbrains-mono.woff2']) {
      const response = await fetch(`${server.base}/${file}`);
      assert.equal(response.status, 200, file);
      assert.equal(Buffer.from(await response.arrayBuffer()).equals(fs.readFileSync(new URL(`../public/${file}`, import.meta.url))), true, file);
    }
    assert.equal((await fetch(server.base + '/fonts/OFL.txt')).status, 404);
    assert.equal((await fetch(server.base + '/console.js', { method: 'POST', headers: { Origin: origin } })).status, 404);
  } finally { await server.close(); }
});

test('来源、会话与 CSRF 失败使用稳定错误码；配置路由携带所有者信息', async () => {
  const app = express();
  app.get('/console/api/config', (req, res) => res.json({ owner: req[CONSOLE_CONFIG_OWNER] }));
  app.put('/console/api/settings', (req, res) => res.json({ ok: true, owner: Boolean(req[CONSOLE_CONFIG_OWNER]) }));
  app.post('/console/api/export', (req, res) => res.json({ ok: true, owner: req[CONSOLE_CONFIG_OWNER] ?? null }));
  const server = await listen(app);
  try {
    const anonymous = await fetch(server.base + '/console/api/config');
    assert.deepEqual([anonymous.status, (await anonymous.json()).code], [401, 'SESSION_REQUIRED']);
    const cookie = await login(server.base);
    const { owner } = await (await fetch(server.base + '/console/api/config', { headers: { Cookie: cookie } })).json();
    assert.match(owner.csrfToken, /^[a-f0-9]{64}$/);
    assert.match(owner.sessionId, /^[a-f0-9]{64}$/);
    assert.equal(owner.sessionVersion, 3);
    for (const Origin of [undefined, 'null', 'https://evil.example', 'http://hik.example.com', 'https://hik.example.com:8443']) {
      const response = await fetch(server.base + '/console/api/settings', { method: 'PUT', headers: { Cookie: cookie, ...(Origin ? { Origin } : {}), 'x-csrf-token': owner.csrfToken } });
      assert.deepEqual([response.status, (await response.json()).code], [403, 'ORIGIN_MISMATCH'], String(Origin));
    }
    const noCsrf = await fetch(server.base + '/console/api/settings', { method: 'PUT', headers: { Cookie: cookie, Origin: origin } });
    assert.deepEqual([noCsrf.status, (await noCsrf.json()).code], [403, 'CSRF_FAILED']);
    assert.equal((await fetch(server.base + '/console/api/settings', { method: 'PUT', headers: { Cookie: cookie, Origin: origin, 'x-csrf-token': owner.csrfToken } })).status, 200);
    // Non-config mutations still require same-origin but not CSRF, and get no owner.
    const exported = await (await fetch(server.base + '/console/api/export', { method: 'POST', headers: { Cookie: cookie, Origin: origin } })).json();
    assert.deepEqual(exported, { ok: true, owner: null });
  } finally { await server.close(); }
});

test('会话签名由 Gateway_Secret 派生：换密钥后旧会话失效', async () => {
  const passwordHash = createStatusPasswordHash('gateway-password');
  const app = express(); app.get('/console/api/bootstrap', (req, res) => res.json({ ok: true }));
  const first = await listen(app, { statusPasswordHash: passwordHash });
  const second = await listen(app, { statusPasswordHash: passwordHash, secret: secret + '-rotated' });
  try {
    const cookie = await login(first.base);
    const [expires, nonce, signature] = cookie.split('=')[1].split('.');
    assert.equal(signature, createHmac('sha256', createHash('sha256').update(`${secret}\n${passwordHash}`).digest())
      .update(`status-v3\n${expires}\n${nonce}\n${30 * 24 * 60 * 60}\n`).digest('hex'));
    assert.equal((await fetch(first.base + '/console/api/bootstrap', { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(second.base + '/console/api/bootstrap', { headers: { Cookie: cookie } })).status, 401);
  } finally { await Promise.all([first.close(), second.close()]); }
});

test('同域根站点和路径部署的会话名称、路径、签名与退出互相隔离', async () => {
  const prefixes = ['', '/zl-camera', '/h1km3sh', '/nested/camera'];
  // Deliberately share credentials to prove isolation does not depend on different passwords.
  const passwordHash = createStatusPasswordHash('shared-password');
  const proxy = express();
  for (const prefix of [...prefixes].reverse()) {
    proxy.use(prefix || '/', createConsoleGateway(express(), {
      secret, baseUrl: `${origin}${prefix}/`, statusPasswordHash: passwordHash,
      getStatus: () => ({ deployment: prefix || '/' }),
    }));
  }
  const server = proxy.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookies = [];
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  try {
    for (const prefix of prefixes) {
      const login = await fetch(base + prefix + '/status/login', { method: 'POST', headers, body: JSON.stringify({ password: 'shared-password' }) });
      assert.equal(login.status, 200);
      const parts = login.headers.get('set-cookie').split('; ');
      for (const part of [`Path=${prefix || '/'}`, 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(parts.includes(part));
      cookies.push(parts[0]);
    }
    assert.match(cookies[0], /^hikclip_status=/);
    assert.equal(new Set(cookies.map(cookie => cookie.split('=')[0])).size, prefixes.length);
    for (const [index, prefix] of prefixes.entries()) {
      const endpoint = base + prefix + '/api/status/overview';
      for (const Cookie of [cookies.join('; '), [...cookies].reverse().join('; ')]) {
        const response = await fetch(endpoint, { headers: { Cookie } });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).deployment, prefix || '/');
      }
      for (const [otherIndex, otherCookie] of cookies.entries()) {
        if (otherIndex === index) continue;
        assert.equal((await fetch(endpoint, { headers: { Cookie: otherCookie } })).status, 401);
        const renamedCookie = cookies[index].split('=')[0] + '=' + otherCookie.split('=')[1];
        assert.equal((await fetch(endpoint, { headers: { Cookie: renamedCookie } })).status, 401);
      }
      const logout = await fetch(base + prefix + '/status/logout', { method: 'POST', headers: { ...headers, Cookie: cookies.join('; ') } });
      assert.equal(logout.status, 204);
      assert.equal(logout.headers.get('set-cookie'), `${cookies[index].split('=')[0]}=; Path=${prefix || '/'}; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
      // v3 nonces stay revoked even when a stale browser sends their cookies.
      const remaining = cookies.filter((_, cookieIndex) => cookieIndex !== index).join('; ');
      assert.equal((await fetch(endpoint, { headers: { Cookie: remaining } })).status, 401);
      assert.equal((await fetch(endpoint, { headers: { Cookie: cookies[index] } })).status, 401);
      for (const [otherIndex, otherPrefix] of prefixes.entries()) {
        if (otherIndex === index) continue;
        assert.equal((await fetch(base + otherPrefix + '/api/status/overview', { headers: { Cookie: remaining } })).status, otherIndex < index ? 401 : 200);
      }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('MediaMTX WHEP signaling requires a console session, exact routes and same-origin mutations', async () => {
  const root = '/console/api/playback/d2/live', session = '11111111-1111-4111-8111-111111111111';
  const app = express(); app.get(`${root}/options`, (req, res) => res.status(204).end());
  app.post(`${root}/whep`, (req, res) => res.status(201).end());
  app.patch(`${root}/sessions/${session}`, (req, res) => res.status(204).end());
  app.delete(`${root}/sessions/${session}`, (req, res) => res.status(204).end());
  const server = await listen(app);
  try {
    const cases = [['GET', `${root}/options`, 204], ['POST', `${root}/whep`, 201], ['PATCH', `${root}/sessions/${session}`, 204], ['DELETE', `${root}/sessions/${session}`, 204]];
    for (const [method, path] of cases) assert.equal((await fetch(server.base + path, { method, headers: { Origin: origin } })).status, 401);
    const Cookie = await login(server.base);
    for (const [method, path, status] of cases) {
      assert.equal((await fetch(server.base + path, { method, headers: { Cookie, Origin: origin } })).status, status);
      if (method !== 'GET') assert.equal((await fetch(server.base + path, { method, headers: { Cookie, Origin: 'https://other.example' } })).status, 403);
    }
    assert.equal((await fetch(server.base + root + '/sessions/bad', { method: 'DELETE', headers: { Cookie, Origin: origin } })).status, 404);
    assert.equal((await fetch(server.base + root + '/whep', { method: 'GET', headers: { Cookie } })).status, 404);
  } finally { await server.close(); }
});

test('DVR live GET requires the same console session and exact recorder route as replay', async () => {
  const id = '11111111-1111-4111-8111-111111111111', route = `/console/api/dvrs/${id}/live`;
  const app = express(); app.get(route, (req, res) => res.json({ ok: true, channel: req.query.channel }));
  const server = await listen(app);
  try {
    assert.equal((await fetch(server.base + route + '?channel=301')).status, 401);
    assert.equal((await fetch(server.base + route, { headers: { Authorization: `Bearer ${secret}` } })).status, 401);
    const Cookie = await login(server.base);
    assert.equal((await fetch(server.base + route + '?channel=301&format=compat', { headers: { Cookie } })).status, 200);
    assert.equal((await fetch(server.base + route, { method: 'POST', headers: { Cookie, Origin: origin } })).status, 404);
    assert.equal((await fetch(server.base + '/console/api/dvrs/not-a-recorder/live', { headers: { Cookie } })).status, 404);
  } finally { await server.close(); }
});
