// 30001 (localApp) integration against a real `server.js` process with a temporary data directory.
// Covers Requirements 6.2, 6.3, 6.4, 6.7, 6.9: only GET /api/runtime-health remains on 30001, and the
// gateway does not forward it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const basePath = '/h1km3sh';
const origin = 'https://camera.example.test';
const password = 'local-listener-pass'; // Test-only fixture.
const passwordHash = createStatusPasswordHash(password, Buffer.alloc(16, 9));
const releaseSha = 'local-listener-release-sha';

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
    HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: origin + basePath,
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '',
    HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_BASE_URL: '',
    HIKCLIP_STATUS_PASSWORD_HASH: passwordHash, HIKCLIP_LOGIN_PASSWORD: '', HIKCLIP_RELEASE_SHA: releaseSha,
    HIKVISION_DATA_DIR: path.join(temp, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '',
    HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const local = `http://127.0.0.1:${appPort}`, gateway = `http://127.0.0.1:${publicPort}`;
  const until = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`测试服务器意外退出：${logs}`);
    if (Date.now() > until) { child.kill(); throw new Error(`测试服务器启动超时：${logs}`); }
    try {
      const health = await fetch(`${local}/api/runtime-health`);
      if (health.ok && (await health.json()).recoveryReady === true && (await fetch(gateway + '/')).ok) break;
    } catch { /* 等待启动与恢复 */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return {
    local, gateway, pid: child.pid, logs: () => logs,
    async stop() {
      if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    },
  };
}

test('真实服务：30001 只保留 runtime-health，旧接口与静态成片返回空 404，网关不转发 runtime-health', { timeout: 60_000 }, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-listener-'));
  let server;
  try {
    // A real MP4 on disk proves /downloads is no longer statically served (6.7), not merely missing.
    fs.mkdirSync(path.join(temp, 'downloads'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'downloads', 'x.mp4'), Buffer.alloc(64, 1));
    server = await startServer(temp);

    // 6.9: field set and values unchanged from the pre-split implementation.
    const health = await fetch(`${server.local}/api/runtime-health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('access-control-allow-origin'), null);
    const body = await health.json();
    assert.deepEqual(Object.keys(body).sort(), ['pid', 'preparationOnly', 'recoveryReady', 'release']);
    assert.deepEqual(body, { pid: server.pid, release: releaseSha, preparationOnly: false, recoveryReady: true });

    // 6.2, 6.3, 6.4, 6.7: legacy API, MJPEG preview, static downloads and Console_API are absent on 30001.
    for (const [method, route] of [
      ['GET', '/api/devices'], ['POST', '/api/devices'], ['POST', '/api/export'], ['GET', '/api/preview-stream'],
      ['GET', '/downloads/x.mp4'], ['GET', '/console/api/bootstrap'], ['GET', '/'], ['POST', '/api/runtime-health'],
    ]) {
      const response = await fetch(server.local + route, {
        method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined,
      });
      assert.equal(response.status, 404, `${method} ${route}`);
      assert.equal(await response.text(), '', `${method} ${route}`);
      assert.equal(response.headers.get('access-control-allow-origin'), null, `${method} ${route}`);
    }

    // The gateway must not expose runtime-health, with or without a valid session.
    const login = await fetch(server.gateway + '/status/login', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    for (const headers of [{}, { Cookie: cookie }]) {
      const response = await fetch(server.gateway + '/api/runtime-health', { headers });
      const text = await response.text();
      // Not in the gateway manifest: empty 404 before any session check.
      assert.equal(response.status, 404, `gateway runtime-health ${JSON.stringify(Object.keys(headers))}`);
      assert.equal(text, '');
    }
  } finally {
    await server?.stop();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
