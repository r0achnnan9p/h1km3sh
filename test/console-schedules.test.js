// 定时计划 Console_API：真实 server.js 进程 + 临时数据目录，经 30002 网关访问。
// Covers Requirements 6.5, 6.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

// schedule-store 在导入时解析数据目录：先指向临时目录，再动态导入依赖它的模块，
// 这样测试里的 scheduler 用默认 getSchedules 读取的就是服务写入的同一份 schedules.json。
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-schedules-'));
process.env.HIKVISION_DATA_DIR = path.join(temp, 'data');
const { validateScheduleFields, mountConsoleSchedules } = await import('../lib/console-schedules.js');
const { createScheduler } = await import('../lib/scheduler.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicUrl = 'https://camera.example.test/h1km3sh';
const origin = 'https://camera.example.test';
const password = 'schedule-integration-pass'; // Test-only fixture.
const passwordHash = createStatusPasswordHash(password, Buffer.alloc(16, 9));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startServer(temp) {
  const appPort = await freePort(), publicPort = await freePort();
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env: {
    ...process.env, PORT: String(appPort), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
    HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: publicUrl,
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '', HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '',
    HIKCLIP_BASE_URL: '', HIKCLIP_STATUS_PASSWORD_HASH: passwordHash, HIKCLIP_LOGIN_PASSWORD: '',
    HIKVISION_DATA_DIR: path.join(temp, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '',
    HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    // 服务内 scheduler 关闭，避免与测试里的 scheduler 实例抢写 schedules.json
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const base = `http://127.0.0.1:${publicPort}`;
  const until = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`测试服务器意外退出：${logs}`);
    if (Date.now() > until) { child.kill(); throw new Error(`测试服务器启动超时：${logs}`); }
    try {
      const health = await fetch(`http://127.0.0.1:${appPort}/api/runtime-health`);
      if (health.ok && (await health.json()).recoveryReady === true && (await fetch(base + '/')).ok) break;
    } catch { /* 等待启动与恢复 */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return {
    base, appBase: `http://127.0.0.1:${appPort}`,
    async stop() {
      if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    },
  };
}

test('validateScheduleFields 保留原 /api/schedules/:id 的校验规则', () => {
  assert.equal(validateScheduleFields({}), null);
  assert.equal(validateScheduleFields({ startTime: '08:00', endTime: '09:00', runAt: '09:00', enabled: false, channel: '102', retentionDays: 30, method: 'auto' }), null);
  assert.match(validateScheduleFields({ runAt: '25:00' }), /runAt 格式/);
  assert.match(validateScheduleFields({ startTime: '09:00', endTime: '09:00' }), /结束时间必须晚于开始时间/);
  assert.match(validateScheduleFields({ endTime: '22:00', runAt: '21:59' }), /触发时间/);
  assert.match(validateScheduleFields({ enabled: 'yes' }), /enabled/);
  assert.match(validateScheduleFields({ channel: '1\r\n' }), /channel/);
  assert.match(validateScheduleFields({ retentionDays: 0 }), /retentionDays/);
  assert.match(validateScheduleFields({ method: 'copy' }), /method/);
});

test('真实服务：/console/api/schedules GET/PUT 往返、CSRF 校验，scheduler 下次重读使用新计划', { timeout: 60_000 }, async () => {
  let server;
  try {
    server = await startServer(temp);
    const login = await fetch(server.base + '/status/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];

    // 未登录读取被网关拦下
    assert.equal((await fetch(server.base + '/console/api/schedules')).status, 401);

    const listed = await fetch(server.base + '/console/api/schedules', { headers: { Cookie: cookie } });
    assert.equal(listed.status, 200);
    const { success, schedules } = await listed.json();
    assert.equal(success, true);
    assert.equal(schedules.length, 1); // 首次读取写入的默认计划
    const { id } = schedules[0];

    const { csrfToken } = await (await fetch(server.base + '/console/api/config', { headers: { Cookie: cookie } })).json();
    assert.ok(csrfToken);
    const put = (body, headers = {}) => fetch(`${server.base}/console/api/schedules/${id}`, {
      method: 'PUT', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const change = { enabled: true, channel: '102', startTime: '08:00', endTime: '09:00', runAt: '10:00', method: 'rtspclip' };

    // 缺少 CSRF → 403，文件不变
    const noCsrf = await put(change);
    assert.equal(noCsrf.status, 403);
    assert.equal((await noCsrf.json()).code, 'CSRF_FAILED');

    // 字段校验沿用原规则，错误走 Error_Envelope
    const invalid = await put({ runAt: '24:00' }, { 'X-CSRF-Token': csrfToken });
    assert.equal(invalid.status, 400);
    const invalidBody = await invalid.json();
    assert.equal(invalidBody.success, false);
    assert.equal(invalidBody.code, 'BAD_REQUEST');
    assert.match(invalidBody.error, /runAt/);

    const missing = await fetch(`${server.base}/console/api/schedules/00000000-0000-0000-0000-000000000000`, {
      method: 'PUT', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}',
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, 'NOT_FOUND');

    const updated = await put(change, { 'X-CSRF-Token': csrfToken });
    assert.equal(updated.status, 200);
    const updatedBody = await updated.json();
    assert.equal(updatedBody.success, true);
    assert.equal(updatedBody.schedule.runAt, '10:00');

    const reread = await (await fetch(server.base + '/console/api/schedules', { headers: { Cookie: cookie } })).json();
    assert.deepEqual(
      (({ enabled, channel, startTime, endTime, runAt, method }) => ({ enabled, channel, startTime, endTime, runAt, method }))(reread.schedules[0]),
      change,
    );

    // 30001 不提供 Console_API
    assert.equal((await fetch(server.appBase + '/console/api/schedules')).status, 404);

    // 6.6：scheduler 每次 tick 都重读 schedules.json，用的是刚写入的计划
    const calls = [];
    const scheduler = createScheduler({
      startExportTask: options => { calls.push(options); return { ok: true, taskId: 't1', filename: 'x.mp4', method: options.method }; },
      downloadsDir: path.join(temp, 'downloads'),
      getDevice: () => ({ id: 'd1', ip: '192.0.2.1', httpPort: 80, rtspPort: 554, username: 'u', password: 'p' }),
      now: () => new Date(2030, 0, 1, 11, 0, 0),
      saveRun: () => {},
      log: () => {},
    });
    scheduler.tick();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].channel, '102');
    assert.equal(calls[0].method, 'rtspclip');
    assert.equal(calls[0].startTime, '20300101T080000Z');
    assert.equal(calls[0].endTime, '20300101T090000Z');
  } finally {
    await server?.stop();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('partial time updates are validated against the stored record and leave it unchanged', () => {
  const record = { id: 'a', startTime: '20:00', endTime: '22:30', runAt: '23:00', enabled: true };
  const writes = []; let put;
  mountConsoleSchedules({ get() {}, put: (path, handler) => { put = handler; } },
    { list: () => [record], update: (id, body) => { writes.push(body); return { ...record, ...body }; } });
  const call = body => put({ params: { id: 'a' }, body }, { set() {}, json() {} });
  for (const body of [{ startTime: '23:15' }, { endTime: '19:00' }, { endTime: '23:30' }, { runAt: '22:00' }]) {
    assert.throws(() => call(body), { status: 400 }, JSON.stringify(body));
  }
  assert.equal(writes.length, 0);
  call({ startTime: '21:00' }); call({ enabled: false });
  assert.equal(writes.length, 2);
});
