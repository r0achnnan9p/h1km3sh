// 真实浏览器回归：DVR 原码流预览遇到浏览器不能解码的 HEVC 时，PWA 不发起预览请求并直接提示；
// 所有候选格式都失败时调用 stop 接口。浏览器为 Chromium 系（CDP），解码能力用
// canPlayType / MediaSource.isTypeSupported 桩模拟。不连接真实录像机：
// - fixture 用例：本地合成 fixture（127.0.0.1、仅内存），只覆盖 bootstrap.preview 与通道 codec；
// - 真实服务用例：spawn server.js（网关开启、临时数据目录），录像机换成本地假 ISAPI（HTTP XML）+ 只计数的 RTSP 端口。
// 设 PREVIEW_CODEC_SCREENSHOT_DIR 时把回放页错误态截图写到该目录。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import express from 'express';
import { createConsoleFixture } from '../scripts/console-fixture.js';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const chrome = candidates.find(file => fs.existsSync(file));
const skip = !chrome && '未找到 Chrome/Edge（可设置 CHROME_PATH）；该用例未验证';
const CASE_TIMEOUT = 120_000;
const DVR_ID = '00000000-0000-4000-8000-000000000001';
const HEVC_NOTICE = '当前浏览器无法解码该录像（H.265 / HEVC），请改用 MediaMTX 回放或直接导出成片。';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const PREVIEW_PATH = /^\/console\/api\/(?:dvrs\/[^/]+\/(?:stream|live)|dvr-preview\/|dvr-sdk-preview\/)/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 解码能力桩：decodes=false 时 hvc1 两种探测都报告不支持；true 时报告支持（但实际流仍可能解不开）。
const codecStub = decodes => `(() => {
  const hevc = type => /hvc1|hev1/i.test(String(type));
  const canPlay = HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType = function (type) { return hevc(type) ? ${decodes ? "'probably'" : "''"} : canPlay.call(this, type); };
  if (globalThis.MediaSource) { const supported = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = type => hevc(type) ? ${decodes} : supported(type); }
})();`;

function createResources() {
  const stack = [];
  return {
    add(fn) { stack.push(fn); },
    async closeAll() { const errors = []; while (stack.length) { try { await stack.pop()(); } catch (error) { errors.push(error.message); } } if (errors.length) throw new Error(errors.join('；')); },
  };
}

async function waitExit(child, ms) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  let timer;
  return Promise.race([new Promise(resolve => child.once('exit', () => resolve(true))), new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); })]).finally(() => clearTimeout(timer));
}
async function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill('SIGKILL');
  if (!(await waitExit(child, 5000))) throw new Error(`进程 ${child.pid} 未能退出`);
}

// 最小 CDP 客户端：请求带期限，事件按 method 分发，用于收集 console / 异常 / Log 报错。
async function launchBrowser(res) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-codec-'));
  res.add(() => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
  res.add(async () => { try { await cdp?.send('Browser.close', {}, 2000); } catch {} if (!(await waitExit(child, 3000))) await killTree(child); });
  let cdp;
  const portFile = path.join(profile, 'DevToolsActivePort'), deadline = Date.now() + 20_000;
  let port;
  while (!port) {
    if (child.exitCode !== null) throw new Error('浏览器启动阶段退出');
    if (Date.now() > deadline) throw new Error('浏览器启动超时');
    if (fs.existsSync(portFile)) port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]) || undefined;
    if (!port) await sleep(50);
  }
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('CDP 连接失败')), { once: true }); });
  res.add(() => { try { ws.close(); } catch {} });
  let id = 0;
  const pending = new Map(), listeners = new Map();
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id); pending.delete(message.id); clearTimeout(entry.timer);
      message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
    } else if (message.method) for (const listener of listeners.get(message.method) || []) listener(message.params);
  });
  ws.addEventListener('close', () => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('CDP 已关闭')); } pending.clear(); });
  const send = (method, params = {}, timeout = 15_000) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} 超时`)); }, timeout);
    pending.set(key, { resolve, reject, timer }); ws.send(JSON.stringify({ id: key, method, params }));
  });
  cdp = {
    send,
    on(method, listener) { listeners.set(method, [...(listeners.get(method) || []), listener]); },
    async evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(`${exceptionDetails.text} ${exceptionDetails.exception?.description || ''}`);
      return result.value;
    },
  };
  const errors = [];
  cdp.errors = errors;
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => { if (['error', 'assert'].includes(type)) errors.push(`console.${type}: ${args.map(arg => arg.value ?? arg.description).join(' ')}`); });
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(`exception: ${exceptionDetails.exception?.description || exceptionDetails.text}`));
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') errors.push(`log(${entry.source}): ${entry.text} ${entry.url || ''}`); });
  // 合成 fixture 的 CSP 没有 manifest-src（生产网关 DASHBOARD_CSP 有），Chromium 会报一条与预览无关的 manifest 拦截。
  cdp.appErrors = () => errors.filter(error => !/^log\(security\): Loading a manifest from .* violates the following Content Security Policy directive: "default-src 'none'"/.test(error));
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  return cdp;
}

async function waitFor(b, expression, label, ms = 15_000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await b.evaluate(expression);
    if (value) return value;
    if (Date.now() > until) throw new Error(`${label} 超时`);
    await sleep(100);
  }
}

const noticeState = b => b.evaluate(`(() => {
  const notice = document.getElementById('playback-notice'), style = getComputedStyle(notice), rect = notice.getBoundingClientRect();
  const coral = getComputedStyle(document.documentElement).getPropertyValue('--coral').trim();
  const probe = document.createElement('span'); probe.style.color = coral; document.body.append(probe);
  const coralRgb = getComputedStyle(probe).color; probe.remove();
  const video = document.getElementById('replay-player');
  return { text: notice.textContent, error: notice.classList.contains('error'), display: style.display, visible: rect.width > 0 && rect.height > 0,
    color: style.color, coralRgb, videoSrc: video.getAttribute('src'), videoHidden: video.hidden,
    status: document.getElementById('player-time-label')?.textContent };
})()`);

async function screenshot(b, name) {
  const dir = process.env.PREVIEW_CODEC_SCREENSHOT_DIR;
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.resolve(dir, name);
  fs.writeFileSync(file, Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  return file;
}

// 选择 DVR：走真实的“录像来源”快捷下拉，与用户操作同一路径。
const chooseDvr = (b, id) => b.evaluate(`(() => { const s = document.getElementById('quick-source-select'); s.value = 'dvr:${id}'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);

async function startFixture(res, { codec, streamBody }) {
  const fixture = createConsoleFixture({ taskStepMs: 60_000 });
  res.add(() => fixture.close());
  const requests = [];
  const app = express();
  app.use((req, res, next) => { if (PREVIEW_PATH.test(req.path)) requests.push({ method: req.method, path: req.path, query: { ...req.query } }); next(); });
  app.use('/console/api/bootstrap', (req, res, next) => { const json = res.json.bind(res); res.json = body => json({ ...body, preview: { transcode: false } }); next(); });
  app.get('/console/api/dvrs/:id/channels', (req, res) => res.json({ success: true, playbackTransport: 'rtsp',
    channels: [{ id: '101', name: '主球场 · 全景', substreamId: '102', codec, substreamCodec: codec }] }));
  app.post(['/console/api/dvr-preview/stop', '/console/api/dvr-sdk-preview/stop'], express.json(), (req, res) => { requests.at(-1).body = req.body; res.status(204).end(); });
  // 浏览器“声称”支持 HEVC 但流实际解不开：200 + 不可解码字节。
  if (streamBody) app.get(['/console/api/dvrs/:id/live', '/console/api/dvrs/:id/stream'], (req, res) => res.type(req.query.format === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4').send(streamBody));
  app.use(fixture.app);
  const server = await new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
  res.add(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); }));
  return { base: `http://127.0.0.1:${server.address().port}`, requests };
}

async function openFixture(t, { decodes, codec = 'H.265', streamBody, userAgent, width = 390, height = 844 }) {
  const res = createResources(); t.after(() => res.closeAll());
  const fixture = await startFixture(res, { codec, streamBody });
  const b = await launchBrowser(res);
  await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 1024 });
  if (userAgent) await b.send('Emulation.setUserAgentOverride', { userAgent, platform: 'iPhone' });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: codecStub(decodes) });
  await b.send('Page.navigate', { url: `${fixture.base}/?fixture=normal#replay` });
  await waitFor(b, `document.readyState === 'complete' && !document.getElementById('console-shell').hidden && [...document.getElementById('quick-source-select').options].some(o => o.value === 'dvr:${DVR_ID}')`, '控制台载入');
  return { b, fixture };
}

test('fixture：浏览器不能解码 HEVC 时直播与回放都不发起预览请求，只显示错误提示', { skip, timeout: CASE_TIMEOUT }, async t => {
  const { b, fixture } = await openFixture(t, { decodes: false });
  assert.equal(await b.evaluate(`document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')`), '', '前置：HEVC 桩生效');
  await chooseDvr(b, DVR_ID);
  await waitFor(b, `document.getElementById('playback-notice').textContent.includes('无法解码')`, '直播阻断提示');
  let notice = await noticeState(b);
  assert.equal(notice.text, HEVC_NOTICE);
  assert.ok(notice.error && notice.visible && notice.display !== 'none', `直播提示应为可见错误态：${JSON.stringify(notice)}`);
  assert.equal(notice.color, notice.coralRgb, '错误态沿用 .notice-line.error 的 --coral');
  assert.equal(notice.videoSrc, null);
  // 录像段载入后从时间轴播放（transport），覆盖 playAt 的阻断分支。
  await waitFor(b, `!document.getElementById('transport-toggle').disabled`, '录像段载入');
  await sleep(500);
  assert.equal((await noticeState(b)).text, HEVC_NOTICE, '录像段载入后不应清掉解码提示');
  await b.evaluate(`document.getElementById('playback-notice').textContent = ''; document.getElementById('transport-toggle').click()`);
  await waitFor(b, `document.getElementById('playback-notice').textContent.includes('无法解码')`, '回放阻断提示');
  await sleep(800);
  notice = await noticeState(b);
  assert.equal(notice.text, HEVC_NOTICE); assert.ok(notice.error);
  assert.equal(notice.videoSrc, null);
  assert.deepEqual(fixture.requests, [], '不应请求 DVR stream/live 或任何预览 stop 接口');
  assert.deepEqual(b.appErrors(), [], '浏览器 console 不应有报错');
});

test('fixture：HEVC 声称可解码但所有候选格式都失败时，调用 dvr-preview/stop 并显示同一提示', { skip, timeout: CASE_TIMEOUT }, async t => {
  // iPhone UA → prefersStandardMp4；转码关闭时直播候选只有 hls。
  const { b, fixture } = await openFixture(t, { decodes: true, userAgent: IPHONE_UA, streamBody: Buffer.from('not a playable stream\n') });
  await chooseDvr(b, DVR_ID);
  await waitFor(b, `document.getElementById('playback-notice').textContent.includes('预览失败')`, '全部格式失败提示', 30_000);
  await sleep(500);
  const notice = await noticeState(b);
  assert.match(notice.text, /^预览失败，请检查设备连接和网络/, '无法确认是解码错误时不归咎于编码'); assert.ok(notice.error && notice.visible);
  assert.equal(notice.videoSrc, null, '失败后释放视频源');
  const live = fixture.requests.filter(request => request.path.endsWith('/live'));
  assert.deepEqual(live.map(request => request.query.format), ['hls'], '转码关闭时不尝试 compat');
  const stops = fixture.requests.filter(request => request.path === '/console/api/dvr-preview/stop');
  assert.equal(stops.length, 1, `应调用一次 HLS stop：${JSON.stringify(fixture.requests)}`);
  assert.equal(stops[0].method, 'POST');
  assert.equal(stops[0].body.client, live[0].query.client, 'stop 针对当前预览客户端');
  assert.ok(Number(stops[0].body.generation) > Number(live[0].query.generation), 'stop 使用更新的 generation');
  assert.deepEqual(b.appErrors().filter(error => !/^log\(network\).*\/console\/api\/dvrs\/.*\/live/.test(error)), [], '除预期的媒体加载失败外，console 不应有报错');
});

// ---------- 真实服务 ----------
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

// 假海康录像机：只回答通道与录像搜索两种 ISAPI；RTSP 端口只计数连接，任何连接都代表发起了预览会话。
async function startFakeRecorder(res) {
  const isapi = [];
  const httpServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      // curl --digest 先发无凭据（POST 时无 body）的探测请求，需要先给出 Digest 质询。
      if (!req.headers.authorization) return res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="fake-isapi", qop="auth", nonce="fixture-nonce", opaque="fixture"' }).end();
      isapi.push(`${req.method} ${req.url}`);
      const xml = text => res.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?>${text}`);
      if (req.method === 'GET' && req.url === '/ISAPI/Streaming/channels') {
        const channel = (id, w, h) => `<StreamingChannel><id>${id}</id><channelName>主球场</channelName><Video><videoCodecType>H.265</videoCodecType><videoResolutionWidth>${w}</videoResolutionWidth><videoResolutionHeight>${h}</videoResolutionHeight></Video></StreamingChannel>`;
        return xml(`<StreamingChannelList>${channel(101, 2560, 1440)}${channel(102, 704, 576)}</StreamingChannelList>`);
      }
      if (req.method === 'POST' && req.url === '/ISAPI/ContentMgmt/search') {
        const date = /<startTime>(\d{4}-\d{2}-\d{2})/.exec(body)?.[1];
        return xml(`<CMSearchResult><responseStatus>true</responseStatus><responseStatusStrg>OK</responseStatusStrg><numOfMatches>1</numOfMatches><totalMatches>1</totalMatches><matchList><searchMatchItem><trackID>101</trackID><timeSpan><startTime>${date}T00:00:00Z</startTime><endTime>${date}T00:30:00Z</endTime></timeSpan><mediaSegmentDescriptor><playbackURI>rtsp://127.0.0.1/Streaming/tracks/101/?starttime=${date.replace(/-/g, '')}T000000Z&amp;size=1000</playbackURI></mediaSegmentDescriptor></searchMatchItem></matchList></CMSearchResult>`);
      }
      res.writeHead(404).end();
    });
  });
  const rtsp = { connections: 0 };
  const rtspServer = net.createServer(socket => { rtsp.connections++; socket.destroy(); });
  for (const server of [httpServer, rtspServer]) {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    res.add(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); }));
  }
  return { httpPort: httpServer.address().port, rtspPort: rtspServer.address().port, isapi, rtsp };
}

async function startRealServer(res, recorder) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-codec-server-'));
  res.add(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const dataDir = path.join(temp, 'data'); fs.mkdirSync(dataDir);
  const deviceId = randomUUID();
  fs.writeFileSync(path.join(dataDir, 'devices.json'), JSON.stringify({ activeDeviceId: null, devices: [{ id: deviceId, name: '假录像机 · HEVC', ip: '127.0.0.1',
    httpPort: recorder.httpPort, rtspPort: recorder.rtspPort, username: 'fixture-user', password: 'fixture-pass', createdAt: new Date().toISOString() }] }));
  const password = 'preview-codec-pass'; // Test-only fixture.
  const appPort = await freePort(), publicPort = await freePort(), publicUrl = 'https://camera.example.test';
  const child = spawn(process.execPath, ['server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, PORT: String(appPort), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
    HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: publicUrl,
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '', HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_BASE_URL: '',
    HIKCLIP_STATUS_PASSWORD_HASH: createStatusPasswordHash(password, Buffer.alloc(16, 9)), HIKCLIP_LOGIN_PASSWORD: '',
    HIKCLIP_PREVIEW_TRANSCODE: '', TZ: 'Asia/Shanghai',
    HIKVISION_DATA_DIR: dataDir, HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '', HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
  } });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  res.add(() => killTree(child));
  const base = `http://127.0.0.1:${publicPort}`, until = Date.now() + 20_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`服务意外退出：${logs}`);
    if (Date.now() > until) throw new Error(`服务启动超时：${logs}`);
    try {
      const health = await fetch(`http://127.0.0.1:${appPort}/api/runtime-health`);
      if (health.ok && (await health.json()).recoveryReady === true && (await fetch(base + '/')).ok) break;
    } catch { /* 等待启动 */ }
    await sleep(100);
  }
  // 网关 Cookie 为 Secure 且绑定 HTTPS 公网来源；测试经 Node 以正确 Origin 登录，再把会话 Cookie 交给浏览器。
  const login = await fetch(base + '/status/login', { method: 'POST', headers: { Origin: publicUrl, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200, `登录失败：${logs}`);
  const [name, value] = login.headers.get('set-cookie').split(';', 1)[0].split(/=(.*)/s);
  return { base, deviceId, name, value, logs: () => logs };
}

test('真实服务：390 / 1440 宽回放页 HEVC 错误态可见、console 无报错、不打开录像机预览会话', { skip, timeout: CASE_TIMEOUT }, async t => {
  const res = createResources(); t.after(() => res.closeAll());
  const recorder = await startFakeRecorder(res);
  const server = await startRealServer(res, recorder);
  const b = await launchBrowser(res);
  await b.send('Network.enable');
  await b.send('Network.setCookie', { name: server.name, value: server.value, url: server.base + '/', httpOnly: true });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: codecStub(false) });
  const previewRequests = [];
  b.on('Network.requestWillBeSent', ({ request }) => { const url = new URL(request.url); if (PREVIEW_PATH.test(url.pathname)) previewRequests.push(`${request.method} ${url.pathname}${url.search}`); });
  const shots = [];
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 1024 });
    await b.send('Page.navigate', { url: `${server.base}/#replay` });
    await waitFor(b, `document.readyState === 'complete' && !document.getElementById('console-shell').hidden && [...document.getElementById('quick-source-select').options].some(o => o.value === 'dvr:${server.deviceId}')`, `${width} 控制台载入`);
    const pwa = await b.evaluate(`(async () => { const link = document.querySelector('link[rel=manifest]'); const r = await fetch(link.href); const m = await r.json(); return { ok: r.ok, display: m.display, icons: (m.icons || []).length }; })()`);
    assert.ok(pwa.ok && pwa.icons > 0 && ['standalone', 'fullscreen'].includes(pwa.display), `PWA manifest 仍可安装：${JSON.stringify(pwa)}`);
    await chooseDvr(b, server.deviceId);
    await waitFor(b, `document.getElementById('playback-notice').textContent.includes('无法解码')`, `${width} 直播阻断提示`);
    await waitFor(b, `!document.getElementById('transport-toggle').disabled`, `${width} 录像段载入`);
    await sleep(500);
    let notice = await noticeState(b);
    assert.equal(notice.text, HEVC_NOTICE, `${width}：录像段载入后提示仍保持`);
    assert.ok(notice.error && notice.visible && notice.display !== 'none', `${width}：${JSON.stringify(notice)}`);
    assert.equal(notice.color, notice.coralRgb);
    await b.evaluate(`document.getElementById('transport-toggle').click()`);
    await sleep(800);
    notice = await noticeState(b);
    assert.equal(notice.text, HEVC_NOTICE, `${width}：时间轴回放同样阻断`); assert.ok(notice.error && notice.visible);
    const layout = await b.evaluate(`(() => { const shell = document.getElementById('console-shell').getBoundingClientRect(); return { innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth, shellWidth: Math.round(shell.width), shellHeight: Math.round(shell.height) }; })()`);
    assert.ok(layout.scrollWidth <= width, `${width}：不应出现横向溢出 ${JSON.stringify(layout)}`);
    if (width >= 1024) assert.ok(layout.shellWidth >= width - 1 && layout.shellHeight >= height - 1, `桌面布局应铺满整屏：${JSON.stringify(layout)}`);
    shots.push(await screenshot(b, `replay-hevc-error-${width}.png`));
  }
  t.diagnostic(`screenshots: ${shots.filter(Boolean).join(', ') || '(未设置 PREVIEW_CODEC_SCREENSHOT_DIR)'}`);
  t.diagnostic(`fake ISAPI requests: ${[...new Set(recorder.isapi)].join(', ')}`);
  assert.deepEqual(previewRequests, [], '浏览器不应请求任何预览接口');
  assert.equal(recorder.rtsp.connections, 0, '服务端不应向录像机打开 RTSP 预览会话');
  assert.ok(recorder.isapi.some(line => line === 'GET /ISAPI/Streaming/channels'), '通道（含 codec）来自真实服务的 ISAPI 读取');
  assert.deepEqual(b.errors, [], '浏览器 console 不应有报错');
});
