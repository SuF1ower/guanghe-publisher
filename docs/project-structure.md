# Project Structure

本项目为「淘宝·光合平台批量发布助手」Chrome Manifest V3 扩展程序，采用纯原生 JS（ES Modules / 无繁重构建依赖）+ Node 内置 `node:test` 单元测试，开箱即可在 Chrome「加载已解压的扩展程序」运行。

## 目录与单向分层

```text
guanghe/
├── docs/
│   ├── backlog.md                  # 唯一待办源
│   ├── project-status.md           # 当前能力与状态摘要
│   ├── MIGRATION.md               # 稳定机配置、启动与回流验收
│   ├── project-structure.md        # 本文件（架构与目录真源）
│   ├── handoffs/                   # 给执行 Agent 的分阶段任务书
│   └── reviews/                    # 独立复核记录
├── .env.example                    # 本地桥环境变量示例
├── scripts/start-bridge.ps1        # 从项目根目录加载 .env 并启动
├── bridge/                         # 本机免手点指令桥（仅监听 127.0.0.1，零外部依赖）
│   ├── csv-manifest.mjs           # CSV 解析与视频映射
│   ├── ledger-store.mjs           # 日志、发布账本、快照与补偿队列
│   ├── alert.mjs                  # 本地和可选 Webhook 告警
│   ├── sync-scheduler.mjs         # 发布后回采、每日刷新与补偿定时器
│   ├── data/                      # 本地持久化运行数据，禁止提交
│   ├── batch-scanner.mjs           # 按日期匹配子目录并复用 batch-planner 切分商品批次
│   └── server.mjs                  # 本机 HTTP 指令队列、视频流式投喂与状态/作品回报接口
├── extension/                      # Chrome MV3 扩展根目录（直接加载此目录）
│   ├── manifest.json               # MV3 清单（含 creator/huodong/127.0.0.1 最小权限）
│   ├── background.js               # Service Worker：跨 frame 路由、通知、作品回传、本地桥调度
│   ├── popup.html                  # 工具栏弹窗入口（含切页与本地指令桥开关）
│   ├── src/
│   │   ├── background/
│   │   │   └── bridge-client.js    # 轮询本地指令桥、自动打开页面与分发上传/采集指令
│   │   ├── popup/
│   │   │   └── popup.js            # 当前模块识别、同窗口切页、本地指令桥启停
│   │   ├── shared/                 # 公共工具与领域纯逻辑层（可被 Node 单测直接导入）
│   │   │   ├── constants.js        # 选择器常量、消息类型、双模式选品常量、默认配置
│   │   │   ├── batch-planner.js    # 目录扫描结果按商品文件夹分组与批次切分纯函数
│   │   │   ├── date-matcher.js     # 多格式日期文件夹匹配纯函数
│   │   │   ├── directory-entries.js# 根目录/子目录扫描与按日期目录过滤纯函数
│   │   │   ├── works-parser.js     # 作品信息、互动数、驳回原因、去重与 JSON 负载
│   │   │   └── state-machine.js    # 队列状态机与滑块验证暂停/恢复纯逻辑
│   │   ├── storage/                # 存储层
│   │   │   └── handle-store.js     # IndexedDB 持久化 FileSystemDirectoryHandle 与任务进度
│   │   ├── content/                # 内容脚本层（按页面角色拆分为外层与 iframe）
│   │   │   ├── bridge-runner.js    # 远程批次文件拉取与编辑器注入连接公共逻辑
│   │   │   ├── workspace-panel.js  # 作品管理页悬浮面板、验证提醒、导出与本地回传配置
│   │   │   ├── workspace-observer.js # MAIN 只读捕获列表响应并提供按作品查询的缓存
│   │   │   ├── workspace-collector.js # 缓存读取、悬停兜底、增量分页与验证守卫
│   │   │   ├── dom-helpers.js      # 通用 DOM 等待、React 受控输入、安全点击、滑块检测
│   │   │   ├── iframe-automation.js# huodong iframe 表单填写、双模式选品、防抖上传检测
│   │   │   └── shell-panel.js      # creator 外层悬浮控制面板、日期筛选与远程批次接管
│   │   └── styles/
│   │       └── panel.css           # 悬浮面板样式
├── tests/                          # Node 内置测试（node --test）
│   ├── batch-planner.test.mjs      # 批次分组与切分单测
│   ├── bridge-server.test.mjs      # 本地指令桥日期扫描、指令轮询、流式读文件与回报单测
│   ├── csv-manifest.test.mjs      # 动态多商品与新旧 CSV
│   ├── ledger-sync.test.mjs       # 落盘、定时回采与断网重放
│   ├── workspace-fast.test.mjs    # 页面缓存、悬停降级、增量与跳转
│   ├── date-matcher.test.mjs       # 多格式日期匹配与目录过滤单测
│   ├── directory-entries.test.mjs  # 单目录/多子目录扫描单测
│   ├── iframe-automation.test.mjs  # iframe 挂品与流程回归单测
│   ├── works-parser.test.mjs       # 作品解析、去重、回传负载单测
│   └── state-machine.test.mjs      # 状态机与滑块暂停/恢复单测
└── package.json                    # 测试与静态检查脚本
```

## 单向依赖规则
- `popup/` 与 `content/` → `storage/` / `shared/`（禁止 `shared/` 或 `storage/` 反向依赖 `content/` 或浏览器 DOM 全局对象）
- `background.js` 负责消息转发、通知和校验本地配置后执行手动 POST，不写 DOM 逻辑
- bridge/server → 扫描器、账本与排程。扫描器复用 CSV 解析器和 shared，账本调用告警模块。
- 单文件行数上限为 400 行。
