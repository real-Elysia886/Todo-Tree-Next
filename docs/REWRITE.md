# Todo Tree Next 的重构设计

项目沿用原版 Todo Tree 的树视图和设置，在已有 TypeScript 扩展、Rust 扫描器和 MCP 服务的基础上重构。核心问题有三个。当前看到的是哪个版本的文件？不同入口判断紧急和逾期的条件是否一致？能否用测试和数据证明改动有效？

## 数据流

```mermaid
flowchart TD
    A["Rust daemon / ripgrep"] --> I["工作区文件索引"]
    B["已打开文档"] --> I
    C["Git status"] --> D["变更文件扫描"]
    E["Git index / cat-file"] --> F["暂存文件只读快照"]
    I --> S["ScanSession 发布最近一次有效扫描"]
    D --> S
    F --> S
    S --> T["侧栏 / 快速查找"]
    S --> W["Inbox 排序与分页"]
    W --> V["Webview"]
    G["Git diff"] --> R["core/review.ts"]
    R --> P["core/policy.ts"]
    P --> U["VS Code / CLI / MCP"]
    Q["core/tasks.ts 查询与状态"] --> T
    Q --> W
    Q --> P
    Q --> M["MCP filter_todos"]
    H["Rust CLI"] --> M
    H --> N["Agent context v1"]
```

## 关键设计选择

### 索引属于一次扫描

[ScanSession 和 ResultIndex](../src/searchResults.ts) 将扫描生命周期与树控件分离。每次全量扫描创建独立索引，只有当前代次可以发布。失败、停止或延迟返回的请求不应清空上次成功的结果。索引按 URI 与行列定位，按文件替换，已发布的文件不重复加入树。对多个文件的编辑分别计时。切换扫描范围时取消旧定时器。

工作区模式在发布前从 VS Code 读取当前打开的文档，用最新编辑器文本覆盖磁盘结果。只读的报告和 Agent 预览使用独立 URI，防止同一份任务被再次计入。磁盘事件合并后重新扫描，避免单独打开被忽略的文件。变更文件模式读取 Git 发现的工作副本，暂存模式读取对象快照。两个 Git 模式不会混入未保存编辑。三种树视图各自有[分组增量更新测试](../test/treeIndex.test.js)。

### 将扫描成本分配到真实请求

[守护进程](../scanner/src/daemon.rs) 初始化时只准备匹配器与目录规则。首次单文件请求直接读取目标文件。刷新工作区时复用未变化文件的解析结果，由 Rayon 并行处理需更新的文件。缓存只存在于进程内，目录遍历仍然随文件数增长。

[DaemonConnector](../src/daemonConnector.ts) 以扫描器路径、根目录和规范化配置隔离会话，通过请求编号关联响应。显式停止与异常退出分别处理。自动模式允许不兼容的多行正则走 ripgrep。文件大小上限、路径筛选、Git 忽略规则和符号链接处理见 [兼容说明](COMPATIBILITY.md)。

Rust 和 ripgrep 返回的定位信息转换为 VS Code 使用的 UTF-16 坐标。协议中行列从 1 开始，只有进入编辑器 API 时才转换为从 0 开始。单测覆盖 CRLF、中文与 emoji。

### 只读快照与差异审查

[gitIndex.ts](../src/gitIndex.ts) 通过 `git diff --cached --raw -z` 收集文件路径与对象 ID。先用 `cat-file --batch-check` 获取类型和大小，再分批读取 blob，跳过二进制、超限和非 UTF-8 内容。`todo-tree-index` 文档由当前索引中的对象标识解析，点击时即使工作副本已经删除，仍能定位到对应内容。

[review.ts](../core/review.ts) 按块读取 Git 进程的标准输出，将不完整的行留到下一块，保留匹配项而无需在内存中保存完整补丁。只在 Git 成功结束后返回结果。单行长度和命中数量仍会影响内存用量。

[diff.ts](../core/diff.ts) 解析统一差异，分别维护原文件和新文件行号，处理删除、重命名、引号路径和非 ASCII 文件名。分支比较使用共同祖先到 HEAD 的提交内容。暂存审查直接读取索引相对 HEAD 的补丁，也支持首次提交前的仓库。

[policy.ts](../core/policy.ts) 只对新增且未完成的任务应用查询和上限。报告保留删除项供人核查。行级规则支持常见注释和列表格式，无法理解所有语言的字符串、跨行结构或任务迁移。修改同一条注释可能显示为删除与新增各一次。

### 面板与编辑器

[Inbox](../src/inbox.ts) 从扫描结果构造快照，维护统计、排序和每页 40 条数据。全文匹配与排序发生在扩展宿主，Webview 只接收当前页和摘要，复制清单时使用全部匹配项。面板使用独立脚本和样式、带 nonce 的内容安全策略与纯文本 DOM。打开任务时校验当前版本号和行索引，Webview 不能指定任意文件路径。最多保存 10 条工作区查询。

[taskEdits.ts](../src/taskEdits.ts) 产生尽量小的文本替换。[taskActions.ts](../src/taskActions.ts) 将其包装为 VS Code 重构操作。遇到多行正则、多个命中或语义不明确的优先级时不提供可能误改的操作。

趋势按第一个工作区文件夹最近 10 次相关提交中命中标签的行数估算。它不应用当前查询或完整扫描器语法。最近的历史数据由串行 Git 请求获得，关闭面板会取消未完成的历史查询。

### Agent 与 CI

[core](../core) 复用扫描协议、查询编译、标签转义、差异解析和审查规则。扩展通过 Webpack 生成 CommonJS 包，MCP 编译为 ESM。MCP 的 `limit` 与 `offset` 减少响应体积，扫描器仍会生成完整结果。Agent 输出包含代码片段，连接外部客户端前请确认项目的数据共享要求。

[history.rs](../scanner/src/history.rs) 使用单次 Git 历史遍历估算文件创建时间，处理重命名和含空格或换行的路径。没有 Git 信息时允许省略年龄。排序使用可解释的确定性规则，详见 [接口文档](AGENT_INTERFACE.md)。

离线演示使用虚构的项目数据。任务筛选、排序、导出、差异解析和审查判定复用扩展的实现。点击重新暂存只切换示例中的补丁，不执行 Git 操作。

## 质量保障

| 层级 | 可复现的检查 |
| --- | --- |
| Rust | `npm run scanner:test` 检查格式、Clippy、匹配、缓存、文件边界与历史解析 |
| TypeScript | `npm run typecheck`、`npm run lint:check`、`npm run format:check` |
| 扩展与共享模块 | `npm run test:coverage` 执行 QUnit，包含临时 Git 仓库与真实守护进程 |
| MCP / CLI | `npm run mcp:test` 启动编译后的 stdio 服务、SDK 客户端和 CLI，验证资源通知、契约和退出码 |
| 实际产物 | `npm run test:vsix` 构建平台包、解包并在独立 VS Code 用户配置中运行真实命令 |
| 性能 | [可复现对照实验](BENCHMARK.md) 分开测量单文件、工作区初次和重复请求、Agent 上下文 |

[CI 配置](../.github/workflows/ci.yml) 在 Windows、Linux 与 macOS 构建并检查各自的原生包。桌面宿主回归是单独的本地命令，需要 `VSCODE_EXECUTABLE`。
