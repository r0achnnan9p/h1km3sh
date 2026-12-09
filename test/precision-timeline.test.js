import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrecisionTimeline } from '../public/precision-timeline.js';

function fixture({ time = 43_200_000, start = 0, end = 86_399_000, width = 360, clientWidth = width } = {}) {
  const listeners = new Map(), windowListeners = new Map(), events = [], commits = [], captures = new Set();
  let context = 'camera-a/day-a', span = 86_400_000;
  const view = {
    addEventListener(name, fn) { const list = windowListeners.get(name) || []; list.push(fn); windowListeners.set(name, list); },
    removeEventListener(name, fn) { const list = (windowListeners.get(name) || []).filter(item => item !== fn); if (list.length) windowListeners.set(name, list); else windowListeners.delete(name); },
  };
  const element = {
    clientWidth,
    ownerDocument: { defaultView: view },
    contains(node) { return node === element; },
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
    getBoundingClientRect: () => ({ left: 10, width }),
    setPointerCapture(id) { captures.add(id); },
    hasPointerCapture: id => captures.has(id),
    releasePointerCapture(id) { captures.delete(id); listeners.get('lostpointercapture')?.({ pointerId: id }); },
  };
  const api = createPrecisionTimeline({
    element, getTime: () => time, getBounds: () => ({ start, end }), getSpan: () => span, getContext: () => context,
    onStart: () => events.push({ type: 'start' }),
    onMove(data) { time = data.time; events.push({ type: 'move', ...data }); },
    onCommit(value) { commits.push(value); },
    onCancel(data) { if (data.restore) time = data.time; events.push({ type: 'cancel', ...data }); },
  });
  const makeEvent = data => ({ pointerId: 1, button: 0, isPrimary: true, clientX: 10 + width / 2, clientY: 400,
    prevented: false, preventDefault() { this.prevented = true; }, ...data });
  const emit = (name, data = {}) => {
    const event = makeEvent(data);
    listeners.get(name)?.(event); return event;
  };
  const emitWindow = (name, data = {}) => {
    const event = makeEvent(data);
    for (const fn of windowListeners.get(name) || []) fn(event);
    return event;
  };
  return { api, emit, emitWindow, events, commits, captures, listeners, windowListeners, time: () => time,
    setSpan: value => span = value, setContext: value => context = value, setTime: value => time = value };
}

const settle = () => Promise.resolve();
const dayDelta = (dx, width, rate = 1) => dx * (86_400_000 / width) * rate;

test('尺外松手清掉未捕获手势，再次点按使用新的按下位置', async () => {
  const h = fixture();
  h.emit('pointerdown', { clientX: 100 });
  const outside = h.emitWindow('pointerup', { clientX: 400, clientY: 400, target: {} });
  await settle();
  assert.equal(outside.prevented, false);
  assert.equal(h.commits.length, 0);
  assert.equal(h.events.length, 0);
  h.emit('pointerdown', { clientX: 280 });
  h.emit('pointerup', { clientX: 280 });
  await settle();
  assert.deepEqual(h.commits, [64_800_000]);
});

test('错过松手时下一次按下替换旧手势，不会提交上一次的位置', async () => {
  const h = fixture();
  h.emit('pointerdown', { clientX: 100 });
  h.emit('pointerdown', { clientX: 280 });
  h.emit('pointerup', { clientX: 280 });
  await settle();
  assert.deepEqual(h.commits, [64_800_000]);
});

test('窗口上的竖滑仍不拦截页面，也不提交', async () => {
  const h = fixture();
  h.emit('pointerdown');
  const moved = h.emitWindow('pointermove', { clientX: 192, clientY: 460, target: {} });
  h.emitWindow('pointerup', { clientX: 192, clientY: 460, target: {} });
  await settle();
  assert.equal(moved.prevented, false);
  assert.equal(h.commits.length, 0);
  assert.equal(h.events.length, 0);
});

test('全天点按按00–24的绝对位置定位，1px抖动和松手坐标不会改写候选', async () => {
  const h = fixture(); h.emit('pointerdown', { clientX: 100 });
  h.emit('pointermove', { clientX: 101 }); assert.equal(h.events.length, 0);
  const release = h.emit('pointerup', { clientX: 300 }); await settle();
  assert.deepEqual(h.commits, [21_600_000]); assert.equal(h.time(), 21_600_000);
  assert.equal(h.events.filter(event => event.type === 'start').length, 1);
  assert.equal(release.prevented, true);
  assert.equal(h.captures.size, 0);
});

test('横拖从按下时的时间相对累加，向右时间增加，松手不读取最终坐标', async () => {
  const h = fixture(); h.emit('pointerdown', { clientX: 100 });
  h.emit('pointermove', { clientX: 112 });
  assert.equal(h.time(), 43_200_000 + dayDelta(12, 360));
  assert.equal(h.events.at(-1).gear, 0);
  h.emit('pointermove', { clientX: 130.4 }); const shown = h.time();
  assert.equal(shown % 1000, 0); assert.equal(h.commits.length, 0);
  h.emit('pointerup', { clientX: 360 }); await settle();
  h.emit('lostpointercapture'); h.emit('pointerup'); await settle();
  assert.deepEqual(h.commits, [shown]);
});

test('四档按离抓取点的竖向距离切换，换档锁住当时的时间再按新比例累加', async () => {
  const h = fixture(); h.emit('pointerdown', { clientX: 190, clientY: 400 });
  h.emit('pointermove', { clientX: 202, clientY: 400 });
  const high = h.time();
  assert.equal(high, 43_200_000 + dayDelta(12, 360));
  h.emit('pointermove', { clientX: 202, clientY: 440 });
  assert.equal(h.time(), high, '进入半速时不能跳');
  assert.equal(h.events.at(-1).gear, 1);
  h.emit('pointermove', { clientX: 222, clientY: 440 });
  const half = h.time();
  assert.equal(half, high + dayDelta(20, 360, 0.5));
  h.emit('pointermove', { clientX: 222, clientY: 470 });
  assert.equal(h.time(), half); assert.equal(h.events.at(-1).gear, 2);
  h.emit('pointermove', { clientX: 242, clientY: 470 });
  const quarter = h.time();
  assert.equal(quarter, half + dayDelta(20, 360, 0.25));
  h.emit('pointermove', { clientX: 242, clientY: 520 });
  assert.equal(h.time(), quarter); assert.equal(h.events.at(-1).gear, 3);
  h.emit('pointermove', { clientX: 252, clientY: 520 });
  assert.equal(h.time(), quarter + 1000, '精细档 10px 为 1 秒');
  h.emit('pointermove', { clientX: 252, clientY: 400 });
  assert.equal(h.time(), quarter + 1000, '回到高速时也不能跳');
  h.emit('pointermove', { clientX: 262, clientY: 400 });
  assert.equal(h.time(), quarter + 1000 + dayDelta(10, 360));
  h.emit('pointerup'); await settle();
  assert.equal(h.commits.length, 1);
});

test('换档前已经产生的横移留在旧档，松手前可以来回换档', async () => {
  const h = fixture(); h.emit('pointerdown');
  h.emit('pointermove', { clientX: 200 });
  const high = h.time();
  h.emit('pointermove', { clientX: 210, clientY: 520 });
  assert.equal(h.events.at(-1).gear, 3);
  assert.equal(h.time(), high, '越过档位的那一下先锁时间');
  h.emit('pointermove', { clientX: 220, clientY: 520 });
  assert.equal(h.time(), high + 1000);
  h.emit('pointermove', { clientX: 220, clientY: 400 });
  h.emit('pointermove', { clientX: 230, clientY: 400 });
  assert.equal(h.events.at(-1).gear, 0);
  assert.equal(h.time(), high + 1000 + dayDelta(10, 360));
});

test('慢拖在精细档保留总位移，不足 1 秒的增量不会丢掉', async () => {
  const h = fixture(); h.emit('pointerdown');
  h.emit('pointermove', { clientX: 200 });
  h.emit('pointermove', { clientX: 200, clientY: 520 });
  const locked = h.time();
  for (let clientX = 201; clientX <= 214; clientX++) h.emit('pointermove', { clientX, clientY: 520 });
  assert.equal(h.time(), locked + 1000);
  assert.ok(h.events.filter(event => event.type === 'move').every(event => event.time % 1000 === 0));
  h.emit('pointerup'); await settle(); assert.deepEqual(h.commits, [locked + 1000]);
});

test('一开始竖滑交给页面，横拖开始后竖向移动不再取消', async () => {
  const scroll = fixture(); const down = scroll.emit('pointerdown', { clientX: 190 });
  const moved = scroll.emit('pointermove', { clientX: 192, clientY: 420 });
  scroll.emit('pointermove', { clientX: 280, clientY: 420 });
  scroll.emit('pointerup', { clientX: 280, clientY: 420 }); await settle();
  assert.equal(scroll.events.length, 0); assert.equal(scroll.commits.length, 0);
  assert.equal(down.prevented, false); assert.equal(moved.prevented, false);

  const scrub = fixture(); scrub.emit('pointerdown');
  scrub.emit('pointermove', { clientX: 210 });
  const locked = scrub.time();
  const vertical = scrub.emit('pointermove', { clientX: 210, clientY: 20 });
  assert.equal(vertical.prevented, true);
  assert.equal(scrub.time(), locked); assert.equal(scrub.events.at(-1).type, 'move');
  assert.equal(scrub.events.some(event => event.type === 'cancel'), false);
  scrub.emit('pointerup'); await settle();
  assert.deepEqual(scrub.commits, [locked]);
});

test('缩放后的可见宽度决定高速比例，死区和档位按同一缩放收缩', async () => {
  const h = fixture({ width: 180, clientWidth: 360 });
  h.emit('pointerdown'); h.emit('pointermove', { clientX: 106 });
  assert.equal(h.time(), 43_200_000 + dayDelta(6, 180));
  h.emit('pointermove', { clientX: 106, clientY: 414 });
  assert.equal(h.events.at(-1).gear, 1, '视觉 14px 在一半缩放下相当于 28px');
  h.emit('pointerup'); await settle();
});

test('拖到日期两端停在有效整秒，精细档也不会越界', async () => {
  const early = fixture({ time: 1000 }); early.emit('pointerdown', { clientX: 190 });
  early.emit('pointermove', { clientX: 20 }); early.emit('pointerup'); await settle();
  assert.deepEqual(early.commits, [0]);
  const late = fixture({ end: 10_500, time: 10_000 }); late.emit('pointerdown');
  late.emit('pointermove', { clientX: 210 });
  late.emit('pointermove', { clientX: 210, clientY: 520 });
  late.emit('pointermove', { clientX: 300, clientY: 520 }); late.emit('pointerup'); await settle();
  assert.deepEqual(late.commits, [10_000]);
});

test('全天末端点按为 23:59:59，今日未来粗选夹到最新有效秒', async () => {
  for (const end of [86_399_999, 10_500]) {
    const h = fixture({ end }); h.emit('pointerdown', { clientX: 370 }); h.emit('pointerup'); await settle();
    assert.deepEqual(h.commits, [Math.floor(end / 1000) * 1000]);
  }
});

test('非主指针、鼠标右键和无录像或零宽轨道不能创建提交', async () => {
  for (const options of [{ pointerId: 2, isPrimary: false }, { button: 2 }]) {
    const h = fixture(); h.emit('pointerdown', options); h.emit('pointerup', options); await settle();
    assert.equal(h.events.length, 0); assert.equal(h.commits.length, 0);
  }
  for (const options of [{ time: NaN }, { width: 0 }]) {
    const h = fixture(options); h.emit('pointerdown'); h.emit('pointermove', { clientX: 100 }); h.emit('pointerup'); await settle();
    assert.equal(h.events.length, 0); assert.equal(h.commits.length, 0);
  }
});

test('第二根手指不能移动、结束或取消主指针，指针丢失后恢复且不提交', async () => {
  const h = fixture(); h.emit('pointerdown'); h.emit('pointermove', { clientX: 202 });
  const shown = h.time();
  h.emit('pointerdown', { pointerId: 2 }); h.emit('pointermove', { pointerId: 2, clientX: 350 });
  h.emit('pointerup', { pointerId: 2 }); h.emit('pointercancel', { pointerId: 2 });
  assert.equal(h.time(), shown); assert.equal(h.commits.length, 0);
  h.emit('lostpointercapture'); assert.equal(h.time(), 43_200_000); assert.equal(h.events.at(-1).restore, true);
  h.emit('pointerup'); await settle(); assert.equal(h.commits.length, 0);
});

test('活动手势和待提交微任务遇到上下文或跨度改变都不能播放旧时间', async () => {
  for (const released of [false, true]) {
    for (const change of [h => h.setContext('camera-b/day-b'), h => h.setSpan(300_000)]) {
      const h = fixture(); h.emit('pointerdown'); h.emit('pointermove', { clientX: 202 });
      if (released) h.emit('pointerup'); change(h); h.emit('pointerup'); await settle();
      assert.equal(h.commits.length, 0); assert.equal(h.events.at(-1).restore, false);
    }
  }
});

test('释放后 cancel 或 destroy 阻止旧提交并回退，destroy 解除全部事件', async () => {
  for (const method of ['cancel', 'destroy']) {
    const h = fixture(); h.emit('pointerdown', { clientX: 100 }); h.emit('pointerup'); h.api[method](); await settle();
    assert.equal(h.commits.length, 0); assert.equal(h.time(), 43_200_000); assert.equal(h.events.at(-1).restore, true);
    if (method === 'destroy') assert.equal(h.listeners.size, 0);
  }
});
