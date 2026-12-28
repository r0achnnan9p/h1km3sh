# 后台运行与开机自启

把工具装成后台服务：关掉终端也继续跑，开机/登录自动拉起，随时一条命令启停或彻底删掉。

三个系统都用**系统自带**的机制，**不需要管理员/root**，也不额外装 pm2、nssm 之类的东西：

| 系统 | 机制 | 服务定义写在哪 |
| --- | --- | --- |
| macOS | launchd 用户级 LaunchAgent | `~/Library/LaunchAgents/com.hikvision.video-extractor.plist` |
| Linux | systemd 用户级 service | `~/.config/systemd/user/hikvision-extractor.service` |
| Windows | 计划任务（登录触发）+ VBS 隐藏窗口启动器 | 计划任务 `HikvisionVideoExtractor` + `data\service\run-hidden.vbs` |

## 命令

三种运行形态入口不同，命令完全一样：

```bash
npm run service -- <命令>                      # 源码
node app.js service <命令>                     # 便携包（Windows 是 node.exe app.js service ...）
./hikvision-downloader-linux-x64 service <命令> # 单文件（Windows 是 hikvision-downloader.exe service ...）
```

| 命令 | 作用 |
| --- | --- |
| `install` | 写服务定义 + 打开开机自启 + 立即启动。重复执行相当于「按当前路径重新安装」 |
| `uninstall` | 停止 + 删除服务定义（日志保留） |
| `start` / `stop` | 起停当前进程，服务定义不动 |
| `restart` | 重启 |
| `status` | 装没装 / 自启开没开 / 跑没跑 / PID / API 地址 / 日志路径 / 启动命令 |
| `enable` / `disable` | 只切开机自启，不影响当前正在跑的进程 |
| `logs` | 看日志，`-n 200` 指定行数，`-f` 持续跟随 |

源码运行还有一组简写：`npm run service:install` / `:start` / `:stop` / `:restart` / `:status` / `:logs` / `:uninstall`。

选项：

- `--port <端口>`：仅 `install`。不给就用默认 30001，被占用时自动往后顺延。
  例：`npm run service:install -- --port 8080`

`status` 长这样：

```
  服务后端  launchd 用户级 LaunchAgent（macOS）
  安装状态  已安装
  开机自启  已启用
  运行状态  运行中（PID 2420）
  API 地址  http://localhost:30001
            http://192.168.50.21:30001   ← 仅在 HIKCLIP_BIND=0.0.0.0 时可达
  服务定义  /Users/xxx/Library/LaunchAgents/com.hikvision.video-extractor.plist
  日志文件  /path/to/项目/data/service/service.log
  启动命令  /usr/local/bin/node /path/to/项目/server.js
```

## 装完之后落在哪

- **日志**：`<数据目录>/service/service.log`（stdout + stderr 一起追加进去，服务重启不清空）
- **运行时信息**：`<数据目录>/service/runtime.json`，里面是 pid 和**实际监听端口**——因为端口会自动顺延，
  `status` 靠它才能报出准确地址；进程退出时自己删掉
- **数据目录**：源码/便携包是项目里的 `data/`，单文件版是 exe 同级的 `data/`；安装时会把这个路径写死进服务定义
  （`HIKVISION_DATA_DIR`），保证后台服务和你手动前台启动读写的是同一份设备列表

服务定义里还固定了安装时的 `PATH`，这样 launchd/systemd 那种精简环境也能找到 Homebrew/自定义目录下的 ffmpeg。

## 监听端口与控制台网关

- **30001（主监听）**：默认只绑定 `127.0.0.1`，只响应本机探活 `GET /api/runtime-health`，其余请求一律 404。
  `status` 列出的局域网地址只有在显式设置 `HIKCLIP_BIND=0.0.0.0` 时才能访问，访问到的也只有这个探活接口。
  不要把 30001 端口转发或反代出去。
- **30002（控制台网关）**：网页控制台（PWA）和 `/console/api/*` 只经这个入口提供，带登录会话、同源与 CSRF 校验。
  只有同时设置合法的 `HIKCLIP_PUBLIC_PORT` 和 HTTPS 的 `HIKCLIP_PUBLIC_BASE_URL` 时才启用；绑定地址由
  `HIKCLIP_PUBLIC_BIND` 决定，默认 `127.0.0.1`，通常放在 Caddy 或 Cloudflare Tunnel 后面
  （示例见 `deploy/caddy-zl-camera.example.caddy`、`deploy/cloudflared.example.yml`）。

`install` 写进服务定义的环境变量只有 `PATH`、`HIKVISION_DATA_DIR`、`HIKVISION_RUNTIME_FILE` 和 `--port` 给出的
`PORT`，**不会**带上 `HIKCLIP_PUBLIC_*`、`HIKCLIP_GATEWAY_SECRET*`、`HIKCLIP_LOGIN_PASSWORD` 等网关配置。没有网关配置时，
后台服务只提供本机探活，控制台不可用（日志会打印「控制台未启用：需配置 HIKCLIP_PUBLIC_PORT」）。需要控制台时，
把这些变量加到服务定义里：systemd 用 `systemctl --user edit hikvision-extractor` 写 `Environment=` drop-in
（重新 `install` 不会覆盖 drop-in）；launchd 改 plist 的 `EnvironmentVariables`、Windows 改 `run-hidden.vbs`，
这两处在重新 `install` 后需要再改一次。正式的 Linux 部署见 `deploy/native/app.env.example`。

### 网关密钥（Gateway_Secret）

网关用它签名登录会话 Cookie、CSRF Token 和上传账号绑定会话 ID。它不是登录密码，也不会写入日志、接口响应或前端资源。
读取顺序：

1. `HIKCLIP_GATEWAY_SECRET_FILE`：指向一个密钥文件（首尾空白会被去掉）；
2. `HIKCLIP_GATEWAY_SECRET`：直接给出密钥值；
3. 都没设置时，首次启用网关会在数据目录生成 `<数据目录>/gateway-secret`（32 字节随机数的十六进制，
   POSIX 上权限 `0600`，原子写入），之后每次启动复用同一个文件。

自行提供的密钥必须至少 32 个字符且不含空白字符，否则服务输出「控制台网关启动失败：网关密钥无效……」并以非零退出码结束。
删除或更换密钥文件会让所有已登录会话失效。

**升级说明**：旧版本的会话由 MCP Token 派生，升级到使用网关密钥的版本后，所有人需要重新登录一次，
进行中的上传账号扫码绑定也需要重新开始。`HIKCLIP_MCP_TOKEN` 与 `HIKCLIP_MCP_TOKEN_FILE` 已不再使用，
服务仍会启动，但会在 stderr 打印一行「该配置已不再使用」的提示，请从部署环境中删掉。`server.js mcp` 入口已移除，
执行时只打印说明并以非零退出码结束。

### 预览转码开关（`HIKCLIP_PREVIEW_TRANSCODE`）

默认关闭：DVR 直连预览和 MediaMTX 预览只做封装转换，视频按录像原编码（H.264 / H.265）转发，服务端不跑视频编码器，
CPU 占用低，也不和导出抢资源。代价是预览带宽等于源码流码率（例如约 8 Mbps 的主码流），经公网 Tunnel 访问时更吃上行；
部分浏览器不能解码 H.265，PWA 会停止预览并提示改用 MediaMTX 回放或直接导出成片。

设置 `HIKCLIP_PREVIEW_TRANSCODE=1` 后，DVR 直连预览允许 `libx264` 兼容输出（最大 720p 的 H.264，HLS 用 TS 分片）：
任何浏览器都能播、带宽更低，但每路预览都要占一个 CPU 密集的编码进程。全局仍只保留一路预览，开启转码不会放宽这个限制。

## 各系统的注意事项

### macOS

- `stop` 用的是 `launchctl bootout`，plist 还留着，`start` 能再拉起来。
- `disable` 之后 launchd 会拒绝加载这个服务，此时 `start` 会明确提示先 `enable`——不是 bug。
- 服务在**登录后**才启动（用户级 Agent 的正常行为）。想要开机不登录就跑，得改成 `/Library/LaunchDaemons` 下的
  系统级服务，那需要 sudo，本工具没做。

### Linux

- 用户级 service 默认跟着登录会话走。想「开机就跑、不用登录」，按 `install` 的提示开 linger：

  ```bash
  sudo loginctl enable-linger $USER
  ```

- 日志走 `StandardOutput=append:`（systemd ≥ 240，即 Debian 10 / Ubuntu 20.04 以上）。
- 没有 systemd 的运行环境会直接提示不支持，请改用 `nohup ./app &` 之类的土办法。

### Windows

- 计划任务触发条件是**当前用户登录时**，`/RL LIMITED` 普通权限，不会弹 UAC。
- 中间套一层 VBS 是为了不弹黑窗口：`WScript.Shell.Run(cmd, 0, True)` 才能真正隐藏窗口，同时把输出重定向到日志。
- `stop` 先 `schtasks /End`，再按 `runtime.json` 里的 pid `taskkill /T /F`，避免留下游离的 node 进程。
- 计划任务/VBS/task.xml 都写的是 UTF-16，中文用户名路径（`C:\用户\张三\…`）不会乱码。

## 常见问题

**装完访问不了？**
先 `status` 看运行状态和端口，再 `logs -n 50` 看有没有报错。30001 只提供本机探活，网页控制台要经 30002 网关访问，
没配网关变量时控制台本来就不可用（见上文「监听端口与控制台网关」）。其他常见原因是 ffmpeg 不在 PATH（日志开头会打印
`[ffmpeg] ... (fallback)`）和端口被别的程序占了（主监听会顺延到 30002、30003…；启用网关时建议用 `HIKCLIP_PORT_FALLBACK=0`
关闭顺延，避免主监听顺延后和网关端口撞车）。

**换了 node 版本之后服务起不来？**
服务定义里写的是安装时那个 node 的绝对路径（nvm/fnm 切版本后旧路径会消失）。重新跑一次 `install` 即可覆盖。

**移动了项目目录？**
同上，路径写死在服务定义里，移动后重新 `install`。

**导出到一半 stop 会怎样？**
进程直接被停掉，正在跑的导出任务中断，已下载的 `.hikraw` 缓存还在，下次导出会复用。

**卸载干净吗？**
`uninstall` 会删掉服务定义（Windows 还会删掉生成的 vbs/xml），日志和 `data/`、`downloads/` 保留——那是你的数据，
要清自己删。
