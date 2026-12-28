import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { ERROR_CODES, ApiError, envelope, ensureErrorCode, errorHandler } from '../lib/api-errors.js';

async function serve(app, fn) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function app(limit = '1kb') {
  const a = express();
  a.use(express.json({ limit }), ensureErrorCode);
  a.post('/console/api/echo', (req, res) => res.json({ success: true, body: req.body }));
  a.post('/console/api/legacy', (_req, res) => res.status(502).json({ success: false, error: '连接失败', code: 'DVR_AUTH_FAILED', forceSaveRequired: true }));
  a.post('/console/api/plain', (_req, res) => res.status(404).json({ success: false, error: '成片不存在。' }));
  a.post('/console/api/boom', () => { throw new Error('SECRET internal detail'); });
  a.post('/console/api/api-error', () => { throw new ApiError(409, 'EXPORT_BUSY', '已有导出任务正在进行。'); });
  a.use(errorHandler);
  return a;
}

test('malformed JSON body returns 400 INVALID_JSON without echoing request bytes', async () => {
  await serve(app(), async base => {
    const response = await fetch(`${base}/console/api/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"secret":"SECRET_BYTES"' });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'INVALID_JSON');
    assert.equal(typeof body.error, 'string'); assert.ok(body.error.length > 0);
    assert.equal(JSON.stringify(body).includes('SECRET'), false);
  });
});

test('oversized body returns 413 PAYLOAD_TOO_LARGE', async () => {
  await serve(app('16b'), async base => {
    const response = await fetch(`${base}/console/api/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: 'x'.repeat(64) }) });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, 'PAYLOAD_TOO_LARGE');
  });
});

test('legacy failure bodies keep DVR code and forceSaveRequired; plain ones gain a default code', async () => {
  await serve(app(), async base => {
    const dvr = await fetch(`${base}/console/api/legacy`, { method: 'POST' });
    assert.equal(dvr.status, 502);
    assert.deepEqual(await dvr.json(), { success: false, error: '连接失败', code: 'DVR_AUTH_FAILED', forceSaveRequired: true });
    const plain = await fetch(`${base}/console/api/plain`, { method: 'POST' });
    assert.equal(plain.status, 404);
    assert.deepEqual(await plain.json(), { success: false, error: '成片不存在。', code: 'NOT_FOUND' });
    const ok = await fetch(`${base}/console/api/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    assert.deepEqual(await ok.json(), { success: true, body: { a: 1 } });
  });
});

test('ApiError uses its registered status; unknown exceptions are 500 INTERNAL without leaking details', async () => {
  const original = process.stderr.write; let logged = '';
  process.stderr.write = chunk => { logged += chunk; return true; };
  try {
    await serve(app(), async base => {
      const busy = await fetch(`${base}/console/api/api-error`, { method: 'POST' });
      assert.equal(busy.status, 409);
      assert.deepEqual(await busy.json(), { success: false, error: '已有导出任务正在进行。', code: 'EXPORT_BUSY' });
      const boom = await fetch(`${base}/console/api/boom`, { method: 'POST' });
      assert.equal(boom.status, 500);
      const body = await boom.json();
      assert.equal(body.code, 'INTERNAL');
      assert.equal(JSON.stringify(body).includes('SECRET'), false);
    });
  } finally { process.stderr.write = original; }
  assert.match(logged, /SECRET internal detail/);
});

test('envelope maps unregistered statuses and codes into the registry', () => {
  assert.deepEqual(envelope(418, { success: false, error: 'x', code: 'NOT_A_CODE' }).body.code, 'BAD_REQUEST');
  assert.equal(envelope(507, {}).body.code, 'INTERNAL');
  const reauth = envelope(403, { success: false, error: '请重新登录', errorCode: 'SESSION_REAUTH_REQUIRED' });
  assert.equal(reauth.body.code, 'SESSION_REAUTH_REQUIRED'); assert.equal(reauth.status, ERROR_CODES.SESSION_REAUTH_REQUIRED);
});
