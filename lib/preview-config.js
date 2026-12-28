/**
 * 预览配置（Transcode_Fallback 开关）。
 *
 * 默认关闭：预览只做源码流封装，不启动 libx264 等视频编码器。
 * 仅当部署者显式设置 HIKCLIP_PREVIEW_TRANSCODE=1 时开启兼容转码。
 */
export function readPreviewConfig(env = process.env) {
  return { transcode: env?.HIKCLIP_PREVIEW_TRANSCODE === '1' };
}

/**
 * 把 ISAPI `videoCodecType`（例如 `H.264`、`H.264+`、`H.265`、`H.265+`、`HEVC`）归一化为
 * `h264 | hevc | unknown`。无法识别的取值（含 MJPEG、空串）一律为 `unknown`，不会打 hvc1 标签。
 */
export function normalizePreviewCodec(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s._-]/g, '') : '';
  if (/^(h265|hevc|smarth265)\+?$/.test(text)) return 'hevc';
  if (/^(h264|avc|smarth264)\+?$/.test(text)) return 'h264';
  return 'unknown';
}

/**
 * 根据缓存的通道信息（`parseDvrChannels` 的单个条目）为一组候选 RTSP 轨道给出编码提示。
 * 候选轨道（子码流 + 主码流回落）编码不一致或未知时返回 `unknown`，避免给 H.264 打 hvc1 标签。
 * 只读取已有元数据，不为探测编码另开 RTSP 会话。
 */
export function previewCodecForTracks(info, tracks) {
  const codecs = new Set((tracks || []).map(track => normalizePreviewCodec(
    info && track === info.id ? info.codec : info && track === info.substreamId ? info.substreamCodec : '')));
  return codecs.size === 1 ? [...codecs][0] : 'unknown';
}
