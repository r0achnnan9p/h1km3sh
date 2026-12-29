import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';

const timeout = 120_000;
const prefix = '/console/api/passkeys';
const json = express.json({ limit: '64kb' });

// Single gateway process. Keep read/modify/rename synchronous and re-read after
// async verification so concurrent revocation or counter updates always win.
export function installPasskeys(app, { dataDir, baseUrl, account, canManage, csrfToken, issueSession, cookieName, cookiePath, fail }) {
  const { origin, hostname: rpID } = new URL(baseUrl);
  const logins = new Map(), registrations = new Map();
  const loginCookie = req => req.get('cookie')?.split(';').map(pair => pair.trim())
    .find(pair => pair.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  // Only anonymous options consume this short burst budget. The gateway may
  // see every browser behind one proxy, so don't key it on IP or forwarded headers.
  let burstUntil = 0, issued = 0;
  const file = dataDir && join(dataDir, 'passkeys.json');
  const unavailable = res => fail(res, 503, 'UNAVAILABLE', '通行密钥暂不可用，请用密码登录。');
  const invalid = res => fail(res, 400, 'BAD_REQUEST', '通行密钥验证失败或已过期，请重试或改用密码。');
  function read() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      return data.account === account() ? data.keys : [];
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  function save(keys) {
    writeFileSync(file + '.tmp', JSON.stringify({ account: account(), keys }), { mode: 0o600, flush: true });
    renameSync(file + '.tmp', file);
  }
  function manage(req, res, next) {
    if (!canManage(req)) return fail(res, 403, 'SESSION_REAUTH_REQUIRED', '请先退出并使用密码登录，15 分钟内可管理通行密钥。');
    next();
  }
  app.get(prefix, (req, res) => {
    try {
      res.json({ canManage: canManage(req), csrfToken: csrfToken(req), keys: read().map(({ id, created }) => ({ id, created })) });
    } catch { unavailable(res); }
  });
  app.post(prefix + '/remove', manage, json, (req, res) => {
    try {
      const keys = read(), remaining = keys.filter(key => key.id !== req.body?.id);
      if (keys.length === remaining.length || !canManage(req)) return invalid(res);
      save(remaining);
      res.json({ success: true });
    } catch { unavailable(res); }
  });

  const begin = register => async (req, res) => {
    const user = account();
    if (!file || !user) return unavailable(res);
    if (!register) {
      const now = Date.now();
      if (now >= burstUntil) { burstUntil = now + 1000; issued = 0; }
      if (issued >= 32) return fail(res, 429, 'RATE_LIMITED', '请求频繁，请稍后重试。', { 'Retry-After': '1' });
      issued++;
    }
    try {
      const options = register ? await generateRegistrationOptions({
        rpID, rpName: 'H1kM3sh', userID: Buffer.from(user, 'base64url'),
        userName: 'H1kM3sh', userDisplayName: 'H1kM3sh',
        timeout, authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: read().map(({ id }) => ({ id })),
      }) : await generateAuthenticationOptions({ rpID, timeout, userVerification: 'required' });
      const now = Date.now();
      const pending = register ? registrations : logins;
      const session = register && csrfToken(req);
      // A retry replaces the unfinished ceremony for this session/browser.
      // Recycle the oldest entry at capacity instead of blocking until expiry.
      if (!register) pending.delete(loginCookie(req));
      for (const [id, item] of pending) {
        if (item.until <= now || (register && item.session === session)) pending.delete(id);
      }
      if (pending.size >= (register ? 32 : 256)) pending.delete(pending.keys().next().value);
      pending.set(options.challenge, { user, session, until: now + timeout });
      if (!register) res.cookie(cookieName, options.challenge, {
        httpOnly: true, secure: true, sameSite: 'strict', path: cookiePath, maxAge: timeout,
      });
      res.json(options);
    } catch { unavailable(res); }
  };
  const finish = register => async (req, res) => {
    const { challenge, response } = req.body || {};
    const pending = register ? registrations : logins;
    const item = pending.get(challenge);
    if (!item || item.user !== account()) return invalid(res);
    if (register ? item.session !== csrfToken(req) : loginCookie(req) !== challenge) return invalid(res);
    pending.delete(challenge);
    if (item.until <= Date.now()) return invalid(res);
    const checks = { response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };
    try {
      if (register) {
        const { verified, registrationInfo } = await verifyRegistrationResponse(checks);
        if (!verified || !canManage(req) || item.user !== account()) return invalid(res);
        const { id, publicKey, counter } = registrationInfo.credential;
        const keys = read();
        if (keys.length >= 32 || keys.some(key => key.id === id)) return invalid(res);
        save([...keys, { id, publicKey: Buffer.from(publicKey).toString('base64url'), counter, created: new Date().toISOString() }]);
        return res.json({ success: true });
      }
      const key = read().find(key => key.id === response?.id);
      if (!key || response.response.userHandle !== item.user) return invalid(res);
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        ...checks, credential: { ...key, publicKey: Buffer.from(key.publicKey, 'base64url') },
      });
      const keys = read(), current = keys.find(entry => entry.id === key.id);
      if (!verified || item.user !== account() || current?.publicKey !== key.publicKey || current.counter !== key.counter) return invalid(res);
      if (current.counter !== authenticationInfo.newCounter) {
        current.counter = authenticationInfo.newCounter;
        save(keys);
      }
      issueSession(res);
    } catch { invalid(res); }
  };
  app.post(prefix + '/login/options', begin(false));
  app.post(prefix + '/login/verify', json, finish(false));
  app.post(prefix + '/register/options', manage, begin(true));
  app.post(prefix + '/register/verify', manage, json, finish(true));
}
