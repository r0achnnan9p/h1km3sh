// iOS 26/27 Liquid Glass 真机外围浏览器验证：
// 用本地合成 fixture + Chromium CDP 验证深浅双主题、iOS 系统蓝主按钮、深色媒体浮层作用域、
// 滚动收缩胶囊导航、无障碍降级、全断点响应式视口与零控制台报错，并生成可视化截图。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createConsoleFixture } from '../scripts/console-fixture.js';

const candidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const chrome = candidates.find(file => fs.existsSync(file));
const needChrome = !chrome && '未找到 Chrome/Edge（可设置 CHROME_PATH）；该用例未验证';
const CASE_TIMEOUT = 120_000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function withTimeout(promise, ms, label) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function createResources() {
  const stack = [];
  return {
    add(label, fn) { stack.push({ label, fn }); },
    async closeAll() {
      const errors = [];
      while (stack.length) {
        const { label, fn } = stack.pop();
        try { await fn(); } catch (error) { errors.push(`${label}: ${error.message}`); }
      }
      if (errors.length) throw new Error(`资源清理失败：${errors.join('；')}`);
    },
  };
}

function createCdp(ws, { requestTimeout = 15_000 } = {}) {
  let id = 0;
  let closed = null;
  const pending = new Map();
  const failAll = error => {
    closed ??= error;
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  };
  ws.addEventListener('message', event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    const entry = message.id && pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
  });
  ws.addEventListener('close', () => failAll(new Error('CDP WebSocket 已关闭')));
  ws.addEventListener('error', () => failAll(new Error('CDP WebSocket 出错')));
  const send = (method, params = {}, timeout = requestTimeout) => new Promise((resolve, reject) => {
    if (closed) return reject(closed);
    const key = ++id;
    const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} 超时`)); }, timeout);
    pending.set(key, { resolve, reject, timer });
    try { ws.send(JSON.stringify({ id: key, method, params })); } catch (error) { clearTimeout(timer); pending.delete(key); reject(error); }
  });
  const evaluate = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.text + ' ' + (exceptionDetails.exception?.description || ''));
    return result.value;
  };
  return { send, evaluate };
}

const exitedNow = child => child.exitCode !== null || child.signalCode !== null;
async function waitExit(exited, ms) {
  let timer;
  const limit = new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); });
  return Promise.race([exited.then(() => true), limit]).finally(() => clearTimeout(timer));
}
async function stopChild(child, exited, holder) {
  if (exitedNow(child)) return;
  try { if (holder.cdp) await holder.cdp.send('Browser.close', {}, 2000); } catch {}
  if (await waitExit(exited, 3000)) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill();
  if (await waitExit(exited, 3000)) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
  await waitExit(exited, 5000);
}
async function closeSocket(ws) {
  if (ws.readyState === WebSocket.CLOSED) return;
  const closed = new Promise(resolve => ws.addEventListener('close', resolve, { once: true }));
  try { ws.close(); } catch { return; }
  await withTimeout(closed, 3000, 'WebSocket 关闭');
}
const removeDir = dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

async function launchBrowser(res) {
  const own = createResources();
  const holder = {};
  try {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'liquid-glass-'));
    own.add('profile', () => removeDir(profile));
    const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
    let spawnError = null;
    child.once('error', error => { spawnError = error; });
    const exited = new Promise(resolve => child.once('exit', resolve));
    own.add('browser', () => stopChild(child, exited, holder));
    const portFile = path.join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 20_000;
    let port;
    for (;;) {
      if (spawnError) throw spawnError;
      if (exitedNow(child)) throw new Error('Chrome 启动退出');
      if (fs.existsSync(portFile)) {
        port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
        if (Number.isInteger(port) && port > 0) break;
      }
      if (Date.now() > deadline) throw new Error('Chrome 启动超时');
      await sleep(50);
    }
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    own.add('ws', async () => { try { await stopChild(child, exited, holder); } finally { await closeSocket(ws); } });
    await withTimeout(new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP 连接失败')), { once: true });
    }), 10_000, 'CDP 连接');
    const cdp = createCdp(ws);
    holder.cdp = cdp;
    const errors = [];
    ws.addEventListener('message', event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          errors.push(msg.params.args?.map(a => a.value ?? a.description ?? '').join(' ') || 'console.error');
        }
      } catch {}
    });
    res.add('chrome', () => own.closeAll());
    return { ...cdp, ws, errors };
  } catch (error) {
    await own.closeAll().catch(() => {});
    throw error;
  }
}

async function startFixture(res) {
  const fixture = createConsoleFixture({ taskStepMs: 60_000 });
  res.add('fixture', () => fixture.close());
  const server = await withTimeout(new Promise((resolve, reject) => {
    const s = fixture.app.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  }), 10_000, 'fixture 启动');
  res.add('server', () => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections?.(); }));
  return { server, port: server.address().port };
}

async function waitForView(b, view) {
  for (let i = 0; i < 100; i++) {
    if (await b.evaluate(`document.body?.dataset.view === ${JSON.stringify(view)} && !document.getElementById('console-shell')?.hidden`)) return;
    await sleep(60);
  }
  assert.fail(`view ${view} did not become ready`);
}

async function capture(b, name) {
  const dir = process.env.H1KM3SH_LIQUID_GLASS_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const shot = await b.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(shot.data, 'base64'));
}

test('深浅双主题：iOS 系统蓝主按钮与文本令牌按系统自动切换，画面浮层保持深色液态玻璃', { skip: needChrome, timeout: CASE_TIMEOUT }, async t => {
  const res = createResources();
  t.after(() => res.closeAll());
  const { port } = await startFixture(res);
  const b = await launchBrowser(res);
  await b.send('Page.enable');
  await b.send('Runtime.enable');

  for (const scheme of ['dark', 'light']) {
    await b.send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=normal#replay` });
    await waitForView(b, 'replay');
    await sleep(200);

    // 标定入点、出点以激活主操作按钮，核验两种外观下均是系统蓝胶囊配白字
    await b.evaluate(`(() => {
      document.getElementById('mark-in').click();
      document.getElementById('skip-forward').click();
      document.getElementById('mark-out').click();
    })()`);
    await sleep(250);
    const theme = await b.evaluate(`(() => {
      const root = getComputedStyle(document.documentElement);
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const nav = getComputedStyle(document.getElementById('mobile-nav'));
      const cta = getComputedStyle(document.getElementById('export-range'));
      return {
        bodyBg,
        bgToken: root.getPropertyValue('--bg').trim(),
        surfaceToken: root.getPropertyValue('--surface').trim(),
        glassBg: nav.backgroundColor,
        navFilter: nav.backdropFilter || nav.webkitBackdropFilter,
        ctaBg: cta.backgroundColor,
        ctaColor: cta.color,
        ctaDisabled: document.getElementById('export-range').disabled,
        color: getComputedStyle(document.body).color,
      };
    })()`);
    assert.equal(theme.ctaDisabled, false, `${scheme}: mark in/out enables export CTA`);
    assert.equal(theme.ctaBg, 'rgb(0, 113, 227)', `${scheme}: export CTA must stay iOS system blue`);
    assert.equal(theme.ctaColor, 'rgb(255, 255, 255)', `${scheme}: export CTA text must stay pure white`);
    assert.match(theme.navFilter, /blur\(24px\)/, `${scheme}: floating capsule nav uses frosted blur`);
    if (scheme === 'dark') {
      assert.equal(theme.bodyBg, 'rgb(4, 6, 12)');
      assert.equal(theme.color, 'rgb(238, 244, 255)');
      assert.equal(theme.glassBg, 'rgba(38, 46, 62, 0.46)');
    } else {
      assert.equal(theme.bodyBg, 'rgb(238, 242, 248)');
      assert.equal(theme.color, 'rgb(11, 18, 32)');
      assert.equal(theme.glassBg, 'rgba(255, 255, 255, 0.56)');
    }

    // 弹层主按钮与深色媒体浮层验证（使用入点编辑弹层，含 .dialog-actions > .primary-button）
    await b.evaluate(`document.getElementById('edit-in').click();`);
    await sleep(200);
    const dlg = await b.evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]');
      const primary = dialog?.querySelector('.dialog-actions > .primary-button');
      const ds = dialog ? getComputedStyle(dialog) : null;
      const ps = primary ? getComputedStyle(primary) : null;
      return {
        dialogBg: ds?.backgroundColor,
        dialogFilter: ds?.backdropFilter || ds?.webkitBackdropFilter,
        primaryBg: ps?.backgroundColor,
        primaryColor: ps?.color,
      };
    })()`);
    assert.equal(dlg.primaryBg, 'rgb(0, 113, 227)', `${scheme}: dialog primary CTA stays iOS system blue`);
    assert.equal(dlg.primaryColor, 'rgb(255, 255, 255)');
    assert.match(dlg.dialogFilter, /blur\(32px\)/);
    if (scheme === 'light') await capture(b, 'mobile-light-dialog');
    await b.evaluate(`document.querySelector('dialog[open] .dialog-close').click()`);
    await sleep(100);

    // 浅色主题下：短横屏和桌面叠放工具条仍保持深色轻量液态玻璃
    if (scheme === 'light') {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
      await sleep(150);
      const landscape = await b.evaluate(`(() => {
        const p = getComputedStyle(document.getElementById('replay-control-panel'));
        const t = getComputedStyle(document.getElementById('timeline-current-time'));
        return { bg: p.backgroundColor, filter: p.backdropFilter || p.webkitBackdropFilter, text: t.color };
      })()`);
      assert.equal(landscape.bg, 'rgba(14, 18, 28, 0.6)');
      assert.match(landscape.filter, /blur\(12px\)/);
      assert.equal(landscape.text, 'rgb(238, 244, 255)');
      await capture(b, 'mobile-light-landscape');

      await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(150);
      const desktopToolbar = await b.evaluate(`(() => {
        const tb = getComputedStyle(document.querySelector('#view-replay .replay-toolbar'));
        const t = getComputedStyle(document.getElementById('timeline-current-time'));
        return { bg: tb.backgroundColor, filter: tb.backdropFilter || tb.webkitBackdropFilter, text: t.color };
      })()`);
      assert.equal(desktopToolbar.bg, 'rgba(14, 18, 28, 0.6)');
      assert.match(desktopToolbar.filter, /blur\(12px\)/);
      assert.equal(desktopToolbar.text, 'rgb(238, 244, 255)');
    }

    // 空态主按钮同样是 iOS 系统蓝
    await b.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=recordings-empty#replay` });
    await waitForView(b, 'replay');
    await sleep(150);
    const emptyCta = await b.evaluate(`(() => {
      const el = document.getElementById('replay-empty-action');
      const cs = getComputedStyle(el);
      return { hidden: el.hidden, bg: cs.backgroundColor, color: cs.color };
    })()`);
    assert.equal(emptyCta.hidden, false);
    assert.equal(emptyCta.bg, 'rgb(0, 113, 227)');
    assert.equal(emptyCta.color, 'rgb(255, 255, 255)');
  }
  assert.deepEqual(b.errors, []);
});

test('滚动收缩导航：下滚收紧并保持 44px 触控，上滚/聚焦/切页/回放就绪即展开或禁缩', { skip: needChrome, timeout: CASE_TIMEOUT }, async t => {
  const res = createResources();
  t.after(() => res.closeAll());
  const { port } = await startFixture(res);
  const b = await launchBrowser(res);
  await b.send('Page.enable');
  await b.send('Runtime.enable');
  await b.send('Page.bringToFront');
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });

  await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=normal#library` });
  await waitForView(b, 'library');
  await sleep(200);

  // 确保成片列表具备足够滚动高度
  await b.evaluate(`(() => {
    const grid = document.getElementById('output-list');
    const pad = document.createElement('div');
    pad.id = 'scroll-pad-test';
    pad.style.height = '1200px';
    grid.append(pad);
  })()`);

  const scrollLibrary = async top => {
    await b.evaluate(`(() => {
      const s = document.querySelector('#view-library .library-scroll');
      s.scrollTop = ${top};
      s.dispatchEvent(new Event('scroll'));
    })()`);
    await sleep(420);
    return b.evaluate(`(() => {
      const nav = document.getElementById('mobile-nav');
      const rect = nav.getBoundingClientRect();
      const label = nav.querySelector('.nav-label');
      const btns = [...nav.querySelectorAll('button')].map(e => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; });
      return {
        compact: nav.classList.contains('nav-compact'),
        height: rect.height,
        labelOpacity: getComputedStyle(label).opacity,
        btns,
      };
    })()`);
  };

  const down = await scrollLibrary(140);
  assert.equal(down.compact, true, 'library scrolls down past threshold -> mobile-nav compacts');
  assert.equal(Math.round(down.height), 52);
  for (const btn of down.btns) assert.ok(btn.w >= 44 && btn.h >= 44, `compact nav button keeps >=44px target: ${JSON.stringify(btn)}`);

  const up = await scrollLibrary(100);
  assert.equal(up.compact, false, 'scrolling up by >=8px expands nav');
  assert.equal(Math.round(up.height), 64);

  const down2 = await scrollLibrary(160);
  assert.equal(down2.compact, true);
  await b.evaluate(`(() => {
    document.activeElement?.blur?.();
    document.querySelector('#mobile-nav button[data-view="library"]').focus();
  })()`);
  await sleep(80);
  assert.equal(await b.evaluate(`document.getElementById('mobile-nav').classList.contains('nav-compact')`), false, 'focusin inside nav expands it');

  // 切到 tasks 下滚收缩，再切换页签或视图自动复位展开
  await b.evaluate(`document.querySelector('#mobile-nav button[data-view="tasks"]').click()`);
  await sleep(100);
  await b.evaluate(`(() => {
    const s = document.querySelector('#view-tasks .task-scroll:not([hidden])');
    const pad = document.createElement('div'); pad.style.height = '1200px'; s.append(pad);
    s.scrollTop = 140; s.dispatchEvent(new Event('scroll'));
  })()`);
  await sleep(80);
  assert.equal(await b.evaluate(`document.getElementById('mobile-nav').classList.contains('nav-compact')`), true);
  await b.evaluate(`document.querySelector('#mobile-nav button[data-view="settings"]').click()`);
  await sleep(80);
  assert.equal(await b.evaluate(`document.getElementById('mobile-nav').classList.contains('nav-compact')`), false, 'navigating resets nav-compact');

  // replay data-editor=ready 时即使内容可滚也不能收缩
  await b.evaluate(`document.querySelector('#mobile-nav button[data-view="replay"]').click()`);
  await sleep(100);
  await b.evaluate(`(() => {
    const view = document.getElementById('view-replay');
    view.dataset.editor = 'ready';
    const ws = view.querySelector('.replay-workspace');
    ws.style.minHeight = '1600px';
    view.scrollTop = 150;
    view.dispatchEvent(new Event('scroll'));
  })()`);
  await sleep(80);
  assert.equal(await b.evaluate(`document.getElementById('mobile-nav').classList.contains('nav-compact')`), false, 'replay ready editor prevents scroll-collapse');

  // 桌面 1440×900 settings 下滚收紧 side-nav
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await b.evaluate(`document.querySelector('.side-nav button[data-view="settings"]').click()`);
  await sleep(100);
  await b.evaluate(`(() => {
    const main = document.querySelector('.workspace-main');
    document.getElementById('view-settings').style.minHeight = '1800px';
    main.scrollTop = 140; main.dispatchEvent(new Event('scroll'));
  })()`);
  await sleep(450);
  const desktopDown = await b.evaluate(`(() => {
    const nav = document.querySelector('.side-nav');
    return { compact: nav.classList.contains('nav-compact'), padTop: getComputedStyle(nav).paddingTop, label: getComputedStyle(nav.querySelector('.nav-label')).display };
  })()`);
  assert.equal(desktopDown.compact, true, 'desktop settings scroll compacts side-nav');
  assert.equal(desktopDown.padTop, '3px');
  assert.notEqual(desktopDown.label, 'none', 'desktop keeps labels visible');
  await b.evaluate(`(() => {
    const main = document.querySelector('.workspace-main');
    main.scrollTop = 0; main.dispatchEvent(new Event('scroll'));
  })()`);
  await sleep(120);
  assert.equal(await b.evaluate(`document.querySelector('.side-nav').classList.contains('nav-compact')`), false);
  assert.deepEqual(b.errors, []);
});

test('无障碍降级：降低透明度、增强对比度、减少动效在深浅主题与媒体浮层均正确回落', { skip: needChrome, timeout: CASE_TIMEOUT }, async t => {
  const res = createResources();
  t.after(() => res.closeAll());
  const { port } = await startFixture(res);
  const b = await launchBrowser(res);
  await b.send('Page.enable');
  await b.send('Runtime.enable');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
  await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=normal#replay` });
  await waitForView(b, 'replay');
  await sleep(150);

  for (const [scheme, expectedSurface] of [['dark', 'rgb(27, 32, 41)'], ['light', 'rgb(255, 255, 255)']]) {
    await b.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    });
    await sleep(80);
    const rt = await b.evaluate(`(() => {
      const nav = getComputedStyle(document.getElementById('mobile-nav'));
      return { bg: nav.backgroundColor, image: nav.backgroundImage, filter: nav.backdropFilter || nav.webkitBackdropFilter };
    })()`);
    assert.equal(rt.bg, expectedSurface);
    assert.equal(rt.image, 'none');
    assert.equal(rt.filter, 'none');
  }

  // 对比度增强 + 减少动效
  await b.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: 'dark' },
      { name: 'prefers-contrast', value: 'more' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  });
  await sleep(80);
  const access = await b.evaluate(`(() => {
    const root = getComputedStyle(document.documentElement);
    const nav = getComputedStyle(document.getElementById('mobile-nav'));
    const btn = getComputedStyle(document.getElementById('export-range'));
    return {
      glassToken: root.getPropertyValue('--glass').trim(),
      edgeToken: root.getPropertyValue('--glass-edge').trim(),
      sheenToken: root.getPropertyValue('--glass-sheen').trim(),
      navTransition: nav.transitionDuration,
      btnTransition: btn.transitionDuration,
    };
  })()`);
  assert.equal(access.glassToken, '#1b2029');
  assert.equal(access.edgeToken, 'rgba(255,255,255,.42)');
  assert.equal(access.sheenToken, 'none');
  assert.equal(access.navTransition, '0s');
  assert.equal(access.btnTransition, '0s');
});

test('响应式矩阵、桌面全屏铺满、启动/认证页与可视化截图检查', { skip: needChrome, timeout: CASE_TIMEOUT }, async t => {
  const res = createResources();
  t.after(() => res.closeAll());
  const { port } = await startFixture(res);
  const b = await launchBrowser(res);
  await b.send('Page.enable');
  await b.send('Runtime.enable');

  const matrix = [
    [320, 740, true],
    [375, 812, true],
    [390, 844, true],
    [430, 932, true],
    [932, 430, true],
    [1024, 768, false],
    [1440, 900, false],
    [1920, 1080, false],
  ];

  await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=normal#replay` });
  await waitForView(b, 'replay');
  for (const [width, height, mobile] of matrix) {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await sleep(80);
    for (const view of ['replay', 'library', 'tasks', 'settings']) {
      await b.evaluate(`document.querySelector('${mobile ? '.mobile-nav' : '.side-nav'} button[data-view="${view}"]')?.click()`);
      await sleep(60);
      const layout = await b.evaluate(`(() => {
        const doc = document.documentElement;
        const shell = document.getElementById('console-shell').getBoundingClientRect();
        return { overflow: doc.scrollWidth > doc.clientWidth + 1, shellW: shell.width, shellH: shell.height, innerW: window.innerWidth, innerH: window.innerHeight };
      })()`);
      assert.equal(layout.overflow, false, `${width}x${height} ${view}: horizontal overflow`);
      if (!mobile) {
        assert.ok(layout.shellW >= width - 1 && layout.shellH >= height - 1, `${width}x${height} ${view}: desktop fills full viewport ${JSON.stringify(layout)}`);
      }
    }
  }

  // 生成深浅手机 430x932 与桌面 1440x900 截图供视觉检视
  for (const scheme of ['dark', 'light']) {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
    for (const view of ['replay', 'library', 'tasks', 'settings']) {
      await b.evaluate(`document.querySelector('.mobile-nav button[data-view="${view}"]').click()`);
      await sleep(450);
      await capture(b, `mobile-${scheme}-${view}`);
      if (scheme === 'dark' && view === 'library') {
        await b.evaluate(`(() => {
          const grid = document.getElementById('output-list');
          let pad = document.getElementById('shot-scroll-pad');
          if (!pad) { pad = document.createElement('div'); pad.id = 'shot-scroll-pad'; pad.style.height = '1200px'; grid.append(pad); }
          const s = document.querySelector('#view-library .library-scroll');
          s.scrollTop = 120; s.dispatchEvent(new Event('scroll'));
        })()`);
        await sleep(500);
        await capture(b, 'mobile-dark-library-compact');
        await b.evaluate(`(() => {
          document.getElementById('shot-scroll-pad')?.remove();
          const s = document.querySelector('#view-library .library-scroll');
          s.scrollTop = 0; s.dispatchEvent(new Event('scroll'));
        })()`);
        await sleep(200);
      }
    }
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const view of scheme === 'dark' ? ['replay', 'library'] : ['replay', 'settings']) {
      await b.evaluate(`document.querySelector('.side-nav button[data-view="${view}"]').click()`);
      await sleep(450);
      await capture(b, `desktop-${scheme}-${view}`);
    }
  }

  // auth 启动/登录页状态无溢出无异常
  for (const scheme of ['dark', 'light']) {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=auth` });
    for (let i = 0; i < 60 && await b.evaluate(`document.getElementById('auth-view')?.hidden`); i++) await sleep(50);
    assert.equal(await b.evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`), true);
  }

  assert.deepEqual(b.errors, []);
});
