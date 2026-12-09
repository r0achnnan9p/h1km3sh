const DAY_MS = 86_400_000;
// Visual distance from the grab, in unscaled CSS pixels. Near the ruler is
// full-day speed; each step away halves that, and the last step is seconds.
const GEAR_DISTANCE = [28, 64, 108];
const FINE_PX_PER_SECOND = 10;

function gearIndex(distance) {
  if (distance < GEAR_DISTANCE[0]) return 0;
  if (distance < GEAR_DISTANCE[1]) return 1;
  if (distance < GEAR_DISTANCE[2]) return 2;
  return 3;
}

function gearRate(gear, width) {
  if (gear <= 0) return 1;
  if (gear === 1) return 0.5;
  if (gear === 2) return 0.25;
  return (1000 / FINE_PX_PER_SECOND) / (DAY_MS / width);
}

// One full-day ruler. A tap seeks to the pressed position. A horizontal drag
// accumulates from the time at press, and vertical distance only changes the
// rate. Changing rate re-anchors the current time so the playhead does not jump.
export function createPrecisionTimeline({ element, getTime, getBounds, getSpan = () => DAY_MS, getContext, onStart, onMove, onCommit, onCancel, onError = () => {} }) {
  let gesture = null, pendingCommit = null, sequence = 0, destroyed = false;
  const snap = value => {
    const { start, end } = getBounds();
    return Math.max(Math.ceil(start / 1000) * 1000, Math.min(Math.floor(end / 1000) * 1000, Math.round(value / 1000) * 1000));
  };
  const currentContext = current => getContext() === current.context && getSpan() === current.span;
  function release(current) { if (element.hasPointerCapture?.(current.id)) element.releasePointerCapture(current.id); }
  function cancel({ restore = true } = {}) {
    sequence++;
    const previous = gesture || pendingCommit; gesture = null; pendingCommit = null;
    if (!previous) return;
    release(previous);
    if (previous.started) onCancel({ restore: restore && currentContext(previous), time: previous.original });
  }
  function gearFor(current, event) {
    const scale = current.scale || 1;
    return gearIndex(Math.abs(event.clientY - current.y) / scale);
  }
  function preview(current, raw) {
    if (!current.started) { current.started = true; onStart(); }
    current.time = snap(raw);
    onMove({ time: current.time, span: current.span, gear: current.gear });
  }
  function scrub(current, event) {
    const gear = gearFor(current, event);
    if (gear !== current.gear) {
      current.anchorTime = current.time;
      current.anchorX = event.clientX;
      current.gear = gear;
    }
    const raw = current.anchorTime + (event.clientX - current.anchorX) * (DAY_MS / current.width) * gearRate(current.gear, current.width);
    preview(current, raw);
  }
  function verticalScroll(current, event) {
    if (current.claimed || !Number.isFinite(event.clientY)) return false;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    return Math.abs(dy) >= 8 * current.scale && Math.abs(dy) > Math.abs(dx);
  }
  function down(event) {
    if (destroyed || gesture || event.isPrimary === false || event.button != null && event.button !== 0) return;
    const rect = element.getBoundingClientRect(), span = getSpan(), time = getTime();
    if (!(rect.width > 0) || !Number.isFinite(span) || span <= 0 || !Number.isFinite(time) || !Number.isFinite(event.clientX)) return;
    const { start } = getBounds();
    const touched = start + (event.clientX - rect.left) / rect.width * DAY_MS;
    if (pendingCommit) cancel({ restore: false });
    sequence++;
    gesture = { id: event.pointerId, context: getContext(), original: time, time: snap(time), span,
      x: event.clientX, y: Number.isFinite(event.clientY) ? event.clientY : 0, left: rect.left, width: rect.width,
      scale: rect.width / (element.clientWidth || rect.width), pressedTime: snap(touched),
      anchorTime: time, anchorX: event.clientX, gear: 0, claimed: false, started: false };
  }
  function move(event) {
    const current = gesture; if (!current || current.id !== event.pointerId || !Number.isFinite(event.clientX)) return;
    if (!currentContext(current)) { cancel({ restore: false }); return; }
    if (!current.claimed) {
      if (verticalScroll(current, event)) { cancel(); return; }
      const dx = event.clientX - current.x, dy = Number.isFinite(event.clientY) ? event.clientY - current.y : 0;
      if (Math.abs(dx) < 6 * current.scale || Math.abs(dx) < Math.abs(dy)) return;
      current.claimed = true;
      current.anchorTime = current.original;
      current.anchorX = current.x;
      current.gear = gearFor(current, event);
      try { element.setPointerCapture?.(event.pointerId); } catch { /* mouse events still arrive without capture */ }
    }
    scrub(current, event);
    event.preventDefault();
  }
  function up(event) {
    const current = gesture; if (!current || current.id !== event.pointerId) return;
    if (!currentContext(current)) { cancel({ restore: false }); return; }
    if (!current.claimed) {
      if (verticalScroll(current, event)) { cancel(); return; }
      preview(current, current.pressedTime);
    }
    const time = current.time;
    gesture = null; pendingCommit = current; release(current); event.preventDefault();
    const version = sequence;
    Promise.resolve().then(() => {
      if (destroyed || version !== sequence) return;
      pendingCommit = null;
      if (!currentContext(current)) { onCancel({ restore: false, time: current.original }); return; }
      return onCommit(time);
    }).catch(onError);
  }
  const abort = event => { if (gesture?.id === event.pointerId) cancel(); };
  const listeners = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', abort], ['lostpointercapture', abort]];
  for (const [name, handler] of listeners) element.addEventListener(name, handler);
  return { cancel, destroy() { if (destroyed) return; cancel(); destroyed = true; for (const [name, handler] of listeners) element.removeEventListener(name, handler); } };
}
