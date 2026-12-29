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
  const pending = new Map();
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
    try {
      const options = register ? await generateRegistrationOptions({
        rpID, rpName: 'H1kM3sh', userID: Buffer.from(user, 'base64url'), userName: 'console',
        timeout, authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: read().map(({ id }) => ({ id })),
      }) : await generateAuthenticationOptions({ rpID, timeout, userVerification: 'required' });
      const now = Date.now();
      for (const [id, item] of pending) if (item.until <= now) pending.delete(id);
      if (pending.size >= 1024) return unavailable(res);
      pending.set(options.challenge, { register, user, session: register && csrfToken(req), until: now + timeout });
      if (!register) res.cookie(cookieName, options.challenge, {
        httpOnly: true, secure: true, sameSite: 'strict', path: cookiePath, maxAge: timeout,
      });
      res.json(options);
    } catch { unavailable(res); }
  };
  const finish = register => async (req, res) => {
    const { challenge, response } = req.body || {};
    const item = pending.get(challenge);
    if (!item || item.register !== register || item.user !== account()) return invalid(res);
    if (register ? item.session !== csrfToken(req)
      : !req.get('cookie')?.split(';').some(pair => pair.trim() === cookieName + '=' + challenge)) return invalid(res);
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
