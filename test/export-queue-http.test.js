/** Real HTTP server (via the console gateway) + test-only ESM pipeline substitute. No recorder or upload access. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { createStatusPasswordHash } from '../lib/gateway-security.js';
const root = path.resolve(import.meta.dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const publicUrl = 'https://camera.example.test/h1km3sh';
const origin = 'https://camera.example.test';
const password = 'export-queue-http-pass'; // Test-only fixture.
const passwordHash = createStatusPasswordHash(password, Buffer.alloc(16, 5));
async function freePort() {
  const listener = net.createServer().listen(0, '127.0.0.1'); await once(listener, 'listening');
  const { port } = listener.address(); await new Promise(resolve => listener.close(resolve));
  return port;
}

test('HTTP export FIFO keeps console DVR admission, deduplication, cancellation and recovery on one queue', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-queue-http-'));
  let child;
  try {
    const data = path.join(dir, 'data'); fs.mkdirSync(data);
    const id = '11111111-1111-4111-8111-111111111111';
    fs.writeFileSync(path.join(data, 'devices.json'), JSON.stringify({ activeDeviceId: id, devices: [
      { id, name: 'fixture', ip: '192.0.2.20', username: 'fixture', password: 'fixture-secret' },
    ] }));
    const real = pathToFileURL(path.join(root, 'lib/rtsp-clip-export.js')).href;
    const mock = path.join(dir, 'mock.mjs');
    fs.writeFileSync(mock, `export { compactToMs, msToCompact } from ${JSON.stringify(real + '?actual')};
      import fs from 'node:fs'; import path from 'node:path';
      import { ProgressReporter } from ${JSON.stringify(pathToFileURL(path.join(root, 'lib/progress-reporter.js')).href)};
      const root = ${JSON.stringify(dir)};
      const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
      let active = false;
      export async function runRtspClipExport(options) {
        const { taskId, channel, signal, outputDir } = options;
        if (active) throw new Error('overlapping pipelines'); active = true;
        const log = value => fs.appendFileSync(path.join(root, 'calls'), JSON.stringify(value)+'\\n');
        log({ event:'start', taskId, channel });
        if (channel === '401') new ProgressReporter(taskId, options.sseClients).reportProgress({ phase:'concatenating', stage:'concatenating', stagePercent:null, processedSeconds:42, message:'拼接测试片段' });
        try {
          while (!signal.aborted && !fs.existsSync(path.join(root, taskId))) await delay(10);
          if (signal.aborted) {
            // The first cancellation is held until the test has observed the
            // queue. Fixed sleeps race slow HTTP under the full parallel suite.
            if (String(channel) === '101') while (!fs.existsSync(path.join(root, taskId + '.cancel-release'))) await delay(10);
            throw new Error('cancelled');
          }
          if (fs.readFileSync(path.join(root, taskId), 'utf8') === 'fail') throw new Error('fixture failure');
          fs.mkdirSync(outputDir, {recursive:true});
          const file=path.join(outputDir, taskId+'.mp4'); fs.writeFileSync(file, 'fixture'); return file;
        } finally { log({event:'close', taskId}); active=false; }
      }`);
    const loader = path.join(dir, 'loader.mjs');
    fs.writeFileSync(loader, `export async function resolve(specifier, context, next) {
      const resolved = await next(specifier, context);
      return resolved.url === ${JSON.stringify(real)} ? { url:${JSON.stringify(pathToFileURL(mock).href)}, shortCircuit:true } : resolved;
    }`);
    const port = await freePort(), publicPort = await freePort();
    const launch = (extraEnv = {}) => spawn(process.execPath, ['--loader', pathToFileURL(loader).href, 'server.js'], { cwd: root, env: { ...process.env,
      PORT: String(port), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
      HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_DATA_DIR: data,
      HIKVISION_DOWNLOADS_DIR: path.join(dir, 'downloads'), HIKVISION_ARTIFACT_DIR: path.join(dir, 'artifacts'),
      HIKVISION_ARCHIVE_DIR: path.join(dir, 'archive'), HIKVISION_MEDIAMTX_API_URL: '', HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
      HIKVISION_RUNTIME_FILE: path.join(dir, 'runtime.json'), HIKCLIP_PUBLIC_BASE_URL: publicUrl, HIKCLIP_PUBLIC_PORT: String(publicPort),
      HIKCLIP_STATUS_PASSWORD_HASH: passwordHash, HIKCLIP_LOGIN_PASSWORD: '', HIKCLIP_BASE_URL: '', HIKCLIP_PUBLIC_BIND: '127.0.0.1',
      HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '', HIKVISION_BILIUP_ENABLED: '0',
      HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', ...extraEnv,
    }, stdio: ['ignore', 'pipe', 'pipe'] });
    child = launch();
    let logs=''; child.stdout.on('data', x => { logs+=x; }); child.stderr.on('data', x => { logs+=x; });
    async function until(check) { for(let i=0;i<1500;i++){const result=await check(); if(result)return result; if(child.exitCode!==null)throw new Error(logs);await delay(10);}throw new Error('condition timeout: '+logs); }
    const health = async appPort => (await fetch(`http://127.0.0.1:${appPort}/api/runtime-health`)).json();
    const ready = async (appPort, gatewayPort) => { try { return (await health(appPort)).recoveryReady === true && (await fetch(`http://127.0.0.1:${gatewayPort}/`)).ok; } catch { return false; } };
    const login = async gatewayPort => {
      const response = await fetch(`http://127.0.0.1:${gatewayPort}/status/login`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      assert.equal(response.status, 200);
      return response.headers.get('set-cookie').split(';', 1)[0];
    };
    await until(() => ready(port, publicPort));
    const cookie = await login(publicPort);
    const base = `http://127.0.0.1:${publicPort}`;
    const request = async (url, body) => {
      const r=await fetch(base+url, body ? {method:'POST', headers:{Cookie:cookie, Origin:origin, 'Content-Type':'application/json'},body:JSON.stringify(body)} : { headers: { Cookie: cookie } });
      return {status:r.status, ...(await r.json())};
    };
    const exportBody = channel => ({source:'hikvision',deviceId:id,channel,start:'2026-01-01 10:00',end:'2026-01-01 10:01'});
    const task = async taskId => (await request('/console/api/tasks')).tasks.find(t=>t.taskId===taskId);
    const a=await request('/console/api/export', exportBody('101'));
    const b=await request('/console/api/export', exportBody('201'));
    const c=await request('/console/api/export', exportBody('301'));
    assert.equal(a.success, true, JSON.stringify(a));
    assert.equal(b.status, 'queued'); assert.equal(c.status, 'queued'); assert.equal(c.queuePosition,2);
    assert.equal((await request('/console/api/export', exportBody('201'))).taskId, b.taskId, 'identical request joins the queued task');
    assert.equal((await task(b.taskId)).progress,null);
    await request('/console/api/export/stop',{taskId:b.taskId});
    assert.equal((await task(c.taskId)).queuePosition,1);
    await request('/console/api/export/stop',{taskId:a.taskId});
    assert.equal((await task(c.taskId)).status,'queued');
    fs.writeFileSync(path.join(dir, a.taskId + '.cancel-release'), 'release');
    await until(async()=> (await task(c.taskId)).status==='downloading');
    fs.writeFileSync(path.join(dir,c.taskId),'fail');
    await until(async()=> (await task(c.taskId)).status==='error');
    const d=await request('/console/api/export', exportBody('401'));
    await until(()=>fs.readFileSync(path.join(dir,'calls'),'utf8').includes(d.taskId));
    await until(async () => (await task(d.taskId)).stage === 'concatenating');
    const stageTask = await task(d.taskId);
    assert.equal(stageTask.status, 'converting');
    assert.equal(stageTask.progress, null);
    assert.equal(stageTask.stagePercent, null);
    assert.equal(stageTask.processedSeconds, 42);
    assert.match(stageTask.message, /拼接测试片段/);
    assert.ok(stageTask.progressUpdatedAt > 0);
    fs.writeFileSync(path.join(dir,d.taskId),'ok');
    await until(async()=> ['completed', 'error'].includes((await task(d.taskId)).status));
    assert.equal((await task(d.taskId)).status, 'completed', 'publication failed: ' + (await task(d.taskId)).message);
    assert.equal((await task(d.taskId)).stage, null);
    assert.equal((await task(d.taskId)).progress, 100);
    const calls=fs.readFileSync(path.join(dir,'calls'),'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(c=>[c.event,c.taskId]),[['start',a.taskId],['close',a.taskId],['start',c.taskId],['close',c.taskId],['start',d.taskId],['close',d.taskId]]);
    assert.deepEqual(calls.filter(c=>c.event==='start').map(c=>c.channel),['101','301','401']);
    // A second instance cannot mutate files while the first holds the queue lease.
    const secondaryPort = await freePort(), secondaryPublicPort = await freePort();
    const secondary = launch({ PORT: String(secondaryPort), HIKCLIP_PUBLIC_PORT: String(secondaryPublicPort), HIKVISION_RUNTIME_FILE: path.join(dir, 'secondary-runtime.json') });
    let secondaryLogs = ''; secondary.stdout.on('data', x => { secondaryLogs += x; }); secondary.stderr.on('data', x => { secondaryLogs += x; });
    try {
      const secondaryBase = `http://127.0.0.1:${secondaryPublicPort}`;
      await until(async () => { try { return (await fetch(secondaryBase + '/')).ok && (await health(secondaryPort)).recoveryReady === false; } catch { return false; } })
        .catch(error => { throw new Error(`secondary did not start: ${secondaryLogs}\n${error.message}`); });
      const secondaryCookie = await login(secondaryPublicPort);
      await until(async () => { try { return (await (await fetch(secondaryBase + '/console/api/tasks', { headers: { Cookie: secondaryCookie } })).json()).tasks.some(task => /仍持有/.test(task.message)); } catch { return false; } });
      const filename = (await task(d.taskId)).filename, outputId = Buffer.from(filename).toString('base64url');
      for (const [url, method, payload] of [
        [`/console/api/outputs/${outputId}`, 'PUT', { newName: 'must-not-rename.mp4' }],
        [`/console/api/outputs/${outputId}`, 'DELETE'],
        [`/console/api/outputs/${outputId}/upload/bilibili`, 'POST', {}],
        ['/console/api/export', 'POST', exportBody('601')],
      ]) {
        const response = await fetch(secondaryBase + url, { method, headers: { Cookie: secondaryCookie, Origin: origin, 'Content-Type': 'application/json' }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
        assert.equal(response.status, 503, `${method} ${url}`);
      }
      assert.equal(fs.existsSync(path.join(dir, 'downloads', filename)), true);
    } finally { const stopped = once(secondary, 'exit'); secondary.kill('SIGTERM'); await stopped; }
    const many=[];
    for(let i=0;i<32;i++) many.push(await request('/console/api/export', exportBody(String(501+i))));
    const dashboard=await request('/console/api/tasks');
    for(const item of many) assert.ok(dashboard.tasks.some(t=>t.taskId===item.taskId), 'all queued/running jobs stay visible beyond history limit');
    for(const item of many) await request('/console/api/export/stop',{taskId:item.taskId});
    // Finished history is capped at 30 entries, but unfinished work is never truncated:
    // every visible batch entry being cancelled means the whole batch settled.
    const manyIds = new Set(many.map(item => item.taskId));
    await until(async () => (await request('/console/api/tasks')).tasks.filter(t => manyIds.has(t.taskId)).every(t => t.status === 'cancelled'));
    const running = await request('/console/api/export', exportBody('901'));
    const queued = await request('/console/api/export', exportBody('902'));
    await until(() => fs.readFileSync(path.join(dir, 'calls'), 'utf8').includes(running.taskId));
    const settings = JSON.parse(fs.readFileSync(path.join(data, 'devices.json'), 'utf8'));
    settings.activeDeviceId = null; fs.writeFileSync(path.join(data, 'devices.json'), JSON.stringify(settings));
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    child = launch(); child.stdout.on('data', x => { logs += x; }); child.stderr.on('data', x => { logs += x; });
    await until(() => ready(port, publicPort));
    await until(async () => { try { return (await task(running.taskId))?.recovered; } catch { return false; } });
    assert.equal((await task(queued.taskId)).status, 'queued');
    assert.equal((await task(a.taskId)).status, 'cancelled');
    assert.equal((await task(d.taskId)).status, 'completed');
    fs.writeFileSync(path.join(dir, running.taskId), 'ok');
    await until(async () => (await task(running.taskId)).status === 'completed');
    await until(() => fs.readFileSync(path.join(dir, 'calls'), 'utf8').includes(queued.taskId));
    fs.writeFileSync(path.join(dir, queued.taskId), 'ok');
    await until(async () => (await task(queued.taskId)).status === 'completed');
    const restartedCalls = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n').map(JSON.parse).filter(call => call.event === 'start');
    assert.deepEqual(restartedCalls.filter(call => call.taskId === running.taskId).map(call => call.channel), ['901', '901']);
    assert.deepEqual(restartedCalls.filter(call => call.taskId === queued.taskId).map(call => call.channel), ['902']);
    assert.equal(restartedCalls.filter(call => call.taskId === d.taskId).length, 1, 'completed exports must not replay');
    assert.equal(restartedCalls.filter(call => call.taskId === b.taskId).length, 0, 'cancelled waiting exports must not replay');

  } finally {
    if(child && child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
