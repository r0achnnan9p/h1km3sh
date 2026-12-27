import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_ROUTES, PWA_ASSETS, compileRoutes, matchRoute, toExpressPath, requiresSameOrigin, isPwaAsset } from '../lib/console-routes.js';

const compiled = compileRoutes(CONSOLE_ROUTES);
const uuid = '123e4567-e89b-42d3-a456-426614174000';
const find = (method, path) => CONSOLE_ROUTES.find(entry => entry.method === method && entry.path === path);

test('toExpressPath converts OpenAPI templates to Express params', () => {
  assert.equal(toExpressPath('/console/api/outputs/{id}/upload/{provider}'), '/console/api/outputs/:id/upload/:provider');
  assert.equal(toExpressPath('/console/api/tasks'), '/console/api/tasks');
});

test('every entry is unique, compiles and declares formats for its parameters', () => {
  const keys = CONSOLE_ROUTES.map(entry => `${entry.method} ${entry.path}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(compiled.length, CONSOLE_ROUTES.length);
  for (const entry of CONSOLE_ROUTES) {
    assert.ok(['core', 'gateway'].includes(entry.owner));
    assert.ok(['json', 'sse', 'stream', 'hls', 'html'].includes(entry.kind));
    if (entry.csrf) assert.ok(entry.session && entry.configOwner, `${entry.method} ${entry.path}`);
  }
});

test('matchRoute accepts valid paths and returns the registered entry', () => {
  assert.equal(matchRoute(compiled, 'GET', '/console/api/tasks'), find('GET', '/console/api/tasks'));
  assert.equal(matchRoute(compiled, 'delete', '/console/api/outputs/abc_DEF-1'), find('DELETE', '/console/api/outputs/{id}'));
  assert.equal(matchRoute(compiled, 'POST', '/console/api/outputs/x/upload/cloud189'), find('POST', '/console/api/outputs/{id}/upload/{provider}'));
  assert.equal(matchRoute(compiled, 'PUT', `/console/api/schedules/${uuid}`), find('PUT', '/console/api/schedules/{id}'));
  for (const file of ['index.m3u8', 'init.mp4', 'segment-000001.ts', 'segment-123456.m4s']) {
    assert.equal(matchRoute(compiled, 'HEAD', `/console/api/dvr-preview/${uuid}/${file}`), find('HEAD', '/console/api/dvr-preview/{sessionId}/{filename}'));
  }
});

test('matchRoute rejects wrong methods, bad parameters and unknown paths', () => {
  for (const [method, path] of [
    ['GET', '/console/api/outputs/x'],
    ['POST', '/console/api/outputs/x/upload/youtube'],
    ['GET', '/console/api/dvr-preview/' + uuid + '/segment-1.ts'],
    ['GET', '/console/api/dvr-preview/' + uuid + '/../index.m3u8'],
    ['GET', '/console/api/dvr-sdk-preview/' + '-'.repeat(36) + '/media.mp4'],
    ['GET', '/console/api/playback/' + 'a'.repeat(65) + '/segments'],
    ['GET', '/console/api/tasks/'],
    ['GET', '/api/devices'],
    ['POST', '/mcp'],
    ['HEAD', '/console/api/tasks'],
  ]) assert.equal(matchRoute(compiled, method, path), null, `${method} ${path}`);
});

test('session, CSRF and same-origin flags mirror the existing gateway behaviour', () => {
  assert.equal(find('GET', '/console/api/auth').session, false);
  assert.equal(find('POST', '/status/login').session, false);
  assert.equal(find('POST', '/console/api/setup').session, false);
  assert.equal(find('POST', '/console/api/export').csrf, false);
  assert.equal(find('PATCH', '/console/api/dvrs/{id}').csrf, true);
  assert.equal(find('GET', '/console/api/config').csrf, false);
  assert.equal(find('GET', '/console/api/config').configOwner, true);
  assert.equal(find('GET', '/console/api/schedules').csrf, false);
  assert.equal(find('PUT', '/console/api/schedules/{id}').csrf, true);
  assert.equal(requiresSameOrigin(find('POST', '/console/api/export')), true);
  assert.equal(requiresSameOrigin(find('HEAD', '/console/api/playback/{camera}/stream')), false);
});

test('PWA assets are a single static allowlist', () => {
  assert.equal(new Set(PWA_ASSETS).size, PWA_ASSETS.length);
  assert.ok(isPwaAsset('GET', '/console.js'));
  assert.ok(isPwaAsset('GET', '/fonts/inter.woff2'));
  assert.ok(!isPwaAsset('POST', '/console.js'));
  assert.ok(!isPwaAsset('GET', '/server.js'));
});
