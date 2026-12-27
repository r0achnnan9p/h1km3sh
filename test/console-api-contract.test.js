// Contract test: docs/api/console-api.openapi.json ↔ lib/console-routes.js ↔ routes actually registered in server.js.
//
// Registered routes are read from a real `server.js` process (temporary data directory, scheduler off). A test-only
// `--import` preload, passed as a data: URL so nothing extra lands in test/ or production code, records every Express
// application created in the child, and once the gateway is listening writes each app's `router.stack` routes to a
// JSON file and exits. This covers routes mounted by modules (console-config, upload settings/cover/accounts,
// schedules, cloud189, DVR HTTP sample, output thumbnails, MediaMTX live) without parsing server.js source.
//
// Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.2, 3.3

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONSOLE_ROUTES, requiresSameOrigin } from '../lib/console-routes.js';
import { ERROR_CODES } from '../lib/api-errors.js';
import { createStatusPasswordHash } from '../lib/gateway-security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contract = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'api', 'console-api.openapi.json'), 'utf8'));
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const key = (method, routePath) => `${method.toUpperCase()} ${routePath}`;
const templateParams = template => [...template.matchAll(/\{(\w+)\}/g)].map(match => match[1]);

function operations() {
  const result = [];
  for (const [routePath, item] of Object.entries(contract.paths || {})) {
    for (const method of HTTP_METHODS) {
      if (item[method]) result.push({ routePath, method, operation: item[method], item });
    }
  }
  return result;
}

test('契约：OpenAPI 3.1，每个操作都写出 responses', () => {
  assert.equal(typeof contract.openapi, 'string');
  assert.ok(contract.openapi.startsWith('3.1'), `openapi 版本为 ${contract.openapi}`);
  assert.equal(contract.security, undefined, '文档不应有顶层 security，会话要求逐个操作标注');
  const ops = operations();
  assert.ok(ops.length > 0);
  for (const { routePath, method, operation } of ops) {
    const where = key(method, routePath);
    assert.ok(operation.responses && typeof operation.responses === 'object', `${where} 缺少 responses`);
    assert.ok(Object.keys(operation.responses).length > 0, `${where} 的 responses 为空`);
  }
});

test('契约：清单与 OpenAPI 的方法、路径一一对应，会话、CSRF、同源、kind、range 标注一致', () => {
  const manifestKeys = CONSOLE_ROUTES.map(entry => key(entry.method, entry.path));
  assert.equal(new Set(manifestKeys).size, manifestKeys.length, '清单中有重复的方法 + 路径');
  const contractKeys = operations().map(({ method, routePath }) => key(method, routePath));
  assert.deepEqual([...contractKeys].sort(), [...manifestKeys].sort(), '清单与 OpenAPI 的操作集合不一致');

  const sessionScheme = contract.components?.securitySchemes?.consoleSession;
  assert.equal(sessionScheme?.type, 'apiKey');
  assert.equal(sessionScheme?.in, 'cookie');

  for (const entry of CONSOLE_ROUTES) {
    const where = key(entry.method, entry.path);
    const item = contract.paths[entry.path];
    const operation = item[entry.method.toLowerCase()];
    assert.deepEqual(operation.security, entry.session ? [{ consoleSession: [] }] : [], `${where} security`);
    assert.equal(operation['x-hikclip-csrf'], entry.csrf, `${where} x-hikclip-csrf`);
    assert.equal(operation['x-hikclip-same-origin'], requiresSameOrigin(entry), `${where} x-hikclip-same-origin`);
    assert.equal(operation['x-hikclip-range'], entry.range === true, `${where} x-hikclip-range`);
    assert.equal(operation['x-hikclip-config-owner'], entry.configOwner === true, `${where} x-hikclip-config-owner`);
    assert.equal(operation['x-hikclip-kind'], entry.kind, `${where} x-hikclip-kind`);
    assert.equal(operation['x-hikclip-owner'], entry.owner, `${where} x-hikclip-owner`);

    const parameters = [...(item.parameters || []), ...(operation.parameters || [])];
    const hasCsrfHeader = parameters.some(parameter => parameter.$ref === '#/components/parameters/XCsrfToken');
    assert.equal(hasCsrfHeader, entry.csrf, `${where} X-CSRF-Token 请求头引用`);

    const pathParameters = parameters.filter(parameter => parameter.in === 'path');
    const names = templateParams(entry.path);
    assert.deepEqual(pathParameters.map(parameter => parameter.name).sort(), [...names].sort(), `${where} 路径参数`);
    for (const parameter of pathParameters) {
      assert.equal(parameter.required, true, `${where} 参数 ${parameter.name} 必须 required`);
      assert.equal(parameter.schema?.pattern, entry.params[parameter.name].source, `${where} 参数 ${parameter.name} 的 pattern`);
    }

    // 1.3: SSE and HLS routes declare their real content type (HEAD responses have no body to describe).
    if (entry.method === 'HEAD') continue;
    const mimes = Object.entries(operation.responses).filter(([status]) => /^2/.test(status))
      .flatMap(([, response]) => Object.keys(response.content || {}));
    if (entry.kind === 'sse') assert.ok(mimes.includes('text/event-stream'), `${where} 应声明 text/event-stream`);
    if (entry.kind === 'hls') assert.ok(mimes.includes('application/vnd.apple.mpegurl'), `${where} 应声明 HLS 索引 MIME`);
  }
});

test('契约：x-hikclip-error-codes 与 ERROR_CODES 完全相同，ErrorEnvelope.code 枚举一致', () => {
  assert.deepEqual(contract.components['x-hikclip-error-codes'], { ...ERROR_CODES });
  const codeSchema = contract.components.schemas.ErrorEnvelope.properties.code;
  assert.deepEqual([...codeSchema.enum].sort(), Object.keys(ERROR_CODES).sort());
});

// ---- Registered routes from a real server.js process ----

// Runs inside the child before server.js. Express mixes `application` into every app at creation time,
// so patching `init` / `listen` here sees coreApp, localApp and the gateway.
const PRELOAD = `
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(path.join(process.cwd(), 'server.js'));
const express = require('express');
const apps = [];
const init = express.application.init;
express.application.init = function () { apps.push(this); return init.apply(this, arguments); };
const describe = app => {
  const routes = [], nested = [];
  for (const layer of app.router.stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) routes.push({ method, path: layer.route.path });
    } else if (Array.isArray(layer.handle?.stack) || layer.handle?.name === 'mounted_app') {
      nested.push(layer.name || layer.handle?.name || 'anonymous');
    }
  }
  return { routes, nested };
};
const listen = express.application.listen;
express.application.listen = function () {
  const server = listen.apply(this, arguments);
  const app = this;
  server.once('listening', () => {
    if (!app.router.stack.some(layer => layer.route?.path === '/status/login')) return;
    setImmediate(() => {
      fs.writeFileSync(process.env.HIKCLIP_TEST_ROUTE_DUMP, JSON.stringify(apps.map(describe)));
      process.exit(0);
    });
  });
  return server;
};
`;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function dumpRegisteredRoutes(temp) {
  const appPort = await freePort(), publicPort = await freePort();
  const dumpFile = path.join(temp, 'routes.json');
  const child = spawn(process.execPath, [`--import=data:text/javascript,${encodeURIComponent(PRELOAD)}`, 'server.js'], { cwd: root, env: {
    ...process.env, PORT: String(appPort), NODE_TEST: '1', HIKCLIP_BIND: '127.0.0.1', HIKCLIP_PORT_FALLBACK: '0',
    HIKCLIP_PUBLIC_PORT: String(publicPort), HIKCLIP_PUBLIC_BIND: '127.0.0.1', HIKCLIP_PUBLIC_BASE_URL: 'https://camera.example.test/h1km3sh',
    HIKCLIP_GATEWAY_SECRET: '', HIKCLIP_GATEWAY_SECRET_FILE: '', HIKCLIP_MCP_TOKEN: '', HIKCLIP_MCP_TOKEN_FILE: '', HIKCLIP_BASE_URL: '',
    HIKCLIP_STATUS_PASSWORD_HASH: createStatusPasswordHash('contract-test-pass', Buffer.alloc(16, 5)), HIKCLIP_LOGIN_PASSWORD: '',
    HIKVISION_DATA_DIR: path.join(temp, 'data'), HIKVISION_DOWNLOADS_DIR: path.join(temp, 'downloads'),
    HIKVISION_RUNTIME_FILE: path.join(temp, 'runtime.json'), HIKVISION_ARTIFACT_DIR: path.join(temp, 'artifacts'),
    HIKVISION_ARCHIVE_DIR: path.join(temp, 'archive'), HIKVISION_MEDIAMTX_API_URL: '',
    HIKVISION_MEDIAMTX_PLAYBACK_URL: 'http://127.0.0.1:0',
    HIKCLIP_SCHEDULER_ENABLED: '0', HIKCLIP_PREPARATION_ONLY: '0', HIKVISION_BILIUP_ENABLED: '0',
    HIKCLIP_TEST_ROUTE_DUMP: dumpFile,
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const timer = setTimeout(() => child.kill(), 20_000);
  const code = await new Promise(resolve => child.once('exit', resolve));
  clearTimeout(timer);
  assert.ok(code === 0 && fs.existsSync(dumpFile), `路由导出进程没有正常结束（退出码 ${code}）：${logs}`);
  return JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
}

// Express path → OpenAPI template segments; registered literals may fill a manifest parameter
// (e.g. `/outputs/:id/upload/bilibili` is the manifest's `/outputs/{id}/upload/{provider}`).
const segments = routePath => routePath.split('/');
function covers(entry, registered) {
  const want = segments(entry.path), have = segments(registered.path);
  if (want.length !== have.length) return false;
  return want.every((part, index) => {
    const param = /^\{(\w+)\}$/.exec(part)?.[1];
    const other = have[index];
    if (other.startsWith(':')) return param === other.slice(1);
    return param ? entry.params[param].test(other) : part === other;
  });
}
// Express answers HEAD with the GET handler, so an explicit HEAD manifest entry is backed by the GET route.
const registeredMethodFor = entry => (entry.method === 'HEAD' ? 'get' : entry.method.toLowerCase());

test('契约：已注册的 Console_API 路由与清单双向一致（coreApp 与网关路由栈）', { timeout: 60_000 }, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-api-contract-'));
  try {
    const apps = await dumpRegisteredRoutes(temp);
    const hasRoute = (app, method, routePath) => app.routes.some(route => route.method === method && route.path === routePath);
    const core = apps.filter(app => hasRoute(app, 'get', '/console/api/bootstrap'));
    const gateway = apps.filter(app => hasRoute(app, 'post', '/status/login'));
    assert.equal(core.length, 1, '应恰好有一个 coreApp');
    assert.equal(gateway.length, 1, '应恰好有一个网关');

    for (const [name, app, owner, outsideContract] of [
      ['coreApp', core[0], 'core', []],
      // GET / is the PWA shell page served by the gateway itself, not an API route.
      ['网关', gateway[0], 'gateway', ['GET /']],
    ]) {
      // Sub-routers or mounted apps would hide routes from this enumeration; fail instead of passing silently.
      assert.deepEqual(app.nested, [], `${name} 含有嵌套路由器或子应用，契约测试无法枚举其路由`);
      for (const route of app.routes) assert.equal(typeof route.path, 'string', `${name} 路由路径必须是字符串：${JSON.stringify(route)}`);
      const registered = [...new Map(app.routes.map(route => [key(route.method, route.path), route])).values()]
        .filter(route => !outsideContract.includes(key(route.method, route.path)));
      const entries = CONSOLE_ROUTES.filter(entry => entry.owner === owner);

      const unlisted = registered.filter(route =>
        !entries.some(entry => registeredMethodFor(entry) === route.method && covers(entry, route)));
      assert.deepEqual(unlisted.map(route => key(route.method, route.path)), [], `${name} 已注册但清单未登记的路由`);

      const unregistered = entries.filter(entry =>
        !registered.some(route => registeredMethodFor(entry) === route.method && covers(entry, route)));
      assert.deepEqual(unregistered.map(entry => key(entry.method, entry.path)), [], `清单登记但 ${name} 未注册的路由`);
    }

    // Every literal a manifest parameter claims must be registered: `{provider}` on outputs upload needs both providers.
    const uploadRoutes = core[0].routes.filter(route => route.method === 'post' && /^\/console\/api\/outputs\/:id\/upload\//.test(route.path));
    assert.deepEqual(uploadRoutes.map(route => route.path.split('/').pop()).sort(), ['bilibili', 'cloud189']);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
