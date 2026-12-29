# GH-005B 稳定机迁移

1. 先停旧桥，复制项目目录并备份整个 bridge/data（自定义目录也要迁移）。不要同时运行两台桥。目标机安装 Node.js 22 以上和 Chrome，无需 npm install。
2. 在项目根目录用 PowerShell 执行 `Copy-Item .env.example .env`，按下表填写。路径含空格或 # 时加双引号。已有进程环境变量优先。限制 .env 和数据目录的访问权限，不要提交或分享。
3. 执行 `.\scripts\start-bridge.ps1`，保持窗口运行。打开 chrome://extensions，启用开发者模式，加载已解压的 extension 目录。登录光合，在扩展弹窗开启本地桥，端口与配置一致。
4. 用 `Invoke-RestMethod http://127.0.0.1:17891/health` 检查 connected。先核对商品、声明和标题，再手动发布。遇登录或滑块须人工处理。

| 变量 | 含义 |
| --- | --- |
| GUANGHE_ROOT | 存放每日发布包的根目录（自动拉包会解压到其下的 `光合发布包_YYYY-MM-DD` 子目录） |
| MANON_BASE_URL | ManonGuangHe 平台地址（如 `https://gh.example.com`），填了它就不用单独填 MANON_SYNC_URL |
| MANON_USERNAME | ManonGuangHe 后台登录账号（推荐，自动登录并每 6 天/遇 401 自动续期） |
| MANON_PASSWORD | ManonGuangHe 后台登录密码 |
| MANON_SYNC_URL | 可选，显式指定回传地址，留空时自动取 `MANON_BASE_URL + /api/guanghe/works/sync` |
| MANON_SYNC_TOKEN | 可选，若不用账号密码，也可填 32 位 Agent Token |
| PULL_TIME | 可选，每天自动拉取当天发布包的时间（`HH:mm`，如 `08:30`），留空关闭 |
| PULL_AUTO_START | 可选，拉包解压完成后是否自动下发批量上传（`true` / `false`，默认 `false`） |
| SSH_HOST / SSH_PORT / SSH_USER | 可选（内网 SSH 直写 SQLite 模式），同时填 `SSH_DB_PATH` 时优先走 SSH 写远端 `guanghe.db` |
| SSH_PASSWORD / SSH_KEY_PATH | 二选一：填 SSH 登录密码（自动走 OpenSSH `SSH_ASKPASS` 临时脚本并在执行后立刻删除）或私钥路径 |
| SSH_DB_PATH | 远端服务器上 `guanghe.db` 的绝对路径（如 `/srv/ManonGuangHe/storage/guanghe.db`） |

## 发布包与回流

在日期目录下按商品建子目录，UTF-8 的 00_光合发布总对照表.csv 与商品目录同级。建议列为 相对路径、成片ID（可省略）、淘宝商品ID、短标题、创作者声明。重名文件必须提供商品目录以区分。一个批次使用同一声明，命令 claim 优先。账本优先使用扩展记录的发布标题，缺失时依次取短标题、去扩展名的文件名。仅唯一匹配的文件或标题会补充映射。

自动回传适用于桥下发的采集。POST 正文沿用 {meta, items}，匹配时补充 candidateId、taobaoItemId。接收端应按 Idempotency-Key 去重，约定 HTTP 2xx 且 ok、success 未显式返回 false 为成功。请在联调时核对鉴权、字段和成功语义。空结果和未完成结果只存快照。扩展面板手动发送仍使用原配置。

启动和每分钟重试 pending，成功移入 sent。修复配置后重启，或执行 `Invoke-RestMethod -Method Post http://127.0.0.1:17891/sync/replay`，检查 pending、failed 和 sent。日志按本地日期分文件。ALERT_WEBHOOK_URL 可选，默认仅记日志，配置后使用飞书文本消息格式。

## 排程

默认每批完成 30 分钟后从任务开始时间增量采集，仍在审核则间隔 1 小时，最多复采 6 次。每天本机时间 09:00 全采，DAILY_TIME 留空关闭。延时和补偿间隔单位均为毫秒。增量依赖页面按发布时间倒序，POST /commands 可传 type 为 COLLECT_WORKS、scope 为 all、sinceTime 为带时区 ISO 时间。保持作品页默认筛选条件。

排程和未执行指令在内存中，重启后需重新下发遗漏的采集。账本、快照、日志和补偿文件独立持久化。迁移后先核对 ledger 和 outbox，避免重复发布。
