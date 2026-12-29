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

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'passkeys-'));
  const password = 'test-only-password';
  const config = { dataDir, baseUrl: origin, secret: 'test-only-gateway-secret-abcdefghijklmnopqrstuvwxyz',
    statusPasswordHash: createStatusPasswordHash(password, Buffer.alloc(16)) };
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
    if (status === 429) assert.equal(res.headers.get('retry-after'), '1');
    const result = await res.json();
    assert.equal(res.status, status, path + ' ' + (result.error || ''));
    return { ...result, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async () => {
    const { cookie } = await call('/status/login', 200, '', '', { password });
    return { cookie, token: (await call('', 200, cookie)).csrfToken };
  };
  return { call, login, password, restart: (options = {}) => { gateway = createConsoleGateway(express(), { ...config, ...options }); } };
}

test('Passkeys require password management, one-time challenges and verified discoverable credentials', async t => {
  const { call, login, password, restart } = await fixture(t);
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
  restart();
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
  restart();
  await authenticate(first, 400);
  await authenticate(second, 200);
  restart({ statusPasswordHash: createStatusPasswordHash(password) });
  await authenticate(second, 400);
  await login();
});

test('Anonymous challenge saturation preserves password management and recycles login capacity', async t => {
  const { call, login } = await fixture(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const device = authenticator();
  const owner = await login();
  const pending = await call('register/options', 200, owner.cookie, owner.token);
  let oldest, newest;
  for (let window = 0; window < 8; window++) {
    now += 1000;
    for (let i = 0; i < 32; i++) {
      newest = await call('login/options', 200);
      oldest ??= newest;
    }
  }
  assert.equal((await call('login/options', 429)).code, 'RATE_LIMITED');
  // An existing registration survives the burst; a fresh password session can
  // also enroll and revoke while all anonymous slots are occupied.
  await call('register/verify', 200, owner.cookie, owner.token, device(pending));
  const { cookie, token } = await login();
  const extra = authenticator();
  const stale = await call('register/options', 200, cookie, token);
  const current = await call('register/options', 200, cookie, token);
  await call('register/verify', 400, cookie, token, extra(stale));
  await call('register/verify', 200, cookie, token, extra(current));
  const list = await call('', 200, cookie);
  await call('remove', 200, cookie, token, list.keys[1]);
  now += 1000;
  const fresh = await call('login/options', 200);
  await call('login/verify', 400, oldest.cookie, '', device(oldest));
  await call('login/verify', 200, newest.cookie, '', device(newest));
  const retry = await call('login/options', 200, fresh.cookie);
  await call('login/verify', 400, fresh.cookie, '', device(fresh));
  await call('login/verify', 200, retry.cookie, '', device(retry));
});

test('H1kM3sh registration labels preserve the original console credential handle', async t => {
  const { call, login, restart } = await fixture(t);
  const { cookie, token } = await login();
  const options = await call('register/options', 200, cookie, token);
  // Captured from 1cb950d with the synthetic password, fixed salt and secret above.
  const legacy = { id: 'EpxN_Fnt1Mcmdwo7puTiBHZDL7t85coBkXVGGw77DBc', name: 'console', displayName: '' };
  assert.deepEqual(options.rp, { id: rp, name: 'H1kM3sh' });
  assert.deepEqual(options.user, { id: legacy.id, name: 'H1kM3sh', displayName: 'H1kM3sh' });

  const device = authenticator();
  await call('register/verify', 200, cookie, token, device({ ...options, user: legacy }));
  restart();
  const request = await call('login/options', 200);
  const session = await call('login/verify', 200, request.cookie, '', device(request));
  assert.equal((await call('', 200, session.cookie)).keys.length, 1);
});
