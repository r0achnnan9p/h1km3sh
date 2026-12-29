import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { createConsoleGateway } from '../lib/console-gateway.js';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

const origin = 'https://console.example.com', rp = new URL(origin).hostname;
const hash = value => createHash('sha256').update(value).digest();
const encode = value => Buffer.from(value).toString('base64url');

// Synthetic ES256 authenticator, no persistent keys or hardware needed.
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
  const raw = randomBytes(32), id = encode(raw);
  let userHandle;
  return ({ challenge, user }, { site = origin, domain = rp, uv = true, badSignature = false } = {}) => {
    const client = JSON.stringify({ type: user ? 'webauthn.create' : 'webauthn.get', challenge, origin: site });
    const data = Buffer.concat([hash(domain), Buffer.from([(user ? 65 : 1) | (uv ? 4 : 0), 0, 0, 0, 0])]);
    const response = { clientDataJSON: encode(client) };
    if (user) {
      userHandle = user.id;
      const authData = Buffer.concat([data, Buffer.alloc(16), Buffer.from([0, raw.length]), raw, cose]);
      response.attestationObject = encode(isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])));
    } else {
      response.authenticatorData = encode(data);
      response.userHandle = userHandle;
      response.signature = encode(sign('sha256', Buffer.concat([data, hash(badSignature ? 'wrong' : client)]), privateKey));
    }
    return { challenge, response: { id, rawId: id, type: 'public-key', response, clientExtensionResults: {} } };
  };
}

test('Passkeys require password management, one-time challenges and verified discoverable credentials', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'passkeys-'));
  const password = 'test-only-password';
  const config = { dataDir, baseUrl: origin, secret: 'test-only-gateway-secret-abcdefghijklmnopqrstuvwxyz',
    statusPasswordHash: createStatusPasswordHash(password) };
  let gateway = createConsoleGateway(express(), config);
  const server = express().use((req, res) => gateway(req, res)).listen(0, '127.0.0.1');
  t.after(() => { server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  await new Promise(resolve => server.once('listening', resolve));
  async function call(path, status, cookie = '', token = '', body = {}, site = origin) {
    const url = path.startsWith('/') ? path : '/console/api/passkeys' + (path && '/' + path);
    const res = await fetch('http://127.0.0.1:' + server.address().port + url, {
      headers: { cookie, origin: site, 'X-CSRF-Token': token, 'Content-Type': 'application/json' },
      ...path && { method: 'POST', body: JSON.stringify(body) },
    });
    const result = await res.json();
    assert.equal(res.status, status, path + ' ' + (result.error || ''));
    return { ...result, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async () => {
    const { cookie } = await call('/status/login', 200, '', '', { password });
    return { cookie, token: (await call('', 200, cookie)).csrfToken };
  };
  await call('/status/login', 401, '', '', { password: 'wrong' });
  const { cookie, token } = await login();
  for (const path of ['register/options', 'register/verify', 'remove']) {
    await call(path, 401);
    await call(path, 403, cookie);
    await call(path, 403, cookie, token, {}, 'https://other.example.com');
  }
  const first = authenticator(), second = authenticator();
  const other = await login();
  const initial = await call('register/options', 200, cookie, token);
  const wrongSession = first(initial);
  await call('register/verify', 400, other.cookie, other.token, wrongSession);
  await call('login/verify', 400, cookie, '', wrongSession);
  const badOrigin = first(initial, { site: 'https://other.example.com' });
  await call('register/verify', 400, cookie, token, badOrigin);
  await call('register/verify', 400, cookie, token, wrongSession);
  for (const device of [first, second]) {
    const options = await call('register/options', 200, cookie, token);
    assert.equal(options.authenticatorSelection.residentKey, 'required');
    const registration = device(options);
    await call('register/verify', 200, cookie, token, registration);
    await call('register/verify', 400, cookie, token, registration);
  }
  gateway = createConsoleGateway(express(), config);
  const list = await call('', 200, cookie);
  assert.equal(list.keys.length, 2);
  assert.equal(list.canManage, false);
  const authenticate = async (device, status, overrides) => {
    const options = await call('login/options', 200);
    assert.ok(!options.allowCredentials?.length);
    const assertion = device(options, overrides);
    const result = await call('login/verify', status, options.cookie, '', assertion);
    await call('login/verify', 400, options.cookie, '', assertion);
    return result.cookie;
  };
  for (const bad of [{ site: 'https://other.example.com' }, { domain: 'example.com' }, { uv: false }, { badSignature: true }])
    await authenticate(first, 400, bad);
  const expired = await call('login/options', 200);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 121000);
  await call('login/verify', 400, expired.cookie, '', first(expired));
  clock.mock.restore();
  const session = await authenticate(first, 200);
  const info = await call('', 200, session);
  assert.equal(info.canManage, false);
  await call('register/options', 403, session, info.csrfToken);
  await call('remove', 403, session, info.csrfToken, list.keys[0]);
  const recent = await login();
  await call('remove', 200, recent.cookie, recent.token, list.keys[0]);
  gateway = createConsoleGateway(express(), config);
  await authenticate(first, 400);
  await authenticate(second, 200);
  gateway = createConsoleGateway(express(), { ...config, statusPasswordHash: createStatusPasswordHash(password) });
  await authenticate(second, 400);
  await login();
});
