import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Requirement 5.2: `server.js mcp` explains the removal and exits non-zero without starting HTTP.
test('server.js mcp exits 2 with a stderr notice, empty stdout and no side effects', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-entry-removed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['server.js', 'mcp'], { cwd: path.resolve(import.meta.dirname, '..'), windowsHide: true,
    env: { ...process.env, HIKVISION_DATA_DIR: path.join(root, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(root, 'downloads'),
      HIKVISION_ARCHIVE_DIR: path.join(root, 'archive'), HIKVISION_ARTIFACT_DIR: path.join(root, 'artifacts'),
      HIKVISION_RUNTIME_FILE: path.join(root, 'runtime.json'), HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', chunk => stdout += chunk); child.stderr.on('data', chunk => stderr += chunk);
  const timer = setTimeout(() => child.kill(), 15000);
  const [code] = await once(child, 'close');
  clearTimeout(timer);
  assert.equal(code, 2, stderr);
  assert.equal(stdout, '');
  assert.match(stderr, /MCP 已移除，请使用网页控制台。/);
  // Nothing past the retired entry ran: no data dir, runtime file or other outputs were created.
  assert.deepEqual(fs.readdirSync(root), []);
});
