# Handoff 003：工具栏 Popup + 作品管理数据采集验证与回传骨架（GH-003）

## 1. 背景与目标
1. **工具栏无交互问题**：当前 `extension/manifest.json` 未声明 `action.default_popup`，用户点击浏览器扩展图标无任何界面反馈；现有悬浮面板仅在访问批量发布页时挂载到网页 DOM。
2. **作品管理数据获取（Phase 1 先验证采集）**：用户希望复用浏览器登录态，从淘宝·光合平台「作品管理」页（`https://creator.guanghe.taobao.com/page/workspace/tb`）自动采集全部视频作品信息，先验证能够完整准确获取，再按用户后续提供的目标平台接口契约接入回传（Phase 2）。

## 2. 已确认的页面 DOM 事实（来源：用户导出的作品管理页 HTML）
- **目标 URL**：`https://creator.guanghe.taobao.com/page/workspace/tb`（主页面直接渲染，无跨域 iframe）。
- **表格行**：`._workTable .next-table-body tbody tr.next-table-row`
- **第 1 列（`td[data-next-table-col="0"]`）**：
  - 标题：`[class*="ContentTitle_title__"]`
  - ID 与发布时间：`.gg-multi-worksInfo`（示例：`ID:4483031906383984 | 2026-12-28 15:26:25`）
  - 封面图与时长：`.gg-multi-cPicContent img`（`src`）、`.gg-multi-maskmidArrow`（文本如 `00:19`）
  - 4 项互动数：`.gg-multi-quantityClass > span`，每项含 `<use xlink:href="#icon...">` 与 `.messageNumber`：
    - `#iconattention` → `views`（浏览/播放）
    - `#iconlike` → `likes`（点赞）
    - `#iconfavor` → `favorites`（收藏）
    - `#iconmessage` → `comments`（评论）
- **第 2 列（`td[data-next-table-col="1"]`）**：
  - 审核状态：`.examine span`（如 `公域审核通过`、`公域审核不通过`）
  - 驳回原因触发器：存在 `.next-icon-question` 的 `<a>` 节点；触发 `mouseenter`/`mouseover` 后在页面弹层（`.next-balloon` / `[role="tooltip"]`）中展示具体驳回原因（需剔除尾部「点此查看详细规则」等链接文案或单独保留）。
- **分页与总数**：
  - 总数文本：`.next-pagination-total`（如 `共3条内容`）或 `.SearchInput_num__mYMYV`（如 `共3个作品`）
  - 当前页：`.next-pagination-item.next-current`
  - 下一页按钮：`.next-pagination-item.next-next`（最后一页带 `disabled` 属性）

## 3. 范围与分阶段边界
### 本次实施（Phase 1：工具栏 Popup + 采集验证 + 可选回传骨架）
1. **工具栏 Popup（`extension/popup.html` + `extension/src/popup/popup.js`）**
   - `manifest.json` 增加 `"action": { "default_title": "光合平台助手", "default_popup": "popup.html" }`，补充 `"tabs"` 权限（仅用于读取当前标签页 URL 与快捷跳转）。
   - 弹窗显示：当前标签页所处模块（批量发布页 / 作品管理页 / 非光合页面）、操作指引、以及两个一键打开/切页按钮（「打开批量发布页」、「打开作品管理页」）。
2. **纯函数解析模块（`extension/src/shared/works-parser.js`）**
   - 严禁依赖浏览器 DOM 全局对象，供 Node 单测直接导入：
     - `parseWorksInfo(text)` → `{ workId, publishTime }`
     - `parseMetrics(entries)` → `{ views, likes, favorites, comments }`（兼容 `1.2万` 等中文单位或纯数字字符串）
     - `cleanRejectReason(text)` → 清理空白与「点此查看详细规则」尾部文案
     - `mergeWorks(existing, incoming)` → 按 `workId` 去重合并
     - `buildSyncPayload(items, meta)` → 输出标准 JSON 负载
3. **作品管理页采集面板（`extension/src/content/workspace-panel.js`）**
   - 仅在 `location.pathname` 匹配 `/^\/page\/workspace\/tb\/?$/` 时挂载（离开页面自动卸载，不与批量发布面板冲突）。
   - 核心能力：
     - **「采集当前页」**与**「采集全部页」**按钮（支持停止/取消）。
     - 自动翻页：点击 `.next-pagination-item.next-next` 后等待表格首行 ID 或页码变化再继续，避免重复抓同一页。
     - 驳回原因抓取：仅对存在 `.next-icon-question` 的行依次触发 hover（`mouseenter`/`mouseover`），等待弹层渲染后读取文本，再触发 `mouseleave` 关闭弹层，避免串行干扰；超时降级为空字符串并记录日志，不中断整页采集。
     - 滑块/登录态守卫：复用 `detectCaptchaChallenge`；检测到验证弹窗时暂停采集 + 提示音 + 通知，人工完成后继续。
     - **验证输出**：面板展示汇总（总条数、通过/不通过/审核中计数、前若干条预览）、**「复制 JSON」**、**「导出 JSON」**。
4. **预留回传能力（`extension/background.js`）**
   - 在 `background.js` 增加通用 `WORK_SYNC_POST` 消息处理：接收 `{ url, headers, payload }`，在 Service Worker 内发起 `fetch POST`（避开页面 CORS），返回 `{ ok, status, bodyPreview, error }`。
   - **安全要求**：目标平台 URL 与鉴权 Header 仅由用户在面板配置并存于 `chrome.storage.local`，严禁硬编码密钥、Cookie 或测试域名；若未配置 URL，回传按钮禁用并提示先填写目标地址。
   - 注：`manifest.json` 暂不加 `<all_urls>` 宽泛权限；Phase 2 拿到用户目标平台域名后再按最小权限精确配置 `host_permissions` 或 `optional_host_permissions`。

### 暂不实施（Phase 2：待用户提供平台接口契约）
- 对接具体平台的字段映射、鉴权协议、增量/幂等回传策略与定时自动同步周期。

## 4. 架构与工程约束
- 保持单向分层：`content/` 与 `popup/` → `storage/` / `shared/`；`shared/` 保持纯逻辑。
- 单文件行数 ≤ 400 行；同步更新 `docs/project-structure.md`。
- **合规红线**：严禁任何滑块破解、轨迹模拟或反风控绕过代码。
- **测试要求**：新增 `tests/works-parser.test.mjs` 覆盖 `parseWorksInfo`、`parseMetrics`、`cleanRejectReason`、`mergeWorks`、`buildSyncPayload`；执行 `node --test tests/*.test.mjs` 与全量 `node --check` 及 `manifest.json` 校验，全部通过。

## 5. 验收清单
- [ ] 点击 Chrome 工具栏插件图标能正常弹出 Popup，显示当前页面状态并可一键跳转到「批量发布页」或「作品管理页」。
- [ ] 打开「作品管理」页后自动显示采集悬浮面板，点击「采集全部页」能抓取全部作品的标题、ID、发布时间、4 项互动数、审核状态、hover 驳回原因，并支持复制/导出 JSON 核验。
- [ ] 打开「批量发布」页时原有 GH-001 悬浮面板功能不受影响。
- [ ] 全部单测与语法校验通过，仓库无遗留临时文件与硬编码密钥。
