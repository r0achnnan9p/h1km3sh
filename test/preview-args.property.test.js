// Feature: server-pwa-api-contract, Property 6: 转码关闭时不出现视频编码器
// **Validates: Requirements 7.1, 7.2**
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { dvrPreviewArgs, dvrRtspUrl } from '../lib/dvr-preview-stream.js';
import { dvrHlsArgs, DVR_HLS_MAX_SECONDS, DVR_LIVE_HLS_MAX_SECONDS } from '../lib/dvr-hls-preview.js';
import { createSdkAdapter } from '../lib/dvr-sdk.js';

const RUNS = { numRuns: 100 };
const ENCODER = /^(libx26[45]|libvpx.*|libaom-av1|h264_.+|hevc_.+)$/;
const device = { id: 'b88a6eb6-967c-47bd-b75f-1e61c85d873b', ip: '192.0.2.1', username: 'private-user', password: 'private-secret' };
const DAY_MS = Date.UTC(2026, 9, 1) - 8 * 3600000; // 2026-10-01 00:00 recorder wall clock (+08:00).

const codecHint = fc.constantFrom('h264', 'hevc', 'unknown');
// Main/sub stream IDs as the routes accept them (`^\d{1,8}$`), e.g. 101, 3202.
const channel = fc.tuple(fc.integer({ min: 1, max: 64 }), fc.constantFrom('01', '02')).map(([n, s]) => `${n}${s}`);
const startMs = fc.integer({ min: 0, max: 86_399 }).map(s => DAY_MS + s * 1000);

function assertCopyOnly(args, codec) {
  assert.ok(args.every(a => typeof a === 'string'));
  const videoCodecs = args.flatMap((a, i) => ['-c:v', '-codec:v', '-vcodec'].includes(a) ? [args[i + 1]] : []);
  assert.ok(videoCodecs.length >= 1, 'missing -c:v');
  assert.deepEqual([...new Set(videoCodecs)], ['copy']);
  assert.ok(!args.includes('-vf') && !args.includes('-filter:v') && !args.includes('-filter_complex'), 'video filter present');
  assert.ok(!args.some(a => ENCODER.test(a)), 'video encoder present');
  const tagged = args.some((a, i) => a === '-tag:v' && args[i + 1] === 'hvc1');
  assert.equal(tagged, codec === 'hevc', `hvc1 tag must appear iff codec is hevc (codec=${codec})`);
}

test('Property 6: DVR fMP4 preview args copy video when transcode is off', () => {
  fc.assert(fc.property(channel, startMs, fc.integer({ min: 1, max: 600 }), codecHint, fc.constantFrom(undefined, false),
    (ch, start, duration, codec, transcode) => {
      const url = dvrRtspUrl(device, ch, { startMs: start, duration });
      assertCopyOnly(dvrPreviewArgs(url, duration, 'fmp4', { transcode, codec }), codec);
    }), RUNS);
});

test('Property 6: DVR historical and live HLS args copy video into fMP4 when transcode is off', () => {
  fc.assert(fc.property(channel, startMs, fc.boolean(), codecHint, fc.double({ min: 0.5, max: 1, noNaN: true }),
    (ch, start, live, codec, fraction) => {
      const max = live ? DVR_LIVE_HLS_MAX_SECONDS : DVR_HLS_MAX_SECONDS;
      const duration = Math.max(0.5, Math.min(max, fraction * max));
      const url = dvrRtspUrl(device, ch, live ? { live: true } : { startMs: start, duration });
      const args = dvrHlsArgs(url, duration, path.join(os.tmpdir(), 'hls-session'), { live, transcode: false, codec });
      assertCopyOnly(args, codec);
      assert.equal(args[args.indexOf('-hls_segment_type') + 1], 'fmp4');
      assert.equal(args.includes('-re'), !live);
    }), RUNS);
});

// SDK previews build their ffmpeg vector internally from the probed source codec,
// so the arg vector is captured through the adapter's injected spawn, as in
// test/dvr-sdk.test.js. Preview accepts only h264/hevc sources; there is no
// caller-side 'unknown' hint on this path.
function fakeSdkSpawn(sourceCodec, duration) {
  const calls = [];
  const probe = JSON.stringify({ streams: [{ codec_type: 'video', codec_name: sourceCodec, duration: String(duration) }], format: { duration: String(duration) } });
  const spawn = (binary, args) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => true;
    let input = '';
    child.stdin.on('data', chunk => { input += chunk; });
    const call = { binary, args }; calls.push(call);
    const done = (data = '') => { child.stdout.write(data); child.emit('close', 0); };
    child.stdin.on('finish', () => Promise.resolve().then(async () => {
      if (binary === 'python') {
        const payload = JSON.parse(input); await fs.writeFile(payload.output, Buffer.alloc(5));
        done(JSON.stringify({ ok: true, bytes: 5, sdkChannel: 1, requestedStart: payload.start, requestedEnd: payload.end }));
      } else if (binary === 'probe') done(probe);
      else { if (!args.includes('null')) await fs.writeFile(args.at(-1), 'mp4'); done(); }
    }).catch(error => { child.emit('error', error); child.emit('close', 1); }));
    return child;
  };
  return { spawn, calls };
}
const curlDigest = async (_d, _u, _p, url) => url.endsWith('/101')
  ? '<StreamingChannel><id>101</id><Video><videoInputChannelID>1</videoInputChannelID></Video></StreamingChannel>'
  : '<AdminAccessProtocolList><AdminAccessProtocol><protocol>DEV_MANAGE</protocol><portNo>8000</portNo><enabled>true</enabled></AdminAccessProtocol></AdminAccessProtocolList>';
const compact = ms => new Date(ms + 8 * 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

test('Property 6: SDK preview remux copies video when transcode is off', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-args-sdk-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let n = 0;
  await fc.assert(fc.asyncProperty(fc.constantFrom('h264', 'hevc'), fc.integer({ min: 1, max: 30 }), startMs, fc.constantFrom(undefined, false),
    async (codec, duration, start, transcode) => {
      const fake = fakeSdkSpawn(codec, duration);
      const sdk = createSdkAdapter({ env: { HIKVISION_SDK_DIR: '/opt/hik-sdk', HIKVISION_SDK_DEVICE_IDS: device.id, PATH: '/usr/bin' },
        spawn: fake.spawn, pythonPath: 'python', ffmpeg: 'mpeg', ffprobe: 'probe' });
      const outputFile = path.join(dir, `preview-${n++}.mp4`);
      await sdk.sdkDownloadMp4({ device, channel: '101', startTime: compact(start), endTime: compact(start + duration * 1000),
        outputFile, curlDigest, preview: true, ...(transcode === undefined ? {} : { transcode }) });
      const remux = fake.calls.find(c => c.binary === 'mpeg' && !c.args.includes('null'));
      assert.ok(remux, 'remux ffmpeg was not spawned');
      assertCopyOnly(remux.args, codec);
      await fs.rm(outputFile, { force: true });
    }), RUNS);
});
