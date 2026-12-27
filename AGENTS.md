# AGENTS.md

本文件是编码代理在本仓库工作的**入口 + 铁律**，刻意保持精简。架构细节、真机实测结论和已知技术债按任务读取 [docs/developer-reference.md](docs/developer-reference.md)，不要把按需参考重新堆回根指令。

## 项目

海康威视 DVR/NVR 录像精准提取工具。Express 后端 + 原生单页 PWA 控制台，通过海康 ISAPI / RTSP 拉取指定时间段录像并导出 MP4，支持时间轴预览、Mark In/Out、缓存复用、断点续传、实时进度、定时导出和成片上传。

## 工作方式与范围

- 先读当前代码、真实 diff、测试和运行结果，再下结论；文档描述与代码冲突时先核实事实，不把旧说明当实现真相。
- 以用户本次要求为任务边界。`docs/developer-reference.md` 的 Known Tech Debt 只是背景，**不自动授权顺手清理**；局部修复不要扩成无关重构。
- 查根因时可以沿真实依赖链读取相关 API、模块、测试和文档；读取范围扩大不等于实现范围自动扩大。
- 不用“构建成功”“单测通过”替代真实运行态或真机行为的验证；无法执行某项必要验证时如实保留待验证范围。

## 常用入口

```bash
npm ci --omit=optional --ignore-scripts # 安装源码依赖；系统媒体工具另装
npm test             # 全量 node --test
node server.js       # 常驻服务：30001 默认 127.0.0.1，只供本机探活；配置 HIKCLIP_PUBLIC_PORT + HTTPS HIKCLIP_PUBLIC_BASE_URL 后启用控制台网关
```

`node server.js mcp` 已移除，只输出“MCP 已移除，请使用网页控制台。”并以退出码 2 结束。构建、后台服务和跨平台发包不是每个任务都需要的入口，按下面导航读取对应文档后再执行。

## 按任务读取

| 任务 | 先读 |
|---|---|
| 导出、预览、录像搜索、设备、任务状态、定时任务、缓存、成品管理、内部模块边界 | [docs/developer-reference.md](docs/developer-reference.md) |
| 新增、修改或删除 `/console/api/*` 接口 | 路由清单 [lib/console-routes.js](lib/console-routes.js) 与契约 [docs/api/console-api.openapi.json](docs/api/console-api.openapi.json) |
| 摄像头别名、MediaMTX、自动选源与公网 Tunnel | [docs/camera-mediamtx.md](docs/camera-mediamtx.md) |
| 开机自启、service install/start/stop/status/logs | [docs/background-service.md](docs/background-service.md) |
| 便携包、SEA、跨平台构建 | [docs/cross-build.md](docs/cross-build.md)；Windows 细节见 [docs/build-windows-exe.md](docs/build-windows-exe.md) |
| Web UI 视觉和交互 | **必读** [设计系统](docs/design-system.md)，再按页面读 [各屏规格](docs/ui-glass-spec.md)。`docs/ui-principles.md` 与 `.kiro/steering/ui-design.md` 只是指向这两份文件的摘要 |

## 核心铁律

1. **所有导出必须汇聚到同一份任务状态和单飞守卫。** `startExportTask()` 是 Console_API 导出和进程内 scheduler 的共同编排入口；NVR 回放会话池小且回收慢，同时跑多个导出会互相抢会话。不要另造绕开 `activeTasks` 的导出入口。
2. **`/console/api/*` 是唯一对外 API，以契约为准。** 它只经控制台网关（`lib/console-gateway.js`）提供；网关放行规则由 `lib/console-routes.js` 派生，契约是 `docs/api/console-api.openapi.json`。新增、修改或删除接口必须同步更新路由清单与 OpenAPI 契约（含会话、同源、CSRF 标注和错误码），并让 `test/console-api-contract.test.js`、`test/pwa-contract-usage.test.js` 通过。不要恢复旧 `/api/*`、MCP 或以 `ip/user/pass` 为参数的接口，也不要在 30001 上注册业务路由。
3. **设备凭据只在服务端，但仍是明文存储。** `device-store.js` 是 `data/devices.json` 的唯一读写入口，密码明文落盘；Console_API 以 `deviceId` 操作，配置读取只返回 `hasPassword`，不把密码回传前端。不要新增返回密码或接收前端凭据直连 DVR 的接口，也不要把“凭据不出服务端”说成已做加密或权限隔离。
4. **海康时间是本地墙钟语义。** 协议字符串形如 `YYYYMMDDTHHmmssZ`，这里的 `Z` 不能按普通 UTC 语义想当然处理。时间转换复用 `lib/hik-time.js`；进程的 `TZ` 必须与 NVR 系统时区一致。
5. **RTSP 文本协议输入必须先校验。** `channel` 和 compact 时间会进入手写 RTSP 请求；保持 `server.js` 的格式校验，避免 CR/LF 等内容注入协议文本。
6. **回放会话必须尽力 TEARDOWN。** 导出和预览结束、取消、异常时都要保留会话清理；高频开关或泄漏会话会让后续回放/下载明显限速。
7. **不要用 `Streaming/channels.maxFrameRate` 当真实录像帧率。** 当前设备“全帧率”配置下该值不可靠；优先以 `record/tracks` 的 `Description` 为权威来源，并保留现有回落链。
8. **预览与导出会争用 NVR 资源。** 全局只保留一路预览；启动导出前停止预览的行为不要绕过。预览默认原码流转发、不在服务端重编码；`HIKCLIP_PREVIEW_TRANSCODE=1` 才启用 `libx264` 兼容输出，开启后同样遵守单路限制。
9. **自动导出方式的目的包括缓存复用。** `auto` 下短于 1 小时走 `rtspclip`，长任务走 `mp4download`；扩展时段重导并复用 `.hikraw`，不要为了“省一次导出”去拼接两个成品 MP4。
10. **成品和中间缓存是两类文件。** 成品 `.mp4` 只通过 Console_API 的成片流接口访问，`/downloads` 不再静态托管；`.hikraw`、`.done`、裸流属于内部中间产物，不要新增对外暴露。进行中的最终 MP4 也受删除/重命名保护。
11. **scheduler 在常驻服务进程内运行。** 它定时直接调用 `startExportTask()`；计划由 `data/schedules.json` 持久化，Web 通过 `GET /console/api/schedules` 与 `PUT /console/api/schedules/{id}` 修改，scheduler 每分钟重读，因此修改无需重启。

### RTSP 回放行为

`server.js` 中仍有注释引用本标题。具体的会话池、`Rate-Control: no`、GOP、真实帧率与设备适用范围统一维护在 [docs/developer-reference.md#预览与-rtsp-真机结论](docs/developer-reference.md#预览与-rtsp-真机结论)，根入口不再复制整段实测记录。

`server.js` 另有“技术债 #7”的历史注释，它指旧 `AGENTS.md` 中“scheduler 只记录 `started`、不跟踪终态”的条目；该问题已在当前 `main` 修复。不要把这句历史编号误解为 `docs/developer-reference.md` 当前 Known Tech Debt 列表的第 7 项。

## 验证

- 修改纯逻辑：先运行能覆盖本次改动的定向测试；根据改动影响范围、回归风险、涉及的关键链路和测试成本，决定是否进一步运行 `npm test`。涉及核心导出、任务状态、并发控制、RTSP / ISAPI、时间处理等关键逻辑，或影响范围不明确时，应扩大回归验证。只改文档时可做静态一致性检查，不强行跑整套功能测试。
- 修改 Console_API：至少运行 `test/console-api-contract.test.js` 与 `test/pwa-contract-usage.test.js`。
- 修改 Web UI：除相关测试外，实际启动服务验证目标交互、错误态和浏览器 console；构建/语法检查不能替代页面运行态。
- 修改 Web UI 样式：只能使用 `docs/design-system.md` 登记的 Token 与组件；不新增未登记的颜色、圆角、阴影、字体或弹窗样式，确需新增先改设计系统文档并征得用户同意。320/375/390/430 宽及横屏、1024/1440/1920 桌面宽度是响应式兼容性目标；局部且影响范围明确的样式修改，验证受影响尺寸及有代表性的相邻尺寸即可。涉及断点、整体布局、导航或跨页面样式的修改，应覆盖完整尺寸矩阵。桌面布局必须铺满整屏。
- 修改 RTSP、ISAPI、时间、会话池、预览或导出性能行为：单测之外需要对应 NVR / 录像素材验证。没有真机条件时明确说明哪条设备行为仍待验证。
- 修改后台服务：至少验证当前可用平台；Windows/macOS/Linux 中未实际跑过的平台必须明确标记，不能用一端结果宣称三端完成。
- 修改便携包 / SEA：运行与目标改动对应的构建验证，并核对 ffmpeg/ffprobe、数据目录和时区假设。

## 部署与安全边界

- 30001（`localApp`）默认绑定 `127.0.0.1`，只响应 `GET /api/runtime-health`，其余请求返回 404；`HIKCLIP_BIND=0.0.0.0` 是显式选择，不要转发或公开 30001。
- 控制台网关（`HIKCLIP_PUBLIC_PORT`，要求 HTTPS 的 `HIKCLIP_PUBLIC_BASE_URL`）是唯一对外入口：登录会话 Cookie、CSRF Token 与上传账号会话 ID 由 Gateway_Secret 签名（`HIKCLIP_GATEWAY_SECRET_FILE` → `HIKCLIP_GATEWAY_SECRET` → `<dataDir>/gateway-secret` 自动生成），非 GET/HEAD 请求做同源校验，配置写入额外要求 CSRF。Gateway_Secret 不得写入日志、响应或前端资源。
- 当前是单一控制台密码模型，没有多用户与权限；设备密码在 `data/devices.json` 明文存储。面向更不可信的网络或多用户场景时，凭据加密、权限模型与下载授权需作为独立安全改造评估，不能只加一层表面路由检查就宣称安全。
- 便携包 / SEA 不保证自带 ffmpeg；目标环境必须能解析 `ffmpeg` / `ffprobe`，或安装可选的 static 依赖。本源码分发不包含容器部署入口；系统工具由操作人安装。
