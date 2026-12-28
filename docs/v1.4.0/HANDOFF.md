# Todo-Tree-Next v1.4.0 新 Agent 会话交接

**独立接续所有模块，禁止使用子代理。** 本次已在隔离克隆演练双客户端交接、跨文件重绑、证据过期和严格检查。每次交付前核对下面的完整回归和[实际验收记录](RESULTS.md)。第一轮要让 Claude Code 发现的问题，经人确认后，能由另一个 MCP 客户端在独立克隆里接手。即使新会话看不到之前的聊天，也要能说清来源、位置、原因、下一步检查和仍需确认的事项。

## 1. 选择任务并接手

- [第一轮指令](NEXT-GOAL.txt) 适合下一次开发会话，完成 R01–R04 后交接。默认不推送。
- [整版指令](FULL-GOAL.txt) 涵盖 [开发计划书](PLAN.md) 的 R01–R13，包含四轮验收及通过后的 GitHub 推送。仅在要连续交付整版时使用。
- [单会话约定](PARALLEL.md) 适用于所有轮次。旧 DUO-GOAL.txt 已与整版指令同步。
- 在仓库根目录打开新会话，将所选文本文件中的一整行粘贴到支持 `/goal` 的会话输入框。没有该命令的客户端可以去掉前缀，直接发送任务正文。选择第一轮或整版指令即可。

在当前工作区可直接开始。若在另一份克隆接手，先将交接 ZIP 解压到仓库根目录，保留 `docs/v1.4.0/` 层级。阅读根目录的本地 `agent.md`（如有）、本文和计划书。核对实际状态，保留用户改动。以下是只读的接手检查。

```powershell
git status --short --branch
git rev-parse HEAD
git remote get-url origin
git log -5 --oneline
git diff --stat f9f894a HEAD
git diff --stat
git diff --cached --stat
```

开发起点为 `main` 上的 [f9f894a](https://github.com/real-Elysia886/Todo-Tree-Next/commit/f9f894a)。本版扩展 1.4.0 和 Agent 0.4.0 的实际提交请按上方命令核对。先看变更和验收记录，按缺口继续，不要重置到基线。

**本地约定**　所有项目测试仅通过 Claude Code 执行。可让 Claude Code 运行现有测试工具和 MCP 客户端测试程序。通用 MCP 客户端在交接测试中充当协议对端。不要改用其他 Agent 运行测试。若 Claude Code 不可用，继续可独立完成的工作并标明未验证项。本地 `agent.md` 不随 Git 克隆或本交接包分发，不提交该文件。

## 2. 基线与接续入口

仓库为 [real-Elysia886/Todo-Tree-Next](https://github.com/real-Elysia886/Todo-Tree-Next)。扩展 1.3.1 与 Agent 包 0.3.1 分别版本化。[基线 CI](https://github.com/real-Elysia886/Todo-Tree-Next/actions/runs/52163019434) 三个平台成功。该结果仅适用于旧提交。

| 开发区域 | 相对仓库根目录的入口 | 接手要点 |
| --- | --- | --- |
| 命令与分发 | `mcp/package.json`、`mcp/src/markCli.ts`、`scripts/package-agent.cjs` | 已有 `todo-tree-marks`、`todo-tree-mcp`、`todo-tree-check`。初始化预览和自检使用 `todo-tree-marks init` 与 `todo-tree-marks doctor` |
| 会话与能力 | `mcp/src/index.ts`、`mcp/src/marks/claude.ts`、`mcp/src/marks/protocol.ts`、`mcp/src/marks/model.ts` | 现有启动器、`get_mark_policy`、`list_marks`、`get_mark_context` 可复用。编译入口是 `mcp/dist/mcp/src/index.js` |
| 权限与记录 | `mcp/src/marks/service.ts`、`mcp/src/marks/store.ts` | `Marks.request` 处理写入许可。`Store.write` 是同步事务，人工确认应放在事务外，提交时重新核对 |
| 位置与隔离 | `core/markLocation.ts`、`core/markReader.ts` | 复用相对路径、安全文件读取、UTF-16 行列、指纹和工作区身份。新克隆保有独立权限 |
| 工作台 | `mcp/src/marks/http.ts`、`mcp/workbench/` | 已有审批、详情、历史、定位和交接文本。按 ID 与版本处理，不能依赖当前页的行号 |
| 审查与兼容 | `mcp/src/check.ts`、`core/policy.ts`、`.github/workflows/ci.yml` | 旧检查针对 Git 差异中的 TODO。Agent 风险清单见 `mcp/src/marks/manifest.ts` 与 `.github/workflows/review.yml` |

先读 `docs/AGENT_MARKS_CN.md`、`mcp/SKILL.md`、`docs/RELIABILITY.md`、`docs/COMPATIBILITY.md`。旧版的 `todo-tree-marks handoff ID` 输出单条文本。`todo-tree-marks import` 调用 `Store.importHistory`，用于向空库复制旧私有历史，可能含私有快照。**两者都不能直接用来交换多条公开标记。** 不要在真实项目上试导入。

## 3. 第一轮实现顺序

1. **R01 自检与初始化预览。** 给现有 CLI 增加入口，展示版本、根目录、身份来源、会话稳定性、权限和可选扫描器。先写覆盖无库、缺少扫描器的用例。现有 `new Marks()` 会创建 `Store`，构造时可能建库和清理过期请求。只读预览应在进入这条路径之前分流，避免静默写配置或创建数据库。
2. **R02 MCP 能力发现。** 保留旧响应字段，按实际可用能力报告支持范围。区分启动器传入的身份、客户端自报名称和本进程生成的会话。测试旧客户端、无稳定 ID、未安装扫描器及交互批准不可用的情况。
3. **R03 定义交接包。** 建立版本化 JSON Schema、合法与非法样例、序列化和解析测试。按白名单构造数据，使用包内来源别名。现有 `publicActor().sessionRef` 跨项目可能一致，不直接作为包内别名。公开预览必须与最终导出内容相符，允许用户删减自由文本。记录中的文字均作为数据展示。
4. **R04 导出、导入和撤销。** 支持选多条、预览、显式确认、事务写入和按批撤销。在已有本地记录的库中也能交接。源标记与版本用于去重，目标库维护自己的记录和版本。遇到同一版本内容不同或本地已有更新，列出冲突并保留本地内容。审批、配置与验证有效性留在原库。

建议先让测试固定可观察的行为，再定新增命令名和内部表结构。旧库当前使用 SQLite `user_version=3`。如需变更，先在临时副本验证升级与回滚。已有 `import`、`handoff`、MCP 和旧工作台继续可用。

## 4. 第一轮验收剧本

由 Claude Code 在合成退款项目中创建两份独立克隆 A、B。两端分别指定不同的、位于项目外的绝对目录作为 `TODO_TREE_MARK_HOME`。使用虚构会话值和可识别的测试字符串。不接触用户的实际数据库、聊天或业务代码。

| 用例 | 操作 | 通过条件 |
| --- | --- | --- |
| T01 · R01 | 在未配置项目预览配置，移除可选扫描器后再检查 | 不写项目、客户端配置或私有库，标记功能仍可用，缺失项清楚 |
| T02 · R02 | A 使用 Claude Code，B 使用通用 stdio 客户端。分别检查能力、默认 manual 和 off | 来源清楚。未获批不能落库。off 禁止 Agent 写入。客户端自报身份不能增加权限 |
| T03 · R03 | A 在获批后记录「超时重试可能重复退款」及另一条问题，选中两条，删减说明并导出 | 通过 Schema 校验。文件与预览一致，不含测试用会话 ID、绝对路径、快照、日志、私有库信息或授权 |
| T04 · R04 | B 预存一条本地标记，先取消导入，再经人工确认导入。新会话通过 MCP 查询 | 取消无变化。确认后本地原记录保留。可答来源、位置、原因、检查步骤。外部结论待复核 |
| T05 · R04 | 同包重导、同版本不同内容、预览后并发修改 | 重复导入新增 0 条。冲突有明细。任何本地更新不被覆盖 |
| T06 · R03/R04 | 输入不支持的版本、非法路径、损坏条目。撤销前修改一条已导入记录 | 无效输入不留下部分数据。撤销只影响该批未被修改的记录，列出需人工处理的项 |
| T07 · 兼容 | 检查单条文本交接、旧库迁移、旧 MCP 响应及打包安装后的入口 | 旧流程仍工作。新功能从已安装的产物运行，能找到所需格式和资源 |

`mcp/test/markProtocol.test.ts` 已覆盖两个客户端共享一个项目和私有目录。保留它，再补充 A、B 不共享数据库的场景。`mcp/test/claude.test.ts` 检查的是启动参数。真实客户端交接、协议夹具与模拟测试分列。无法完成真实一端时，写明缺口，不将模拟通过记作端到端通过。

## 5. 验证与交付

使用 Node.js 22.17+、npm、Git 和稳定版 Rust。标记功能可独立运行，但完整 MCP 测试中的 `mcp/test/agentContextContract.test.ts` 需要原生扫描器。干净检出时须先构建扫描器。完整桌面回归还需 rustfmt、Clippy、Chrome 或 Edge 和桌面 VS Code。由 Claude Code 在独立开发副本中执行下列已有命令，任一步失败先处理原因。

```powershell
npm ci
npm ci --prefix mcp
npm run scanner:build
npm run mcp:test
npm run package:agent
```

如修改工作台，加跑 `npm run test:workbench`。新增测试应接入相应脚本。可参考 `mcp/test/markProtocol.test.ts`、`mcp/test/stdio.test.ts`、`mcp/test/reliability.test.ts`、`mcp/test/claude.test.ts` 和 `mcp/test/workbench.browser.mjs`。旧脚本的通过结果不能替代 T01–T07。

整版交付时设置 `VSCODE_EXECUTABLE` 为本机桌面版可执行文件的绝对路径，按 `docs/RELIABILITY.md` 执行 `npm run test:all`、`npm run preview`，并在分别安装好依赖的两个干净副本中独立运行 `npm run test:host` 与 `npm run test:vsix`。复核全部 31 项。完整桌面 P1 应为 12 项通过、失败 0、跳过 0。无桌面检查仅覆盖 10 项。

**结束时请留下以下信息**，便于再开新会话。

- 实际提交、工作区差异、已完成的 R 编号和剩余工作。
- 每项验证的输入、命令、结果、跳过原因、脱敏证据路径。附一套可复现的交接演示。
- 新增接口、兼容策略、迁移与回滚方法。更新中英文说明。
- 下一轮优先处理的事项。如已获准推送，给出同一提交的 GitHub CI 链接、平台覆盖、实际安装包与校验结果。不要附带工作台私密链接、原始会话 ID 或私有数据库。
