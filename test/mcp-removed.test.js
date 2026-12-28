// 守卫：MCP 模块与 MJPEG 预览已删除，防止后续改动把它们带回来。
// lib/retired-mcp-entry.js 只负责让 `server.js mcp` 以中文说明退出，不属于 mcp-*.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const self = fileURLToPath(import.meta.url);
const removedModule = name => /^mcp-[\w-]*\.js$/.test(name) || /^hikclip-client(\.js)?$/.test(name);

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(file));
    else if (/\.(c|m)?js$/.test(entry.name)) out.push(file);
  }
  return out;
}
const read = file => fs.readFileSync(file, 'utf8');
const rel = file => path.relative(root, file).replace(/\\/g, '/');
const runtimeFiles = () => [path.join(root, 'server.js'), ...sourceFiles(path.join(root, 'lib'))];

test('lib/ 中不存在 mcp-*.js 与 hikclip-client.js', () => {
  const found = sourceFiles(path.join(root, 'lib')).map(rel).filter(file => removedModule(path.basename(file)));
  assert.deepEqual(found, []);
  assert.ok(fs.existsSync(path.join(root, 'lib', 'retired-mcp-entry.js')), '保留 `server.js mcp` 的退出说明入口');
});

test('没有任何源码或测试导入已删除的 MCP 模块', () => {
  const files = [path.join(root, 'server.js'), ...['lib', 'scripts', 'public', 'test'].flatMap(dir => sourceFiles(path.join(root, dir)))]
    .filter(file => file !== self);
  const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"`]([^'"`]+)['"`]/g;
  const offenders = [];
  for (const file of files) {
    for (const [, spec] of read(file).matchAll(specifier)) {
      if (removedModule(spec.split('/').pop())) offenders.push(`${rel(file)} → ${spec}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('服务端不存在 MJPEG 预览实现，前端也不再调用旧预览路由', () => {
  const offenders = [];
  for (const file of runtimeFiles()) {
    const text = read(file);
    // 旧 /api/preview-stream 以 ffmpeg `-f mpjpeg` 输出 multipart/x-mixed-replace 推给 <img>。
    if (/multipart\/x-mixed-replace/i.test(text)) offenders.push(`${rel(file)}: multipart/x-mixed-replace`);
    if (/['"`]mpjpeg['"`]/.test(text)) offenders.push(`${rel(file)}: mpjpeg muxer`);
  }
  const legacyPreview = /['"`]\/api\/preview(?:-stream|-via-download)?(?:[?'"`])/;
  for (const file of [path.join(root, 'server.js'), ...sourceFiles(path.join(root, 'public'))]) {
    if (legacyPreview.test(read(file))) offenders.push(`${rel(file)}: 旧 /api/preview* 路由`);
  }
  assert.deepEqual(offenders, []);
});
