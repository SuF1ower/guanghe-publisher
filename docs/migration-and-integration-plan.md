# ManonGuangHe 对接方案与跨机迁移部署清单

> 适用仓库：`d:\fxxk work\guanghe`（Chrome 扩展 + 本地指令桥）与 `d:\fxxk work\ManonGuangHe`（平台服务端与前端）。

## 1. ManonGuangHe 现有接口盘点
`ManonGuangHe` 数据库 `mixcut_candidates`（`server/src/db/schema.ts`）与仓储层 `repos.candidates.updatePublishState`（`server/src/repos/index.ts`）**已具备完整光合回传字段**：
- `id`（即前台显示的 `成片 #274`）
- `publish_status`：`draft` | `queued` | `filled_waiting_slider` | `submitted` | `audit_passed` | `audit_rejected` | `violation`
- `guanghe_content_id`（淘宝 `workId`）
- `guanghe_status_raw`（如 `公域审核通过` / `公域审核不通过` / `公域审核中`）
- `guanghe_reject_reason`（驳回原因）
- `views_24h`、`likes_24h`

现有相关接口（`server/src/app.ts`）：
1. **单条回传（已有）**：`POST /api/candidates/:id/feedback`（JWT Bearer 鉴权）
   - 仅支持单条更新，且暂未透传 `guangheStatusRaw` 与 `likes24h`。
2. **远程任务队列（已有，纯出站 HTTPS 免内网穿透）**：
   - `GET /api/guanghe/mac-agent/poll`（`X-Agent-Token` 鉴权）— 拉取待发布成片列表（含 `candidateId`、`shortTitle`、`taobaoItemId`、`videoDownloadUrl`）
   - `POST /api/guanghe/mac-agent/report`（`X-Agent-Token` 鉴权）— 上报进度与状态
3. **ZIP 打包下载（已有）**：`GET /api/guanghe/download-bundle` — 生成 `00_光合发布总对照表.csv`（目前缺 `成片ID` 列）。

## 2. 建议在 ManonGuangHe 补充的 2 处最小改动
1. **新增批量回传接口 `POST /api/guanghe/works/sync`**（支持 `X-Agent-Token` 或 JWT Bearer 鉴权）：
   - 接收数组 `items: [{ candidateId?, title, workId, auditStatus, rejectReason, views, likes, favorites, comments, publishTime }]`；
   - 按 `candidateId` 优先、其次按 `guanghe_content_id`、再次按 `short_title`（兼容去重标点）匹配 `mixcut_candidates`，调用 `repos.candidates.updatePublishState` 批量写入状态与原因：
     - `公域审核通过` → `audit_passed`
     - `公域审核不通过` → `audit_rejected`
     - `作品违规` → `violation`
     - `公域审核中` → `submitted`
   - 返回 `{ ok, total, matched, unmatchedTitles }`。
2. **ZIP 对照表补 1 列 `成片ID`**：在 `GET /api/guanghe/download-bundle` 的 `00_光合发布总对照表.csv` 增加 `成片ID` 列（`c.id`），离线导入发布包时也能直接绑定 `成片ID`。

## 3. 全自动上传、本地防丢日志与异常提醒闭环设计
1. **动态任意商品目录 + 自动解析 CSV**：
   - 严禁写死商品数量或名称；发布包内后续新增任意商品文件夹（如新增第 4、第 5 个商品），扫描器自动按子文件夹动态分批，并读取同级 `00_光合发布总对照表.csv` 关联 `成片ID` 与 `淘宝商品ID`。
2. **作品采集提速（插件登录态直读 + DOM 兜底）**：
   - 复用 Chrome 真实登录态，在作品管理页优先直读列表接口响应/组件状态（每页 < 1 秒），未命中时降级 DOM 悬停重试，并支持按批次时间增量截止。
3. **本地持久化日志与防丢回流机制（`bridge/data/`，不入 Git）**：
   - `logs/events-YYYY-MM-DD.jsonl`：全链路按天结构化日志（入队、上传、滑块、报错、采集、回传）；
   - `ledger/publish-ledger.jsonl`：只追加发布账本（`cleanTitle ↔ originalFileName ↔ candidateId`），防重启/清缓存丢失绑定；
   - `snapshots/works-*.json`：每次采集原始快照归档；
   - `outbox/pending/` → `sent/`：回传 `ManonGuangHe` 失败时暂存 `pending/`，支持自动重试与 `POST /sync/replay` 一键补传回流。
4. **两阶段自动触发 + 异常提醒（后续配置 Webhook 即可生效）**：
   - 发布完成自动跳转后 5 分钟首采，仍有 `公域审核中` 则每 10 分钟复采直至终态；每日定时刷新播放/点赞/收藏/评论。
   - 遇滑块验证 / 登录失效 / 上传失败 / 高驳回率时写本地告警日志，并在配置 `ALERT_WEBHOOK_URL` 后自动推飞书/企微群。

## 4. 分支开发与发布策略
- **`ManonGuangHe`**：先本地切分支 `feat/guanghe-works-sync` 完成 GH-005A 并本地联调验通，经确认后再推送到 GitHub 分支。
- **`guanghe`**：本地完成 GH-005B 并全量单测 + 联调通过，经确认后再提交/推送。

## 5. 迁移到另一台稳定运行机的完整清单（SOP）
### 需迁移的文件（仅 1 个干净目录）
- 打包复制整个 `d:\fxxk work\guanghe\` 目录（剔除 `data/` 测试视频，体积极小 < 200KB，**零 npm 外部依赖**）。

### 目标稳定机环境准备（约 5 分钟）
1. **安装运行环境**：
   - Node.js v20+（推荐 v22/v24 LTS）
   - Google Chrome（使用独立稳定的 Chrome Profile，专门登录淘宝光合账号，关闭自动休眠与锁屏断网）
2. **加载 Chrome 扩展**：
   - 打开 `chrome://extensions` → 开启「开发者模式」→ 「加载已解压的扩展程序」→ 选中 `guanghe/extension`；
   - 点击扩展图标 → 勾选 **「启用本地指令桥（免手点控制）」**；
   - 在 Chrome 中登录 `https://creator.guanghe.taobao.com` 并保持标签页常驻。
3. **配置环境变量（不入库、不硬编码）**：
   - `MANON_BASE_URL`：ManonGuangHe 线上/内网地址
   - `MANON_AGENT_TOKEN`：ManonGuangHe 的 `X-Agent-Token`
   - `ALERT_WEBHOOK_URL`：飞书/企微群异常提醒 Webhook（可选）
   - `GUANGHE_BRIDGE_PORT`：默认 `17891`
4. **开机自启与守护**：
   - 使用 Windows 任务计划程序（或 PM2 / NSSM）开机自动启动 `node bridge/server.mjs`；
   - 电源设置设为「永不休眠」，开启远程桌面（如 ToDesk / 向日葵 / RDP）以便收到滑块或登录过期告警时 10 秒内介入处理。
5. **迁移后冒烟验收**：
   - 访问 `http://127.0.0.1:17891/health` 确认 `connected: true`；
   - 推送 1~2 条测试成片验证：自动拉取 → 自动上传 → 自动回采 → ManonGuangHe 后台显示 `guanghe_content_id`、`audit_passed/audit_rejected` 与驳回原因；
   - 模拟触发一次告警，确认飞书/企微群收到提醒。
