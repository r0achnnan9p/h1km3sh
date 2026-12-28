import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconSvg, setButtonIcon, createSettingsRow, formatClipDuration, SIZE_CLASSES, SCROLL_EDGE_SELECTOR, syncScrollEdge, setupScrollEdgeEffects } from '../public/ui-primitives.js';
class Element {
  children = []; attributes = {}; listeners = {};
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
}
test('shared icons use a closed SVG vocabulary and one accessible button label', () => {
  for (const icon of ['upload', 'more', 'add', 'edit', 'sort-newest', 'sort-oldest', 'search', 'logout', 'refresh', 'reload', 'chevron', 'dvr', 'mediamtx', 'cloud189', 'disk', 'trash', 'key', 'check-circle']) {
    const node = setButtonIcon(new Element(), icon, '操作');
    assert.match(node.innerHTML, /^<svg[^>]*aria-hidden="true"/); assert.equal(node.attributes['aria-label'], '操作'); assert.equal(node.title, '操作');
  }
  assert.throws(() => iconSvg('<script>'), /Unknown/); assert.throws(() => iconSvg('toString'), /Unknown/);
});
test('shared settings rows keep user content as plain text and preserve status/disabled behavior', () => {
  let clicks = 0; const document = { createElement: () => new Element() };
  const row = createSettingsRow({ document, title: '<img onerror=evil>', detail: '192.0.2.1', status: '测试失败', disabled: true, onClick: () => clicks++ });
  assert.equal(row.children[0].textContent, '<img onerror=evil>'); assert.equal(row.children[0].innerHTML, undefined);
  assert.equal(row.children[1].hidden, false); assert.equal(row.children[2].textContent, '测试失败'); assert.equal(row.disabled, true);
  const compact = createSettingsRow({ document, title: 'd1', onClick: () => clicks++ });
  assert.ok(compact.className.includes('config-summary-compact')); assert.equal(compact.children[1].hidden, true); assert.equal(compact.children[2].hidden, true);
  compact.listeners.click(); assert.equal(clicks, 1);
});


test('settings rows expose one button with a decorative chevron beside optional status', () => {
  const document = { createElement: tag => Object.assign(new Element(), { tag }) };
  for (const status of ['', '连接正常', '测试失败']) {
    const row = createSettingsRow({ document, title: '录像机', detail: '192.0.2.1', status, onClick() {} });
    assert.equal(row.tag, 'button'); assert.ok(row.children.every(node => node.tag !== 'button'));
    assert.equal(row.children[0].textContent, '录像机'); assert.equal(row.children[1].textContent, '192.0.2.1');
    assert.equal(row.children[2].textContent, status);
    const cue = row.children[3]; assert.equal(cue.className, 'settings-row-chevron'); assert.equal(cue.attributes['aria-hidden'], 'true');
    assert.equal(cue.innerHTML, iconSvg('chevron'));
  }
});

test('brand, favicon, Apple touch and PWA manifest share the selected v2 icon', async () => {
  const fs = await import('node:fs'); const { statusDashboardPage } = await import('../lib/status-dashboard.js');
  const html = statusDashboardPage('/camera');
  assert.equal(html.match(/<title>([^<]+)<\/title>/)?.[1], 'H1kM3sh');
  assert.match(html, /class="workspace-logo" src="\/camera\/console-icon-v2\.svg"/);
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="\/camera\/console-icon-v2\.svg"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/camera\/apple-touch-icon-v2\.png"/);
  assert.match(html, /href="\/camera\/site-v2\.webmanifest"/); assert.doesNotMatch(html, /class="workspace-logo"[^>]*>h</);
  const manifest = JSON.parse(fs.readFileSync(new URL('../public/site-v2.webmanifest', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512', 'any']);
  const install = JSON.parse(fs.readFileSync(new URL('../public/site-v2.webmanifest', import.meta.url), 'utf8'));
  assert.equal(install.name, 'H1kM3sh'); assert.equal(install.short_name, 'H1kM3sh');
  for (const icon of manifest.icons) assert.ok(!icon.purpose || icon.purpose === 'any');
  for (const [name, size] of [['console-icon-v2-192.png', 192], ['console-icon-v2-512.png', 512], ['apple-touch-icon-v2.png', 180]]) {
    const bytes = fs.readFileSync(new URL('../public/' + name, import.meta.url));
    assert.equal(bytes.readUInt32BE(16), size); assert.equal(bytes.readUInt32BE(20), size);
  }
});


test('clip durations omit zero units while retaining seconds and hours precisely', () => {
  for (const [ms, text] of [[10000, '10秒'], [60000, '1分'], [65000, '1分5秒'], [3600000, '1小时'], [3610000, '1小时10秒'], [3661000, '1小时1分1秒']]) assert.equal(formatClipDuration(ms), text);
});

test('SIZE_CLASSES align across JS and CSS without legacy precision-layout or obsolete breakpoints', async () => {
  const fs = await import('node:fs');
  const { statusDashboardPage } = await import('../lib/status-dashboard.js');
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  const consoleJs = fs.readFileSync(new URL('../public/console.js', import.meta.url), 'utf8');
  const touchJs = fs.readFileSync(new URL('../public/touch-controls.js', import.meta.url), 'utf8');
  for (const query of Object.values(SIZE_CLASSES)) assert.ok(css.includes(`@media ${query}`), `CSS defines ${query}`);
  assert.ok(css.includes('@media (min-width: 1024px) and (max-height: 540px)'), 'CSS defines Regular W x Compact H');
  for (const token of ['--layout-margin:', '--layout-gap:', '--readable-max-width:', '--control-edge-inset:']) {
    assert.ok(css.includes(token), `Layout Guide token ${token}`);
  }
  assert.doesNotMatch(css, /@media\s*\([^)]*(?:1200px|960px|961px|760px|640px)/);
  assert.doesNotMatch(css, /precision-layout/);
  assert.doesNotMatch(statusDashboardPage(), /precision-layout/);
  assert.doesNotMatch(consoleJs + touchJs, /matchMedia(?:\?\.)?\(['"](?:[^'"]*(?:1023|1024|600|568))[^'"]*['"]\)/);
});

test('Dynamic Type typography scale replaces fixed px font-size and line-height across CSS', async () => {
  const fs = await import('node:fs');
  const consoleCss = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  const touchCss = fs.readFileSync(new URL('../public/touch-controls.css', import.meta.url), 'utf8');
  for (const token of ['--text-caption-2:', '--text-caption:', '--text-footnote:', '--text-body:', '--text-callout:', '--text-headline:', '--text-input:', '--text-subhead-lg:', '--text-title-3:', '--text-title-2:', '--text-title-1:', '--text-large-title:', '--text-scrub:']) {
    assert.ok(consoleCss.includes(token), `Dynamic Type token ${token}`);
  }
  const withoutRoot = (consoleCss + '\n' + touchCss).replace(/\/\*[\s\S]*?\*\//g, '').replace(/:root\s*\{[^}]*\}/, '');
  assert.doesNotMatch(withoutRoot, /font-size:\s*\d+px/, 'no fixed px font-size outside :root');
  assert.doesNotMatch(withoutRoot, /line-height:\s*\d+px/, 'no fixed px line-height');
  assert.doesNotMatch(withoutRoot, /\bfont:\s*[^;{}]*\d+px/, 'no fixed px font shorthand');
});

test('Scroll Edge Effect activates only when content overflows each edge and honors reduced transparency', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../public/console.css', import.meta.url), 'utf8');
  const box = { clientHeight: 200, scrollHeight: 180, scrollTop: 0, dataset: {}, matches: s => s === SCROLL_EDGE_SELECTOR };
  syncScrollEdge(box);
  assert.deepEqual(box.dataset, {}, 'non-overflowing content has no edge fade');
  box.scrollHeight = 600; syncScrollEdge(box);
  assert.deepEqual(box.dataset, { scrollBottom: 'true' }, 'at top only bottom edge fades');
  box.scrollTop = 120; syncScrollEdge(box);
  assert.deepEqual(box.dataset, { scrollTop: 'true', scrollBottom: 'true' }, 'mid-scroll fades both edges');
  box.scrollTop = 400; syncScrollEdge(box);
  assert.deepEqual(box.dataset, { scrollTop: 'true' }, 'at bottom only top edge fades so last actions remain crisp');

  let onScroll = null;
  const doc = {
    body: {},
    querySelectorAll: () => [box],
    addEventListener(type, fn) { if (type === 'scroll') onScroll = fn; },
    removeEventListener(type, fn) { if (type === 'scroll' && onScroll === fn) onScroll = null; },
  };
  box.scrollTop = 0;
  const controller = setupScrollEdgeEffects({ document: doc, window: {}, MutationObserverImpl: null, ResizeObserverImpl: null });
  assert.deepEqual(box.dataset, { scrollBottom: 'true' });
  box.scrollTop = 50; onScroll({ target: box });
  assert.deepEqual(box.dataset, { scrollTop: 'true', scrollBottom: 'true' });
  controller.destroy();
  assert.equal(onScroll, null);

  assert.match(css, /--scroll-edge-top:/);
  assert.match(css, /--scroll-edge-bottom:/);
  assert.match(css, /--scroll-edge-both:/);
  const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-transparency: reduce)'));
  assert.match(reduced, /mask-image:\s*none/);
  assert.doesNotMatch(css, /#view-replay[^{]*mask-image|player-wrap[^{]*mask-image/, 'live video stage never receives scroll-edge masks');
});
