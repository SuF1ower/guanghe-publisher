# Project Backlog

> 唯一待办源。完成后按 `backlog-driven-dev` 规则迁移至 `docs/backlog-archive.md`。

## 建议先做
1. **GH-005A & GH-005B 本地联调与推送分支**：本地代码与单测均已通过独立复核（见 [005a-manon-sync-api.md](reviews/005a-manon-sync-api.md)、[005b-bridge-ledger-fast-sync.md](reviews/005b-bridge-ledger-fast-sync.md)）；待用户本地联调确认（或直接确认）后，将 `ManonGuangHe` 的 `feat/guanghe-works-sync` 分支推送至 GitHub。

## 活跃待办

| ID | 优先级/状态 | 工作项 | 剩余动作或验收标准 |
|---|---|---|---|
| GH-005A | P0 / 待联调与推送分支 | ManonGuangHe 本地分支批量回传接口与 CSV `成片ID` | 已在 `feat/guanghe-works-sync` 完成并通过独立复核（`tsc` 0 错 + 6/6 专项单测，见 [005a-manon-sync-api.md](reviews/005a-manon-sync-api.md)）；待用户确认后 commit 并推送 GitHub 分支 |
| GH-005B | P0 / 待实机验收 | guanghe 插件快速采集、动态多商品、本地日志/回流账本与迁移包 | 已完成并通过独立复核（31/31 单测 + 36/36 语法校验，见 [005b-bridge-ledger-fast-sync.md](reviews/005b-bridge-ledger-fast-sync.md)）；待真实 Chrome 联调快速采集与 `ManonGuangHe` 落库及稳定机迁移验收 |
| GH-004 | P0 / 待归档 | 插件全自动闭环（上传防抖 + 双模式选品 + 标点去重保留各自标题 + 本地指令桥） | 已在 Chrome 实测跑通 30 条「洗衣机清洁剂」免手点上传 + 60 条自动翻页采集 + 30/30（100%）精准反查原文件；待 GH-005B 补齐快速采集与本地账本后一并归档 |
| GH-003 | P0 / Phase 1 已验通 | 作品管理数据采集验证、工具栏 Popup 与平台回传 | Phase 1 已实机验通；Phase 2 正式回传已拆分为 GH-005A / GH-005B |
| GH-001 | P0 / 待验收 | 光合平台批量发布 Chrome MV3 插件 MVP | 基础发布链路与 GH-004 合并实机验收（复核见 [001-guanghe-batch-uploader-mvp.md](reviews/001-guanghe-batch-uploader-mvp.md)） |
| GH-002 | P1 / 待商议 | 按商品文件夹名精准匹配商品/自定义文案 | 已有「按文件夹名匹配」选品模式，待实机验收后按正式业务需求补充外部文案 CSV/JSON 导入 |
