// Real server.js + fake MediaMTX upstream; every Console_API call goes through the console gateway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { runMedia } from '../lib/media-archive.js';
import { ffmpegPath, ffprobePath } from '../lib/ffmpeg-paths.js';
import { createStatusSetupCode } from '../lib/status-password-store.js';
import { createStatusPasswordHash } from '../lib/gateway-security.js';
import { acquireExportLease } from '../lib/export-recovery.js';

const repository = path.resolve(import.meta.dirname, '..');
const day = '2026-09-24';
const publicOrigin = 'https://automatic-camera.example.test';
const password = 'automatic-channel-pass'; // Test-only fixture.
const passwordHash = createStatusPasswordHash(password, Buffer.alloc(16, 4));

async function listen(server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

async function freePort() {
  const server = net.createServer(), port = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function closeServer(server) {
  const closed = new Promise(resolve => server.close(resolve));
  server.closeAllConnections?.();
  await closed;
}

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'automatic-channel-runtime-'));
  let child, logs = '';
  const requests = [];
  const heldDiscovery = [];
  const media = { paths: [], recordings: [], offline: false, video: Buffer.alloc(0), holdDiscovery: false,
    releaseDiscovery() { this.holdDiscovery = false; for (const release of heldDiscovery.splice(0)) release(); } };
  const upstream = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push(url);
    if (url.pathname.startsWith('/v3/')) {
      if (media.offline) { res.writeHead(503); res.end('unavailable'); return; }
      const names = url.pathname === '/v3/paths/list' ? media.paths : url.pathname === '/v3/recordings/list' ? media.recordings : null;
      if (names) {
        const send = () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ pageCount: names.length ? 1 : 0, itemCount: names.length, items: names.map(name => ({ name })) }));
        };
        if (media.holdDiscovery) heldDiscovery.push(send); else send();
        return;
      }
    }
    if (url.pathname === '/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ start: `${day}T20:00:00+08:00`, duration: 8 }]));
      return;
    }
    if (url.pathname === '/get') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': media.video.length });
      res.end(media.video); return;
    }
    res.writeHead(404); res.end();
  });
  const mediaPort = await listen(upstream), appPort = await freePort(), publicPort = await freePort();
  const local = `http://127.0.0.1:${appPort}`, gateway = `http://127.0.0.1:${publicPort}`, playbackUrl = `http://127.0.0.1:${mediaPort}`;
  const data = path.join(root, 'data'), archive = path.join(root, 'archive');
  const env = {
    ...process.env, TZ: 'Asia/Shanghai', PORT: String(appPort), NODE_TEST: '1',
    HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0', HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0',
    HIKVISION_DATA_DIR: data, HIKVISION_DOWNLOADS_DIR: path.join(root, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(root, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(root, 'artifacts'), HIKVISION_ARCHIVE_DIR: archive,
    HIKVISION_MEDIAMTX_API_URL: playbackUrl, HIKVISION_MEDIAMTX_PLAYBACK_URL: playbackUrl,
    HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '',
    HIKCLIP_PUBLIC_BASE_URL: publicOrigin, HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1',
    HIKCLIP_STATUS_PASSWORD_HASH: passwordHash, HIKCLIP_LOGIN_PASSWORD: '', HIKVISION_BILIUP_ENABLED: '0',
  };
  // The archive's default font is Alpine-specific; use an available system font on other hosts.
  const font = [process.env.HIKVISION_FONT_FILE, '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf', 'C:/Windows/Fonts/arial.ttf'].find(value => value && fs.existsSync(value));
  if (font) env.HIKVISION_FONT_FILE = font;

  const owner = { headers: {} };
  async function request(url, body, { origin = gateway, method = body === undefined ? 'GET' : 'POST', headers = owner.headers } = {}) {
    const response = await fetch(origin + url, { method, signal: AbortSignal.timeout(10_000), headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers,
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  }
  const health = async () => (await request('/api/runtime-health', undefined, { origin: local, headers: {} })).body;
  /** Log in through the gateway; CSRF comes from settings, which does not wait for discovery. */
  async function login(loginPassword = password) {
    const result = await request('/status/login', { password: loginPassword }, { headers: { Origin: publicOrigin } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    owner.headers = { Origin: publicOrigin, Cookie: result.headers.get('set-cookie').split(';')[0] };
    const settings = await request('/console/api/settings');
    assert.equal(settings.status, 200, JSON.stringify(settings.body));
    owner.headers['X-CSRF-Token'] = settings.body.csrfToken;
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.kill('SIGTERM');
    try { await exited; } finally { clearTimeout(force); }
  }
  async function start(extraEnv = {}, { waitForRecovery = true } = {}) {
    assert.ok(!child || child.exitCode !== null || child.signalCode !== null, 'stop the prior isolated server before restarting');
    logs = '';
    child = spawn(process.execPath, ['server.js'], { cwd: repository, windowsHide: true, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { logs = (logs + chunk).slice(-8000); });
    child.stderr.on('data', chunk => { logs = (logs + chunk).slice(-8000); });
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      assert.equal(child.exitCode, null, `server exited during startup: ${logs}`);
      try {
        const identity = await health();
        if ((!waitForRecovery || identity.recoveryReady === true) && (await fetch(gateway + '/')).ok) return;
      } catch { /* Wait for both listeners. */ }
      await delay(50);
    }
    assert.fail(`isolated server did not start: ${logs}`);
  }
  async function task(taskId) {
    return (await request('/console/api/tasks')).body.tasks?.find(item => item.taskId === taskId);
  }
  async function completed(taskId) {
    const deadline = Date.now() + 20_000;
    let current;
    while (Date.now() < deadline) {
      current = await task(taskId);
      if (['completed', 'error', 'cancelled'].includes(current?.status)) return current;
      await delay(50);
    }
    assert.fail(`task ${taskId} did not settle: ${JSON.stringify(current)}\n${logs}`);
  }
  t.after(async () => { await stop(); await closeServer(upstream); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, data, archive, local, gateway, playbackUrl, env, requests, media, owner, start, stop, request, health, login, task, completed };
}

async function synthesize(f, camera = 'local-court', repeatHeaders = false) {
  const directory = path.join(f.archive, camera);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${day}_20-00-00-000000.mp4`);
  await runMedia(ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10', '-t', '8',
    '-c:v', 'libx264', ...(repeatHeaders ? ['-x264-params', 'repeat-headers=1'] : []), '-threads', '1', '-g', '10', '-bf', '0', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
  f.media.video = fs.readFileSync(file);
  return file;
}

async function assertPlayable(f, camera, archivePath = camera) {
  const segments = await f.request(`/console/api/playback/${camera}/segments?date=${day}`);
  assert.equal(segments.status, 200, JSON.stringify(segments.body));
  assert.equal(segments.body.segments.length, 1);
  const query = new URLSearchParams({ start: `${day}T20:00:01+08:00`, duration: '3', format: 'mp4' });
  const response = await fetch(`${f.gateway}/console/api/playback/${camera}/stream?${query}`, { headers: { Cookie: f.owner.headers.Cookie }, signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /video\/mp4/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.media.video);
  const lastGet = f.requests.filter(url => url.pathname === '/get').at(-1);
  assert.equal(lastGet.searchParams.get('path'), archivePath);
  assert.equal(lastGet.searchParams.get('format'), 'mp4');
  assert.equal(f.requests.filter(url => url.pathname === '/list').at(-1).searchParams.get('path'), archivePath);
}

const clipBody = (camera, start, end) => ({ source: 'mediamtx', camera, start: `${day} ${start}`, end: `${day} ${end}` });

test('console copy publishes repaired AVC and fails closed without in-band parameters', { timeout: 45_000 }, async t => {
  const f = await fixture(t);
  async function stale(repeatHeaders) {
    const file = await synthesize(f, 'local-court', repeatHeaders);
    const bytes = fs.readFileSync(file);
    const box = bytes.indexOf('avcC');
    assert.ok(box > 0);
    bytes[box + 16] = 14;
    fs.writeFileSync(file, bytes);
  }
  await stale(true);
  await f.start();
  await f.login();
  async function submit(matchup) {
    const result = await f.request('/console/api/export', { ...clipBody('local-court', '20:00:01', '20:00:05'), matchup });
    assert.equal(result.status, 202, JSON.stringify(result.body));
    assert.notEqual(result.body.reused, true);
    return f.completed(result.body.taskId);
  }
  const repaired = await submit();
  assert.equal(repaired.status, 'completed', JSON.stringify(repaired));
  const output = path.join(f.root, 'downloads', repaired.filename);
  const { stdout, stderr } = await runMedia(ffprobePath, ['-v', 'error', '-count_frames',
    '-show_entries', 'stream=nb_read_frames', '-of', 'json', output]);
  assert.equal(stderr, '');
  assert.equal(Number(JSON.parse(stdout).streams[0].nb_read_frames), 40);
  const retry = await submit('retry');
  assert.equal(retry.status, 'completed');
  assert.notEqual(retry.filename, repaired.filename);
  assert.notEqual(fs.statSync(path.join(f.root, 'downloads', retry.filename)).ino, fs.statSync(output).ino);
  await stale(false);
  assert.equal((await submit('unrecoverable')).status, 'error');
  assert.ok(fs.existsSync(output));
});

test('automatic local channel needs no mapping or DVR: playback, console export, gaps, and restart recovery', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  await synthesize(f);
  await f.start();
  await f.login();
  const camerasFile = path.join(f.data, 'cameras.json'), devicesFile = path.join(f.data, 'devices.json');
  assert.equal(fs.existsSync(camerasFile), false);
  assert.equal(fs.existsSync(devicesFile), false);
  const bootstrap = await f.request('/console/api/bootstrap');
  assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.body));
  assert.deepEqual(bootstrap.body.dvrs, []);
  const catalog = bootstrap.body.cameras.map(({ id, name }) => ({ id, name }));
  assert.deepEqual(catalog, [{ id: 'local-court', name: 'local-court' }]);
  assert.equal(bootstrap.body.cameras[0].dvrId, '');
  await assertPlayable(f, 'local-court');

  const result = await f.request('/console/api/export', clipBody('local-court', '20:00:01', '20:00:05'));
  assert.equal(result.status, 202, JSON.stringify(result.body));
  const original = await f.completed(result.body.taskId);
  assert.equal(original.status, 'completed', JSON.stringify(original));
  assert.equal(original.source, 'mediamtx');
  assert.equal(original.camera, 'local-court');
  const output = path.join(f.root, 'downloads', original.filename);
  const probe = await runMedia(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', output]);
  const metadata = JSON.parse(probe.stdout);
  assert.ok(metadata.streams[0].width >= 320);
  assert.ok(Number(metadata.format.duration) >= 3.8 && Number(metadata.format.duration) <= 4.3);
  assert.equal(fs.existsSync(camerasFile), false, 'discovery and exports must not persist optional mappings');
  assert.equal(fs.existsSync(devicesFile), false, 'local work must not synthesize a DVR');
  const snapshot = JSON.parse(fs.readFileSync(path.join(f.data, 'export-queue', `${original.taskId}.json`), 'utf8'));
  assert.equal(snapshot.request.forceArchive, true);
  assert.deepEqual(snapshot.request.camera, { id: 'local-court', name: 'local-court', archivePath: 'local-court' });
  assert.equal(snapshot.request.deviceId, undefined);
  assert.equal(snapshot.request.endpoint, undefined);
  assert.equal(snapshot.request.plan.source, 'mediamtx');
  assert.match(snapshot.request.sourceIdentity, /^[a-f0-9]{64}$/);

  // A configured DVR must never become an implicit fallback for an unbound path.
  let dvrConnections = 0;
  const trap = net.createServer(socket => { dvrConnections++; socket.destroy(); });
  const dvrPort = await listen(trap);
  t.after(() => closeServer(trap));
  const config = await f.request('/console/api/config');
  const device = await f.request('/console/api/dvrs', { revision: config.body.revision, name: 'unused DVR', ip: '127.0.0.1', httpPort: dvrPort, rtspPort: dvrPort,
    username: 'fixture', password: 'fixture-only', forceSave: true });
  assert.equal(device.status, 200, JSON.stringify(device.body));
  const gap = await f.request('/console/api/export', clipBody('local-court', '20:00:06', '20:00:10'));
  assert.equal(gap.status, 409, JSON.stringify(gap.body));
  assert.equal(gap.body.code, 'MEDIAMTX_GAPS');
  assert.equal(dvrConnections, 0, 'local-only gaps must not contact the configured DVR');

  // Seed one unfinished admission from a real request snapshot while the isolated process is stopped.
  await f.stop();
  const taskId = crypto.randomUUID(), filename = 'recovered automatic channel.mp4';
  const request = { ...snapshot.request, filename };
  const record = { version: 1, order: 100, publications: [], request, task: {
    taskId, cameraJob: true, kind: 'clip', queuedAt: Date.now(), status: 'queued', camera: 'local-court',
    sourceIdentity: request.sourceIdentity, start: original.start, end: original.end, filename,
  } };
  fs.writeFileSync(path.join(f.data, 'export-queue', `${taskId}.json`), JSON.stringify(record));
  f.media.offline = true;
  await f.start();
  await f.login();
  const recovered = await f.completed(taskId);
  assert.equal(recovered.status, 'completed', JSON.stringify(recovered));
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.source, 'mediamtx');
  assert.equal(recovered.filename, filename);
  assert.ok(fs.statSync(path.join(f.root, 'downloads', filename)).size > 1000);
  assert.equal(dvrConnections, 0);
  assert.equal(fs.existsSync(camerasFile), false);
  assert.deepEqual((await f.request('/console/api/bootstrap')).body.cameras.map(({ id, name }) => ({ id, name })), catalog);
});

test('HTTP discovery refreshes API paths/recordings, retains outage catalog, and only explicit alias save writes mappings', { timeout: 45_000 }, async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.archive, 'local-path'), { recursive: true });
  fs.mkdirSync(path.join(f.archive, 'invalid folder'));
  f.media.paths = ['live-path'];
  f.media.recordings = ['recorded-path', 'api-only-recording', 'live-path', '../invalid'];
  await synthesize(f, 'recorded-path');
  const setup = createStatusSetupCode(path.join(f.data, 'public-console-auth.json'));
  await f.start({ HIKCLIP_STATUS_PASSWORD_HASH: '' });
  const configured = await f.request('/console/api/setup', { code: setup.code, password: 'runtime-camera-password' }, { headers: { Origin: publicOrigin } });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  await f.login('runtime-camera-password');
  const catalog = async () => (await f.request('/console/api/bootstrap')).body.cameras.map(({ id, name }) => ({ id, name }));
  const expected = ['api-only-recording', 'live-path', 'local-path', 'recorded-path'];
  assert.deepEqual((await catalog()).map(camera => camera.id), expected);
  assert.ok(f.requests.some(url => url.pathname === '/v3/paths/list'));
  assert.ok(f.requests.some(url => url.pathname === '/v3/recordings/list'));
  assert.equal(fs.existsSync(path.join(f.data, 'cameras.json')), false);

  // Each catalog entry point must refresh newly available paths itself.
  f.media.paths.push('settings-only');
  let config = await f.request('/console/api/config');
  assert.equal(config.status, 200, JSON.stringify(config.body));
  assert.deepEqual(config.body.cameras, []);
  assert.deepEqual(config.body.dvrs, []);
  assert.ok(config.body.channels.some(camera => camera.id === 'settings-only'));
  f.media.recordings.push('bootstrap-only');
  const before = await catalog();
  assert.ok(before.some(camera => camera.id === 'bootstrap-only'));
  f.media.offline = true;
  assert.deepEqual(await catalog(), before);
  config = await f.request('/console/api/config');
  assert.deepEqual(config.body.channels.map(({ id, name }) => ({ id, name })), before);
  assert.equal(fs.existsSync(path.join(f.data, 'cameras.json')), false);
  await assertPlayable(f, 'api-only-recording');
  await assertPlayable(f, 'recorded-path');

  const clip = await f.request('/console/api/export', clipBody('recorded-path', '20:00:01', '20:00:04'));
  assert.equal(clip.status, 202, JSON.stringify(clip.body));
  const beforeRename = await f.completed(clip.body.taskId);
  assert.equal(beforeRename.status, 'completed', JSON.stringify(beforeRename));
  assert.equal(fs.existsSync(path.join(f.data, 'cameras.json')), false);

  const saved = await f.request('/console/api/cameras', { revision: config.body.revision, cameras: [
    { id: 'recorded-path', name: 'Recorded court', archivePath: 'recorded-path' },
  ] }, { method: 'PUT' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.data, 'cameras.json'), 'utf8')), { cameras: [
    { id: 'recorded-path', name: 'Recorded court', archivePath: 'recorded-path' },
  ] });
  const after = await catalog();
  assert.equal(after.length, before.length);
  assert.deepEqual(after.find(camera => camera.id === 'recorded-path'), { id: 'recorded-path', name: 'Recorded court' });
  assert.deepEqual(after.filter(camera => camera.id !== 'recorded-path').sort((a, b) => a.id.localeCompare(b.id)),
    before.filter(camera => camera.id !== 'recorded-path').sort((a, b) => a.id.localeCompare(b.id)));
  await assertPlayable(f, 'recorded-path');
  const reused = await f.request('/console/api/export', clipBody('recorded-path', '20:00:01', '20:00:04'));
  assert.equal(reused.status, 202, JSON.stringify(reused.body));
  assert.equal(reused.body.reused, true, 'renaming an optional alias must preserve existing source cache identity');
  const afterRename = await f.completed(reused.body.taskId);
  assert.equal(afterRename.filename, beforeRename.filename);
  assert.equal(fs.existsSync(path.join(f.data, 'devices.json')), false);
});

async function recoveryReady(f) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await f.health()).recoveryReady) return;
    await delay(50);
  }
  assert.fail('recovery gate did not become ready');
}

test('slow discovery startup blocks export and source writes until recovery owns its lease', { timeout: 20_000 }, async t => {
  const f = await fixture(t);
  f.media.holdDiscovery = true;
  await f.start({}, { waitForRecovery: false });
  assert.equal((await f.health()).recoveryReady, false);
  await f.login();
  const exported = await f.request('/console/api/export', {});
  assert.equal(exported.status, 503, JSON.stringify(exported.body));
  assert.match(exported.body.error, /初始化/);
  for (const [route, method, body] of [['/console/api/cameras', 'PUT', { cameras: [] }], ['/console/api/mediamtx', 'PUT', { playbackUrl: f.playbackUrl }],
    ['/console/api/dvrs', 'POST', {}], ['/console/api/dvrs/11111111-1111-4111-8111-111111111111', 'PATCH', {}],
    ['/console/api/dvrs/11111111-1111-4111-8111-111111111111', 'DELETE', {}], ['/console/api/settings', 'PUT', {}]]) {
    const response = await f.request(route, { revision: 'not-yet-ready', ...body }, { method });
    assert.equal(response.status, 503, `${method} ${route}: ${JSON.stringify(response.body)}`);
  }
  assert.equal((await f.health()).recoveryReady, false);
  assert.equal(fs.existsSync(path.join(f.data, 'devices.json')), false);
  assert.equal(fs.existsSync(path.join(f.data, 'cameras.json')), false);
  assert.equal(fs.existsSync(path.join(f.data, 'console-sources.json')), false);
  assert.equal(fs.existsSync(path.join(f.data, 'export-queue', '.export.lock')), false, 'lease not yet acquired during held discovery');
  f.media.releaseDiscovery(); await recoveryReady(f);
  const config = await f.request('/console/api/config');
  const created = await f.request('/console/api/dvrs', { revision: config.body.revision, name: 'after recovery', ip: '192.0.2.100', username: 'fixture', password: 'fixture-only', forceSave: true });
  assert.equal(created.status, 200, JSON.stringify(created.body));
});

test('lease contention keeps startup writes blocked until the actual owner releases it', { timeout: 20_000 }, async t => {
  const f = await fixture(t);
  let release = acquireExportLease(path.join(f.data, 'export-queue'));
  t.after(() => release?.());
  await f.start({}, { waitForRecovery: false });
  await f.login();
  const deadline = Date.now() + 5000;
  let status;
  while (Date.now() < deadline) {
    status = await f.request('/console/api/tasks');
    if (status.body.tasks?.some(task => task.status === 'error' && /持有导出队列/.test(task.message))) break;
    await delay(25);
  }
  assert.ok(status.body.tasks.some(task => task.status === 'error' && /持有导出队列/.test(task.message)), JSON.stringify(status.body));
  assert.equal((await f.health()).recoveryReady, false);
  for (const [route, method] of [['/console/api/export', 'POST'], ['/console/api/dvrs', 'POST']]) {
    const response = await f.request(route, { revision: 'not-yet-ready' }, { method });
    assert.equal(response.status, 503, route);
  }
  const exported = await f.request('/console/api/export', {});
  assert.match(exported.body.error, /持有导出队列/);
  assert.equal(fs.existsSync(path.join(f.data, 'devices.json')), false);
  // Only task records count; non-Linux hosts keep the lease itself in `.owner.json`.
  assert.equal(fs.readdirSync(path.join(f.data, 'export-queue')).some(name => /^[a-f0-9-]{36}\.json$/.test(name)), false);
  release(); release = null;
  await recoveryReady(f);
  assert.equal((await f.health()).recoveryReady, true);
});
