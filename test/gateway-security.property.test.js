/**
 * lib/gateway-security.js 属性测试（fast-check）。
 * 每个属性独立成一个 describe 块，后续属性直接在文件末尾追加。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { signSession, verifySession, validateGatewaySecret, STATUS_SESSION_SECONDS } from '../lib/gateway-security.js';

const NUM_RUNS = 200;
const hexString = length => fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), minLength: length, maxLength: length });

/** 合格的 Gateway_Secret：至少 32 个字符，不含空白。 */
const secretArb = fc.string({ unit: fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }).filter(c => !/\s/.test(c)), minLength: 32, maxLength: 96 });
/** 与 readStatusPasswordHash 接受的格式一致的密码哈希。 */
const passwordHashArb = fc.tuple(hexString(32), hexString(64)).map(([salt, hash]) => `pbkdf2:210000:${salt}:${hash}`);

// Feature: server-pwa-api-contract, Property 4: 会话签名绑定密钥
// **Validates: Requirements 4.1, 4.5**
describe('Property 4: 会话签名绑定密钥', () => {
  it('用密钥 A 签发的 Cookie 只能被 A 验证，换成 B 一律返回 null', () => {
    const now = Date.UTC(2030, 0, 1);
    const nowSeconds = Math.floor(now / 1000);
    fc.assert(fc.property(
      fc.uniqueArray(secretArb, { minLength: 2, maxLength: 2 }),
      passwordHashArb,
      fc.integer({ min: 3600, max: STATUS_SESSION_SECONDS }),
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.option(hexString(32), { nil: undefined }),
      fc.constantFrom('', '/console', '/a/b-c_d'),
      ([secretA, secretB], passwordHash, sessionSeconds, offset, nonce, basePath) => {
        // 有效窗口：(now, now + sessionSeconds + 60]
        const expires = String(nowSeconds + 1 + (offset % (sessionSeconds + 60)));
        const sig = signSession({ secret: secretA, passwordHash, expires, nonce, sessionSeconds, basePath });
        const cookieValue = nonce === undefined ? `${expires}.${sig}` : `${expires}.${nonce}.${sig}`;
        const common = { passwordHash, cookieValue, now, sessionSeconds, basePath, revoked: new Set() };
        assert.equal(verifySession({ ...common, secret: secretA }), nonce === undefined ? 2 : 3);
        assert.equal(verifySession({ ...common, secret: secretB }), null);
      },
    ), { numRuns: NUM_RUNS });
  });
});

// Feature: server-pwa-api-contract, Property 5: 密钥格式校验
// **Validates: Requirements 4.3**
describe('Property 5: 密钥格式校验', () => {
  const anyChar = fc.string({ unit: 'binary', minLength: 1, maxLength: 1 });
  /** JS 正则 \s 覆盖的典型空白：ASCII 控制空白与 Unicode 空格、行分隔符、BOM。 */
  const whitespaceChar = fc.constantFrom(' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u1680', '\u2003', '\u2028', '\u2029', '\u202f', '\u3000', '\ufeff');
  /** 在合格或任意字符串中随机位置插入一个空白字符。 */
  const withWhitespace = fc.tuple(fc.oneof(secretArb, fc.string({ unit: 'binary', maxLength: 64 })), whitespaceChar, fc.nat())
    .map(([base, ws, pos]) => { const i = pos % (base.length + 1); return base.slice(0, i) + ws + base.slice(i); });
  const inputArb = fc.oneof(
    secretArb,                                                     // 合格
    fc.string({ unit: 'binary', maxLength: 31 }),                  // 过短
    fc.string({ unit: anyChar.filter(c => !/\s/.test(c)), minLength: 31, maxLength: 31 }), // 边界：31
    withWhitespace,                                                // 含空白
    fc.string({ unit: 'binary', maxLength: 96 }),                  // 任意
  );

  it('不抛错当且仅当长度 ≥ 32 且不含空白；错误消息不回显输入', () => {
    fc.assert(fc.property(inputArb, s => {
      const expectedValid = s.length >= 32 && !/\s/.test(s);
      let error = null;
      let result;
      try { result = validateGatewaySecret(s); } catch (e) { error = e; }
      if (expectedValid) {
        assert.equal(error, null);
        assert.equal(result, s);
      } else {
        assert.ok(error instanceof Error);
        assert.ok(error.message.length > 0);
        if (s.length >= 2) assert.ok(!error.message.includes(s), '错误消息不得包含输入密钥');
      }
    }), { numRuns: NUM_RUNS });
  });

  it('非字符串输入一律抛错', () => {
    fc.assert(fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.array(fc.string())), v => {
      assert.throws(() => validateGatewaySecret(v));
    }), { numRuns: NUM_RUNS });
  });
});
