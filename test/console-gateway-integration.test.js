// Gateway integration against a real `server.js` process with a temporary data directory.
// Covers Requirements 4.4, 4.5, 4.6, 5.1, 8.3, 8.4; pure gateway routing cases live in console-gateway.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStatusPasswordHash, GATEWAY_SECRET_FILENAME, STATUS_SESSION_SECONDS } from '../lib/gateway-security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const basePath = '/h1km3sh';
const publicUrl = `https://camera.example.test${basePath}`;
const origin = 'https://camera.example.test';
const password = 'gateway-integration-pass'; // Test-only fixture.
const passwordHash = createStatusPasswordHash(password, Buffer.alloc(16, 7));
// Simulates a deployment upgraded from the MCP era with the old token still set.
const legacyMcpToken = 'legacy-mcp-token-integration-0123456789abcdef';
const cookieName = `hikclip_status_${createHash('sha256').update(basePath).digest('hex')}`;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startServer(temp) {
  const appPort = await freePort(), publicPort = await freePort();
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env: {
    ...process.env, PORT: String(appPort), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
    HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: publicUrl,
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '',
    HIKCLIP_MCP_TOKEN: legacyMcpToken, HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_BASE_URL: '',
    HIKCLIP_STATUS_PASSWORD_HASH: passwordHash, HIKCLIP_LOGIN_PASSWORD: '',
    HIKVISION_DATA_DIR: path.join(temp, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '',
    HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const base = `http://127.0.0.1:${publicPort}`;
  const until = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`测试服务器意外退出：${logs}`);
    if (Date.now() > until) { child.kill(); throw new Error(`测试服务器启动超时：${logs}`); }
    try {
      const health = await fetch(`http://127.0.0.1:${appPort}/api/runtime-health`);
      if (health.ok && (await health.json()).recoveryReady === true && (await fetch(base + '/')).ok) break;
    } catch { /* 等待启动与恢复 */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return {
    base, logs: () => logs,
    async stop() {
      if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    },
  };
}

/** Reproduces the pre-removal createPublicGateway v3 cookie: HMAC key = sha256(`${mcpToken}\n${passwordHash}`). */
function cookieSignedWith(key) {
  const expires = String(Math.floor(Date.now() / 1000) + STATUS_SESSION_SECONDS);
  const nonce = randomBytes(16).toString('hex');
  const signature = createHmac('sha256', createHash('sha256').update(`${key}\n${passwordHash}`).digest())
    .update(`status-v3\n${expires}\n${nonce}\n${STATUS_SESSION_SECONDS}\n${basePath}`).digest('hex');
  return `${cookieName}=${expires}.${nonce}.${signature}`;
}

async function login(base) {
  const response = await fetch(base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

test('真实服务：Gateway_Secret 首次生成并在重启后复用，旧 MCP Token 会话失效且密钥不外泄', { timeout: 60_000 }, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-gateway-integration-'));
  const secretFile = path.join(temp, 'data', GATEWAY_SECRET_FILENAME);
  let server;
  try {
    assert.equal(fs.existsSync(secretFile), false);
    server = await startServer(temp);
    // 4.4: generated on first start in the data directory, 64 hex chars, owner-only on POSIX.
    const secret = fs.readFileSync(secretFile, 'utf8').trim();
    assert.match(secret, /^[a-f0-9]{64}$/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(secretFile).mode & 0o777, 0o600);

    // 4.5: a cookie signed the old way (MCP token) is rejected; the same scheme with Gateway_Secret is accepted.
    const legacy = await fetch(server.base + '/console/api/bootstrap', { headers: { Cookie: cookieSignedWith(legacyMcpToken) } });
    assert.equal(legacy.status, 401);
    assert.equal((await legacy.json()).code, 'SESSION_REQUIRED');
    assert.equal((await fetch(server.base + '/api/status/overview', { headers: { Cookie: cookieSignedWith(legacyMcpToken) } })).status, 401);
    assert.equal((await fetch(server.base + '/console/api/bootstrap', { headers: { Cookie: cookieSignedWith(secret) } })).status, 200);

    // 5.1: removed MCP surface is not reachable through the gateway.
    const cookie = await login(server.base);
    for (const [method, route] of [['GET', '/mcp'], ['POST', '/mcp'], ['POST', '/oauth/token'], ['GET', '/.well-known/oauth-authorization-server'],
      ['GET', '/media-jobs/x'], ['GET', '/artifacts/x']]) {
      const response = await fetch(server.base + route, { method, headers: { Cookie: cookie, Origin: origin, Authorization: `Bearer ${legacyMcpToken}` } });
      assert.equal(response.status, 404, `${method} ${route}`);
      assert.equal(await response.text(), '', `${method} ${route}`);
      assert.equal(response.headers.get('access-control-allow-origin'), null, `${method} ${route}`);
    }

    // 8.4: manifest and icons are served without a session and without CORS headers.
    const manifest = await fetch(server.base + '/site-v2.webmanifest');
    assert.equal(manifest.status, 200);
    assert.equal(manifest.headers.get('access-control-allow-origin'), null);
    const { icons = [], display } = JSON.parse(await manifest.text());
    assert.equal(display, 'standalone');
    assert.ok(icons.length > 0);
    for (const file of ['console-icon-v2-192.png', 'apple-touch-icon-v2.png']) {
      const response = await fetch(`${server.base}/${file}`);
      assert.equal(response.status, 200, file);
      assert.match(response.headers.get('content-type'), /^image\/png/, file);
      assert.equal(response.headers.get('access-control-allow-origin'), null, file);
    }

    // 4.6: bootstrap body must not contain the secret.
    const bootstrap = await fetch(server.base + '/console/api/bootstrap', { headers: { Cookie: cookie } });
    assert.equal(bootstrap.status, 200);
    assert.equal((await bootstrap.text()).includes(secret), false);

    // Restart with the same data directory: same secret, existing session still valid.
    await server.stop();
    const firstLogs = server.logs();
    server = await startServer(temp);
    assert.equal(fs.readFileSync(secretFile, 'utf8').trim(), secret);
    assert.equal((await fetch(server.base + '/console/api/bootstrap', { headers: { Cookie: cookie } })).status, 200);

    // 4.6: neither run's stdout/stderr ever shows the secret.
    for (const logs of [firstLogs, server.logs()]) assert.equal(logs.includes(secret), false);
    // 5.4: the leftover HIKCLIP_MCP_TOKEN gets exactly one "no longer used" notice per start, without its value.
    for (const logs of [firstLogs, server.logs()]) {
      assert.equal(logs.split('该配置已不再使用').length - 1, 1);
      assert.equal(logs.includes(legacyMcpToken), false);
    }
  } finally {
    await server?.stop();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('真实服务：经网关转发的 Console_API 响应不带 Access-Control-Allow-Origin', { timeout: 60_000 }, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-gateway-cors-'));
  let server;
  try {
    server = await startServer(temp);
    const cookie = await login(server.base);
    const bootstrap = await fetch(server.base + '/console/api/bootstrap', { headers: { Cookie: cookie, Origin: 'https://evil.example' } });
    assert.equal(bootstrap.status, 200);
    assert.equal(bootstrap.headers.get('access-control-allow-origin'), null);
  } finally {
    await server?.stop();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
