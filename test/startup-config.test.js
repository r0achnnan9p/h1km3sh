// Startup configuration: console gateway enable conditions and retired MCP env notice.
// Covers Requirements 4.3, 5.3, 5.4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConsoleGatewayConfig, retiredMcpEnvNotice } from '../lib/startup-config.js';
import { GATEWAY_SECRET_FILENAME } from '../lib/gateway-security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const goodSecret = 'g'.repeat(40); // Test-only fixture.
const baseUrl = 'https://camera.example.test/h1km3sh';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('gateway stays disabled without HIKCLIP_PUBLIC_PORT and never touches the secret', t => {
  const dataDir = tempDir(t);
  assert.equal(resolveConsoleGatewayConfig({ env: {}, dataDir }), null);
  assert.equal(resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: '' }, dataDir }), null);
  assert.equal(fs.existsSync(path.join(dataDir, GATEWAY_SECRET_FILENAME)), false);
});

test('valid port + HTTPS base URL enables the gateway without any MCP token', t => {
  const dataDir = tempDir(t);
  assert.deepEqual(resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: '30002', HIKCLIP_PUBLIC_BASE_URL: baseUrl, HIKCLIP_GATEWAY_SECRET: goodSecret }, dataDir }),
    { port: 30002, baseUrl, secret: goodSecret });
  const generated = resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: '30002', HIKCLIP_PUBLIC_BASE_URL: baseUrl }, dataDir });
  assert.match(generated.secret, /^[a-f0-9]{64}$/);
});

test('invalid port, missing/non-HTTPS base URL and bad secrets are rejected in Chinese without echoing the secret', t => {
  const dataDir = tempDir(t);
  for (const port of ['0', '65536', 'abc', '2.5', '-1', ' 30002']) {
    assert.throws(() => resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: port, HIKCLIP_PUBLIC_BASE_URL: baseUrl, HIKCLIP_GATEWAY_SECRET: goodSecret }, dataDir }), /HIKCLIP_PUBLIC_PORT/);
  }
  for (const url of [undefined, '', 'http://camera.example.test', 'not a url']) {
    assert.throws(() => resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: '30002', HIKCLIP_PUBLIC_BASE_URL: url, HIKCLIP_GATEWAY_SECRET: goodSecret }, dataDir }), /HIKCLIP_PUBLIC_BASE_URL/);
  }
  for (const secret of ['short-secret', `${'a'.repeat(20)} ${'b'.repeat(20)}`]) {
    assert.throws(() => resolveConsoleGatewayConfig({ env: { HIKCLIP_PUBLIC_PORT: '30002', HIKCLIP_PUBLIC_BASE_URL: baseUrl, HIKCLIP_GATEWAY_SECRET: secret }, dataDir }),
      error => /网关密钥无效/.test(error.message) && !error.message.includes(secret));
  }
});

test('retired MCP env produces a single notice naming the variables but not their values', () => {
  assert.equal(retiredMcpEnvNotice({}), null);
  assert.equal(retiredMcpEnvNotice({ HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '' }), null);
  const token = 'legacy-token-value-0123456789';
  const notice = retiredMcpEnvNotice({ HIKCLIP_MCP_TOKEN: token, HIKCLIP_MCP_TOKEN_FILE: '/run/secrets/mcp' });
  assert.match(notice, /HIKCLIP_MCP_TOKEN、HIKCLIP_MCP_TOKEN_FILE 该配置已不再使用/);
  assert.equal(notice.includes(token) || notice.includes('/run/secrets/mcp'), false);
  assert.match(retiredMcpEnvNotice({ HIKCLIP_MCP_TOKEN_FILE: 'x' }), /HIKCLIP_MCP_TOKEN_FILE 该配置已不再使用/);
});

test('server.js exits non-zero with a Chinese message on a bad Gateway_Secret and never prints it', { timeout: 30_000 }, async t => {
  const temp = tempDir(t);
  const badSecret = 'too-short-secret-value';
  const child = spawn(process.execPath, ['server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, NODE_TEST: '1', PORT: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
    HIKCLIP_PUBLIC_PORT: '30002', HIKCLIP_PUBLIC_BASE_URL: baseUrl, HIKCLIP_GATEWAY_SECRET: badSecret, HIKCLIP_GATEWAY_SECRET_FILE: '',
    HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_STATUS_PASSWORD_HASH: '', HIKCLIP_LOGIN_PASSWORD: '',
    HIKVISION_DATA_DIR: path.join(temp, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '',
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
  } });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const code = await new Promise(resolve => child.once('exit', resolve));
  assert.notEqual(code, 0);
  assert.match(stderr, /控制台网关启动失败：网关密钥无效/);
  assert.equal(stdout.includes(badSecret) || stderr.includes(badSecret), false);
  assert.equal(stdout.includes('H1kM3sh 已启动'), false);
});
