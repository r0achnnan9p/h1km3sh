import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPreviewConfig, normalizePreviewCodec, previewCodecForTracks } from '../lib/preview-config.js';

test('ISAPI 编码名归一化为 h264 | hevc | unknown', () => {
  for (const value of ['H.265', 'H.265+', 'h265', 'HEVC', 'Smart H.265']) assert.equal(normalizePreviewCodec(value), 'hevc', value);
  for (const value of ['H.264', 'H.264+', 'h264', 'AVC']) assert.equal(normalizePreviewCodec(value), 'h264', value);
  for (const value of ['', 'MJPEG', 'SVAC', undefined, null, 265]) assert.equal(normalizePreviewCodec(value), 'unknown', String(value));
});

test('候选轨道编码一致时给出编码，不一致或缺少缓存时为 unknown', () => {
  const info = { id: '101', codec: 'H.265', substreamId: '102', substreamCodec: 'H.264' };
  assert.equal(previewCodecForTracks(info, ['101']), 'hevc');
  assert.equal(previewCodecForTracks(info, ['102']), 'h264');
  assert.equal(previewCodecForTracks(info, ['102', '101']), 'unknown');
  assert.equal(previewCodecForTracks({ ...info, substreamCodec: 'H.265+' }, ['102', '101']), 'hevc');
  assert.equal(previewCodecForTracks(undefined, ['101']), 'unknown');
  assert.equal(previewCodecForTracks(info, []), 'unknown');
});

test('未设置 HIKCLIP_PREVIEW_TRANSCODE 时转码默认关闭', () => {
  assert.deepEqual(readPreviewConfig({}), { transcode: false });
});

test('HIKCLIP_PREVIEW_TRANSCODE=1 时显式开启转码', () => {
  assert.deepEqual(readPreviewConfig({ HIKCLIP_PREVIEW_TRANSCODE: '1' }), { transcode: true });
});

test('非 "1" 的取值不会开启转码', () => {
  for (const value of ['0', 'true', 'yes', '', ' 1', '1 ']) {
    assert.deepEqual(readPreviewConfig({ HIKCLIP_PREVIEW_TRANSCODE: value }), { transcode: false }, value);
  }
});
