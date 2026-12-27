import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

async function freePort() {
  const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const { port } = listener.address(); await new Promise(resolve => listener.close(resolve));
  return port;
}

test('disabled Biliup blocks console upload and leaves an existing draft untouched even with a ready worker', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'biliup-disabled-'));
  const downloads = path.join(root, 'downloads'), jobs = path.join(downloads, 'biliup_work', 'jobs');
  fs.mkdirSync(jobs, { recursive: true });
  fs.writeFileSync(path.join(downloads, 'fixture.mp4'), 'synthetic-video');
  fs.writeFileSync(path.join(downloads, 'biliup_work', 'worker-status.json'), JSON.stringify({
    checkedAt: Date.now() / 1000, binaryAvailable: true, credentialsPresent: true, coverAvailable: true,
  }));
  const id = '11111111-1111-4111-8111-111111111111', draft = { id, status: 'draft' };
  const jobFile = path.join(jobs, `${id}.json`);
  fs.writeFileSync(jobFile, JSON.stringify(draft));
  const port = await freePort(), publicPort = await freePort();
  const origin = 'https://biliup-disabled.example.test', password = 'biliup-disabled-pass'; // Test-only fixture.
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), stdio: 'ignore', env: {
    ...process.env, PORT: String(port), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0', HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0',
    HIKVISION_DATA_DIR: path.join(root, 'data'), HIKVISION_DOWNLOADS_DIR: downloads,
    HIKVISION_RUNTIME_FILE: path.join(root, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(root, 'artifacts'), HIKVISION_ARCHIVE_DIR: path.join(root, 'archive'),
    HIKVISION_MEDIAMTX_API_URL: '', HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    HIKCLIP_STATUS_PASSWORD_HASH: createStatusPasswordHash(password, Buffer.alloc(16, 6)), HIKCLIP_LOGIN_PASSWORD: '', HIKCLIP_BASE_URL: '',
    HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: origin, HIKCLIP_PUBLIC_PORT: String(publicPort),
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '', HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKVISION_BILIUP_ENABLED: '0',
  } });
  t.after(async () => {
    if (child.exitCode === null) { const stopped = once(child, 'exit'); child.kill(); await stopped; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const gateway = `http://127.0.0.1:${publicPort}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { ready = (await (await fetch(`http://127.0.0.1:${port}/api/runtime-health`)).json()).recoveryReady === true && (await fetch(gateway + '/')).ok; } catch {}
    if (ready) break; await delay(100);
  }
  assert.ok(ready);
  const login = await fetch(gateway + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const outputId = Buffer.from('fixture.mp4').toString('base64url');
  const response = await fetch(`${gateway}/console/api/outputs/${outputId}/upload/bilibili`, { method: 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.code, 'BAD_REQUEST');
  assert.match(body.error, /worker.*尚未就绪/);
  assert.deepEqual(JSON.parse(fs.readFileSync(jobFile, 'utf8')), draft);
  assert.deepEqual(fs.readdirSync(jobs), [`${id}.json`]);
});
