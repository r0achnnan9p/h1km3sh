import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicBaseUrl, readGatewaySecret, signSession, validateGatewaySecret, verifySession } from '../lib/gateway-security.js';

test('公网地址只接受规范的 HTTPS，去掉末尾斜杠', () => {
  assert.equal(publicBaseUrl('https://hik.example.com'), 'https://hik.example.com');
  assert.equal(publicBaseUrl('https://hik.example.com/zl-camera/'), 'https://hik.example.com/zl-camera');
  for (const value of ['http://hik.example.com', 'https://user:password@hik.example.com', 'https://hik.example.com/a%2Fb', 'https://hik.example.com/a//b']) assert.throws(() => publicBaseUrl(value));
});

const provided = 'provided-gateway-secret-abcdefghijklmnopqrstuvwxyz';
const tempDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hikclip-gateway-secret-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('提供密钥时使用提供值，且不在数据目录生成文件（需求 4.2）', t => {
  const dataDir = tempDir(t);
  assert.equal(readGatewaySecret({ env: { HIKCLIP_GATEWAY_SECRET: provided }, dataDir }), provided);
  const file = path.join(dataDir, 'provided.secret');
  fs.writeFileSync(file, `${provided}\n`);
  // 文件优先于环境变量。
  assert.equal(readGatewaySecret({ env: { HIKCLIP_GATEWAY_SECRET_FILE: file, HIKCLIP_GATEWAY_SECRET: 'x'.repeat(40) }, dataDir }), provided);
  assert.equal(fs.existsSync(path.join(dataDir, 'gateway-secret')), false);
});

test('不合格的提供值被拒绝，错误消息不回显密钥（需求 4.3、4.6）', () => {
  for (const bad of ['short-secret', `${provided} with-space`]) {
    assert.throws(() => readGatewaySecret({ env: { HIKCLIP_GATEWAY_SECRET: bad }, dataDir: os.tmpdir() }),
      error => /网关密钥/.test(error.message) && !error.message.includes(bad));
  }
  assert.equal(validateGatewaySecret(provided), provided);
});

test('未提供时生成 64 位十六进制密钥并在下次读取时复用（需求 4.4）', t => {
  const dataDir = tempDir(t);
  const first = readGatewaySecret({ env: {}, dataDir });
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(readGatewaySecret({ env: {}, dataDir }), first);
  assert.deepEqual(fs.readdirSync(dataDir), ['gateway-secret']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dataDir, 'gateway-secret')).mode & 0o777, 0o600);
});

test('会话签名绑定密钥，v3 nonce 可吊销（需求 4.1）', () => {
  const passwordHash = `pbkdf2:210000:${'a'.repeat(32)}:${'b'.repeat(64)}`;
  const now = 1_800_000_000_000, sessionSeconds = 3600, expires = String(now / 1000 + 600), nonce = 'c'.repeat(32);
  const common = { passwordHash, now, sessionSeconds, basePath: '/console' };
  const v3 = `${expires}.${nonce}.${signSession({ secret: provided, passwordHash, expires, nonce, sessionSeconds, basePath: '/console' })}`;
  const v2 = `${expires}.${signSession({ secret: provided, passwordHash, expires, sessionSeconds, basePath: '/console' })}`;
  assert.equal(verifySession({ ...common, secret: provided, cookieValue: v3 }), 3);
  assert.equal(verifySession({ ...common, secret: provided, cookieValue: v2 }), 2);
  assert.equal(verifySession({ ...common, secret: `${provided}x`, cookieValue: v3 }), null);
  assert.equal(verifySession({ ...common, secret: provided, cookieValue: v3, revoked: new Set([nonce]) }), null);
  assert.equal(verifySession({ ...common, secret: provided, cookieValue: v3, basePath: '' }), null);
  assert.equal(verifySession({ ...common, secret: provided, cookieValue: v3, now: now + 601_000 }), null);
});
