# Todo Tree Next

> **v1.4.0 · 跨项目交接与提交复核**
> 通过 [MCP、CLI 和独立工作台](docs/AGENT_MARKS_CN.md)，不打开 VS Code 也能按授权记录、追溯、验证和交接虚拟代码标记。扩展保持兼容，只显示只读提示。


[English](README.md) · [架构设计](docs/REWRITE.md) · [性能实测](docs/BENCHMARK.md) · [MCP 与命令行](mcp/README.md)

## 先体验 Agent 工作台

准备 Node.js 22.17 或更高版本。在 [GitHub Actions](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml) 选择成功的 main 构建，下载并解压 `todo-tree-next-agent`。进入压缩包所在目录执行以下命令。

```sh
npm install -g ./real-elysia886-todo-tree-mcp-0.4.0.tgz
todo-tree-marks demo --lang zh
```

打开终端打印的私有链接，在示例项目里选一条待复核标记，查看来源和验证记录，再把它重新定位到另一行。旧验证留在历史里，新位置会要求重新检查。按 Ctrl+C 结束示例。在自己的项目目录运行 `todo-tree-marks serve`，把 MCP 客户端的 `todo-tree-mcp` 指向同一项目。默认 `manual` 模式下每次 Agent 写入都需授权。详见[接入 Claude Code 与其他客户端](docs/AGENT_MARKS_CN.md)。

**在另一份克隆中接手** 在两份项目里分别运行 `todo-tree-marks doctor`。打开[复核收件箱](docs/AGENT_MARKS_CN.md#跨克隆交接)，选择标记并编辑导出预览。在另一个项目预览并确认导入。跨文件移动由人确认。[可选的 CI 复核](docs/REVIEW_CI.md#提交审查)用独立的最小清单检查目标提交。

**从 1.3.1 升级** 原工作区可继续使用现有私有库。停止写入并备份后安装 Agent 0.4.0，核对实际版本和生效权限。[迁移与回滚方法](docs/AGENT_MARKS_CN.md#升级和迁移)。

**从 1.3.0 升级** 新版本将标记库绑定到具体工作目录及 Git 管理目录。确认原项目归属后，在创建新标记前运行 `todo-tree-marks import` 复制历史。旧库会保留，旧授权和自动写入策略不会带入。[查看迁移步骤和数据边界](docs/AGENT_MARKS_CN.md#升级和迁移)。

## 在 VS Code 中使用

按负责人和日期查找任务，提交前单独检查暂存内容。查询中的路径相对于文件所属的工作区根目录，正文按每条任务分别匹配。同一行可以记录不同负责人和优先级，已勾选项说明中的 TODO 不会被重复计成未完成任务。

![中文任务面板，展示示例仓库、范围选择、优先级、截止日期和 Git 趋势](resources/inbox-cn.png)

在 [GitHub Actions](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml) 打开最近一次成功的 `main` 构建。在 Artifacts 中下载并解压对应平台的安装包，或选择 `todo-tree-next-demo`，直接用浏览器打开 `demo.html` 体验中文示例。

1. 在 VS Code 1.120 或更高版本中运行「扩展 · 从 VSIX 安装」，选择与操作系统和 CPU 匹配的安装包。扩展自带本平台 Rust 扫描器，使用 Git 功能还需安装 Git。
2. 打开项目文件夹，把下面的任务写进测试文件。默认范围会合并磁盘扫描和已打开文档中的最新内容。

```ts
// TODO P1 给登录接口补充限流测试 @lin #auth
// FIXME P2 处理重复回调 @chen #payments due:2030-09-01
```

3. 在命令面板运行 **Todo Tree · 打开任务面板**，输入 `is:active owner:lin label:auth`。按 `/` 聚焦搜索，按方向键选择结果，回车打开源文件。可以收藏查询、同步到侧栏、复制全部匹配项为 Markdown 清单。
4. 在源文件的任务行按 `Ctrl+.`（macOS 为 `⌘.`），选择优先级。Markdown 清单支持勾选和重新打开。修改可撤销，文件由你决定何时保存。
5. 保存并暂存该文件，再把工作副本中的 P1 改成 P3。运行 **Todo Tree · 扫描暂存文件**，点击结果会打开只读的 P1 版本。运行 **审查暂存区新增任务** 可查看新增风险和完整差异报告。扩展不会替你提交。
6. 保存并重新暂存 P3，再次审查。默认规则下，第一条任务不再触发提醒。如果有其他逾期或高优先级任务，报告仍会列出它们。

默认开启 `todo-tree.tree.autoRefresh`。终端或编程助手改动工作区文件时，扩展会合并连续的文件事件后重新扫描。暂存快照不会随工作副本变化，重新暂存后可点击面板的刷新按钮。

只想快速跳转时，运行 **快速查找任务**。树形、平铺、仅标签、子标签分组和编辑器高亮仍可使用。

## 怎么选扫描范围

| 场景 | 读取的数据 |
| --- | --- |
| 工作区 | 依照 `todo-tree.tree.scanMode` 扫描工作区、打开的文档或当前文件。默认合并打开的文档 |
| 变更文件 | Git 状态中发生变化且仍存在的文件，包含未跟踪文件，读取磁盘内容 |
| 暂存文件 | Git 索引中新增或修改的文件全文，按对象 ID 定位，只读打开 |
| 审查暂存区新增任务 | `git diff --cached` 中的增删行。只对新增且未完成的任务执行规则 |
| 导出分支任务报告 | 指定基准分支与 HEAD 的共同祖先到 HEAD 的已提交差异。可选 Markdown 或 JSON |

## 查询速查

不同字段取交集，同一字段多次出现取并集。空格分隔的普通词都要匹配。前缀 `-` 表示排除，短语用引号包起来。默认查询忽略大小写，标签扫描默认区分大小写。

| 查询 | 用途 |
| --- | --- |
| `is:urgent is:overdue` | 未完成的 P0、P1 或逾期项 |
| `is:active owner:lin -path:vendor` | Lin 负责且不在 vendor 路径中的未完成项 |
| `is:unassigned label:api` | 缺少负责人且带有 #api 的任务 |
| `tag:FIXME tag:BUG file:auth text:"refresh token"` | 在文件名和正文中定位问题 |
| `priority:P2 due:upcoming` | 有未来截止日期的未完成 P2 |
| `status:open`、`status:done` | 对应 Markdown 的 `[ ]` 与 `[x]`。普通注释的状态为 `unknown` |

支持 `P0` 至 `P3`、`TODO!`（P0）、`TODO?`（P2）、`@负责人`、`#标签` 和 `due:YYYY-MM-DD`。按 UTC 日历日判断逾期，当天到期不算逾期。`is:active` 包括普通注释与未勾选项。`due:today`、`due:none`、`owner:none` 和具体日期也可直接使用。

## 提交审查和 CI

默认规则是 `is:urgent is:overdue`，允许数量为 0。删除旧任务不能抵消新增风险。可在设置里修改 `todo-tree.review.query` 和 `todo-tree.review.max`，空查询匹配所有未完成的新增任务。

```sh
npm ci --prefix mcp
npm run mcp:build
npm run --silent review -- --staged
npm run --silent review -- --base origin/main --query "is:urgent" --max 0 --format sarif > review.sarif
```

退出码 `0` 表示通过，`1` 表示超出阈值，`2` 表示参数、配置或 Git 操作失败。分支比较需要本地可解析的基准引用和共同历史。CLI 不依赖 VS Code 或 Rust，规则由命令行参数给出。要检查其他仓库可传 `--root`。详见 [MCP 与 CLI](mcp/README.md)。

## 从源码运行

建议 Node.js 22.17+、npm、Git 与稳定版 Rust（含 rustfmt、Clippy）。在仓库根目录执行。

```sh
npm ci
npm ci --prefix mcp
npm run verify
npm run preview
npm run package:vsix
```

安装 Chrome 或 Edge，设置 `VSCODE_EXECUTABLE` 指向桌面版 VS Code 可执行文件后，运行 `npm run test:all` 可同时复核工作台、安装包和 12 条 P1 场景。[查看 31 项验收对照](docs/RELIABILITY.md)。

- 在 VS Code 按 F5 启动扩展开发宿主。`npm run verify` 覆盖 Rust、TypeScript、ESLint、格式、QUnit、MCP 与打包前编译。
- 本地打开 `output/playwright/demo.html` 或 `demo-light.html` 体验示例数据。点击「审查暂存区」再选择「模拟重新暂存 P3」，可观察默认规则从需要审查变为通过。示例在本地解析内置补丁，不读取你的工作区。
- 将 `VSCODE_EXECUTABLE` 设为桌面版 VS Code 程序的绝对路径，运行 `npm run test:vsix` 可重新打包、验证内容并在单独的配置目录中对解包后的扩展执行集成测试。
- 默认扫描引擎 `auto` 优先使用 Rust。没有可用扫描器或使用多行正则时可回退到 ripgrep。强制选择 `rust` 时会显示错误。默认文件大小上限为 1 MiB。
- Git 历史与 Agent 上下文需要可信工作区。调用 MCP 后，客户端可以收到源码片段。详见 [Agent 接口](docs/AGENT_INTERFACE.md) 和 [兼容说明](docs/COMPATIBILITY.md)。

## 来源与许可

基于 Gruntfuggly 的 [Todo Tree](https://github.com/Gruntfuggly/todo-tree) 扩展继续开发。遵循 [MIT 许可](License.txt)。
