# Handoff 005A：ManonGuangHe 本地分支批量回传接口与 CSV 成片 ID（GH-005A）

## 1. 目标与分支策略
- **目标仓库**：`d:\fxxk work\ManonGuangHe`
- **Git 策略**：从当前默认分支本地创建并切换至 `feat/guanghe-works-sync`；**仅在本地修改与测试，严禁在未经用户明确二次确认前执行 `git push`**。
- **核心目标**：为 `guanghe` Chrome 插件 + 本地指令桥提供幂等、批量、可重放的光合审核结果与互动数据回传接口，并在发布包 CSV 中输出 `成片ID` 实现 100% 精准绑定。

## 2. 改动范围（预计 ≤ 4 个文件）
1. **`server/src/app.ts`（或拆分独立路由模块 `server/src/routes/guanghe-sync.ts` 避免 `app.ts` 继续膨胀）**
   - 新增 **`POST /api/guanghe/works/sync`**：
     - **鉴权**：支持 `X-Agent-Token`（复用现有 `checkMacAgentAuth`）或 `Authorization: Bearer <JWT>`，二者通过其一即可。
     - **请求体**：
       ```json
       {
         "batchId": "optional-sync-batch-id",
         "syncedAt": "2026-12-29T10:30:00+08:00",
         "items": [
           {
             "candidateId": 274,
             "workId": "526353137521912",
             "title": "真实测评滚筒胶圈暗角！用滴露清洁剂跑一遍排出的水有多脏",
             "auditStatus": "公域审核不通过",
             "rejectReason": "您发布的内容与商品无关或关联性较弱，请您进行二次编辑优化",
             "views": 120,
             "likes": 8,
             "favorites": 3,
             "comments": 1,
             "publishTime": "2026-12-28 19:07:01"
           }
         ]
       }
       ```
     - **匹配优先级（幂等可重放）**：
       1. `item.candidateId`（直接命中 `mixcut_candidates.id`）；
       2. `item.workId`（命中已有 `guanghe_content_id`）；
       3. `item.title` 清洗去重末尾标点（`！`/`～`/`。`/`…`/`!!` 等）后匹配近期 `short_title`（优先匹配同一天/最近提交且 `publish_status` 为 `submitted`/`filled_waiting_slider`/`queued` 的记录）。
     - **状态映射**：
       - 含 `违规` → `violation`
       - 含 `不通过` / `未通过` / `驳回` → `audit_rejected`
       - 含 `通过` → `audit_passed`
       - 其他（如 `审核中`）→ `submitted`
     - **落库**：调用现成 `repos.candidates.updatePublishState(id, { publishStatus, guangheContentId, guangheStatusRaw, guangheRejectReason, views24h, likes24h })`（若需要保存 `favorites` / `comments`，可在 `schema.ts` 做兼容式 `ALTER TABLE` 补列或先记录于返回/日志，不破坏现有数据库）。
     - **响应体**：`{ ok: true, total, matched, updated, unmatched: [{ workId, title }] }`。
   - 修改 **`GET /api/guanghe/download-bundle`**：
     - `00_光合发布总对照表.csv` 表头增加 **`成片ID`** 列（放第 1 列或第 2 列：`成片ID,商品名称,序号,ZIP内路径,...`），每行写入 `String(c.id)`。
2. **`server/test/guanghe-works-sync.test.ts`（新增单测）**
   - 覆盖 `X-Agent-Token` 鉴权通过/拒绝、按 `candidateId` / `workId` / 去重标点 `title` 三级匹配、状态映射（通过/不通过/违规/审核中）、幂等重复回放不出错、`download-bundle` CSV 包含 `成片ID`。

## 3. 验收标准
- [ ] 本地新建分支 `feat/guanghe-works-sync`，不污染 `main`。
- [ ] `pnpm --filter server test`（或对应 vitest 命令）全量通过，TypeScript 类型检查通过。
- [ ] 本地启动 `ManonGuangHe` 服务端后，用 `guanghe` 采集到的真实 JSON 调通 `POST /api/guanghe/works/sync`，确认数据库与前端「光合发布中心」正确展示 `workId`、审核状态、驳回原因与播放点赞数。
- [ ] 验收通过后再由用户确认推送至 GitHub 分支。
