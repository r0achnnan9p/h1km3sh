// Property tests for lib/console-routes.js.
// Each property lives in its own describe block so later properties can be appended.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fc from 'fast-check';
import { CONSOLE_ROUTES, compileRoutes, matchRoute, requiresSameOrigin } from '../lib/console-routes.js';
import { createConsoleGateway } from '../lib/console-gateway.js';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

const NUM_RUNS = 200;
const compiled = compileRoutes(CONSOLE_ROUTES);

const PARAM_SEGMENT = /^\{(\w+)\}$/;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE'];

// Independent reference: compare segment by segment, first entry in list order wins.
function referenceMatch(routes, method, pathname) {
  const upper = method.toUpperCase();
  const segments = pathname.split('/');
  for (const entry of routes) {
    if (entry.method !== upper) continue;
    const template = entry.path.split('/');
    if (template.length !== segments.length) continue;
    const ok = template.every((part, index) => {
      const name = PARAM_SEGMENT.exec(part)?.[1];
      if (!name) return part === segments[index];
      const format = entry.params[name];
      format.lastIndex = 0;
      return format.test(segments[index]);
    });
    if (ok) return entry;
  }
  return null;
}

const paramNames = entry => entry.path.split('/').map(part => PARAM_SEGMENT.exec(part)?.[1]).filter(Boolean);
const fill = (entry, values) => entry.path.replace(/\{(\w+)\}/g, (_, name) => values[name]);

const methodArb = fc.oneof(
  fc.constantFrom(...METHODS),
  fc.constantFrom(...METHODS).map(method => method.toLowerCase()),
);
const entryArb = fc.constantFrom(...CONSOLE_ROUTES);

const validValues = entry => fc.record(Object.fromEntries(paramNames(entry).map(name =>
  [name, fc.stringMatching(entry.params[name])])));

// A value that fails the parameter format: random text (possibly with '/', '%', CR/LF), empty,
// or a valid value with an illegal suffix.
const invalidValue = format => fc.oneof(
  fc.string({ maxLength: 80 }),
  fc.constant(''),
  fc.stringMatching(format).chain(value => fc.constantFrom('/', '.', ' ', '%2F', '\r\n', '..').map(suffix => value + suffix)),
  fc.string({ unit: 'binary', maxLength: 40 }),
).filter(value => !format.test(value));

const invalidValues = entry => {
  const names = paramNames(entry);
  return fc.record(Object.fromEntries(names.map(name =>
    [name, fc.oneof(fc.stringMatching(entry.params[name]), invalidValue(entry.params[name]))])))
    .chain(values => fc.constantFrom(...names).chain(broken =>
      invalidValue(entry.params[broken]).map(value => ({ ...values, [broken]: value }))));
};

const parameterized = CONSOLE_ROUTES.filter(entry => paramNames(entry).length > 0);

// Valid: a listed template with valid parameters, called with the listed or another method.
const validCase = fc.record({ entry: entryArb, method: fc.oneof(methodArb, entryArb.map(entry => entry.method)) })
  .chain(({ entry, method }) => validValues(entry).map(values => ({ method, path: fill(entry, values) })));

// Invalid: a parameterized template with at least one parameter outside its format.
const invalidCase = fc.record({ entry: fc.constantFrom(...parameterized), method: methodArb })
  .chain(({ entry, method }) => invalidValues(entry).map(values => ({ method, path: fill(entry, values) })));

// Random: segments mixed from listed literals and arbitrary text.
const literalSegments = [...new Set(CONSOLE_ROUTES.flatMap(entry => entry.path.split('/')).filter(part => !PARAM_SEGMENT.test(part)))];
const segmentArb = fc.oneof(fc.constantFrom(...literalSegments), fc.string({ maxLength: 20 }), fc.uuid());
const randomCase = fc.record({
  method: methodArb,
  path: fc.oneof(
    fc.array(segmentArb, { maxLength: 8 }).map(parts => parts.join('/')),
    fc.array(segmentArb, { maxLength: 8 }).map(parts => `/${parts.join('/')}`),
    fc.string({ maxLength: 120 }),
  ),
});

describe('Feature: server-pwa-api-contract, Property 2: 放行规则与参考匹配器等价', () => {
  // **Validates: Requirements 3.1, 2.5**
  const assertEquivalent = ({ method, path }) => {
    assert.equal(matchRoute(compiled, method, path), referenceMatch(CONSOLE_ROUTES, method, path));
  };

  test('listed templates with valid parameters', () => {
    fc.assert(fc.property(validCase, assertEquivalent), { numRuns: NUM_RUNS });
  });

  // An invalid value may contain '/' and land on another listed template, so only equivalence is asserted.
  test('listed templates with an invalid parameter', () => {
    fc.assert(fc.property(invalidCase, assertEquivalent), { numRuns: NUM_RUNS });
  });

  test('random paths', () => {
    fc.assert(fc.property(randomCase, assertEquivalent), { numRuns: NUM_RUNS });
  });

  test('every listed entry matches itself with valid parameters', () => {
    fc.assert(fc.property(entryArb.chain(entry => validValues(entry).map(values => ({ entry, values }))), ({ entry, values }) => {
      const found = matchRoute(compiled, entry.method, fill(entry, values));
      assert.notEqual(found, null);
      assert.equal(found.method, entry.method);
    }), { numRuns: NUM_RUNS });
  });
});

describe('Feature: server-pwa-api-contract, Property 3: 非安全方法一律同源校验', () => {
  // **Validates: Requirements 3.4**
  const BASE_ORIGIN = 'https://hik.example.com';
  const PASSWORD = 'property-3-password';
  const unsafe = CONSOLE_ROUTES.filter(entry => entry.method !== 'GET' && entry.method !== 'HEAD');
  const forwarded = [];
  let server, base, cookie;

  before(async () => {
    // Stub coreApp: records every request the gateway forwards past its checks.
    const core = express();
    core.use((req, res) => { forwarded.push(`${req.method} ${req.path}`); res.status(204).end(); });
    server = createConsoleGateway(core, {
      secret: 'property-3-gateway-secret-abcdefghijklmnopqrstuvwxyz',
      baseUrl: BASE_ORIGIN, statusPasswordHash: createStatusPasswordHash(PASSWORD),
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(base + '/status/login', { method: 'POST', headers: { Origin: BASE_ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie').split(';', 1)[0];
  });
  after(() => new Promise(resolve => server.close(resolve)));

  test('requiresSameOrigin is derived from the method alone', () => {
    for (const entry of CONSOLE_ROUTES) assert.equal(requiresSameOrigin(entry), entry.method !== 'GET' && entry.method !== 'HEAD', `${entry.method} ${entry.path}`);
  });

  // Header-safe values only: fetch rejects CR/LF and other control bytes before sending.
  const printable = fc.stringMatching(/^[\x21-\x7e]{1,40}$/);
  const hostArb = fc.domain().filter(host => host !== 'hik.example.com');
  const originArb = fc.oneof(
    fc.constant(undefined),                                                                   // missing
    fc.oneof(printable, fc.constantFrom('null', 'hik.example.com', 'https://', '://hik.example.com', 'https//hik.example.com', '*')), // malformed
    fc.constantFrom('http', 'ws', 'wss', 'ftp', 'file').map(scheme => `${scheme}://hik.example.com`), // different scheme
    fc.integer({ min: 1, max: 65535 }).filter(port => port !== 443).map(port => `${BASE_ORIGIN}:${port}`), // different port
    fc.oneof(hostArb, fc.constantFrom('evil.hik.example.com', 'hik.example.com.evil.com', 'hik.example.co'))
      .map(host => `https://${host}`),                                                        // different host
    fc.constantFrom(BASE_ORIGIN, `${BASE_ORIGIN}:443`, 'https://HIK.example.com', `${BASE_ORIGIN}/`, `${BASE_ORIGIN}/zl-camera`), // same origin
  );
  const caseArb = fc.constantFrom(...unsafe)
    .chain(entry => fc.record({ entry: fc.constant(entry), values: validValues(entry), origin: originArb }));

  test('unsafe manifest routes pass the same-origin stage iff Origin matches the configured origin', async () => {
    await fc.assert(fc.asyncProperty(caseArb, async ({ entry, values, origin }) => {
      const path = fill(entry, values);
      let expected;
      try { expected = new URL(origin).origin === BASE_ORIGIN; } catch { expected = false; }
      // Logout would revoke the shared session, so it is sent without the cookie.
      const headers = { ...(origin === undefined ? {} : { Origin: origin }), ...(entry.path === '/status/logout' ? {} : { Cookie: cookie }) };
      const before = forwarded.length;
      const response = await fetch(base + path, { method: entry.method, headers, redirect: 'manual' });
      const text = await response.text();
      const rejected = response.status === 403 && JSON.parse(text || '{}').code === 'ORIGIN_MISMATCH';
      assert.equal(rejected, !expected, `${entry.method} ${path} Origin=${origin} → ${response.status} ${text}`);
      if (rejected) {
        assert.deepEqual(JSON.parse(text), { success: false, error: JSON.parse(text).error, code: 'ORIGIN_MISMATCH' });
        assert.equal(forwarded.length, before, 'rejected request must not reach coreApp');
      } else if (entry.owner === 'core' && !entry.csrf) {
        assert.equal(forwarded.at(-1), `${entry.method} ${path}`, 'same-origin request with a session reaches coreApp');
      }
    }), { numRuns: NUM_RUNS });
  });
});
