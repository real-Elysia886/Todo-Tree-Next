# v1.4.0 验收记录 · Agent 0.4.0

[计划](PLAN.md) · [复现步骤](HANDOFF.md) · [31 项基线](../RELIABILITY.md) · [English guide](../AGENT_MARKS.md) · [中文手册](../AGENT_MARKS_CN.md) · [CI 规则](../REVIEW_CI.md)

基线为 [f9f894a](https://github.com/real-Elysia886/Todo-Tree-Next/commit/f9f894a)。以下是 Windows 本地隔离副本对本版功能的实测，验收日期为 2026-12-28。表中路径均从仓库根目录起算。每次构建的提交、平台和原包校验值以[该提交的 CI 运行](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml)为准。可按文末步骤复核，不能用旧版的成功记录代替本次运行。

## 功能和边界

| 项目 | 输入及实际结果 | 可复现证据 |
| --- | --- | --- |
| R01 · T01 | 空项目移除可选扫描器。两种客户端的初始化预览和自检显示根目录、版本、来源、manual 和缺失能力。项目与私有目录均无新文件 | `mcp/test/diagnostics.test.ts`，`todo-tree-marks init`、`doctor` |
| R02 · T02 | stdio 的 15 个工具、启动器身份、仅进程会话、表单和工作台审批分别验证。未授权无法写入。切换为 off 后旧预览和自报管理员均无效 | `mcp/test/markProtocol.test.ts`，`mcp/test/handoff.test.ts` |
| R03 · T03 | 两条标记删改说明后用 Ajv 校验 v1 结构。包内共用短别名，重新导出刷新别名。预览与下载一致，排除快照、授权、会话、日志和测试路径 | `mcp/schemas/handoff-v1.schema.json`，`mcp/test/handoff.test.ts`，`mcp/test/workbench.handoff.mjs` |
| R04 · T04–T06 | B 先有 1 条。取消不变，导入 2 条后共 3 条。重导新增 0/2。版本或内容冲突保留本地记录。损坏包无部分写入。两条中修改一条后撤销只移除另一条 | `mcp/test/live-handoff.mjs`，`mcp/test/handoff.test.ts`，中英文工作台 |
| R05 | 同文件可确认时跟随移动，跨文件仅给候选。选择后出现复制或内容改变时拒绝旧候选。确认重绑后仍保留原位置 | `mcp/test/tracking.test.ts`，下方定位表 |
| R06 | 接纳、延期、风险、位置、验证分别处理。严重类型不能降级。重绑进入第 2 轮。重开或源文件变化后旧证据不能通过 | `mcp/test/tracking.test.ts`，`mcp/test/reliability.test.ts`，`mcp/test/manifest.test.ts` |
| R07 | 分别记录 Agent 自述、人工复核与 CI 回执。文件变动和仅追加提交都会使旧 `reviewToken` 失效。旧窗口无法在新提交上确认。没有 Git 时不声称已核对提交 | `mcp/test/tracking.test.ts`，`mcp/test/live-handoff.mjs`，`mcp/test/manifest.test.ts` |
| R08 | 本页分组与授权队列分开。会话、分支、风险和负责人筛选通过。4 条分派预览后有 1 条并发修改，3 条成功、1 条冲突。双语检查延期和逐条复核 | `mcp/test/inbox.test.ts`，`mcp/test/workbench.inbox.mjs`，`mcp/test/workbench.browser.mjs` |
| R09 | 无 Git 也能交接。提交审查单独生成最小清单，排除自由文本、私有路径和链接。把交接包误用作清单返回 2 | `mcp/test/handoff.test.ts`，`mcp/test/manifest.test.ts` |
| R10 | 未启用 Agent 时保留原 TODO 输出与退出码。默认提示。严格模式按提交、轮次、位置和风险判断。例外需逐条确认原因和范围。没有可靠位置时仅汇总，SARIF 不生成错误行号 | `mcp/test/reviewIntegration.test.ts`，`mcp/test/manifest.test.ts` |
| R11 | 独立检出目标，不读取开发者数据库。已批准空清单为 0，未解决风险为 1，缺失、来源不明、摘要不符、错库、错范围、错数量或旧提交为 2。过期清单在两次独立追加提交后误放行 0/2 | `mcp/test/manifest.test.ts`，`mcp/test/live-handoff.mjs`，`.github/workflows/review.yml` |
| R12 · T07 | 从旧包读取并恢复备份，模拟失败事务回滚。复测目录归属、链接、策略、并发、旧 CLI 和安装后入口。桌面 P1 共 12 项，0 失败、0 跳过 | `mcp/test/upgrade.mjs`，`mcp/test/storeSafety.test.ts`，`scripts/package-agent.cjs`，下方回归表 |
| R13 | 首屏、筛选、定位各取首轮及 20 次重复。实装 Windows VSIX，验证安装目录、版本及两种工作区。分别验证最低 Node 和 Node 24 | `mcp/test/bench-marks.mjs`，`scripts/test-installed.ps1`，`.github/workflows/ci.yml` |

## 一次完整退款演示

在没有 VS Code 的流程中，A 和 B 由同一合成项目独立克隆，数据库完全分离。Claude Code 是实际 MCP 客户端，第一次读取时为 manual。脚本事先批准两次精确的合成写入。B 使用独立进程中的 MCP SDK stdio 客户端接手，读到包内别名、`refund.ts:3`、超时重试可能重复退款和重放后只应退款一次。交接前后两端 Git 状态均干净。

B 将文件重命名为 `gateway.ts` 并提交。浏览器脚本在工作台确认第 3 行的唯一候选，标记进入第 2 轮。网关夹具首次记账后抛出超时，重放同一订单，累计退款一次。stdio 提交通过证据，浏览器执行逐条确认。第三份克隆验证相同提交依次得到 1、1、0，追加提交后复用旧清单得到 2。旧 CI 回执显示为历史。这里的授权、人工复核和 CI 批准均由夹具模拟，未调用真实支付服务。该脚本没有使用 IDE 或自动执行交接文字。

在已安装依赖、配置好 Claude Code 和 Edge 的 Windows 临时环境中，可按顺序复现。先在仓库根目录构建。临时目录必须全新，预授权有效期为五分钟。只允许客户端调用列出的三个工具。

~~~powershell
npm run mcp:build
$demo = Join-Path ([IO.Path]::GetTempPath()) ('review-' + [guid]::NewGuid())
node mcp/test/live-handoff.mjs prepare $demo
$oldHome = $env:TODO_TREE_MARK_HOME
$oldScanner = $env:TODO_TREE_SCANNER_PATH
Push-Location (Join-Path $demo 'A')
try {
    $env:TODO_TREE_MARK_HOME = Join-Path $demo 'private-A'
    $env:TODO_TREE_SCANNER_PATH = Join-Path $demo 'missing'
    claude -p (Get-Content ../prompt.txt -Raw) --no-session-persistence --strict-mcp-config --mcp-config ../client.json --tools '' --allowedTools 'mcp__todo-tree__get_mark_policy,mcp__todo-tree__list_marks,mcp__todo-tree__create_mark'
} finally {
    Pop-Location
    $env:TODO_TREE_MARK_HOME = $oldHome
    $env:TODO_TREE_SCANNER_PATH = $oldScanner
}
node mcp/test/live-handoff.mjs verify $demo
~~~

演示会在临时目录保存 `rename.png` 和 `verified.png`。截图遮盖进程会话信息。输出 JSON 可核对数量、位置和退出码。确认后清理临时目录。不要上传整个目录、客户端配置、访问链接或私有库。

## 定位与性能

以下 13 个定位观察点来自 `tracking.test.ts`。只统计第一次判断，不重复计入之后的确认、竞态和状态断言。

| 样本 | 总数 | 可靠自动跟随 | 正确候选 | 拒绝确定 | 错误位置 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 两种插行、真实函数块换序 | 3 | 3 | 0 | 0 | 0 |
| Git 重命名、提取到新文件 | 2 | 0 | 2 | 0 | 0 |
| 重复代码、邻近内容变化、声明变化、重命名后复制、拆分后同名复制、删除重建、浅克隆、无 Git 跨文件 | 8 | 0 | 0 | 8 | 0 |

唯一且有历史可核对的跨文件样本候选覆盖 2/2。没有自动跨文件绑定。小型定向用例无法推算实际仓库的召回率。符号来自邻近声明，缺少历史、多处匹配或超过搜索限制时需人工核对。

在 Windows x64、i7-14650HX、Node 22.17.0、Edge 159.0.4402.78 上运行 `npm run bench:marks`。每档单独启动进程，每文件 100 条，10 个会话，20% 为严重风险。使用无 Git 合成项目，文件首部统一插入一行。首屏计到第一条详情出现并经过两次绘制回调，重复测试强制重载并确认筛选已清空。筛选计到总数与详情符合预期。批量定位核对所有记录。首轮含首次页面访问，不含浏览器或服务器启动。其余取 20 次最近秩分位数。内存是 Node 进程峰值 RSS，不计浏览器进程。

| 标记 | 首屏 ms 首轮 / P50 / P95 | 筛选 ms 首轮 / P50 / P95 | 整批定位 ms 首轮 / P50 / P95 | 峰值 MiB |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 353.8 / 75.0 / 110.7 | 101.9 / 38.6 / 50.8 | 3.3 / 1.4 / 2.9 | 122.0 |
| 1,000 | 363.0 / 86.3 / 117.7 | 49.7 / 43.9 / 55.7 | 11.5 / 13.6 / 19.1 | 132.2 |
| 10,000 | 341.3 / 213.0 / 241.1 | 142.9 / 117.6 / 133.3 | 136.0 / 127.9 / 153.8 | 184.2 |

21 轮共核对 233,100 个目标行，错误 0。初版脚本无法排除仅改变 URL 片段的情况，已改为强制刷新，表中不使用初版数据。测量不含 Git 历史搜索、跨文件候选或网络延迟，不由此推断节省工时。

## 旧库、回归和构建

使用独立的 1.3.1 基线构建 Agent 0.3.1 归档，在临时目录安装后执行 `node mcp/test/upgrade.mjs <旧包的dist目录>`。数据库版本保持 3，历史条数在旧库、新版写入、恢复备份和重新打开新版副本四步分别为 2、4、2、4。写入中途失败后事务回滚。旧 CLI 可读，恢复后权限为 manual，退款源码字节不变。生产环境须停写后备份，详见[兼容说明](../COMPATIBILITY.md)。

按照[基线的原始 31 项](https://github.com/real-Elysia886/Todo-Tree-Next/blob/f9f894a/docs/RELIABILITY.md)与[当前用例映射](../RELIABILITY.md)逐项核对。一个编号可能需要多个测试，下面按覆盖范围计数。

| 编号 | 个数 | 通过依据 |
| --- | ---: | --- |
| A01–A05、G01–G04、S01、E01、E02 | 12 | 完整 `test:p1` 的每个记录均为 `ok: true`，`failed` 和 `skipped` 均为空。包括真实编辑、撤销和多根工作区 |
| A06–A10 | 5 | 会话区分、跨页重复项、策略、字段校验、UTF-16 选区与快照。MCP 及工作台均通过 |
| S02–S05 | 4 | 新旧契约、日期、路径和历史年龄，Rust、扩展和 MCP 用例通过 |
| E03–E06 | 4 | 无效配置恢复、索引与编辑器优先级、笔记本、可见文件诊断。开发目录和打包宿主均检查。一次打包宿主运行的 1,061 条标记共测 11 次，刷新 P50/P95 为 89/104 ms，10 ms 定时器间隔 P95/最大值为 21/27 ms |
| M01–M03 | 3 | 上下文刷新、订阅、EOF 和注释来源。stdio、Git 和文件系统用例通过 |
| D01–D03 | 3 | 原生文件和授权声明、独立构建、安装包命令和迁移路径。两个独立副本分别从依赖安装开始执行宿主命令 |

- 本地验证由 Claude Code 执行指定命令。分别运行 `npm ci`、`npm ci --prefix mcp`。主副本执行 `npm run test:all` 和 `npm run preview`，另两份新克隆分别执行 `npm run test:host` 和 `npm run test:vsix`。首次完整检查因两个文件格式不符停止，修复后重跑。Rust 44 项、扩展 155 项、MCP 19 个文件 96 项。另在 Node 24.24.0 运行 `npm run mcp:test`，96 项通过。
- 工作台组合为中文浅色 1360、英文深色 1360、中文深色 390、英文浅色 720。另验中英文交接和 Inbox，含 360 像素窄屏。独立 VS Code 1.151.1 配置中用 `pwsh -NoProfile -File scripts/test-installed.ps1 -Vsix ./elysia-todo-tree-win32-x64-1.4.0.vsix` 验证扩展安装与宿主。Agent 包安装后检查 CLI、stdio、交接、检查器及资源。
- Windows 以目录联接和硬链接测试本机边界。POSIX 权限断言仅在 Unix 运行。跨平台 CI 的 Node 22.17.0 兼容任务单独在 Linux 执行。Node 24 三平台矩阵各运行十个可移植 P1，Linux 还运行 Chrome、Xvfb 打包宿主与完整十二项。Windows 和 macOS 的无桌面 CI 明确跳过 E01/E02。Windows 本机补测了桌面，未声称 macOS 已做桌面实装。
- 项目命令的 Node 版本由 `setup-node` 选择。Action 本身的 JavaScript 运行时由相应 Action 的 `action.yml` 定义，二者分别核对。
- [首次三平台运行](https://github.com/real-Elysia886/Todo-Tree-Next/actions/runs/52228475295)中，Linux、macOS 和最低 Node 兼容任务通过。Windows 的 T01 将临时目录的 8.3 短路径与诊断返回的完整路径直接比较，MCP 通过 95/96，打包未执行。修正后仍从原始目录启动，分别核对根目录和两种客户端模板中的规范路径。最终交付需以修正后同一提交的全套产物为准。

## 复核某一次提交

~~~sh
git rev-parse HEAD
git status --short
gh run list --workflow ci.yml --commit <完整提交> --json databaseId,headSha,conclusion,url
gh run view <运行号> --log
gh run download <运行号> --dir <空目录>
~~~

核对四个任务、平台和 P1 记录。对解压出的每个 VSIX 和 tgz 执行 `Get-FileHash -Algorithm SHA256` 或 `sha256sum`，逐个比对相同运行的 `Record original` 步骤。GitHub API 的 artifact digest 对应外层 ZIP。原包名称包含平台或 Agent 包版本。下载的 Agent 包可执行 `node scripts/package-agent.cjs --installed-archive <tgz路径>` 验证。离线演示有明暗两份 HTML。

[独立审查工作流](../../.github/workflows/review.yml)使用维护者在可信渠道核准的范围与原文件摘要。它需要手动触发，演练须选择 `exercise`，不会签发正式回执。只有声明范围可核对，无法证明所有人的私有库为空。默认分支的审批权由仓库维护者管理，本版不修改保护设置。交接包不做身份认证，文本和相对路径需人工复查。未发布 npm 包或扩展市场版本。
