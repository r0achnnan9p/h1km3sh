import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCameraJob } from '../lib/camera-jobs.js';

for (const operation of ['snapshot', 'timeline']) {
  test(`${operation} 本地缺失时复用同一个海康任务素材`, async () => {
    const calls = [];
    const args = operation === 'snapshot' ? { camera: 'door', datetime: '2026-09-24 20:00' }
      : { camera: 'door', date: '2026-09-24', start: '20:00', count: 36, interval: 60 };
    const reservation = { taskId: 'one-task' };
    const job = prepareCameraJob(operation, args, {
      resolveCamera: () => ({ camera: { channel: '101' }, device: { id: 'dvr', ip: '192.0.2.1' } }),
      archive: { hasRecording: async () => ({ exists: false }), snapshotFromClip: async (...args) => calls.push(args),
        createTimelineSheet: async (...args) => calls.push(args) },
      startHikvision: async (options) => { calls.push(options); return 'fixture.mp4'; },
    });
    const selected = await job.execute({ signal: new AbortController().signal, outputFile: 'out.png', reservation });
    assert.equal(selected.source, 'hikvision');
    assert.equal(calls[0].reservation, reservation);
    assert.equal(calls[0].method, operation === 'snapshot' ? 'rtspclip' : 'mp4download');
    assert.equal(calls.length, 2);
  });
}

