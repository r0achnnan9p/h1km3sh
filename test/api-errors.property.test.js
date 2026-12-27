// Feature: server-pwa-api-contract, Property 1: 错误响应信封
// **Validates: Requirements 2.1, 2.3**
import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import express from 'express';
import http from 'node:http';
import { ERROR_CODES, ApiError, ensureErrorCode, errorHandler } from '../lib/api-errors.js';

// node:http instead of fetch: undici rejects 407 responses itself, which would hide the real envelope.
const post = url => new Promise((resolve, reject) => {
  const req = http.request(url, { method: 'POST' }, res => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', chunk => { text += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, text }));
  });
  req.on('error', reject);
  req.end();
});

const CODES = Object.keys(ERROR_CODES);
const MARK = 'LEAK_MARKER_';

// One real Express app; each property run installs the failure to produce via `current`.
let current = () => {};
function buildApp() {
  const app = express();
  app.use(express.json(), ensureErrorCode);
  app.post('/console/api/case', (req, res) => current(req, res));
  app.use(errorHandler);
  return app;
}

const status = fc.integer({ min: 400, max: 599 });
const message = fc.string({ maxLength: 40 });

// Thrown values that are not ApiError and not body-parser/http-errors shaped (those carry `type` + `expose`).
const unknownThrown = fc.oneof(
  fc.string().map(s => new Error(MARK + s)),
  fc.string().map(s => new TypeError(MARK + s)),
  fc.string().map(s => MARK + s),
  fc.record({ message: fc.string().map(s => MARK + s), status }),
  // Falsy throws are excluded: Express 5 treats next(null/undefined/0/false) as "no error" and never calls errorHandler.
  fc.integer({ min: 1 }),
  fc.constant(true),
);

const scenario = fc.oneof(
  fc.record({ kind: fc.constant('api'), code: fc.constantFrom(...CODES), s: status, msg: message }),
  fc.record({ kind: fc.constant('legacy'), s: status, msg: message }),
  fc.record({ kind: fc.constant('unknown'), thrown: unknownThrown }),
);

test('Property 1: every error response is a valid envelope', async () => {
  const server = buildApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/console/api/case`;
  const writeErr = process.stderr.write;
  process.stderr.write = () => true; // errorHandler logs unknown exceptions; keep test output clean
  try {
    await fc.assert(fc.asyncProperty(scenario, async sc => {
      if (sc.kind === 'api') current = () => { throw new ApiError(sc.s, sc.code, sc.msg); };
      else if (sc.kind === 'legacy') current = (_req, res) => res.status(sc.s).json({ success: false, error: sc.msg });
      else current = () => { throw sc.thrown; };

      const response = await post(url);
      const text = response.text;
      const body = JSON.parse(text);

      assert.equal(body.success, false);
      assert.equal(typeof body.error, 'string');
      assert.ok(body.error.trim().length > 0, 'error must be non-empty');
      assert.ok(CODES.includes(body.code), `unregistered code ${body.code}`);

      if (sc.kind === 'api') {
        assert.equal(body.code, sc.code);
        assert.equal(response.status, ERROR_CODES[sc.code]);
      } else if (sc.kind === 'legacy') {
        assert.equal(response.status, sc.s);
      } else {
        assert.equal(response.status, 500);
        assert.equal(body.code, 'INTERNAL');
        assert.ok(!text.includes(MARK), 'exception message leaked');
        assert.ok(!/\bat\s.+:\d+:\d+/.test(text), 'stack trace leaked');
      }
    }), { numRuns: 200 });
  } finally {
    process.stderr.write = writeErr;
    await new Promise(resolve => server.close(resolve));
  }
});
