import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { deploymentDrain } from '../lib/deployment-drain.js';
import { createExportQueue } from '../lib/export-queue.js';

test('native switch waits for FIFO settlement and provider lock, gates rollback, resumes after timeout',
  { skip: process.platform !== 'linux', timeout: 15000 }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drain-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const marker = path.join(root, '.deployment-drain');
    fs.writeFileSync(path.join(root, 'systemctl'), `#!/bin/sh\necho ${process.pid}\n`, { mode: 0o700 });
    const queue = createExportQueue({ paused: () => paused() });
    const paused = deploymentDrain(root, queue);
    const deploy = seconds => {
      const child = spawn('python3', ['scripts/drain-deploy.py', '--timeout', seconds, root, 'fixture.service', '--',
        'sh', '-c', 'test -f "$1/.deployment-drain" && touch "$1/switched" && sleep .2 && test -f "$1/.deployment-drain" && exit 7', '_', root],
        { env: { ...process.env, PATH: root + ':' + process.env.PATH } });
      return once(child, 'exit').then(([code]) => code);
    };
    let release;
    const first = queue.submit({ taskId: 'first' }, () => new Promise(resolve => { release = resolve; }));
    const switching = deploy('5');
    while (!paused()) await wait(20);
    let started = false;
    const next = queue.submit({ taskId: 'next' }, () => { started = true; });
    await wait(610);
    assert.equal(fs.readdirSync(root).some(name => name.startsWith('.deployment-drain.')), false);
    release(); await first;
    assert.equal(await switching, 7);
    assert.ok(fs.existsSync(path.join(root, 'switched')));
    await next;
    assert.equal(started, true);
    fs.unlinkSync(path.join(root, 'switched'));
    for (const name of ['biliup_work', 'cloud189_work']) {
      const work = path.join(root, name);
      fs.mkdirSync(work);
      const holder = spawn('flock', [path.join(work, 'provider.lock'), 'sh', '-c', 'echo ready; read done']);
      await once(holder.stdout, 'data');
      try {
        assert.equal(await deploy('1'), 1);
        assert.equal(holder.exitCode, null);
        assert.equal(fs.existsSync(marker), false);
        assert.equal(fs.existsSync(path.join(root, 'switched')), false);
      } finally { holder.stdin.end('done\n'); }
    }
  });
