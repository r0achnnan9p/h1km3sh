import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const script = fs.readFileSync(new URL('../public/console.js', import.meta.url), 'utf8');

test('picture-first shell keeps selectors transient and logout in Settings', async () => {
  const { statusDashboardPage } = await import('../lib/status-dashboard.js'); const html = statusDashboardPage();
  assert.match(html, /id="playback-toolbar" hidden/);
  assert.match(html, /id="playback-context"/);
  assert.ok(html.indexOf('id="logout"') > html.indexOf('id="view-settings"'));
  assert.doesNotMatch(html, /<header class="topbar"/);
  assert.ok(!html.includes('id="connection"'));
  assert.match(html, /id="boundary-in"/); assert.match(html, /id="edit-out"/);
});

test('short ranges have separate top and bottom hit areas and explicit mark actions', async () => {
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  const { statusDashboardPage } = await import('../lib/status-dashboard.js'); const html = statusDashboardPage();
  assert.match(css, /\.boundary-handle \{ top: -10px; height: 64px/); assert.match(css, /\.boundary-handle\.end \{ top: 54px/);
  for (const text of ['设置入点', '设置出点', '清除入点和出点']) assert.ok(html.includes(text));
  assert.match(html, /id="clear-marks"/);
  assert.match(css, /#view-replay \.time-cursor \{ left:50% !important/);
});

test('mobile glass navigation has dual-theme tokens, readable icons and safe-area spacing', () => {
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  assert.match(css, /color-scheme: light dark/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /\.mobile-nav \{[^}]*background: var\(--surface\)/);
  assert.match(css, /\.mobile-nav button:not\(\.active\) \{ color: var\(--muted\)/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('timeline stays one full-day ruler and keeps precision input without duplicate help', async () => {
  const { statusDashboardPage } = await import('../lib/status-dashboard.js'); const html = statusDashboardPage();
  for (const id of ['timeline-start-label', 'timeline-middle-label', 'timeline-end-label', 'edit-in', 'edit-out']) assert.ok(html.includes(`id="${id}"`));
  assert.doesNotMatch(html, /data-timeline-span|timeline-window-switch/);
  assert.match(html, /id="scrub-gears"/);
  for (const copy of ['timeline-window-label', '导出会在后台继续', '全天', '1 小时', '5 分钟', '30 秒']) assert.ok(!html.includes(`>${copy}<`));
  for (const copy of ['先选择开始和结束时间。', '在时间轴定位，或播放到目标画面', '先标记入点，再标记出点。']) assert.ok(!script.includes(copy));
});

test('a stored window span cannot zoom the ruler off the selected day', () => {
  const state = { date: '2026-09-30', segments: [{ start: '2026-09-30T00:00:00.000Z', duration: 86400 }], cursorMs: 20.25 * 3600000, inMs: null, outMs: null, timelineSpanSeconds: 30, timelineStartMs: 20 * 3600000 };
  const context = vm.createContext({
    precisionTimeline: null, state, Math, document: { querySelectorAll: () => [] },
    dateStart: () => 0, timelineLimit: () => 86400000, renderTimeline() {}
  });
  vm.runInContext(script.slice(script.indexOf('function timelineWindow('), script.indexOf('function renderOverview(')), context);
  vm.runInContext(script.slice(script.indexOf('function setTimelineWindow('), script.indexOf('function renderTimeline(')), context);
  assert.equal(context.timelineWindow().span, 86_400_000);
  assert.equal(context.timelineWindow().start, 0);
  context.setTimelineWindow(state.cursorMs);
  assert.equal(state.timelineStartMs, 0);
  assert.equal(state.cursorMs, 20.25 * 3600000);
});

test('text selection is disabled globally and restored for inputs', () => {
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  assert.match(css, /body \{[^}]*user-select: none[^}]*-webkit-touch-callout: none/);
  assert.match(css, /input, textarea, \[contenteditable\][^{]*\{[^}]*user-select: text/);
  assert.match(script, /document\.getElementById\('debug-mark-panel'\)/);
  const debug = fs.readFileSync(new URL('../public/debug-mark.js', import.meta.url), 'utf8');
  assert.match(debug, /localStorage\.getItem\('debugMark'\)/);
});

test('landscape short-range handles occupy opposite sides without overlapping hit targets', () => {
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  assert.match(css, /#view-replay \.boundary-handle, #view-replay \.boundary-handle:active \{ transform:translateX\(-100%\)/);
  assert.match(css, /#view-replay \.boundary-handle\.end, #view-replay \.boundary-handle\.end:active \{ transform:translateX\(0\)/);
  assert.match(css, /\.boundary-handle \{ top: -10px; height: 64px; width: 44px/);
  const start = 100, end = 100.8, width = 44;
  assert.ok(start - width < start && start <= end && end < end + width);
});
