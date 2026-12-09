import { iconSvg } from '../public/ui-primitives.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../public/touch-controls.js', import.meta.url), 'utf8').replace(/^import .*;$/gm, '').replaceAll('export ', '');
function harness({ showFails = false, motion = false } = {}) {
  const closes = [], scrolls = [];
  let document;
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.attributes = {}; this.dataset = {}; this.props = new Map(); this.classes = new Set(); this.isConnected = true; this.disabled = false; this.offsetWidth = 320; this.style = { setProperty: (k,v) => this.props.set(k,v), getPropertyValue: k => this.props.get(k) || '', removeProperty: k => this.props.delete(k) }; this.classList = { add: k => this.classes.add(k), remove: k => this.classes.delete(k), contains: k => this.classes.has(k) }; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    matches() { return false; }
    setPointerCapture() {}
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(k,f) { (this.listeners[k] ||= []).push(f); }
    removeEventListener(k,f) { this.listeners[k] = (this.listeners[k] || []).filter(x => x !== f); }
    emit(k, target = this, fields = {}) { for (const f of this.listeners[k] || []) f({ target, preventDefault() {}, ...fields }); }
    focus(options) { document.activeElement = this; this.focusOptions = options; }
    showModal() { if (showFails) throw new Error('modal unavailable'); this.open = true; }
    close() { if (this.open) { this.open = false; closes.push(() => this.emit('close')); } }
    querySelectorAll(selector) {
      const tags = selector.split(',').map(tag => tag.trim());
      return this.children.flatMap(node => [...(tags.includes(node.tag) ? [node] : []), ...node.querySelectorAll(selector)]);
    }
  }
  const root = new Node('html'); root.clientHeight = 873;
  const previous = new Node('button');
  document = { documentElement: root, body: new Node('body'), activeElement: previous, createElement: tag => new Node(tag), querySelector: () => previous };
  const timers = [];
  const window = { innerHeight: 932, matchMedia: query => ({ matches: motion ? !String(query).includes('prefers-reduced-motion') : true }), scrollX: 0, scrollY: 150, scrollTo: (x,y) => scrolls.push([x,y]), addEventListener() {}, removeEventListener() {}, setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; }, clearTimeout(id) { if (timers[id - 1]) timers[id - 1].fn = () => {}; } };
  const context = vm.createContext({ iconSvg, document, window, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  vm.runInContext(source, context);
  return { context, document, root, previous, closes, scrolls, timers };
}
test('modal locks document scroll, focuses title, and restores original scroll and focus on close', () => {
  const h = harness(), sheet = h.context.openDialog('设置');
  assert.ok(h.root.classList.contains('dialog-scroll-locked')); assert.equal(h.root.style.getPropertyValue('--dialog-page-top'), '-150px');
  assert.equal(h.document.activeElement.tag, 'h2'); assert.equal(h.document.activeElement.tabIndex, -1);
  assert.equal(sheet.dialog.style.getPropertyValue('--dialog-viewport-height'), '932px');
  assert.equal(sheet.dialog.style.getPropertyValue('--dialog-keyboard-inset'), '0px', 'status-bar reporting difference is not a keyboard');
  sheet.close(); h.closes.shift()();
  assert.equal(h.root.classList.contains('dialog-scroll-locked'), false); assert.deepEqual(h.scrolls, [[0,150]]); assert.equal(h.document.activeElement, h.previous); assert.equal(h.previous.focusOptions.preventScroll, true);
});
test('late closing old dialog cannot unlock background or move focus out of replacement', () => {
  const h = harness(), first = h.context.openDialog('一'), second = h.context.openDialog('二');
  const focus = h.document.activeElement; assert.equal(first.dialog.open, false); assert.equal(second.dialog.open, true);
  h.closes.shift()(); assert.equal(h.document.activeElement, focus); assert.ok(h.root.classList.contains('dialog-scroll-locked')); assert.equal(h.scrolls.length, 0);
  second.close(); h.closes.shift()(); assert.equal(h.root.classList.contains('dialog-scroll-locked'), false); assert.equal(h.scrolls.length, 1);
});
test('dirty and pending dismissal keep modal and background lock until explicit safe close', () => {
  const h = harness(), sheet = h.context.openDialog('编辑');
  sheet.dialog.emit('input'); sheet.dialog.emit('cancel'); assert.equal(sheet.dialog.open, true); assert.match(sheet.error.textContent, /未保存/);
  sheet.setPending(true); sheet.dialog.emit('cancel'); assert.equal(sheet.dialog.open, true); assert.ok(h.root.classList.contains('dialog-scroll-locked'));
  sheet.setPending(false); sheet.dialog.emit('cancel');
  const [keep, discard] = sheet.dialog.children.at(-1).children;
  assert.equal(sheet.dialog.open, true);
  assert.equal(keep.attributes['aria-describedby'], sheet.error.id);
  assert.equal(keep, h.document.activeElement);
  discard.emit('click'); h.closes.shift()();
  assert.equal(h.root.classList.contains('dialog-scroll-locked'), false);
});
test('failed showModal does not leave page scroll locked', () => {
  const h = harness({ showFails: true }); assert.throws(() => h.context.openDialog('设置'), /modal unavailable/);
  assert.equal(h.root.classList.contains('dialog-scroll-locked'), false); assert.equal(h.document.body.children.length, 0); assert.equal(h.scrolls.length, 1);
});

test('a file picker cancel bubbling from an input cannot dismiss its settings dialog', () => {
  const h = harness(), sheet = h.context.openDialog('B站', '', { trackChanges: false });
  const file = h.document.createElement('input'); file.type = 'file'; sheet.content.append(file);
  sheet.dialog.emit('cancel', file);
  assert.equal(sheet.dialog.open, true); assert.equal(h.closes.length, 0);
  assert.ok(h.root.classList.contains('dialog-scroll-locked'));
  sheet.dialog.emit('cancel'); assert.equal(sheet.dialog.open, false);
});

test('a phone sheet pull dismisses clean content and keeps edits until explicit discard', () => {
  const h = harness();
  const pull = sheet => {
    const head = sheet.dialog.children[0];
    const start = { isPrimary: true, pointerType: 'touch', pointerId: 1, clientX: 60, clientY: 20 };
    head.emit('pointerdown', head, start);
    head.emit('pointerup', head, { ...start, clientY: 100 });
  };
  const clean = h.context.openDialog('设置');
  pull(clean); assert.equal(clean.dialog.open, false); h.closes.shift()();
  const dirty = h.context.openDialog('编辑', '', { initialDirty: true });
  pull(dirty); pull(dirty);
  assert.equal(dirty.dialog.open, true); assert.match(dirty.error.textContent, /未保存/);
  dirty.dialog.children[0].children[1].emit('click'); assert.equal(dirty.dialog.open, true);
  dirty.dialog.children.at(-1).children[1].emit('click'); assert.equal(dirty.dialog.open, false);
});

test('a guarded route change and repeated platform dismissals keep a dirty editor until explicit discard', () => {
  const h = harness(), sheet = h.context.openDialog('编辑');
  const input = h.document.createElement('input'); sheet.content.append(input); input.focus();
  sheet.dialog.emit('input', input);
  assert.equal(h.context.dismissActiveDialog(), false);
  const [keep] = sheet.dialog.children.at(-1).children;
  sheet.dialog.emit('cancel'); assert.equal(h.context.dismissActiveDialog(), false);
  assert.equal(sheet.actions.hidden, true); keep.emit('click');
  assert.equal(h.document.activeElement, input);
  assert.equal(sheet.actions.hidden, false); assert.equal(sheet.dialog.open, true);
  const select = h.document.createElement('select'), textarea = h.document.createElement('textarea');
  select.disabled = true; sheet.content.append(select, textarea);
  sheet.setPending(true); sheet.setPending(true); assert.equal(h.context.dismissActiveDialog(), false);
  assert.equal(textarea.disabled, true); sheet.setPending(false);
  assert.equal(select.disabled, true); assert.equal(textarea.disabled, false);
  assert.equal(h.context.dismissActiveDialog(), false);
  sheet.dialog.children.at(-1).children[1].emit('click');
  assert.equal(h.context.dismissActiveDialog(), true);
});

test('sheet dismissal plays the exit and a replacement or route change closes immediately', () => {
  const h = harness({ motion: true }), sheet = h.context.openDialog('设置');
  sheet.close();
  assert.equal(sheet.dialog.open, true);
  assert.equal(sheet.dialog.dataset.closing, 'true');
  assert.equal(h.timers.length, 1);
  sheet.dialog.emit('animationend', sheet.dialog, { animationName: 'motion-sheet-exit' });
  assert.equal(sheet.dialog.open, false);
  h.closes.shift()();
  const first = h.context.openDialog('一');
  const second = h.context.openDialog('二');
  assert.equal(first.dialog.open, false, 'a replacement dialog does not wait out the exit');
  assert.equal(second.dialog.open, true);
  second.close();
  assert.equal(second.dialog.dataset.closing, 'true');
  h.timers.at(-1).fn();
  assert.equal(second.dialog.open, false, 'the safety timer still closes if the animation event never arrives');
});

test('a phone sheet pull keeps the drag offset until the exit animation finishes', () => {
  const h = harness({ motion: true }), sheet = h.context.openDialog('设置');
  const head = sheet.dialog.children[0];
  const start = { isPrimary: true, pointerType: 'touch', pointerId: 1, clientX: 60, clientY: 20 };
  head.emit('pointerdown', head, start);
  head.emit('pointermove', head, { ...start, clientY: 100 });
  assert.equal(sheet.dialog.style.getPropertyValue('--sheet-drag-y'), '80px');
  head.emit('pointerup', head, { ...start, clientY: 100 });
  assert.equal(sheet.dialog.open, true);
  assert.equal(sheet.dialog.dataset.closing, 'true');
  assert.equal(sheet.dialog.style.getPropertyValue('--sheet-drag-y'), '80px');
  const dirty = h.context.openDialog('编辑', '', { initialDirty: true });
  assert.equal(sheet.dialog.open, false);
  dirty.dialog.children[0].emit('pointerdown', dirty.dialog.children[0], start);
  dirty.dialog.children[0].emit('pointermove', dirty.dialog.children[0], { ...start, clientY: 100 });
  dirty.dialog.children[0].emit('pointerup', dirty.dialog.children[0], { ...start, clientY: 100 });
  assert.equal(dirty.dialog.open, true);
  assert.equal(dirty.dialog.dataset.closing, undefined);
  assert.equal(dirty.dialog.style.getPropertyValue('--sheet-drag-y'), '');
});
