# Handoff 001: 光合平台批量发布 Chrome MV3 插件 MVP

- **对应 Backlog**：`GH-001`
- **目标**：在 `d:\fxxk work\guanghe` 实现一个开箱即用的 Chrome Manifest V3 扩展程序（加载 `extension/` 目录即可使用），支持选择本地素材根目录（每个子文件夹代表一个商品批次，如 3 个商品文件夹 × 30 条视频），在淘宝·光合平台「批量发布」页自动完成分批上传、填表、勾选「应用至全部」并点击「批量发布」，并在触发滑块验证时自动暂停提醒、待人工滑完后自动续跑。

## 1. 页面架构与真实 DOM 选择器（已从实抓 HTML 确认）

### 双层页面结构
1. **外层壳页**：`https://creator.guanghe.taobao.com/page/unify/creation-tool/batch-publish`
   - 初始未上传视频时的拖拽上传 `<input type="file">`：`.next-upload-inner input[type="file"][multiple]`（`accept` 含 `.mp4,.mov,.mkv,...`）
   - 内嵌编辑器 iframe：`iframe.publish-content--Cl3CtTGD`
2. **内层编辑器 iframe**：`https://huodong.taobao.com/wow/z/guang/gg_publish/gg-batch-video*`
   - 左侧批量添加视频 `<input type="file">`：`.batchVideoTop input[type="file"][multiple]`
   - 左侧视频列表项：`.batchListWrap .batchItemWrap`
     - 文件名：`.batchItemTitle`
     - 状态文字：`.batchItemStatus`（上传完成后包含 `已上传` 或 `已应用`）
     - 应用至全部按钮：`.batchOpeation .batchApply`
   - 标题输入框：`input[placeholder="加个标题让内容更吸引人"]`
   - 推荐标题标签：`[class*="title-input--titleTag"]`
   - 推荐内容标签：`.hashTag-recommend-item`
   - 关联商品推荐卡片（主页面直接可点击挂品）：`[class*="item-v2--productList"] [class*="item-v2--card"]`
   - 关联商品 `+` 触发按钮（备用弹窗入口）：`[class*="item-v2--items-trigger"]`
   - 已挂商品项（用于判断是否挂品成功）：`[class*="item-v2--list-item"][data-id]`
   - 创作者声明单选组：`[class*="publish-button--claim"] .next-radio-wrapper`（匹配文案如 `内容无需标注`）
   - 底部「批量发布」主按钮：`.batch-button-area button.next-btn-primary`
3. **「应用至全部」弹窗（在 iframe DOM 内）**：
   - 弹窗容器：`.next-overlay-wrapper.opened .next-dialog[role="dialog"]`
   - 7 个复选框 `input.next-checkbox-input` 的 `value` 映射：
     - **必须勾选（5 项）**：`shortTitle`（标题）、`title`（描述）、`topics`（话题）、`itemsShops`（商品/店铺）、`contentSource`（创作者声明）
     - **必须取消勾选（2 项）**：`onlineTime`（定时发布）、`coverUser`（封面）
   - 弹窗确认按钮：`button[data-autolog^="key=batch_apply_confirm"]`（兜底：弹窗 footer 内 `.next-btn-primary`）

## 2. 必须实现的功能范围（≤10 个核心源码文件）

按 `docs/project-structure.md` 创建以下文件（每个源码文件 ≤ 400 行）：
1. `package.json`：配置 `"type": "module"` 与 `"scripts": { "test": "node --test tests/*.test.mjs" }`（零外部 npm 依赖，确保 `npm test` / `node --test` 直接在本地运行）。
2. `extension/manifest.json`：
   - Manifest V3，权限：`storage`, `notifications`
   - `host_permissions`：`https://creator.guanghe.taobao.com/*`, `https://huodong.taobao.com/*`
   - `background`: `{ "service_worker": "background.js", "type": "module" }`
   - `content_scripts`：
     - 外层壳页 (`https://creator.guanghe.taobao.com/*`) 加载 `src/content/shell-panel.js` + `src/styles/panel.css`（`all_frames: false`）
     - 编辑器 iframe (`https://huodong.taobao.com/wow/z/guang/gg_publish/*`) 加载 `src/content/iframe-automation.js`（`all_frames: true`）
   - 注意：MV3 content script 如需模块化，可使用动态 `import(chrome.runtime.getURL(...))` 配合 `web_accessible_resources`，或在 content script 中通过 `web_accessible_resources` 加载 `src/shared/*.js` 与 `src/storage/*.js`，确保在真实 Chrome 中零语法/CORS 报错。
3. `extension/src/shared/constants.js`：选择器、消息类型、`APPLY_ALL_TARGET_STATES`（5 项 true / 2 项 false）、默认配置（单批上限 30、创作者声明默认 `内容无需标注`、步骤停顿 800~1500ms、批次间隔 5000ms）。
4. `extension/src/shared/batch-planner.js`：
   - `planBatches(entries, maxBatchSize = 30)`：将扫描出的 `{ folderName, fileName, relativePath, file }` 按 `folderName` 分组（过滤非视频扩展名，支持 `.mp4,.mov,.mkv,.avi,.wmv,.flv,.m4v,.webm`），同一文件夹超过 `maxBatchSize` 时自动拆分为多个子批次，自然排序。
5. `extension/src/shared/state-machine.js`：
   - 纯函数/类管理队列状态：`IDLE` → `UPLOADING` → `WAITING_UPLOAD` → `FILLING_FORM` → `APPLYING_ALL` → `PUBLISHING` → `PAUSED_CAPTCHA` → `BATCH_DONE` → `ALL_DONE` / `ERROR`。
   - 支持滑块触发时记录 `pausedFromState`，人工完成后从 `pausedFromState` 恢复。
6. `extension/src/storage/handle-store.js`：
   - 使用 IndexedDB 持久化 `FileSystemDirectoryHandle`（支持刷新页面后通过 `queryPermission`/`requestPermission` 恢复目录访问）以及当前队列进度（已完成批次 key 列表），使多商品批次跨刷新续跑无需重新选目录。
7. `extension/src/content/dom-helpers.js`：
   - `waitForSelector`、`sleep`（支持随机抖动）、`setReactInputValue`（原生 setter + `input`/`change` 事件）、`injectFilesToInput`（`DataTransfer` 注入 `File[]` 并派发 `change`）。
   - `detectCaptchaChallenge(doc)`：检测霸下/拼图滑块弹窗（检查可见元素中的 `baxia-dialog`、`#nc_1_n1z`、`.nc_wrapper`、含 `punish` 的可见 iframe，或弹窗文案包含 `请拖动下方滑块还原拼图` / `滑动左侧滑块完成上方拼图`）。
   - **合规硬红线**：严禁编写任何自动计算缺口、模拟鼠标拖动滑块、或绕过验证码的代码！只做「检测 → 暂停 → 通知人工 → 轮询消失后恢复」。
8. `extension/src/content/iframe-automation.js`：
   - 监听来自 background 转发的外层指令，在 `huodong.taobao.com` iframe 内执行：
     - 等待全部视频达到 `已上传` / `已应用`
     - 选中第 1 条视频，自动挂品（优先主页面推荐商品列表按文件夹名关键词匹配，未命中选第 1 个；若无推荐列表则点 `+` 弹窗选第 1 个推荐商品并点「确定」）
     - 自动选推荐标题第 1 个（无推荐则填文件夹名/视频名）
     - 自动点选第 1 个推荐内容标签（如有）
     - 勾选配置的「创作者声明」（默认 `内容无需标注`）
     - 点左侧第 1 条的「应用至全部」→ 按 `APPLY_ALL_TARGET_STATES` 精确勾选 5 项、取消 2 项 → 点确认
     - 若开启自动发布，点击「批量发布」
     - 全程每步前检测滑块；检测到滑块立即通知 background 弹出桌面通知并暂停，轮询等待滑块消失后再继续。
9. `extension/src/content/shell-panel.js` + `extension/src/styles/panel.css`：
   - 在光合平台批量发布页右侧/右下角渲染可折叠悬浮面板：
     - 「选择商品总文件夹」按钮（`window.showDirectoryPicker()`，兼容降级 `<input type="file" webkitdirectory>`）
     - 展示扫描到的商品批次列表（如 3 个商品 × 30 条）与进度状态
     - 配置项：单批数量上限（默认 30）、创作者声明选项、自动点击批量发布开关
     - 「开始运行 / 暂停 / 恢复 / 重置进度」控制按钮与实时日志区
     - 当触发滑块验证时，面板醒目高亮提示并播放提示音（Web Audio beep），滑块解除后自动续跑
     - 一批发布完成后，记录完成状态，自动刷新页面回到初始上传态并继续下一批（如刷新后目录句柄需要用户手势授权，面板显示一键「继续下一批」按钮）。
10. `extension/background.js`：
    - 负责同 tab 内 `shell-panel` 与 `iframe-automation` 的消息中转（`chrome.tabs.sendMessage`）以及触发 `chrome.notifications.create`（滑块提醒、全部完成提醒）。

## 3. 验收与自检命令
- 运行 `node --test tests/*.test.mjs`（全部通过）
- 对 `extension/` 下所有 `.js` 文件运行 `node --check` 语法校验（零错误）
- 校验 `extension/manifest.json` JSON 合法性
- 校验所有文件行数 ≤ 400 行，无硬编码绝对路径、无 Cookie/密钥、无滑块破解/绕过代码、无临时调试文件。
