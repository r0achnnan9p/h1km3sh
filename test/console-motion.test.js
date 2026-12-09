import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setButtonIcon } from '../public/ui-primitives.js';
import { createTaskFeed } from '../public/task-presentation.js';

const script = fs.readFileSync(new URL('../public/console.js', import.meta.url), 'utf8');

function dot() {
  const classes = new Set();
  return {
    offsetWidth: 6,
    classList: {
      classes,
      toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
    },
  };
}

test('scrub gears tick only when the rate changes and keep the active dot', () => {
  const dots = [dot(), dot(), dot(), dot()];
  const gears = { hidden: true, dataset: {}, children: dots };
  const overlay = { classList: { add() {}, remove() {} } };
  const nodes = {
    'scrub-time-overlay': overlay,
    'scrub-time-value': { textContent: '' },
    'scrub-date-value': { textContent: '' },
    'scrub-gears': gears,
  };
  const context = vm.createContext({
    $: id => nodes[id], wallTime: () => '2026-09-30 12:00:00', state: {}, clearTimeout() {}, setTimeout() { return 1; },
  });
  vm.runInContext(script.slice(script.indexOf('function showScrubTime('), script.indexOf('function jumpToTimelineTime(')), context);
  context.showScrubTime(0, 0);
  assert.equal(gears.hidden, false);
  assert.ok(dots[0].classList.classes.has('active'));
  assert.ok(dots[0].classList.classes.has('gear-tick'));
  dots[0].classList.classes.delete('gear-tick');
  context.showScrubTime(1000, 0);
  assert.equal(dots[0].classList.classes.has('gear-tick'), false, 'the same gear does not replay the tick');
  context.showScrubTime(1000, 2);
  assert.equal(dots[0].classList.classes.has('active'), false);
  assert.ok(dots[2].classList.classes.has('active'));
  assert.ok(dots[2].classList.classes.has('gear-tick'));
  assert.equal(nodes['scrub-time-value'].textContent, '12:00:00');
});

function loadIsolated(name) {
  const start = script.indexOf(`function ${name}(`);
  const lineEnd = script.indexOf('\n', start);
  const end = script.indexOf('\n}', lineEnd) + 2;
  return script.slice(start, end);
}
test('playback icons pop only after the first paint and only when the glyph changes', () => {
  const make = () => {
    const node = { hidden: false, disabled: false, dataset: {}, classes: new Set(), offsetWidth: 44, textContent: '', title: '', setAttribute() {} };
    node.classList = { add: name => node.classes.add(name), remove: name => node.classes.delete(name), toggle() {} };
    return node;
  };
  const video = make(); video.paused = true; video.ended = false; video.error = null; video.hidden = false; video.muted = true;
  const transport = make(), mute = make();
  const nodes = new Map([['replay-player', video], ['transport-toggle', transport], ['playback-mute', mute]]);
  const $ = id => nodes.get(id) || nodes.set(id, make()).get(id);
  let reduced = false;
  const context = vm.createContext({
    $, setButtonIcon, state: { previewMode: 'replay', previewFailed: false, segments: [{}] },
    hasPlaybackSelection: () => true, syncPlaybackStatus() {}, syncReplayWorkbench() {},
    matchMedia: () => ({ matches: reduced }),
  });
  vm.runInContext(loadIsolated('syncReplayToggle'), context);
  vm.runInContext(loadIsolated('syncReplayMute'), context);
  context.syncReplayToggle();
  assert.equal(transport.classes.has('icon-swap'), false);
  context.syncReplayToggle();
  assert.equal(transport.classes.has('icon-swap'), false);
  video.paused = false;
  context.syncReplayToggle();
  assert.ok(transport.classes.has('icon-swap'));
  assert.equal(mute.classes.has('icon-swap'), false, 'an unchanged mute glyph does not pop on every playback refresh');
  reduced = true;
  video.paused = true;
  context.syncReplayToggle();
  assert.equal(transport.classes.has('icon-swap'), false);
});

test('task cards arrive only after the feed has painted once', () => {
  const list = { children: [], querySelectorAll: () => [], contains: () => false, insertBefore(node) { if (!this.children.includes(node)) this.children.push(node); } };
  const scroller = { hidden: true, scrollTop: 0, addEventListener() {}, getClientRects: () => [] };
  const sentinel = { hidden: false, textContent: '' };
  const feed = createTaskFeed({
    list, scroller, sentinel, groupDates: false, decorateTime: false, document: { createElement: () => ({}) },
    observerFactory: () => ({ observe() {} }),
    makeCard: task => {
      const classes = new Set();
      return { className: 'task-card', dataset: {}, text: task.id, classes, classList: { add: name => classes.add(name) }, outerHTML: task.id };
    },
  });
  feed.update([{ id: 'first', status: 'completed', createdAt: 1 }]);
  assert.equal(list.children[0].classes.has('motion-arrive'), false);
  feed.update([{ id: 'first', status: 'completed', createdAt: 1 }, { id: 'next', status: 'queued', createdAt: 2 }]);
  const arrived = list.children.find(card => card.text === 'next');
  assert.ok(arrived.classes.has('motion-arrive'));
  assert.equal(list.children.find(card => card.text === 'first').classes.has('motion-arrive'), false);
});
