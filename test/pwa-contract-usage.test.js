// PWA usage scan (requirements 8.1, 8.2): every Console_API URL the PWA builds in
// public/*.js must match an entry of CONSOLE_ROUTES.
//
// The scanner tokenizes each file (strings, template literals, comments, regex
// literals) and collects URL candidates from:
//   1. string / template literals containing `/console/api`, or starting with
//      `/status/` or `/api/` (gateway routes and legacy paths);
//   2. `'…' + expr + '…'` concatenation chains (non-string operands become one
//      parameter segment);
//   3. arguments of prefix helpers that prepend `/console/api` (configRequest)
//      and of functions that forward a path to them (openConfigDelete);
//   4. templates whose leading expression calls a URL helper declared as
//      `const name = (…) => \`/console/api/…\`` (upload-accounts endpoint()).
//
// Normalization: `${…}` becomes a parameter placeholder. A conditional whose two
// branches are string literals (`${a ? 'live' : 'stream'}`) expands into both
// alternatives. Anything before `/console/api` (`${base}`, an origin) is dropped,
// and everything from the first `?` or `#` (query, hash) is ignored.
//
// Matching is by path shape only, because the HTTP method is not reliably
// visible at the URL's construction site: segment counts must agree, literal
// segments must equal the entry's literal or satisfy its parameter regex, and a
// placeholder segment matches any single segment. A placeholder therefore also
// matches literal positions (`.../cloud189/${id}/${action}` matches
// `/cloud189/{id}/verify`); this is deliberately loose because such values come
// from variables the scan cannot resolve. A placeholder is assumed not to
// contain `/`. URLs received from the server at runtime (streamUrl, WHEP
// Location headers) are not visible here and are covered by the gateway tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CONSOLE_ROUTES, compileRoutes, matchRoute } from '../lib/console-routes.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PH = '\u0001';
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MAX_ALTERNATIVES = 64;

// Functions that build a URL as `/console/api${param}`; the scan requires every
// such template to sit in one of these, so a new wrapper cannot go unchecked.
const PREFIX_HELPERS = [{ file: 'console.js', name: 'configRequest', arg: 0, prefix: '/console/api' }];
// Functions that pass one of their parameters on to a prefix helper.
const FORWARDERS = [{ file: 'console.js', name: 'openConfigDelete', arg: 2, to: 'configRequest' }];

// ---------------------------------------------------------------- tokenizer

const REGEX_AFTER_KEYWORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'new', 'throw', 'else', 'yield', 'await', 'instanceof']);
const REGEX_AFTER_PUNCT = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const regexAllowed = prev => !prev || (prev.type === 'punct' && REGEX_AFTER_PUNCT.has(prev.value)) || (prev.type === 'ident' && REGEX_AFTER_KEYWORD.has(prev.value));

function readRegex(src, i) {
  let j = i + 1, inClass = false;
  while (j < src.length) {
    const c = src[j];
    if (c === '\n') return -1;
    if (c === '\\') { j += 2; continue; }
    if (c === '[') inClass = true; else if (c === ']') inClass = false; else if (c === '/' && !inClass) break;
    j++;
  }
  j++;
  while (j < src.length && /[a-z]/i.test(src[j])) j++;
  return j;
}

function readTemplate(src, i) {
  const quasis = [], exprs = []; let j = i + 1, cur = '';
  while (j < src.length && src[j] !== '`') {
    if (src[j] === '\\') { cur += src[j + 1]; j += 2; continue; }
    if (src[j] === '$' && src[j + 1] === '{') {
      quasis.push(cur); cur = '';
      const { tokens, end } = scan(src, j + 2, true);
      exprs.push({ src: src.slice(j + 2, end).trim(), tokens });
      j = end + 1; continue;
    }
    cur += src[j++];
  }
  quasis.push(cur);
  return { type: 'template', quasis, exprs, start: i, end: j + 1 };
}

/** Tokenize `src` from `start`; with `nested`, stop at the `}` closing a `${`. Positions are absolute. */
function scan(src, start = 0, nested = false) {
  const tokens = []; let i = start, depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, value = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') { value += src[j + 1]; j += 2; } else value += src[j++]; }
      tokens.push({ type: 'string', value, start: i, end: j + 1 }); i = j + 1; continue;
    }
    if (c === '`') { const t = readTemplate(src, i); tokens.push(t); i = t.end; continue; }
    if (c === '/' && regexAllowed(tokens.at(-1))) {
      const end = readRegex(src, i);
      if (end > 0) { tokens.push({ type: 'regex', start: i, end }); i = end; continue; }
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1; while (j < src.length && /[\w$]/.test(src[j])) j++;
      tokens.push({ type: 'ident', value: src.slice(i, j), start: i, end: j }); i = j; continue;
    }
    if (/\d/.test(c)) {
      let j = i + 1; while (j < src.length && /[\w.]/.test(src[j])) j++;
      tokens.push({ type: 'other', start: i, end: j }); i = j; continue;
    }
    if (nested) { if (c === '{') depth++; else if (c === '}') { if (depth === 0) return { tokens, end: i }; depth--; } }
    tokens.push({ type: 'punct', value: c, start: i, end: i + 1 }); i++;
  }
  return { tokens, end: i };
}

const isPunct = (t, v) => t?.type === 'punct' && t.value === v;
const isStringish = t => t?.type === 'string' || t?.type === 'template';
const OPEN = { '(': ')', '[': ']', '{': '}' };

/** Index of the bracket closing tokens[open]. */
function closeIndex(tokens, open) {
  const stack = [];
  for (let k = open; k < tokens.length; k++) {
    const t = tokens[k]; if (t.type !== 'punct') continue;
    if (OPEN[t.value]) stack.push(OPEN[t.value]);
    else if (Object.values(OPEN).includes(t.value)) { stack.pop(); if (!stack.length) return k; }
  }
  return tokens.length - 1;
}

/** Split the arguments of the call whose `(` is tokens[open]. */
function callArgs(tokens, open) {
  const close = closeIndex(tokens, open), args = []; let cur = [], depth = 0;
  for (let k = open + 1; k < close; k++) {
    const t = tokens[k];
    if (t.type === 'punct' && OPEN[t.value]) depth++;
    else if (t.type === 'punct' && Object.values(OPEN).includes(t.value)) depth--;
    if (depth === 0 && isPunct(t, ',')) { args.push(cur); cur = []; continue; }
    cur.push(t);
  }
  if (cur.length) args.push(cur);
  return args;
}

/** Visit every token, descending into template expressions. */
function walk(tokens, visit) {
  tokens.forEach((t, k) => { visit(t, k, tokens); if (t.type === 'template') for (const e of t.exprs) walk(e.tokens, visit); });
}

// ---------------------------------------------------------- normalization

const product = (lists) => lists.reduce((acc, list) => acc.flatMap(a => list.map(b => a + b)).slice(0, MAX_ALTERNATIVES), ['']);

function exprAlternatives(expr, ctx) {
  const t = expr.tokens, n = t.length;
  if (n >= 4 && isPunct(t[n - 4], '?') && isStringish(t[n - 3]) && isPunct(t[n - 2], ':') && isStringish(t[n - 1]))
    return [...alternatives(t[n - 3], ctx), ...alternatives(t[n - 1], ctx)];
  if (n >= 3 && t[0].type === 'ident' && ctx.urlHelpers.has(t[0].value) && isPunct(t[1], '(') && closeIndex(t, 1) === n - 1)
    return alternatives(ctx.urlHelpers.get(t[0].value), ctx);
  return [PH];
}

/** Every string a string or template token can produce, with PH for unresolved expressions. */
function alternatives(token, ctx) {
  if (token.type === 'string') return [token.value];
  const lists = [];
  token.quasis.forEach((q, k) => { lists.push([q]); if (k < token.exprs.length) lists.push(exprAlternatives(token.exprs[k], ctx)); });
  return product(lists);
}

const CHAIN_STOP = new Set([',', ';', ':', '?', ')', ']', '}']);

/** Alternatives for a `+` concatenation chain starting at tokens[k]. */
function chainAlternatives(tokens, k, ctx) {
  const lists = [alternatives(tokens[k], ctx)];
  if (isPunct(tokens[k - 1], '+')) lists.unshift([PH]);
  let j = k + 1;
  while (isPunct(tokens[j], '+')) {
    j++;
    if (isStringish(tokens[j]) && !isPunct(tokens[j + 1], '.')) { lists.push(alternatives(tokens[j], ctx)); j++; continue; }
    lists.push([PH]);
    let depth = 0;
    for (; j < tokens.length; j++) {
      const t = tokens[j];
      if (t.type === 'punct' && OPEN[t.value]) depth++;
      else if (t.type === 'punct' && Object.values(OPEN).includes(t.value)) { if (depth === 0) break; depth--; }
      else if (depth === 0 && t.type === 'punct' && (CHAIN_STOP.has(t.value) || t.value === '+')) break;
    }
  }
  return product(lists);
}

/** Reduce a raw URL to its Console_API path, or null when it is not one. */
function normalizeUrl(raw) {
  const at = raw.indexOf('/console/api');
  let pathPart = at >= 0 ? raw.slice(at) : (raw.startsWith('/status/') || raw.startsWith('/api/') ? raw : null);
  if (pathPart == null) return null;
  const cut = pathPart.search(/[?#]/);
  if (cut >= 0) pathPart = pathPart.slice(0, cut);
  return pathPart;
}

const display = p => p.replaceAll(PH, '${…}');
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Manifest entries whose path shape the normalized path fits. */
function shapeMatches(normalized, compiled = compileRoutes(CONSOLE_ROUTES)) {
  const segments = normalized.split('/');
  const fullyLiteral = !normalized.includes(PH);
  return compiled.filter(({ entry }) => {
    const template = entry.path.split('/');
    if (template.length !== segments.length) return false;
    return template.every((want, k) => {
      const have = segments[k];
      const param = /^\{(\w+)\}$/.exec(want)?.[1];
      if (have === PH) return true;
      if (have.includes(PH)) {
        if (param) return true;
        return new RegExp(`^${have.split(PH).map(escapeRegex).join('[^/]+')}$`).test(want);
      }
      return param ? entry.params[param].test(have) : have === want;
    });
  }).filter(({ entry }) => !fullyLiteral || matchRoute(compiled, entry.method, normalized) !== null).map(({ entry }) => entry);
}

// ---------------------------------------------------------------- scanning

const lineOf = (src, pos) => src.slice(0, pos).split('\n').length;

function functionSpans(tokens) {
  const spans = [];
  tokens.forEach((t, k) => {
    if (!(t.type === 'ident' && t.value === 'function' && tokens[k + 1]?.type === 'ident' && isPunct(tokens[k + 2], '('))) return;
    const paramsClose = closeIndex(tokens, k + 2);
    const params = callArgs(tokens, k + 2).map(arg => arg[0]?.value);
    const bodyOpen = paramsClose + 1;
    if (!isPunct(tokens[bodyOpen], '{')) return;
    spans.push({ name: tokens[k + 1].value, params, start: tokens[bodyOpen].start, end: tokens[closeIndex(tokens, bodyOpen)].end });
  });
  return spans;
}
const enclosing = (spans, pos) => spans.filter(s => s.start <= pos && pos < s.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];

/** Collect `{ file, line, raw }` URL candidates and structural problems from one source file. */
function scanSource(file, src, { prefixHelpers = PREFIX_HELPERS.filter(h => h.file === file), forwarders = FORWARDERS.filter(f => f.file === file) } = {}) {
  const { tokens } = scan(src);
  const problems = [], candidates = [];
  const urlHelpers = new Map(), helperBodies = new Set();
  const ctx = { urlHelpers };

  // `const name = (args) => '/console/api/…'` URL helpers.
  tokens.forEach((t, k) => {
    if (!(t.type === 'ident' && ['const', 'let', 'var'].includes(t.value) && tokens[k + 1]?.type === 'ident' && isPunct(tokens[k + 2], '='))) return;
    let j = k + 3;
    if (isPunct(tokens[j], '(')) j = closeIndex(tokens, j) + 1; else if (tokens[j]?.type === 'ident') j++; else return;
    if (!(isPunct(tokens[j], '=') && isPunct(tokens[j + 1], '>') && isStringish(tokens[j + 2]))) return;
    const body = tokens[j + 2];
    if (!alternatives(body, ctx).some(a => a.includes('/console/api'))) return;
    urlHelpers.set(tokens[k + 1].value, body); helperBodies.add(body);
  });

  const spans = functionSpans(tokens);
  const prefixTemplates = new Set();
  const seenPrefixHelpers = new Set();

  // `/console/api${param}` templates must live in a registered prefix helper.
  walk(tokens, t => {
    if (t.type !== 'template') return;
    const k = t.quasis.findIndex((q, idx) => idx < t.exprs.length && q.endsWith('/console/api'));
    if (k < 0) return;
    prefixTemplates.add(t);
    const fn = enclosing(spans, t.start);
    const helper = fn && prefixHelpers.find(h => h.name === fn.name && fn.params[h.arg] === t.exprs[k].src);
    if (helper) seenPrefixHelpers.add(helper.name);
    else problems.push(`${file}:${lineOf(src, t.start)} 未登记的前缀拼接 ${display(alternatives(t, ctx)[0])}（加入 PREFIX_HELPERS 后才会检查其调用方）`);
  });
  for (const h of prefixHelpers) if (!seenPrefixHelpers.has(h.name)) problems.push(`${file}: PREFIX_HELPERS 中的 ${h.name} 不再拼接 ${h.prefix}\${参数}`);
  for (const f of forwarders) {
    const fn = spans.find(s => s.name === f.name);
    if (!fn) { problems.push(`${file}: FORWARDERS 中的 ${f.name} 已不存在`); continue; }
    f.param = fn.params[f.arg];
  }

  // 1 + 2: literals and concatenation chains.
  walk(tokens, (t, k, list) => {
    if (!isStringish(t) || helperBodies.has(t) || prefixTemplates.has(t)) return;
    for (const raw of chainAlternatives(list, k, ctx)) candidates.push({ file, line: lineOf(src, t.start), raw });
  });

  // 3: arguments of prefix helpers and forwarders.
  const targets = [
    ...prefixHelpers.map(h => ({ name: h.name, arg: h.arg, prefix: h.prefix })),
    ...forwarders.map(f => ({ name: f.name, arg: f.arg, prefix: prefixHelpers.find(h => h.name === f.to)?.prefix ?? '' })),
  ];
  walk(tokens, (t, k, list) => {
    const target = t.type === 'ident' && isPunct(list[k + 1], '(') && list[k - 1]?.value !== 'function' && !isPunct(list[k - 1], '.')
      && targets.find(x => x.name === t.value);
    if (!target) return;
    const arg = callArgs(list, k + 1)[target.arg] || [];
    const strings = arg.map((a, idx) => [a, idx]).filter(([a]) => isStringish(a));
    if (!strings.length) {
      const fn = enclosing(spans, t.start);
      const forwarded = arg.length === 1 && arg[0].type === 'ident' && forwarders.some(f => f.name === fn?.name && f.param === arg[0].value);
      if (!forwarded) problems.push(`${file}:${lineOf(src, t.start)} ${t.value}() 的路径参数无法静态解析：${src.slice(arg[0]?.start ?? t.start, arg.at(-1)?.end ?? t.end)}`);
      return;
    }
    for (const [a, idx] of strings) for (const raw of chainAlternatives(arg, idx, ctx))
      candidates.push({ file, line: lineOf(src, a.start), raw: target.prefix + raw, via: t.value });
  });

  return { candidates, problems, urlHelpers: [...urlHelpers.keys()] };
}

function scanPublic() {
  const files = readdirSync(PUBLIC_DIR).filter(name => name.endsWith('.js')).sort();
  const compiled = compileRoutes(CONSOLE_ROUTES);
  const found = [], unmatched = [], problems = [], urlHelpers = [];
  for (const file of files) {
    const result = scanSource(file, readFileSync(path.join(PUBLIC_DIR, file), 'utf8'));
    problems.push(...result.problems); urlHelpers.push(...result.urlHelpers.map(name => `${file}:${name}`));
    for (const c of result.candidates) {
      const normalized = normalizeUrl(c.raw); if (normalized == null) continue;
      const item = { ...c, normalized, shown: display(normalized), entries: shapeMatches(normalized, compiled) };
      found.push(item); if (!item.entries.length) unmatched.push(item);
    }
  }
  return { files, found, unmatched, problems, urlHelpers };
}

// -------------------------------------------------------------------- tests

test('scanner normalizes templates, conditionals, prefixes, queries and helpers', () => {
  const src = [
    "const endpoint = provider => `/console/api/upload-accounts/${provider}`;",
    "const a = `${base}/console/api/dvrs/${id}/${live ? 'live' : 'stream'}?x=${y}`;",
    "const b = '/console/api/outputs/' + id + '/stream';",
    "request(`${endpoint(p)}/qr?attemptId=${q}`);",
    "// '/console/api/in-comment' is ignored",
    "const re = /'\\/console\\/api\\/regex'/;",
    "function configRequest(path, method) { return fetch(`/console/api${path}`); }",
    "configRequest(dvr ? `/dvrs/${id}` : '/dvrs', 'PATCH');",
  ].join('\n');
  const { candidates, problems, urlHelpers } = scanSource('console.js', src, { forwarders: [] });
  assert.deepEqual(problems, []);
  assert.deepEqual(urlHelpers, ['endpoint']);
  const shown = candidates.map(c => normalizeUrl(c.raw)).filter(Boolean).map(display).sort();
  assert.deepEqual(shown, [
    '/console/api/dvrs', '/console/api/dvrs/${…}', '/console/api/dvrs/${…}/live', '/console/api/dvrs/${…}/stream',
    '/console/api/outputs/${…}/stream', '/console/api/upload-accounts/${…}/qr',
  ]);
});

test('scanner reports unregistered prefix wrappers and unresolvable helper arguments', () => {
  const { problems } = scanSource('other.js', 'function wrap(p) { return fetch(`/console/api${p}`); }');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /未登记的前缀拼接/);
  const forwarded = scanSource('console.js', [
    'function configRequest(path) { return fetch(`/console/api${path}`); }',
    'function openConfigDelete(t, d, path) { return configRequest(path); }',
    'function other(x) { return configRequest(x); }',
  ].join('\n'));
  assert.equal(forwarded.problems.length, 1);
  assert.match(forwarded.problems[0], /configRequest\(\) 的路径参数无法静态解析：x/);
});

test('shape matching accepts manifest paths and rejects unknown ones', () => {
  const uuid = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(shapeMatches(`/console/api/dvrs/${PH}/channels`).length, 1);
  assert.equal(shapeMatches(`/console/api/dvrs/${uuid}/channels`).length, 1);
  assert.equal(shapeMatches('/console/api/dvrs/not-a-uuid/channels').length, 0);
  assert.ok(shapeMatches(`/console/api/uploads/cloud189/${PH}/${PH}`).length >= 4);
  assert.equal(shapeMatches('/console/api/outputs/').length, 0);
  assert.equal(shapeMatches('/console/api/nope').length, 0);
  assert.equal(shapeMatches('/api/schedules').length, 0);
});

test('every Console_API URL built in public/*.js matches a CONSOLE_ROUTES entry', t => {
  const { files, found, unmatched, problems, urlHelpers } = scanPublic();
  // Guard against a scanner that silently finds nothing.
  assert.ok(files.includes('console.js') && files.includes('upload-accounts.js'));
  assert.ok(urlHelpers.includes('upload-accounts.js:endpoint'), `URL helper endpoint() 未识别：${urlHelpers.join(', ')}`);
  for (const expected of ['/console/api/bootstrap', '/console/api/dvrs/${…}/channels', '/console/api/dvrs/${…}/test', '/console/api/upload-accounts/${…}/status', '/status/login'])
    assert.ok(found.some(item => item.shown === expected), `扫描结果中缺少已知调用 ${expected}`);
  assert.ok(found.length >= 40, `只扫描到 ${found.length} 个 URL，扫描器可能失效`);

  t.diagnostic(`scanned ${found.length} URL candidates in ${files.length} files`);
  const report = [
    ...problems,
    ...unmatched.map(item => `${item.file}:${item.line} ${item.shown}${item.via ? `（经 ${item.via}）` : ''} ← ${display(item.raw)}`),
  ];
  assert.deepEqual(report, [], `以下 PWA URL 在 CONSOLE_ROUTES 中没有对应条目：\n${report.join('\n')}`);
});
