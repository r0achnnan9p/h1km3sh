# H1kM3sh 控制台设计系统

本控制台用于回看录像、精确选段、管理成片与跟踪任务。主要使用场景是从 iPhone 主屏幕启动，桌面使用相同的数据和交互模型。各页布局与验收场景见[各屏规格](ui-glass-spec.md)。

## 颜色、字体和组件

控制台采用参照 iOS 26/27 的“液态玻璃”视觉语言。主题定义在 `public/console.css` 的 `:root`：默认是深色，`@media (prefers-color-scheme: light)` 内的 `:root` 覆盖为浅色，跟随系统外观自动切换，不提供页内主题开关。页面和组件只引用语义变量，不在规则里按主题写两套值；依赖主题的白／黑透明度字面量要收进 Token。独立授权与结果页面（`lib/standalone-ui.js`）不在本轮范围，继续用原有实色深色基调。

### 分层原则

1. **内容层**：录像画面、成片缩略图、列表和表单正文。用 `--surface` 系的不透明或近不透明面板，不加背景模糊。
2. **玻璃层**：悬浮在内容之上的导航、工具条、画面浮层、提示条和弹层。只有这一层使用 `backdrop-filter`。
3. **玻璃不叠玻璃**：玻璃层内部的按钮和分段控件用半透明填充加高光描边做成“玻璃胶囊”，不再嵌套自己的背景模糊。内容层面板上的胶囊按钮同样不带模糊。

| 设计元素 | 变量 | 用法 |
|---|---|---|
| 工作区与面板 | `--bg`、`--workspace-wash`、`--workspace-panel`、`--surface`、`--surface2`、`--line`、`--line-strong` | `--bg` 是页底与主屏启动色。`--workspace-wash` 是叠在 `--bg` 上的低饱和冷色环境光渐变，给玻璃提供可折射的底色。`--workspace-panel` 是桌面正文壳层底色。`--surface` 为实色内容面板（也是降低透明度时的回退），`--surface2` 为抬高的次级表面；`--line-strong` 用于 `prefers-contrast: more` |
| 文本 | `--text`、`--muted`、`--dim` | 两套主题下对各自表面都满足 WCAG AA（正文 4.5:1，大字与图标 3:1） |
| 操作与选中 | `--accent`、`--accent-text`、`--on-accent`、`--tint`、`--cta`、`--on-cta`、`--cta-edge`、`--cta-sheen`、`--cta-shadow` | 采用 iOS 系统蓝。`--accent` 用于实底徽标、选中日、焦点环、时间尺端点和选区描边（配白字 `--on-accent` 均满足 4.5:1 对比）；`--accent-text` 用于深色玻璃／面板上的蓝色文字和选中图标（浅色主题同 `--accent`）；`--tint` 是低透明度底色。主操作（导出、对话框确认、空态主按钮）是两套主题一致的蓝色玻璃胶囊：`--cta` 填充配 `--on-cta`（`#0071e3` 配白字 4.70:1），并带 `--cta-edge`、`--cta-sheen`、`--cta-shadow`。除业务状态色外不另做紫色或其它彩色装饰 |
| 业务状态 | `--on-status`、`--green`、`--warning`、`--coral` 及对应 `-tint` / `-edge` | 有录像／完成、需处理、错误／删除；`--on-status` 用于状态实底上的文字（深色 `#0b1220`、浅色 `#ffffff`）。浅色主题使用更深的同色相，保证在白色玻璃上的对比。状态同步使用文字、图标或读屏名称 |
| 尺寸 | `--space-*`、`--control*`、`--radius-*` | 触控目标至少 44px，细指针辅助工具可以用 40px。圆角遵循下文“同心圆角阶梯” |
| 正文与数字 | `--font`、`--mono` | 正文用本机系统字体（Apple 设备上即 SF Pro），时间、时长、传输数据用本地 JetBrains Mono 或等宽后备字体 |
| 玻璃材质 | `--glass`、`--glass-light`、`--glass-strong`、`--glass-edge`、`--glass-highlight`、`--glass-sheen`、`--segment-thumb` | `--glass` 常规玻璃，`--glass-light` 通透玻璃（胶囊按钮、未选中分段），`--glass-strong` 承载大段文字的厚玻璃。`--glass-edge` 为外缘描边，`--glass-highlight` 为顶部高光色，`--glass-sheen` 是叠在填充之上的斜向高光渐变（作为 `background-image` 第一层），`--segment-thumb` 是分段滑块填充 |
| 玻璃光学 | `--glass-blur`、`--glass-prompt-blur`、`--glass-shadow`、`--glass-prompt-shadow`、`--glass-capsule-shadow`、`--backdrop-scrim` | blur 带 `saturate()`，使玻璃色调随底下内容变化（即“折射色调”）。shadow 同时包含内侧顶部高光、内侧底部暗缘和外投影，形成液态边缘。prompt 系用于弹层与提示条，capsule 系用于胶囊按钮／滑块，`--backdrop-scrim` 为弹层背景遮罩 |
| 画面上的控件 | `--material-scrim`、`--glass-media-blur`、`--media-*` | 横屏和全屏浮层改为轻量液态玻璃：约 60% 不透明的深色调玻璃加有限模糊（不超过 12px），配合 `--media-bg`、`--media-surface`、`--media-text`、`--media-muted`、`--media-dim`、`--media-line`、`--media-glass-light`、`--media-edge`、`--media-highlight`、`--media-sheen`、`--media-shadow`、`--media-fill`、`--media-fill-strong`、`--media-well`、`--media-accent-text`、`--media-green`、`--media-warning`、`--media-coral` 保持深色作用域，浅色主题下也保证画面上的文字对比。时间尺和选区仍铺在 `--fill-well` 上 |
| 控件填充 | `--fill-control`、`--fill-control-strong`、`--fill-well`、`--ruler-tick`、`--ruler-tick-major` | 两套主题分别取值（深色用白色透明度，浅色用深墨色透明度），替代散落在规则里的 `rgba(255,255,255,…)`；标尺刻度同步切换 |

### 基色

| | 深色 | 浅色 |
|---|---|---|
| `--bg` | `#04060c` | `#eef2f8` |
| `--workspace-wash` | 左上 `rgba(70,120,200,.28)` 与右上 `rgba(40,150,170,.18)` 两团径向光 | 左上 `rgba(120,170,255,.35)` 与右上 `rgba(110,210,220,.28)` 两团径向光 |
| `--workspace-panel` / `--surface` / `--surface2` | `#121722` / `#1b2029` / `#262c37` | `#f4f7fc` / `#ffffff` / `#f0f4fa` |
| `--text` / `--muted` / `--dim` | `#eef4ff` / `#c3cede` / `#98a3b6` | `#0b1220` / `#3a4456` / `#5b6577` |
| `--accent` / `--accent-text` / `--on-accent` | `#0071e3` / `#4da6ff` / `#ffffff` | `#0066cc` / `#0066cc` / `#ffffff` |
| `--cta` / `--on-cta` | `#0071e3` / `#ffffff` | 同左 |
| `--tint` | `rgba(10,132,255,.20)` | `rgba(0,122,255,.12)` |
| `--glass` / `--glass-light` / `--glass-strong` | `rgba(38,46,62,.46)` / `rgba(255,255,255,.08)` / `rgba(26,32,44,.68)` | `rgba(255,255,255,.56)` / `rgba(255,255,255,.46)` / `rgba(255,255,255,.78)` |
| `--glass-edge` / `--glass-highlight` | `rgba(255,255,255,.16)` / `rgba(255,255,255,.34)` | `rgba(11,18,32,.12)` / `rgba(255,255,255,.95)` |
| `--glass-blur` / `--glass-prompt-blur` / `--glass-media-blur` | `blur(24px) saturate(180%)` / `blur(32px) saturate(190%)` / `blur(12px) saturate(160%)` | 同左 |
| `--on-status` / `--green` / `--warning` / `--coral` | `#0b1220` / `#89d9a8` / `#ffd27a` / `#ff9d8a` | `#ffffff` / `#1b7a43` / `#94570a` / `#c63d2b` |

正文避免外部字体请求。可操作图标集中在 `public/ui-primitives.js` 的图标注册表，通过 `iconSvg()` 渲染。

### 同心圆角阶梯

嵌套元素满足“内圆角 = 外圆角 − 内边距”，避免内外弧线不平行。阶梯固定为 `--radius-shell` 34px → `--radius-panel` 26px → `--radius-card` / `--radius-video` 22px → `--radius-field` 16px → `--radius-tile` 14px，配合 8 / 4 / 6 / 2px 等对应内边距使用。按钮、分段、导航、传输条、提示条和角标统一用 `--radius-pill` 胶囊形（`--radius-button`、`--radius-nav`、`--radius-transport`、`--radius-toast` 均指向它）。不用 `calc()` 现算圆角，新增嵌套层级先在此登记。

### 可访问性回退

- `prefers-reduced-transparency: reduce`：玻璃层回到不透明 `--surface`，画面浮层回到不透明 `--media-surface`，关闭 `backdrop-filter` 与 `--glass-sheen`／`--cta-sheen`，保留描边。
- `prefers-contrast: more`：玻璃换成 `--surface`／`--surface2`，描边改为 `--line-strong` 实色加深版本，取消 sheen。
- `prefers-reduced-motion: reduce`：见动效一行。
- 不支持 `backdrop-filter` 的浏览器用 `@supports not` 回落到 `--glass-strong`（画面浮层回落到 `--media-surface`）。

入点和出点用按钮自身的时间和选中状态表示，选段区不写操作说明。导出核验中按钮保持 `aria-busy`，避免看起来像不可用。

> 说明：浏览器无法跨引擎实现真实的光线折射。这里的“折射色调”指 `backdrop-filter` 的 `saturate()` 让玻璃颜色跟随底下内容变化，再叠加高光渐变与内阴影模拟液态边缘；不使用仅 Chromium 支持的 SVG 位移滤镜。

| 组件 | 交互约定 |
|---|---|
| 导航 | 手机用悬浮在内容之上的胶囊形底栏（左右离开屏幕边缘 12px 并避让横向安全区；底边距为 `max(8px, 底部安全区 − 14px)`，与 iOS 悬浮标签栏一致，主屏指示条留在底栏下方），1024px 起改为悬浮的顶部胶囊导航；两者都是玻璃层，显示图标和中文名称。当前页有选中态（玻璃内的 `--fill-control-strong` 胶囊，图标用 `--accent-text`，文字保持 `--text` 以保证小字对比）和 `aria-current`，任务角标来自实际活跃任务数。**滚动收缩**：工作区向下滚动超过 24px 时，手机底栏收缩为高 52px 的紧凑胶囊，只显示图标，中文名称保留为读屏文字和 `title`，每项触控区仍不小于 44px；向上滚动、滚回顶部、键盘聚焦导航或切页时立即展开。桌面顶栏同样收紧内边距但保留文字。回放页有可回放录像时不收缩，避免首屏控件跳动；短横屏与全屏照旧收起整个导航 |
| 按钮与分段 | 主要提交有明确文字。按钮和分段控件统一为玻璃胶囊（`--radius-pill`、`--glass-light` 填充、`--glass-edge` 描边、`--glass-sheen` 高光，不带自身模糊）；主操作是 `--cta` 蓝色胶囊（同样带高光与描边），危险操作是 `--coral-tint` 胶囊。分段控件的选中项是一枚在轨道内滑动的胶囊。传输、日历、刷新等熟悉的操作可用圆形图标按钮，提供明确的 `aria-label` 和提示。键盘焦点清晰，必要操作常驻可达 |
| 列表 | 长名称可换行或省略并从详情查看全名。数据刷新保留已加载记录和滚动锚点。区分无数据、无匹配、等待和请求失败 |
| 字段与功能反馈 | 显示字段名。确认前展示影响；提交中锁定重复操作，错误保留在当前表单。支持中文输入法，候选词确认不触发表单提交 |
| 提示条 | 导出或上传入队后留在当前页。提示条是悬浮的 prompt 级玻璃胶囊，提供范围或文件名与“查看任务”入口。隐藏时其中的按钮退出焦点序列 |
| 动效 | `--dur-fast`、`--dur`、`--dur-slow`、`--ease`、`--ease-release`、`--ease-spring`、`--motion-distance`、`--motion-press`、`--motion-press-x`、`--motion-press-y` | **果冻按压**：可按的胶囊按下时横向放大到 `--motion-press-x`（1.04）、纵向压到 `--motion-press-y`（0.94），同时填充变亮；松开时以 `--ease-spring`（CSS `linear()` 弹簧曲线，带一次轻微过冲）回到原位。圆形图标按钮与导航项用等比 `--motion-press`（0.94）。不支持 `linear()` 时回落到 `--ease-release`。禁用按钮不动。页面切换只淡入，不移动整页布局。桌面弹窗用向下 6px 位移加淡入，手机底部面板用向上 6px 位移加淡入且标题下拉跟手回弹。桌面设置右栏详情用 6px 水平位移加淡入。手机底栏、桌面顶栏、分段控件与任务页签的选中胶囊以弹簧曲线滑动跟随；底栏收缩／展开用 `--dur-slow` 弹簧过渡高度与标签透明度。时间尺固定为全天；拖动时竖向距离只改变搓擦比例，换档锁定当前时间。成片改名后卡片留在原位，并用很短的高亮确认。提交提示条倒计时在悬停或聚焦时暂停。活跃任务进度条平滑推进，高频数值统一等宽防抖。全屏与短横屏控制面显隐配合 6px 方向位移与淡入淡出。普通态单击画面切换播放／暂停并在居中显示瞬态反馈，窗口内双击进入沉浸全屏。±10 秒跳转与长按连发在画面两侧显示瞬态 HUD。标记入出点与选段就绪给轻量确认反馈；成片悬停、日历选日、重新加载与封面拖放给克制微动效。时间尺位置不参与过渡。没有镜头或当天没有录像时，传输、时间尺和选段区不占位；出现可回放录像时工作台以 6px 上移淡入，空态主按钮和画面状态文字用同一套淡入。查询过程中若上一天已经展开工作台，则保持到结果返回。`prefers-reduced-motion` 关闭位移、缩放、果冻形变、弹簧过冲、底栏收缩动画和循环动画（底栏仍可收缩，但直接切换），状态颜色仍立即生效 |

## 原生弹层与桌面详情

同类弹层使用 `openDialog()`。用独立标题 ID 建立无障碍名称，有说明时关联说明。普通弹层的初始焦点落在标题，危险确认优先聚焦取消或保留连接。原生 dialog 限制背景交互，配合锁定页面滚动；最后一个弹层关闭后恢复打开前的位置与焦点。替换弹层时，旧弹层的关闭回调不能抢走新焦点。

手机窄屏使用底部面板。标题与操作栏分隔，较长的正文独立滚动；短横屏与大字下仍允许滚动到所有操作。使用 `visualViewport` 将弹层放在可见区域，键盘弹出时滚动被遮挡的字段。日期、定位、选段、上传账号和危险确认共用同一套容器。桌面设置首层详情直接进入右栏，编辑或确认继续使用居中对话框。

关闭按钮或 Esc 处理关闭。手机可从标题区域明确下拉；列表或表单内的正常滚动不触发关闭。有未保存修改时先提示，再由用户明确放弃；连续向下拉不能丢弃草稿。提交期间保护在途操作。原生全屏时提示、拖动读数及对话框继续可见、可交互。

## 安装模式与布局边界

- 使用相对 `start_url` 与 `scope`、`display: standalone`、Apple touch icon 和 `viewport-fit=cover`，兼容根路径和带部署前缀的控制台。主屏启动颜色与页底一致：manifest 的 `background_color` / `theme_color` 只能有一个值，保持深色 `--bg`；HTML 用两条带 `media="(prefers-color-scheme: …)"` 的 `<meta name="theme-color">` 分别对应深浅两套 `--bg`。
- `--app-viewport-height` 默认为 `100dvh`。iOS 窄屏安装模式的外壳使用显式高度与绝对定位，使用 `100lvh` 并保留 `100vh` 回退。正常内容滚动在工作区内。原生全屏、放大状态和普通浏览器仍使用各自的视口逻辑。
- 刘海、底部主屏指示条和横屏两侧用 `--safe-*` 避让。iOS 27 安装模式的状态栏渐隐另用 `--status-bar-blur-gap` 在真实安全区之后避让 0–20px，标题增加的留白从有界内容区扣除；底栏位置保持稳定。已知 Safari 版本低于 27 时不启用，独立 WebView 缺少版本号时使用有界避让。
- 播放控件、时间尺、导航拖动分别处理各自的手势。保留移动端已有的防误缩放、输入区文字选择和纵向滚动行为。键盘的可见高度只影响弹层，不覆盖整个应用高度。
- 宽度 760–1023px 使用底栏与适度收束的内容区。1024px 起导航改为顶部胶囊，正文使用剩余高度。回放视频完整呈现，设置与任务使用并行面板。短横屏优先给录像画面留空间。
- iPhone 14 Pro Max 的回放首页以 430×932 与 932×430 为基准。有可回放录像时，扣掉刘海、主屏指示条和 Safari 可见工具栏后的动态视口里，画面、播放、时间尺、入点、出点和导出要同时可见，首屏不靠纵向滚动寻找这些控件，也不横向溢出。没有镜头或当天没有录像时，这些剪辑控件收起，下一步留在画面中。触控目标保持 44px，画面用 `contain` 不裁切。低频配置可以进弹层，弹层内部可以滚动。
- 浏览器缩放与视口模拟可检查断点、滚动和遮挡；iPhone 主屏幕冷启动、WebKit 键盘、Home 指示条与系统渐隐须在真实设备验收。

## 快捷键与录像语义

| 场景 | 操作 |
|---|---|
| 回放 | 空格播放／暂停，左右键或逗号／句号前后 10 秒，I／O 标记边界，F 切换全屏，M 静音 |
| 时间尺获得焦点 | 方向键微调 1 秒，Shift 加方向键微调 10 秒，不叠加全局跳转 |
| 退出 | Esc 优先处理弹层与全屏，普通回放清除已选边界 |
| 成片与任务 | 成片页按 / 聚焦搜索。手机任务页签支持方向键和 Home／End |

输入字段和弹层内优先使用自身键盘行为。播放位置、请求定位、导出范围分别保存。定位或切换预览不得隐式修改边界；时间精确到秒，设备未报告的逐帧精度不作推断。直播、回放、暂停、结束和失败均根据播放器状态显示。

样式回归由 `test/design-tokens.test.js` 检查控制台 CSS 的令牌、外部字体与前端图标来源。改动还应通过与页面相关的交互测试和真实浏览器检查；各屏验收入口见[各屏规格](ui-glass-spec.md)。
