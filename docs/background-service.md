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

## Linux 原生实例切版与回滚

使用 `deploy/native/app.service.in` 的实例由 Node 主进程托管上传 worker。直接重启会终止整个 cgroup。将外部部署流水线中**第一次改变运行环境之前**的入口改为下列形式。仓库不包含主机上的切版脚本，示例最后一个参数由运维替换为受信任的同步命令。

```sh
python3 /opt/example-next/pointers/current/scripts/drain-deploy.py --timeout 1800 \
  /var/lib/example-next/downloads example-next.service -- \
  /usr/local/sbin/switch-check-and-rollback
```

- 目录必须等于该实例的 HIKVISION_DOWNLOADS_DIR。只用于本地 Linux 文件系统、单个常驻导出 owner 和同版本协议的 worker。部署命令必须在前台完成切指针、重启、健康检查及必要的回滚后再返回。单独回滚也走同一入口。禁止在超时后继续重启或用异步后台命令提前返回。
- 外层独占创建 `.deployment-drain` 后，导出 FIFO 每次领取前检查标记，正在执行的任务完成清理后才由 systemd MainPID 写本轮确认。两个 worker 在 provider.lock 内检查同一标记，外层等待已有上传、继承锁的 CLI、正在进行的 BV 核对和合集操作退出。尚未执行的任务和待恢复的合集保持原状态。入口返回后释放标记，队列自动继续。超时非零退出，不执行部署命令，不发送终止信号。
- 启动及回滚版本都必须支持上述协议。首次升级旧版本没有确认能力，会超时关闭入口。首次接入须另安排无业务维护窗口，先隔离请求、定时入口和所有队列生产者，等全部未完成任务及合集处理清空，再更换旧版本。不要在有任务时降级到不识别标记的版本。
- 直接 systemctl、服务异常退出、账号变更、外部脚本绕开入口均不受保护。若部署进程异常消失，标记会保留以阻止领取。先确认部署及回滚已结束、当前版本和实例健康，再由管理员清理该实例的遗留标记和对应确认文件。不要删除任何 provider.lock 或任务锁。

### 从无排空协议的版本首次接入

**仅合并、安装新文件或修改 unit 注释不会保护现有服务。** 私有发布器不在本仓库。以下是 Linux 单实例接入步骤，需在已获授权的维护窗口由运维执行。先准备新版本，保持当前指针、运行环境和服务不变。

1. 暂停自动发布、自动回滚与其他会重启该 unit 的任务。核对 `systemctl show "$UNIT" -p MainPID -p WorkingDirectory -p ControlGroup` 和目标实例的环境文件，确认实际目录与以下变量一致。不要把含密钥的环境文件输出到日志。确认运行的是关闭 scheduler 的 native-start，且没有独立旧 worker、其他导出进程或直接写队列的任务。
2. 将控制台网关置于维护状态，阻断所有外部写入，包括已登录用户、直连入口及后台生产者。等已进入的请求返回，停止人工操作，保持旧服务运行直至现有任务自然结束。无法保证生产者隔离时取消首次切换。旧版本不会响应排空标记，单次查询不能替代隔离。
3. 在上述隔离持续生效时，按实际路径设置变量，在同一 Bash 会话执行下列只读检查。还需从控制台只读状态确认两个活动计数为零，并核对没有正在清理的导出或正在运行的上传子进程。检查遇到任务、锁竞争、目录错误或损坏记录时停止，保持旧服务运行，排查后重新检查。不要清空队列或将 unknown 改为失败。

```bash
set -euo pipefail
UNIT=example-next.service
CURRENT=/opt/example-next/pointers/current
DATA=/var/lib/example-next/data
DOWNLOADS=/var/lib/example-next/downloads
systemctl is-active --quiet "$UNIT"
test "$(realpath "$CURRENT")" = "$(realpath "$(systemctl show "$UNIT" -p WorkingDirectory --value)")"
python3 - "$DATA" "$DOWNLOADS" <<'PY'
import fcntl, json, sys
from pathlib import Path
data, root = map(Path, sys.argv[1:])
if not data.is_dir() or not root.is_dir() or not (data / 'export-queue').is_dir() or (root / '.deployment-drain').exists():
    sys.exit('检查目录和既有排空标记')
locks = []
for provider in ('biliup_work', 'cloud189_work'):
    work = root / provider
    if not work.exists():
        continue
    lock = work / 'provider.lock'
    if lock.exists():
        locks.append(lock.open('rb'))
        fcntl.flock(locks[-1], fcntl.LOCK_EX | fcntl.LOCK_NB)
    for file in (work / 'jobs').iterdir():
        if file.suffix != '.json':
            continue
        job = json.loads(file.read_text())
        if job['status'] not in ('completed', 'error', 'failed', 'cancelled', 'draft', 'unknown'):
            sys.exit('上传尚未结束')
        if job.get('collectionStatus') in ('pending', 'error') or (job['status'] == 'unknown' and job.get('bvid')):
            sys.exit('BV 核实或合集尚未结束')
for file in (data / 'export-queue').iterdir():
    if file.suffix != '.json':
        continue
    if json.loads(file.read_text())['task']['status'] not in ('completed', 'error', 'cancelled'):
        sys.exit('导出尚未结束')
print('持久化队列与锁检查通过，继续保持维护隔离')
PY
```

4. 仅在检查通过且隔离未解除时，首次按主机原有的可信同步发布流程切到支持排空的版本。保持隔离，执行下列验收。预先将 `EXPECTED_SHA` 设置为批准的 40 位目标提交；网关绑定指定内网地址时将 `GATEWAY_IP` 设为该地址。验收失败继续隔离，在确认空闲后按原维护流程回退。若回到旧版，排空保护也随之失效。

```bash
cd "$CURRENT"
/usr/local/bin/node scripts/native-health.js "$UNIT" "${EXPECTED_SHA:?缺少目标提交}" "${GATEWAY_IP:-127.0.0.1}"
python3 scripts/drain-deploy.py --timeout 30 "$DOWNLOADS" "$UNIT" -- /usr/bin/true
test ! -e "$DOWNLOADS/.deployment-drain"
```

5. 将前文的排空调用写入**主机实际发布与独立回滚入口**，把原同步命令及参数原样放在 `--` 之后。将包装器退出码直接返回流水线，禁止超时后兜底重启。确认自动回滚目标同样支持协议。用无副作用的 `/usr/bin/true` 代替实际切版命令走一遍外部入口，核对服务 PID 未变、标记释放、流水线能传播失败后再开放写入和自动发布。首次接入没有兼容回滚版本时，禁用自动降级，旧版回退仍须完整维护隔离。

### B站人工核对

在成片页点“B站待核实 · 查看原任务”，或在任务 → 上传查看最后传输进度。进度只衡量文件传输。请登录原账号的创作中心，按标题、时间、视频内容核对稿件管理全部状态，含审核中、退回和仅自己可见。列表有延迟或无法确定时不要重投。只有已确认无稿，且原账号绑定和原文件身份仍可验证的托管任务，才可从原记录选择“核对后重投”并再次明确确认。系统不通过列表缺失推断无稿。已有 BV 的任务仅恢复核对和合集处理。历史记录没有信号证据时只能显示进程中断，不能推断具体部署原因。
