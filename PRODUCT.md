# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

仓库所有者本人。主要从 iPhone 主屏幕启动使用，也在桌面浏览器中使用；目标是快速完成录像回看、精确选段和导出，不需要面向新手的解释性文案。

## Product Purpose

通过海康 ISAPI / RTSP 找到指定时间段的录像，预览并精确标记入点、出点，导出 MP4，随后管理成片、任务、上传账户和定时导出。

## Positioning

面向个人海康 DVR/NVR 的自托管精准录像提取工具；回放、选段、导出、缓存复用和任务状态在同一控制台内完成。

## Operating Context

- Express 常驻服务提供原生单页 Web 控制台，默认面向可信局域网。
- 手机以底部导航使用，桌面以顶部胶囊导航使用；真实媒体行为依赖 NVR / MediaMTX。
- 视觉改造不得改变导出管线、任务状态、播放与时间语义。

## Capabilities and Constraints

- 四个工作区：回放、成片、任务、设置；保留现有信息架构、中文导航和原生弹层。
- 界面以图标和直接操作为主，避免为个人使用场景增加说明文字。
- 深色与浅色主题跟随系统；降低透明度时仍须提供实色可读回退。
- 保留 H1kM3sh 名称、现有应用图标和本地字体策略，不引入外部字体请求。
- 触控目标、键盘操作、安全区、全屏播放和现有响应式断点继续有效。

## Brand Commitments

- 名称：H1kM3sh。
- 视觉方向：Apple Liquid Glass / iOS 27。
- 现有 `public/console-icon-v2.svg` 与各尺寸应用图标继续作为品牌资产。

## Evidence on Hand

- 产品与界面规格：`docs/design-system.md`、`docs/ui-glass-spec.md`、`docs/developer-reference.md`。
- 当前实现：`public/console.css`、`public/console.js`、`public/ui-primitives.js`、`lib/standalone-ui.js`。
- 可运行的合成控制台：`scripts/console-fixture.README.md`。

## Product Principles

- 个人工具优先效率和熟悉感，不加无必要的引导或解释。
- 图标承担常见操作，文字留给状态、时间和真正需要辨认的内容。
- 液态玻璃服务于层级和空间关系，不遮挡录像、时间尺或任务状态。
- 深浅主题是同一套语义令牌的两种材质，不维护两套页面。

## Accessibility & Inclusion

- 保持现有键盘、焦点、触控目标、对比度和 `prefers-reduced-motion` 行为。
- 尊重系统的降低透明度设置，玻璃退化为实色表面。
