/** Console_API error envelope: { success: false, error: <中文说明>, code: <稳定错误码> }. */

// Each code maps to exactly one HTTP status. The OpenAPI `x-hikclip-error-codes` must equal this table.
// MEDIAMTX_* and SESSION_REAUTH_REQUIRED are existing domain codes the PWA already branches on.
export const ERROR_CODES = Object.freeze({
  BAD_REQUEST: 400, INVALID_JSON: 400, SESSION_REQUIRED: 401, ORIGIN_MISMATCH: 403, CSRF_FAILED: 403,
  SESSION_REAUTH_REQUIRED: 403, NOT_FOUND: 404, CONFLICT: 409, EXPORT_BUSY: 409, PREVIEW_SUPERSEDED: 409,
  OUTPUT_EXISTS: 409, OUTPUT_BUSY: 409, OUTPUT_RENAME_PENDING: 409, MEDIAMTX_GAPS: 409, PAYLOAD_TOO_LARGE: 413,
  MEDIAMTX_EMPTY: 422, RATE_LIMITED: 429, INTERNAL: 500, UPSTREAM_FAILED: 502, DVR_AUTH_FAILED: 502,
  DVR_PROBE_FAILED: 502, DVR_SNAPSHOT_FAILED: 502, RECOVERY_BLOCKED: 503, UNAVAILABLE: 503,
});

export const DEFAULT_CODE_BY_STATUS = Object.freeze({
  400: 'BAD_REQUEST', 401: 'SESSION_REQUIRED', 403: 'CSRF_FAILED', 404: 'NOT_FOUND', 409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE', 429: 'RATE_LIMITED', 500: 'INTERNAL', 502: 'UPSTREAM_FAILED', 503: 'UNAVAILABLE',
});

const DEFAULT_MESSAGES = Object.freeze({
  BAD_REQUEST: '请求无效。', INVALID_JSON: '请求体不是合法的 JSON。', SESSION_REQUIRED: '请先登录控制台。',
  ORIGIN_MISMATCH: '请求来源不受信任。', CSRF_FAILED: '页面校验已失效，请刷新后重试。', NOT_FOUND: '请求的资源不存在。',
  CONFLICT: '当前状态不允许此操作，请稍后重试。', PAYLOAD_TOO_LARGE: '请求内容过大。', RATE_LIMITED: '请求过于频繁，请稍后重试。',
  INTERNAL: '服务器内部错误，请稍后重试。', UPSTREAM_FAILED: '上游设备或服务请求失败。', UNAVAILABLE: '服务暂不可用，请稍后重试。',
});

const isRegistered = code => typeof code === 'string' && Object.hasOwn(ERROR_CODES, code);
const validStatus = status => Number.isInteger(status) && status >= 400 && status <= 599;

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = isRegistered(code) ? code : (DEFAULT_CODE_BY_STATUS[status] || (status >= 500 ? 'INTERNAL' : 'BAD_REQUEST'));
    this.status = ERROR_CODES[this.code];
    this.extra = extra && typeof extra === 'object' ? extra : {};
  }
}

/**
 * Normalize a failure body. A registered `code` (or legacy `errorCode`) wins and fixes the HTTP status;
 * otherwise the status picks a default code. Extra fields such as `forceSaveRequired` are kept.
 * @returns {{ status: number, body: object }}
 */
export function envelope(status, body) {
  const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const base = validStatus(status) ? status : 500;
  const code = isRegistered(source.code) ? source.code
    : isRegistered(source.errorCode) ? source.errorCode
      : DEFAULT_CODE_BY_STATUS[base] || (base >= 500 ? 'INTERNAL' : 'BAD_REQUEST');
  const finalStatus = isRegistered(source.code) || isRegistered(source.errorCode) ? ERROR_CODES[code] : base;
  const error = typeof source.error === 'string' && source.error.trim()
    ? source.error : DEFAULT_MESSAGES[code] || DEFAULT_MESSAGES[DEFAULT_CODE_BY_STATUS[ERROR_CODES[code]]] || DEFAULT_MESSAGES.INTERNAL;
  return { status: finalStatus, body: { ...source, success: false, error, code } };
}

/** Wrap res.json so legacy `res.status(4xx).json({ success: false, error })` gains a stable code. */
export function ensureErrorCode(req, res, next) {
  const json = res.json.bind(res);
  res.json = body => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && body.success === false) {
      const result = envelope(res.statusCode, body);
      res.status(result.status);
      return json(result.body);
    }
    return json(body);
  };
  next();
}

// String(err) throws for null-prototype objects; logging must never make the handler itself fail.
function describeThrown(err) {
  try {
    if (typeof err?.stack === 'string' && err.stack) return err.stack;
    return String(err);
  } catch {
    return Object.prototype.toString.call(err);
  }
}

function send(res, status, body) {
  const result = envelope(status, body);
  return res.set('Cache-Control', 'no-store').status(result.status).json(result.body);
}

/**
 * Final error handler. Body-parser errors can contain request bytes: never echo or log them.
 * Unknown exceptions return a generic message; the stack goes to stderr only.
 */
export function errorHandler(err, req, res, next) {
  // Streams that already wrote bytes cannot switch to JSON; let Express abort the connection.
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed') return send(res, 400, { code: 'INVALID_JSON' });
  if (err?.type === 'entity.too.large') return send(res, 413, { code: 'PAYLOAD_TOO_LARGE' });
  if (err instanceof ApiError) return send(res, err.status, { ...err.extra, error: err.message, code: err.code });
  // Other body-parser / http-errors failures (charset, encoding…): client errors with no request bytes.
  if (err && typeof err === 'object' && err.expose === true && validStatus(err.status) && err.status < 500 && typeof err.type === 'string') {
    return send(res, err.status, {});
  }
  process.stderr.write(`[api] 未处理的异常 ${req?.method || ''} ${req?.path || ''}: ${describeThrown(err)}\n`);
  return send(res, 500, { code: 'INTERNAL' });
}
