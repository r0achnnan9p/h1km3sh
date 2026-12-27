// `<入口> mcp` 曾启动 stdio MCP；MCP 已移除。server.js 把本模块作为第一个 import，
// ESM 按顺序求值依赖，这里结束进程时其余模块和 server.js 主体都尚未执行：
// 不建监听、不读写数据目录、不启 scheduler，stdout 保持为空。
import fs from 'node:fs';

if (process.argv[2] === 'mcp') {
  // fd 2 同步写，保证 Windows 管道下提示也在退出前落地。
  fs.writeSync(2, 'MCP 已移除，请使用网页控制台。\n');
  process.exitCode = 2;
  process.exit();
}
