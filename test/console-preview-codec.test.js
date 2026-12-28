import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { setButtonIcon } from '../public/ui-primitives.js';
import { normalizePreviewCodec } from '../lib/preview-config.js';

const script = fs.readFileSync(new URL('../public/console.js', import.meta.url), 'utf8');
const slice = (begin, end) => script.slice(script.indexOf(begin), script.indexOf(end, script.indexOf(begin)));

function helpers() {
  const context = vm.createContext({});
  vm.runInContext(slice('function dvrPreviewFormats(', 'function selectedDvrChannelInfo('), context);
  return context;
}

test('DVR format candidates drop compat only when bootstrap reports transcode disabled', () => {
  const h = helpers();
  const formats = options => [...h.dvrPreviewFormats(options)];
  assert.deepEqual(formats({ standardMp4: true, transcode: false }), ['hls', 'fmp4']);
  assert.deepEqual(formats({ standardMp4: false, transcode: false }), ['fmp4']);
  assert.deepEqual(formats({ live: true, standardMp4: true, transcode: false }), ['hls']);
  assert.deepEqual(formats({ live: true, standardMp4: false, transcode: false }), ['fmp4']);
  assert.deepEqual(formats({ standardMp4: true, transcode: true }), ['hls', 'fmp4', 'compat']);
  assert.deepEqual(formats({ live: true, standardMp4: false, transcode: true }), ['fmp4', 'compat']);
  assert.deepEqual(formats({ standardMp4: false, transcode: null }), ['fmp4', 'compat'], 'unknown server setting keeps the old list');
  assert.deepEqual(formats({ sdk: true, transcode: false }), ['sdk']);
  assert.deepEqual(formats({ sdk: true, live: true, standardMp4: false, transcode: false }), ['fmp4'], 'live never uses SDK');
});

test('client codec normalisation matches the server helper', () => {
  const h = helpers();
  for (const value of ['H.264', 'H.264+', 'H.265', 'H.265+', 'HEVC', 'Smart H.265', 'avc', 'MJPEG', '', null, 'h-265'])
    assert.equal(h.normalizeVideoCodec(value), normalizePreviewCodec(value), String(value));
});

test('preview codec follows the requested tracks: live uses substream + main, recordings use main', () => {
  const h = helpers();
  const channel = { id: '101', substreamId: '102', codec: 'H.265', substreamCodec: 'H.264' };
  assert.equal(h.dvrPreviewCodec(channel, false), 'hevc');
  assert.equal(h.dvrPreviewCodec(channel, true), 'unknown', 'mixed live candidates stay unknown, like the server');
  assert.equal(h.dvrPreviewCodec({ ...channel, substreamCodec: 'H.265+' }, true), 'hevc');
  assert.equal(h.dvrPreviewCodec({ id: '101', substreamId: null, codec: 'H.265', substreamCodec: '' }, true), 'hevc');
  assert.equal(h.dvrPreviewCodec(null, true), 'unknown');
});

test('HEVC gating requires both native and MSE support to be missing, and transcode off', () => {
  const h = helpers();
  const video = answer => ({ canPlayType: () => answer });
  const mse = supported => ({ isTypeSupported: () => supported });
  assert.equal(h.browserDecodesHevc(video(''), mse(false)), false);
  assert.equal(h.browserDecodesHevc(video(''), undefined), false);
  assert.equal(h.browserDecodesHevc(video('maybe'), mse(false)), true);
  assert.equal(h.browserDecodesHevc(video(''), mse(true)), true);
  assert.equal(h.browserDecodesHevc({ canPlayType() { throw new Error('x'); } }, mse(false)), false);
  assert.equal(h.hevcPreviewBlocked({ codec: 'hevc', transcode: false, decodesHevc: false }), true);
  assert.equal(h.hevcPreviewBlocked({ codec: 'hevc', transcode: false, decodesHevc: true }), false);
  assert.equal(h.hevcPreviewBlocked({ codec: 'hevc', transcode: true, decodesHevc: false }), false, 'compat transcode can still play it');
  assert.equal(h.hevcPreviewBlocked({ codec: 'hevc', transcode: null, decodesHevc: false }), false);
  assert.equal(h.hevcPreviewBlocked({ codec: 'unknown', transcode: false, decodesHevc: false }), false);
  assert.equal(h.undecodablePreviewNotice('hevc'), '当前浏览器无法解码该录像（H.265 / HEVC），请改用 MediaMTX 回放或直接导出成片。');
});

function harness({ safari = false, codec = 'H.265', canPlay = '' } = {}) {
  const notices = [], fetches = [], elements = new Map();
  const state = { date: '2026-09-30', cursorMs: 0, playRequestId: 0, playBounds: null, followPlayback: false, playbackSource: 'dvr', selectedCamera: 'D1',
    previewTranscode: false, segments: [{ start: '2026-09-30T12:00:00Z', duration: 90 }],
    dvrChannelCache: { 'dvr-id': { data: { channels: [{ id: '201', substreamId: '202', codec, substreamCodec: codec }] } } } };
  const start = Date.parse(state.segments[0].start);
  const video = { src: '', currentSrc: '', currentTime: 0, readyState: 0, paused: true, ended: false, hidden: true, error: null, canPlayType: () => canPlay,
    setAttribute() {}, removeAttribute(key) { if (key === 'src') this.src = ''; }, pause() { this.paused = true; }, load() { this.readyState = 0; }, play() { return new Promise(() => {}); } };
  const $ = id => { if (id === 'replay-player') return video; if (!elements.has(id)) elements.set(id, { value: id === 'dvr-channel' ? '201' : 'dvr-id', hidden: true, classList: { toggle() {} }, setAttribute() {} }); return elements.get(id); };
  const context = vm.createContext({ state, $, setButtonIcon, syncPlaybackStatus() {}, cancelReplayHold() {}, interruptTimelineScrub() {}, timelineLimit: () => start + 86400000, replayHoldButtons: [],
    AbortController, setTimeout: () => 1, clearTimeout() {}, hasPlaybackSelection: () => true, navigator: { userAgent: safari ? 'iPhone Safari/' : 'Chrome/' }, Date, Math, Number, URL, URLSearchParams,
    location: { href: 'http://test/' }, appPath: x => x, wallTime: String, crypto: { randomUUID: () => 'client-1' },
    fetch: (url, options) => { fetches.push({ url, body: JSON.parse(options.body) }); return Promise.resolve(); },
    segmentBounds: item => ({ start: Date.parse(item.start), end: Date.parse(item.start) + item.duration * 1000 }), updateCursor() {}, syncReplayToggle() {}, setPlaybackNotice: (...value) => notices.push(value) });
  for (const [begin, end] of [['function clearReplay(', 'function syncReplayToggle('], ['function syncReplayMute(', 'function selectTime('], ['function selectTime(', 'function setPlaybackNotice(']])
    vm.runInContext(slice(begin, end), context);
  return { context, state, video, notices, fetches, start };
}

test('undecodable HEVC source stream never issues a preview request (replay and live)', async () => {
  for (const live of [false, true]) {
    const h = harness();
    if (live) h.context.startDvrLive(); else await h.context.playAt(h.start);
    assert.equal(h.video.src, '', 'no preview URL is loaded');
    assert.equal(h.fetches.length, 0);
    assert.equal(h.state.previewFailed, true);
    assert.deepEqual(h.notices.at(-1), ['当前浏览器无法解码该录像（H.265 / HEVC），请改用 MediaMTX 回放或直接导出成片。', true]);
  }
});

test('HEVC with browser support, or H.264, proceeds with source-stream formats only', async () => {
  for (const options of [{ canPlay: 'probably' }, { codec: 'H.264' }]) {
    const h = harness(options); await h.context.playAt(h.start);
    const url = new URL(h.video.src, 'http://test');
    assert.equal(url.searchParams.get('format'), 'fmp4');
    assert.deepEqual([...h.state.playbackFormats], [], 'compat is not queued while transcode is off');
  }
});

test('when every source-stream format fails, the HLS preview is stopped and the codec notice shown', async () => {
  const h = harness({ safari: true, canPlay: 'maybe' }); await h.context.playAt(h.start);
  assert.equal(new URL(h.video.src, 'http://test').searchParams.get('format'), 'hls');
  h.video.currentSrc = h.video.src; h.context.handlePlaybackError();
  assert.equal(new URL(h.video.src, 'http://test').searchParams.get('format'), 'fmp4');
  assert.equal(h.fetches.length, 1, 'switching away from HLS stops its session');
  assert.equal(h.fetches[0].url, '/console/api/dvr-preview/stop');
  h.video.currentSrc = h.video.src; h.video.error = { code: 3 }; h.context.handlePlaybackError();
  assert.equal(h.video.src, '', 'progressive stream is dropped');
  assert.equal(h.state.previewFailed, true);
  assert.deepEqual(h.notices.at(-1), ['当前浏览器无法解码该录像（H.265 / HEVC），请改用 MediaMTX 回放或直接导出成片。', true]);
});

test('a failing live HLS source stream calls the stop endpoint before showing the notice', () => {
  const h = harness({ safari: true, codec: 'H.264' }); h.context.startDvrLive();
  assert.match(h.video.src, /\/live\?.*format=hls/);
  h.video.currentSrc = h.video.src; h.video.error = { code: 3 }; h.context.handlePlaybackError();
  assert.equal(h.fetches.length, 1); assert.equal(h.fetches[0].url, '/console/api/dvr-preview/stop');
  assert.equal(h.video.src, '');
  assert.deepEqual(h.notices.at(-1), ['当前浏览器无法解码该录像（H.264），请改用 MediaMTX 回放或直接导出成片。', true]);
});

test('network errors, timeouts and unsupported-source errors are not reported as a codec failure', () => {
  // null = HLS first-segment timeout (no MediaError); 2 = network; 4 = also raised for HTTP errors
  for (const error of [null, { code: 2 }, { code: 4 }]) {
    const h = harness({ safari: true, codec: 'H.264' }); h.context.startDvrLive();
    h.video.currentSrc = h.video.src; h.video.error = error; h.context.handlePlaybackError();
    const [message, isError] = h.notices.at(-1);
    assert.match(message, /^预览失败，请检查设备连接和网络/, JSON.stringify(error));
    assert.equal(isError, true);
    assert.equal(h.fetches[0].url, '/console/api/dvr-preview/stop', 'preview is still released');
    assert.equal(h.video.src, '');
    h.context.startDvrLive();
    assert.match(h.video.src, /format=hls/, 'retry issues a new preview request');
  }
});
