# Project Status

- **当前阶段**：
  - **GH-005A（`ManonGuangHe` 本地分支 `feat/guanghe-works-sync`）**：已完成 `POST /api/guanghe/works/sync` 批量幂等回传接口与下载包 CSV 首列 `成片ID` 改造并通过独立复核（`tsc --noEmit` 0 错误、6/6 专项测试通过，见 [005a-manon-sync-api.md](reviews/005a-manon-sync-api.md)），尚未 commit/push，待确认后推送 GitHub 分支。
  - **GH-005B（`guanghe` 生产闭环与迁移包）**：已完成动态多商品目录 + 真实 CSV 解析、插件登录态快速采集（MAIN 观察器缓存 + 悬停兜底 + 增量截止）、本地持久化事件日志/发布账本/快照/Outbox 失败补偿回流、发布跳转自动排程回采与跨机迁移启动包，31/31 单测与 36/36 语法校验全部通过（见 [005b-bridge-ledger-fast-sync.md](reviews/005b-bridge-ledger-fast-sync.md)），待真实联调验收。
- **已就绪能力**（`extension/` 直接加载/刷新，`npm run bridge -- --root "<目录>"` 可选启用免手点控制）：
  - **工具栏 Popup**：识别当前页、一键打开/切到「批量发布页」或「作品管理页」、一键启停「本地指令桥」。
  - **本地指令桥（`http://127.0.0.1:17891`）**：仅绑定本机回环地址，外部/AI 通过 `POST /commands` 下发 `OPEN_PAGE` / `START_BATCH`（自动按日期匹配目录并流式投喂视频）/ `COLLECT_WORKS` / `STOP`，实时查询 `GET /status` 与 `GET /works/latest`。
  - **批量发布（`/page/unify/creation-tool/batch-publish`）**：支持手动选目录（含日期筛选）或远程指令流式注入、双模式选品（默认等待「推荐商品」异步加载后勾选第 1 个）、5 秒上传失败防抖、「应用至全部」五选二清、滑块合规暂停续跑。
  - **作品管理采集（`/page/workspace/tb`）**：支持手动或远程自动翻页采集全部作品与 hover 驳回原因，支持 JSON 预览/复制/导出与本地 HTTPS 回传骨架。
- **验证状态**：Node 单元测试 19/19 通过（含本地指令桥 HTTP 实测），25 个 `.js`/`.mjs` 语法校验通过，`manifest.json` 校验通过，所有文件 ≤ 381 行；待 Chrome 实机验收。
