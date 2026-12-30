import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createUploadQueue } from '../lib/match-workflow.js';
import { createCloud189Queue } from '../lib/cloud189-queue.js';
import { uploadHistory } from '../lib/console-task-counts.js';
import { listOutputLibrary } from '../lib/output-library.js';

test('跨平台历史上限不隐藏旧待核实记录、原任务及重投进度，B站未决单独保护', t => {
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-history-'));
  t.after(() => fs.rmSync(downloadsDir, { recursive: true, force: true }));
  const filename = 'clip.mp4';
  fs.writeFileSync(path.join(downloadsDir, filename), 'fixture');
  const uploadQueue = createUploadQueue(downloadsDir, { getConnectionGeneration: () => 'b'.repeat(32) });
  const cloud189Queue = createCloud189Queue(downloadsDir);
  const save = (folder, job) => {
    const dir = path.join(downloadsDir, folder, 'jobs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, job.id + '.json'), JSON.stringify(job));
  };
  const original = { ...uploadQueue.prepare({ filename, title: '原稿', tid: 249, tags: ['足球'], onlySelf: true }),
    status: 'unknown', uploadPhase: 'remote_started', progress: 28.6, createdAt: '2024-01-01' };
  save('biliup_work', original);
  const cloud = { id: randomUUID(), filename, status: 'unknown', uploadPhase: 'remote_started', createdAt: '2024-01-01' };
  save('cloud189_work', cloud);
  for (const folder of ['biliup_work', 'cloud189_work']) {
    for (let i = 0; i < 70; i++) save(folder, { id: randomUUID(), status: 'completed', createdAt: '2026-01-01' });
  }
  assert.ok(uploadQueue.list({ limit: 50 }).some(job => job.id === original.id && job.recoveryAvailable));
  const source = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const part = (a, b) => source.slice(source.indexOf(a), source.indexOf(b));
  const api = vm.createContext({ downloadsDir, uploadHistory, uploadQueue, cloud189Queue, listOutputLibrary,
    mediaJobs: { outputAliases: () => new Map() }, getInProgressOutputFilenames: () => new Set(),
    outputRenames: { isBusy: () => false }, outputExportBusy: () => false });
  vm.runInContext(part('function consoleOutputs()', 'function renameManagedOutput(')
    + part('function outputBusy(', 'function consoleIntegrations('), api);
  const find = id => api.consoleUploadJobs().find(job => job.id === id);
  assert.equal(find(cloud.id).provider, 'cloud189');
  assert.equal(find(original.id).provider, 'bilibili');
  const [file] = api.consoleOutputs();
  assert.ok(file.busy);
  assert.equal(file.busyReason, 'bilibili-verification');
  assert.deepEqual(file.bilibiliPending, [{ id: original.id, progress: 28.6 }]);
  assert.equal(api.outputBusy(file, { allowCloudUncertainty: true }), true);
  const retry = { ...original, id: randomUUID(), retryOf: original.id, status: 'queued', progress: null, createdAt: '2025-01-01' };
  save('biliup_work', retry);
  assert.equal(find(original.id).retriedBy, retry.id);
  assert.equal(find(original.id).recoveryAvailable, false);
  assert.equal(find(retry.id).status, 'queued');
  save('biliup_work', { ...retry, status: 'uploading', progress: 37 });
  assert.equal(find(retry.id).progress, 37);
  assert.equal(find(original.id).progress, 28.6);
  assert.equal(api.consoleOutputs()[0].uploads.bilibili.progress, 37);
  assert.equal(api.outputBusy(file, { allowCloudUncertainty: true }), true);
  save('biliup_work', { ...retry, status: 'completed' });
  assert.equal(find(retry.id).retryOf, original.id);
  assert.equal(api.consoleOutputs()[0].busyReason, 'verification');
  assert.equal(api.outputBusy(file, { allowCloudUncertainty: true }), false);
  assert.equal(api.outputBusy(file), true);
  const legacy = { id: randomUUID(), status: 'unknown', filename, createdAt: '2020-01-01' };
  save('biliup_work', legacy);
  assert.equal(find(legacy.id).recoveryAvailable, false);
  assert.deepEqual(api.consoleOutputs()[0].bilibiliPending, [{ id: legacy.id }]);
  assert.equal(api.outputBusy(file, { allowCloudUncertainty: true }), true);
});

test('未决数本身超过 60 时也保留全部任务，含较早的活跃任务、重投与独立云盘记录', () => {
  const pending = Array.from({ length: 85 }, (_, i) => ({
    id: 'pending-' + i, provider: i % 2 ? 'bilibili' : 'cloud189', status: 'unknown', createdAt: '2025-01-01',
  }));
  const snapshot = uploadHistory([
    ...pending,
    { id: 'active', status: 'uploading', createdAt: '2024-01-01' },
    { id: 'attempt', retryOf: 'pending-1', status: 'completed', createdAt: '2024-01-01' },
    { id: 'old', status: 'completed', createdAt: '2023-01-01' },
  ], 60, { includeActive: true });
  assert.deepEqual(snapshot.map(job => job.id), [...pending.map(job => job.id), 'active', 'attempt']);
});
