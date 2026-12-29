/**
 * Console_Gateway：同一进程的受保护监听入口，只放行 console-routes.js 清单中的路由。
 *
 * 中间件顺序：安全头 → PWA 静态白名单 → 清单匹配（未匹配 404 空体）→ 非 GET/HEAD 同源校验
 * → 会话 → CSRF / 配置所有者 → 网关自带路由或转发 coreApp。
 */
import { installPasskeys } from './passkeys.js';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { CONSOLE_CONFIG_OWNER } from './console-config.js';
import { CONSOLE_ROUTES, compileRoutes, isPwaAsset, matchRoute, requiresSameOrigin } from './console-routes.js';
import { envelope, errorHandler } from './api-errors.js';
import { statusDashboardPage } from './status-dashboard.js';
import {
  equal, publicBaseUrl, sessionKey, signSession, validateGatewaySecret, verifySession,
  MAX_STATUS_SESSION_SECONDS, STATUS_PASSWORD_ITERATIONS, STATUS_SESSION_SECONDS,
} from './gateway-security.js';

const pbkdf2Async = promisify(pbkdf2);
const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const PASSWORD_HASH = /^pbkdf2:210000:([a-f0-9]{32}):([a-f0-9]{64})$/;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const DASHBOARD_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** 以 Error_Envelope 回复网关自身产生的失败。 */
function fail(res, status, code, error, headers = {}) {
  const result = envelope(status, { code, error });
  return res.set(headers).status(result.status).json(result.body);
}

export function createConsoleGateway(coreApp, {
  secret, baseUrl, dataDir, statusPasswordStore, statusPasswordHash = '', statusSessionSeconds = STATUS_SESSION_SECONDS,
  getStatus, onSessionEnd, routes = CONSOLE_ROUTES, publicDir = DEFAULT_PUBLIC_DIR,
} = {}) {
  validateGatewaySecret(secret);
  if (!baseUrl) throw new Error('控制台网关必须配置 HIKCLIP_PUBLIC_BASE_URL。');
  if (statusPasswordHash && !PASSWORD_HASH.test(statusPasswordHash)) throw new Error('状态看板密码哈希格式无效。');
  if (!Number.isInteger(statusSessionSeconds) || statusSessionSeconds < 3600 || statusSessionSeconds > MAX_STATUS_SESSION_SECONDS) {
    throw new Error('控制台会话有效期必须为 1 小时到 30 天。');
  }
  baseUrl = publicBaseUrl(baseUrl);
  const compiled = compileRoutes(routes);
  const consoleBasePath = new URL(baseUrl).pathname.replace(/\/+$/, '');
  const baseOrigin = new URL(baseUrl).origin;
  // 同域名的独立部署不能覆盖根站点 Cookie，也不能误读浏览器同时发送的旧会话。
  const sessionCookieName = consoleBasePath
    ? `hikclip_status_${createHash('sha256').update(consoleBasePath).digest('hex')}`
    : 'hikclip_status';
  const sessionCookiePath = consoleBasePath || '/';
  const getPasswordHash = () => statusPasswordStore?.getPasswordHash?.() || statusPasswordHash;
  const loginFailures = new Map();
  // 显式登出会吊销本进程内的 v3 nonce；这不是持久化存储，服务重启后清空。
  const revokedSessionNonces = new Map();
  const staticFiles = express.static(publicDir, { index: false, dotfiles: 'deny', fallthrough: true });

  const sessionCookie = req => req.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(`${sessionCookieName}=`)) || '';
  const sessionVersion = req => verifySession({
    secret, passwordHash: getPasswordHash(), cookieValue: sessionCookie(req).slice(sessionCookieName.length + 1),
    sessionSeconds: statusSessionSeconds, basePath: consoleBasePath, revoked: revokedSessionNonces,
  });
  const statusSessionValid = req => sessionVersion(req) !== null;
  // CSRF Token 与上传账号会话 ID 都绑定 Gateway_Secret、当前密码哈希与会话 Cookie。
  const derive = (purpose, req) => createHmac('sha256', sessionKey(secret, getPasswordHash()))
    .update(`${purpose}\n${consoleBasePath}\n${sessionCookie(req)}`).digest('hex');
  const csrfToken = req => derive('console-config-csrf', req);
  const accountSessionId = req => derive('upload-account-session', req);
  const sameOrigin = req => {
    try { return new URL(req.get('origin') || '').origin === baseOrigin; } catch { return false; }
  };

  const gateway = express();
  gateway.disable('x-powered-by');
  gateway.use((req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').set('X-Content-Type-Options', 'nosniff');
    if (req.method === 'GET' && req.path === '/') return next();
    if (isPwaAsset(req.method, req.path)) return staticFiles(req, res, () => res.status(404).end());
    const entry = matchRoute(compiled, req.method, req.path);
    if (!entry) return res.status(404).end();
    if (requiresSameOrigin(entry) && !sameOrigin(req)) {
      return fail(res, 403, 'ORIGIN_MISMATCH', '来源校验失败，请从控制台页面发起请求。');
    }
    if (entry.session && !statusSessionValid(req)) return fail(res, 401, 'SESSION_REQUIRED', '需要先登录状态看板。');
    if (entry.csrf && !equal(req.get('x-csrf-token') || '', csrfToken(req))) {
      return fail(res, 403, 'CSRF_FAILED', '安全校验失败，请重新加载配置。');
    }
    if (entry.configOwner) {
      req[CONSOLE_CONFIG_OWNER] = { csrfToken: csrfToken(req), sessionId: accountSessionId(req), sessionVersion: sessionVersion(req), isSessionActive: () => statusSessionValid(req) };
    }
    if (entry.owner === 'gateway') return next();
    return coreApp(req, res);
  });

  gateway.get('/', (req, res) => res.set('Content-Security-Policy', DASHBOARD_CSP).type('html').send(statusDashboardPage(consoleBasePath)));
  gateway.post('/status/login', express.json({ limit: '2kb' }), async (req, res) => {
    const now = Date.now(), key = req.get('cf-connecting-ip') || req.ip || req.socket.remoteAddress || 'unknown';
    for (const [address, record] of loginFailures) if (now - record.startedAt > LOGIN_WINDOW_MS && now >= record.lockedUntil) loginFailures.delete(address);
    let record = loginFailures.get(key);
    if (record?.lockedUntil > now) {
      return fail(res, 429, 'RATE_LIMITED', '尝试次数过多，请稍后再试。', { 'Retry-After': String(Math.ceil((record.lockedUntil - now) / 1000)) });
    }
    if (!record || now - record.startedAt > LOGIN_WINDOW_MS) record = { count: 0, startedAt: now, lockedUntil: 0 };
    const password = req.body?.password, currentHash = getPasswordHash();
    const match = typeof password === 'string' && password.length <= 128 && PASSWORD_HASH.exec(currentHash);
    let valid = false;
    if (match) {
      const actual = await pbkdf2Async(password, Buffer.from(match[1], 'hex'), STATUS_PASSWORD_ITERATIONS, 32, 'sha256');
      valid = timingSafeEqual(actual, Buffer.from(match[2], 'hex'));
    }
    if (!valid) {
      record.count++;
      if (record.count >= 5) record.lockedUntil = now + LOGIN_WINDOW_MS;
      loginFailures.set(key, record);
      return record.lockedUntil > now
        ? fail(res, 429, 'RATE_LIMITED', '尝试次数过多，请 15 分钟后再试。')
        : fail(res, 401, 'SESSION_REQUIRED', '密码不正确。');
    }
    loginFailures.delete(key);
    issueSession(res, currentHash, true);
  });

  const passwordSessions = new Map();
  function issueSession(res, currentHash = getPasswordHash(), password = false) {
    const now = Date.now();
    const expires = String(Math.floor(now / 1000) + statusSessionSeconds), nonce = randomBytes(16).toString('hex');
    const signature = signSession({ secret, passwordHash: currentHash, expires, nonce, sessionSeconds: statusSessionSeconds, basePath: consoleBasePath });
    if (password) {
      for (const [id, until] of passwordSessions) if (until <= now) passwordSessions.delete(id);
      passwordSessions.set(nonce, now + LOGIN_WINDOW_MS);
    }
    res.set('Set-Cookie', `${sessionCookieName}=${expires}.${nonce}.${signature}; Path=${sessionCookiePath}; Max-Age=${statusSessionSeconds}; HttpOnly; Secure; SameSite=Strict`)
      .json({ success: true });
  }
  installPasskeys(gateway, {
    dataDir, baseUrl, csrfToken, issueSession, fail,
    cookieName: sessionCookieName + '_challenge', cookiePath: sessionCookiePath,
    account: () => getPasswordHash() && createHmac('sha256', sessionKey(secret, getPasswordHash()))
      .update('console-passkeys\n' + baseUrl).digest('base64url'),
    canManage: req => statusSessionValid(req) && passwordSessions.get(sessionCookie(req).split('.')[1]) > Date.now(),
  });
  gateway.post('/status/logout', async (req, res) => {
    // 先吊销再等待清理：仍在上传请求体的请求必须在所有者复核时失败，而不是在登出后开始。
    const [expires, nonce, signature] = sessionCookie(req).slice(sessionCookieName.length + 1).split('.');
    if (signature && sessionVersion(req) === 3) revokedSessionNonces.set(nonce, Number(expires));
    for (const [key, expiry] of revokedSessionNonces) if (expiry <= Math.floor(Date.now() / 1000)) revokedSessionNonces.delete(key);
    try { await onSessionEnd?.(accountSessionId(req)); } catch { return fail(res, 503, 'UNAVAILABLE', '账号连接尚在清理，请重试退出。'); }
    res.set('Set-Cookie', `${sessionCookieName}=; Path=${sessionCookiePath}; Max-Age=0; HttpOnly; Secure; SameSite=Strict`).status(204).end();
  });
  gateway.post('/console/api/setup', express.json({ limit: '2kb' }), async (req, res) => {
    if (!statusPasswordStore) return fail(res, 409, 'CONFLICT', '服务器没有配置初始化码存储。');
    try {
      await statusPasswordStore.initialize(req.body?.code, req.body?.password);
      res.json({ success: true });
    } catch (error) { fail(res, 400, 'BAD_REQUEST', error.message); }
  });
  gateway.get('/console/api/events', async (req, res) => {
    if (typeof getStatus !== 'function') return res.status(503).end();
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    let closed = false, previous = '', busy = false, lastPing = Date.now();
    const send = async () => {
      if (closed || busy) return;
      busy = true;
      try {
        if (!statusSessionValid(req)) { res.write('event: auth-expired\ndata: {}\n\n'); res.end(); closed = true; return; }
        const data = await getStatus();
        const serialized = JSON.stringify(data);
        if (serialized !== previous) { res.write(`event: update\ndata: ${serialized}\n\n`); previous = serialized; lastPing = Date.now(); }
        else if (Date.now() - lastPing >= 15000) { res.write(': keepalive\n\n'); lastPing = Date.now(); }
      } catch { res.write(': temporary status failure\n\n'); }
      finally { busy = false; }
    };
    await send();
    const timer = setInterval(send, 1500);
    req.on('close', () => { closed = true; clearInterval(timer); });
  });
  gateway.get('/api/status/overview', async (req, res) => {
    if (typeof getStatus !== 'function') return fail(res, 503, 'UNAVAILABLE', '状态数据源尚未配置。');
    try { res.json({ success: true, ...(await getStatus()) }); }
    catch { fail(res, 503, 'UNAVAILABLE', '暂时无法读取任务状态。'); }
  });
  // 清单登记为 gateway 但没有处理器的组合（例如方法不符）不应漏到 coreApp。
  gateway.use((req, res) => res.status(404).end());
  gateway.use(errorHandler);
  return gateway;
}
