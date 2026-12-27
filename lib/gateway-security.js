/** Console_Gateway 安全原语：状态密码、会话签名与独立的 Gateway_Secret。 */
import nodeFs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { resolveDataDir } from './data-dir.js';

export const STATUS_PASSWORD_ITERATIONS = 210_000;
export const STATUS_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const MAX_STATUS_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const GATEWAY_SECRET_FILENAME = 'gateway-secret';
const GATEWAY_SECRET_MIN_LENGTH = 32;

export function readStatusPasswordHash(env = process.env) {
  const value = (env.HIKCLIP_STATUS_PASSWORD_HASH || '').trim();
  if (value && !/^pbkdf2:210000:[a-f0-9]{32}:[a-f0-9]{64}$/.test(value)) {
    throw new Error('HIKCLIP_STATUS_PASSWORD_HASH 格式无效。请使用 createStatusPasswordHash() 生成。');
  }
  return value;
}
export function readStatusSessionSeconds(env = process.env) {
  const hours = env.HIKCLIP_STATUS_SESSION_HOURS;
  if (hours === undefined || hours === '') return STATUS_SESSION_SECONDS;
  if (!/^[1-9]\d*$/.test(String(hours)) || Number(hours) > MAX_STATUS_SESSION_SECONDS / 3600) {
    throw new Error('HIKCLIP_STATUS_SESSION_HOURS 必须为 1–720 的整数小时数（最多 30 天）。');
  }
  return Number(hours) * 3600;
}
export function createStatusPasswordHash(password, salt = randomBytes(16)) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new Error('状态密码长度必须为 8–128 个字符。');
  const saltBytes = Buffer.isBuffer(salt) ? salt : Buffer.from(salt);
  if (saltBytes.length !== 16) throw new Error('状态密码盐值必须为 16 字节。');
  const hash = pbkdf2Sync(password, saltBytes, STATUS_PASSWORD_ITERATIONS, 32, 'sha256');
  return `pbkdf2:${STATUS_PASSWORD_ITERATIONS}:${saltBytes.toString('hex')}:${hash.toString('hex')}`;
}
export function publicBaseUrl(value = process.env.HIKCLIP_PUBLIC_BASE_URL) {
  if (!value) return '';
  const url = new URL(value);
  const basePath = url.pathname.replace(/\/+$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      (basePath && !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(basePath))) {
    throw new Error('HIKCLIP_PUBLIC_BASE_URL 必须为 HTTPS 地址；路径只能是简单的 URL 前缀。');
  }
  return `${url.origin}${basePath}`;
}
/** 时间安全比较：先各自摘要，长度不同也不会提前返回。 */
export function equal(left, right) {
  return timingSafeEqual(createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest());
}

/** 校验 Gateway_Secret；错误消息固定，不回显输入。 */
export function validateGatewaySecret(value) {
  if (typeof value !== 'string' || value.length < GATEWAY_SECRET_MIN_LENGTH || /\s/.test(value)) {
    throw new Error(`网关密钥无效：必须至少 ${GATEWAY_SECRET_MIN_LENGTH} 个字符且不能包含空白字符。`);
  }
  return value;
}

function writeSecretAtomically(fs, filePath, secret) {
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temporary, secret, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, filePath);
  } catch {
    throw new Error(`无法写入网关密钥文件 ${filePath}，请检查数据目录权限。`);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* 清理失败不影响结果 */ }
  }
}

/**
 * 读取 Gateway_Secret。优先级：HIKCLIP_GATEWAY_SECRET_FILE → HIKCLIP_GATEWAY_SECRET →
 * <dataDir>/gateway-secret（不存在时随机生成并以 0o600 原子写入，后续启动复用）。
 */
export function readGatewaySecret({ env = process.env, dataDir, fs = nodeFs } = {}) {
  if (env.HIKCLIP_GATEWAY_SECRET_FILE) {
    let content;
    try { content = fs.readFileSync(env.HIKCLIP_GATEWAY_SECRET_FILE, 'utf8'); }
    catch { throw new Error('无法读取 HIKCLIP_GATEWAY_SECRET_FILE 指定的网关密钥文件。'); }
    return validateGatewaySecret(content.trim());
  }
  if (env.HIKCLIP_GATEWAY_SECRET) return validateGatewaySecret(env.HIKCLIP_GATEWAY_SECRET);
  const filePath = path.join(dataDir || resolveDataDir(), GATEWAY_SECRET_FILENAME);
  let existing;
  try { existing = fs.readFileSync(filePath, 'utf8'); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw new Error(`无法读取网关密钥文件 ${filePath}，请检查数据目录权限。`);
  }
  if (existing !== undefined) {
    try { return validateGatewaySecret(existing.trim()); }
    catch { throw new Error(`网关密钥文件 ${filePath} 内容无效：必须至少 ${GATEWAY_SECRET_MIN_LENGTH} 个字符且不能包含空白字符。`); }
  }
  const secret = randomBytes(32).toString('hex');
  writeSecretAtomically(fs, filePath, secret);
  return secret;
}

/** 会话、CSRF 与上传账号会话 ID 共用的 HMAC 密钥；更换密钥或密码都会使旧签名失效。 */
export function sessionKey(secret, passwordHash) {
  return createHash('sha256').update(`${secret}\n${passwordHash}`).digest();
}

/** 签发会话签名；带 nonce 为 v3，不带为 v2。返回 64 位十六进制。 */
export function signSession({ secret, passwordHash, expires, nonce, sessionSeconds, basePath = '' }) {
  const message = nonce === undefined
    ? `status-v2\n${expires}\n${sessionSeconds}\n${basePath}`
    : `status-v3\n${expires}\n${nonce}\n${sessionSeconds}\n${basePath}`;
  return createHmac('sha256', sessionKey(secret, passwordHash)).update(message).digest('hex');
}

/**
 * 校验 Cookie 值（`expires.sig` 或 `expires.nonce.sig`）。返回会话版本 2 / 3，无效时为 null。
 * `revoked` 为已吊销 nonce 的 Map/Set（只作用于 v3）。
 */
export function verifySession({ secret, passwordHash, cookieValue, now = Date.now(), sessionSeconds, basePath = '', revoked }) {
  if (!secret || !passwordHash || typeof cookieValue !== 'string') return null;
  const parts = cookieValue.split('.');
  const [expires, middle, last] = parts;
  const nowSeconds = Math.floor(now / 1000);
  if (!/^\d{10}$/.test(expires || '') || Number(expires) <= nowSeconds || Number(expires) > nowSeconds + sessionSeconds + 60) return null;
  if (parts.length === 2 && /^[a-f0-9]{64}$/.test(middle || '')
    && equal(middle, signSession({ secret, passwordHash, expires, sessionSeconds, basePath }))) return 2;
  if (parts.length === 3 && /^[a-f0-9]{32}$/.test(middle || '') && /^[a-f0-9]{64}$/.test(last || '') && !revoked?.has(middle)
    && equal(last, signSession({ secret, passwordHash, expires, nonce: middle, sessionSeconds, basePath }))) return 3;
  return null;
}
