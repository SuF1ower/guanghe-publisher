# Handoff 005B：guanghe 动态多商品、快速采集、本地日志/回流账本与迁移包（GH-005B）

## 1. 目标与范围
基于现有 `d:\fxxk work\guanghe`（零外部 npm 依赖、Chrome MV3 + 本地指令桥），完成生产级稳定运行闭环与跨机迁移准备：
1. **动态任意商品文件夹 + CSV 解析**：不写死商品数量或名称，新增商品只需在发布包内新增一个文件夹；自动解析同级 `00_光合发布总对照表.csv` 提取 `成片ID`、`淘宝商品ID`、`短标题`、`创作者声明`。
2. **作品采集提速（插件登录态直读 + 悬停兜底）**：
   - 在 `workspace/tb` 新增轻量 `MAIN`-world 只读观察器，捕获页面加载/翻页时的作品列表接口响应 JSON（或 React 列表状态），直接读取 `workId`、标题、审核状态、驳回原因、播放/点赞/收藏/评论；
   - 若直读命中驳回原因则跳过慢速 DOM 悬停，每页 < 1 秒；未命中时自动降级 DOM 悬停（带 1 次重试，缩短关闭等待）。
   - 支持增量停止条件（如按 `sinceTime` 只翻到目标批次时间即可停止）。
3. **本地持久化日志 + 发布账本 + 失败补偿回流（防止丢数据）**：
   - 统一落盘目录 `bridge/data/`（写入 `.gitignore`，迁移可备份，严禁提交到 Git）：
     - `bridge/data/logs/events-YYYY-MM-DD.jsonl`：结构化事件日志（入队、上传、滑块、错误、采集、回传结果）；
     - `bridge/data/ledger/publish-ledger.jsonl`：只追加发布映射账本 `{ batchDate, candidateId, taobaoItemId, folderName, originalFileName, cleanTitle, uploadedAt }`，重启/清浏览器缓存不丢映射；
     - `bridge/data/snapshots/works-YYYYMMDD-HHmmss.json`：每次全量/增量采集原始快照；
     - `bridge/data/outbox/pending/*.json` & `sent/*.json`：待回传补偿队列——回传 `ManonGuangHe` 失败时保留在 `pending/`，支持启动自动重试与手动一键重放（`POST /sync/replay`）。
4. **发布后自动定时回采 + 每日互动数据刷新 + 异常告警钩子**：
   - 本批发布完成（检测到跳转到 `workspace/tb` 视为 `BATCH_DONE`，不再误报「已离开批量发布页」）后，自动排程：5 分钟后首采 → 若仍有 `公域审核中` 则每 10 分钟复采（最多 6 次）；
   - 支持每日定时刷新互动数据（播放/点赞/收藏/评论）并自动回传 `ManonGuangHe`；
   - 预留统一 `alert.mjs` 模块（读 `ALERT_WEBHOOK_URL` 环境变量，未配置时仅写本地日志，后续填入飞书/企微 Webhook 即可生效）。
5. **稳定机跨机迁移启动包**：
   - 新增 `.env.example`、`scripts/start-bridge.ps1`、`docs/MIGRATION.md`（或复用 `docs/migration-and-integration-plan.md`），做到拷贝目录 + 填 3 个环境变量 + 加载 `extension/` 5 分钟内上线。

## 2. 架构与工程红线
- 保持零外部 npm 依赖，纯 Node ES Modules + Chrome MV3。
- 单向分层：`bridge/` 模块拆分为 `batch-scanner.mjs`、`csv-manifest.mjs`、`ledger-store.mjs`、`sync-scheduler.mjs`、`server.mjs`，每个文件严格 ≤ 400 行。
- 合规红线：严禁任何滑块破解/自动拖动代码；严禁硬编码密钥/Token/Cookie/本机绝对路径。
- `bridge/data/` 与 `.env` 必须写入 `.gitignore`。

## 3. 验收标准
- [ ] 动态新增第 4 个商品文件夹后无需改代码即可自动识别分批并读取 CSV `成片ID`。
- [ ] 本地日志 `events-*.jsonl`、发布账本 `publish-ledger.jsonl`、采集快照与 `outbox/pending` 失败重试 + `POST /sync/replay` 均通过 Node 自动化单测。
- [ ] 全量 `node --test` 与全仓 `node --check` 通过；本地联调 `ManonGuangHe`（GH-005A）端到端打通「发布包上传 → 审核回采 → 回传落库 → 断网补偿回流」。
