// Single source of truth for the routes Console_Gateway forwards.
//
// The gateway allowlist, the OpenAPI contract test and the PWA usage scan all
// compare against CONSOLE_ROUTES. Entries mirror the current allowlist in the
// gateway (session / CSRF behaviour included); when a route is added, changed
// or removed, update this list and docs/api/console-api.openapi.json together.
//
// Same-origin checks are not stored per entry: every non-GET/HEAD route gets
// one (requiresSameOrigin). HEAD entries are listed explicitly; GET does not
// imply HEAD here even though Express answers HEAD with the GET handler.

/** @typedef {'GET'|'HEAD'|'POST'|'PUT'|'PATCH'|'DELETE'} Method */
/** @typedef {{ method: Method,
 *   path: string,                      // OpenAPI template, e.g. '/console/api/outputs/{id}'
 *   params?: Record<string, RegExp>,   // full-match format of every path parameter
 *   session: boolean,                  // needs a login session
 *   csrf: boolean,                     // needs X-CSRF-Token
 *   configOwner?: boolean,             // gateway attaches CONSOLE_CONFIG_OWNER (all csrf routes, plus these GETs)
 *   kind: 'json'|'sse'|'stream'|'hls'|'html', // 'stream' = any non-JSON body (video, image, SDP)
 *   range?: boolean,                   // honours Range requests
 *   owner: 'core'|'gateway' }} RouteEntry */

const CAMERA = /^[a-zA-Z0-9_-]{1,64}$/;
const UUID_LOOSE = /^[a-f0-9-]{36}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const OUTPUT_ID = /^[A-Za-z0-9_-]{1,2048}$/;
const PROVIDER = /^(?:bilibili|cloud189)$/;
const HLS_FILE = /^(?:index\.m3u8|init\.mp4|segment-\d{6}\.(?:ts|m4s))$/;

const route = (method, path, options = {}) => Object.freeze({
  method, path, session: true, csrf: false, kind: 'json', owner: 'core', ...options,
  ...(options.params ? { params: Object.freeze({ ...options.params }) } : {}),
});
// Configuration routes: the gateway attaches the console owner on every method
// and requires CSRF on everything except GET.
const config = (method, path, options = {}) => route(method, path, { csrf: method !== 'GET', configOwner: true, ...options });

/** @type {readonly RouteEntry[]} */
export const CONSOLE_ROUTES = Object.freeze([
  // Gateway-owned: login, logout, first-run setup, status.
  route('POST', '/status/login', { session: false, owner: 'gateway' }),
  route('POST', '/status/logout', { owner: 'gateway' }),
  route('POST', '/console/api/setup', { session: false, owner: 'gateway' }),
  route('GET', '/console/api/events', { kind: 'sse', owner: 'gateway' }),
  route('GET', '/api/status/overview', { owner: 'gateway' }),

  route('GET', '/console/api/passkeys', { owner: 'gateway' }),
  route('POST', '/console/api/passkeys/login/options', { session: false, owner: 'gateway' }),
  route('POST', '/console/api/passkeys/login/verify', { session: false, owner: 'gateway' }),
  config('POST', '/console/api/passkeys/register/options', { owner: 'gateway' }),
  config('POST', '/console/api/passkeys/register/verify', { owner: 'gateway' }),
  config('POST', '/console/api/passkeys/remove', { owner: 'gateway' }),

  // Session bootstrap.
  route('GET', '/console/api/auth', { session: false }),
  route('GET', '/console/api/bootstrap'),
  route('POST', '/console/api/password'),

  // Tasks and export.
  route('GET', '/console/api/tasks'),
  route('POST', '/console/api/export'),
  route('POST', '/console/api/export/stop'),
  config('POST', '/console/api/tasks/{id}/dvr-http-sample', { params: { id: UUID_LOOSE } }),

  // Cache.
  route('GET', '/console/api/cache'),
  route('DELETE', '/console/api/cache'),

  // Outputs.
  route('GET', '/console/api/outputs'),
  route('GET', '/console/api/outputs/{id}/stream', { params: { id: OUTPUT_ID }, kind: 'stream', range: true }),
  route('GET', '/console/api/outputs/{id}/thumbnail', { params: { id: OUTPUT_ID }, kind: 'stream' }),
  route('POST', '/console/api/outputs/{id}/recover-rename', { params: { id: OUTPUT_ID } }),
  route('PUT', '/console/api/outputs/{id}', { params: { id: OUTPUT_ID } }),
  route('DELETE', '/console/api/outputs/{id}', { params: { id: OUTPUT_ID } }),
  route('POST', '/console/api/outputs/{id}/upload/{provider}', { params: { id: OUTPUT_ID, provider: PROVIDER } }),

  // Upload settings, cover, accounts and cloud189 verification.
  config('GET', '/console/api/settings'),
  config('PUT', '/console/api/settings'),
  config('GET', '/console/api/settings/bilibili-cover', { kind: 'stream' }),
  config('PUT', '/console/api/settings/bilibili-cover'),
  config('GET', '/console/api/upload-accounts'),
  config('GET', '/console/api/upload-accounts/{provider}/status', { params: { provider: PROVIDER } }),
  config('GET', '/console/api/upload-accounts/{provider}/qr', { params: { provider: PROVIDER }, kind: 'stream' }),
  ...['start', 'cancel', 'verify', 'disconnect'].map(action =>
    config('POST', `/console/api/upload-accounts/{provider}/${action}`, { params: { provider: PROVIDER } })),
  config('POST', '/console/api/uploads/bilibili/{id}/retry', { params: { id: UUID_LOOSE } }),
  ...['verify', 'retry', 'archive', 'restore'].map(action =>
    config('POST', `/console/api/uploads/cloud189/{id}/${action}`, { params: { id: UUID_LOOSE } })),

  // Schedules (moved from the legacy /api/schedules).
  route('GET', '/console/api/schedules'),
  config('PUT', '/console/api/schedules/{id}', { params: { id: UUID_LOOSE } }),

  // Device and camera configuration.
  config('GET', '/console/api/config'),
  config('POST', '/console/api/dvrs'),
  config('PATCH', '/console/api/dvrs/{id}', { params: { id: UUID_LOOSE } }),
  config('DELETE', '/console/api/dvrs/{id}', { params: { id: UUID_LOOSE } }),
  config('POST', '/console/api/dvrs/{id}/test', { params: { id: UUID_LOOSE } }),
  config('POST', '/console/api/dvrs/{id}/snapshot', { params: { id: UUID_LOOSE } }),
  config('PUT', '/console/api/cameras'),
  config('PUT', '/console/api/mediamtx'),

  // MediaMTX playback and live (WHEP).
  route('GET', '/console/api/playback/{camera}/segments', { params: { camera: CAMERA } }),
  route('GET', '/console/api/playback/{camera}/stream', { params: { camera: CAMERA }, kind: 'stream', range: true }),
  route('HEAD', '/console/api/playback/{camera}/stream', { params: { camera: CAMERA }, kind: 'stream', range: true }),
  route('GET', '/console/api/playback/{camera}/live/options', { params: { camera: CAMERA } }),
  route('POST', '/console/api/playback/{camera}/live/whep', { params: { camera: CAMERA }, kind: 'stream' }),
  route('PATCH', '/console/api/playback/{camera}/live/sessions/{session}', { params: { camera: CAMERA, session: UUID_LOOSE }, kind: 'stream' }),
  route('DELETE', '/console/api/playback/{camera}/live/sessions/{session}', { params: { camera: CAMERA, session: UUID_LOOSE }, kind: 'stream' }),

  // DVR direct preview (progressive fMP4, HLS redirect, SDK preparation).
  route('GET', '/console/api/dvrs/{id}/channels', { params: { id: UUID_LOOSE } }),
  route('GET', '/console/api/dvrs/{id}/segments', { params: { id: UUID_LOOSE } }),
  route('GET', '/console/api/dvrs/{id}/stream', { params: { id: UUID_LOOSE }, kind: 'stream' }),
  route('GET', '/console/api/dvrs/{id}/live', { params: { id: UUID_LOOSE }, kind: 'stream' }),
  route('GET', '/console/api/dvr-preview/{sessionId}/{filename}', { params: { sessionId: UUID_LOOSE, filename: HLS_FILE }, kind: 'hls', range: true }),
  route('HEAD', '/console/api/dvr-preview/{sessionId}/{filename}', { params: { sessionId: UUID_LOOSE, filename: HLS_FILE }, kind: 'hls', range: true }),
  route('POST', '/console/api/dvr-preview/stop'),
  route('GET', '/console/api/dvr-sdk-preview/{sessionId}/media.mp4', { params: { sessionId: UUID }, kind: 'stream', range: true }),
  route('HEAD', '/console/api/dvr-sdk-preview/{sessionId}/media.mp4', { params: { sessionId: UUID }, kind: 'stream', range: true }),
  route('POST', '/console/api/dvr-sdk-preview/stop'),
]);

/** PWA static files served without a session (merged from the gateway's two copies). */
export const PWA_ASSETS = Object.freeze([
  '/console.js', '/precision-timeline.js', '/console.css', '/touch-controls.js', '/ui-primitives.js', '/touch-controls.css',
  '/output-player.js', '/output-download.js', '/playback-coverage.js', '/press-repeat.js', '/replay-controls.js',
  '/task-presentation.js', '/upload-accounts.js', '/debug-mark.js', '/mediamtx-reader.js', '/mediamtx-live-player.js',
  '/site-v2.webmanifest', '/console-icon-v2.svg', '/console-icon-v2-192.png', '/console-icon-v2-512.png', '/apple-touch-icon-v2.png',
]);
export const PWA_FONT_PATTERN = /^\/fonts\/(?:inter|jetbrains-mono)\.woff2$/;
export const isPwaAsset = (method, pathname) => method === 'GET' && (PWA_ASSETS.includes(pathname) || PWA_FONT_PATTERN.test(pathname));

export const requiresSameOrigin = entry => !['GET', 'HEAD'].includes(entry.method);
export const toExpressPath = template => template.replace(/\{(\w+)\}/g, ':$1');

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Compile templates into anchored regexes; every `{param}` matches one non-empty segment. */
export function compileRoutes(routes = CONSOLE_ROUTES) {
  return routes.map(entry => {
    const keys = [];
    const source = entry.path.split(/(\{\w+\})/).map(part => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      if (!name) return escapeRegex(part);
      if (!(entry.params?.[name] instanceof RegExp)) throw new Error(`路由 ${entry.method} ${entry.path} 缺少参数 ${name} 的格式。`);
      keys.push(name);
      return '([^/]+)';
    }).join('');
    return Object.freeze({ entry, regex: new RegExp(`^${source}$`), keys: Object.freeze(keys) });
  });
}

/** Return the first entry whose method, literal segments and parameter formats all match; otherwise null. */
export function matchRoute(compiled, method, pathname) {
  if (typeof method !== 'string' || typeof pathname !== 'string') return null;
  const upper = method.toUpperCase();
  for (const { entry, regex, keys } of compiled) {
    if (entry.method !== upper) continue;
    const match = regex.exec(pathname);
    if (!match) continue;
    if (keys.every((key, index) => entry.params[key].test(match[index + 1]))) return entry;
  }
  return null;
}
