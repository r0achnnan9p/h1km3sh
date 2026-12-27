/** Service_Core 启动期配置：控制台网关启用条件与退役环境变量提示。 */
import { publicBaseUrl, readGatewaySecret } from './gateway-security.js';

const RETIRED_MCP_ENV = ['HIKCLIP_MCP_TOKEN', 'HIKCLIP_MCP_TOKEN_FILE'];

/**
 * 解析控制台网关配置。未设置 HIKCLIP_PUBLIC_PORT 时返回 null（网关不启用）；
 * 设置后要求端口合法且 HIKCLIP_PUBLIC_BASE_URL 为 HTTPS，再读取（或生成）Gateway_Secret。
 * 任何不合格都抛出中文错误；错误消息不包含密钥内容。
 */
export function resolveConsoleGatewayConfig({ env = process.env, dataDir, fs } = {}) {
  if (env.HIKCLIP_PUBLIC_PORT === undefined || env.HIKCLIP_PUBLIC_PORT === '') return null;
  const port = Number(env.HIKCLIP_PUBLIC_PORT);
  if (!/^\d+$/.test(env.HIKCLIP_PUBLIC_PORT) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('HIKCLIP_PUBLIC_PORT 必须为 1–65535 的整数端口。');
  }
  let baseUrl;
  try { baseUrl = publicBaseUrl(env.HIKCLIP_PUBLIC_BASE_URL); }
  catch { throw new Error('HIKCLIP_PUBLIC_BASE_URL 必须为 HTTPS 地址；路径只能是简单的 URL 前缀。'); }
  if (!baseUrl) throw new Error('启用控制台网关（HIKCLIP_PUBLIC_PORT）时必须配置 HTTPS 的 HIKCLIP_PUBLIC_BASE_URL。');
  const secret = readGatewaySecret({ env, dataDir, ...(fs ? { fs } : {}) });
  return { port, baseUrl, secret };
}

/** 残留的 MCP Token 配置项；有则返回一条中文提示（不含取值），否则 null。 */
export function retiredMcpEnvNotice(env = process.env) {
  const present = RETIRED_MCP_ENV.filter(name => env[name] !== undefined && env[name] !== '');
  return present.length ? `提示：${present.join('、')} 该配置已不再使用，可从部署环境中删除。` : null;
}
