# AI Agent 代码标记（v1.3.1）

Agent 提交一个判断时，把具体位置、风险和可执行的验证步骤交给下一位复核者。MCP、命令行和独立工作台共用本机标记库。虚拟标记不会把 TODO 写进源码，VS Code 可选。

## 安装与接入

准备 Node.js 22.17 或更高版本。下载 GitHub Actions 中的 `todo-tree-next-agent` 并解压，在包含 tgz 的目录中安装。示例项目可以随时用 Ctrl+C 结束。

~~~sh
npm install -g ./real-elysia886-todo-tree-mcp-0.3.1.tgz
todo-tree-marks demo --lang zh
~~~

在待复核项目目录执行 `todo-tree-marks serve`。从终端打开完整链接，链接中的密钥仅供本机访问，请勿分享。另开终端，在同一项目目录运行以下命令之一。Claude Code 启动器需要本机已安装并配置 Claude Code。

~~~sh
todo-tree-marks policy
todo-tree-marks claude -- -p "复核当前改动，先查看标记策略，说明需要人工验证的地方"
todo-tree-marks claude --resume <会话ID> -- -p "继续复核"
~~~

其他 MCP 客户端把命令设为 `todo-tree-mcp`，首个参数为项目绝对路径。启动方可传入 `TODO_TREE_AGENT`、`TODO_TREE_CONVERSATION_ID`、`TODO_TREE_MODEL`。每段会话应使用独立 ID。没有启动方 ID 时，服务只生成当前进程内的本地引用。接入前确认客户端允许读取项目源码。

从源码构建时，在本仓库执行以下命令。将示例路径换成待复核项目的实际路径。标记和 Git 补丁审查不依赖 Rust，扫描磁盘和生成 Agent Context 需要原生扫描器。

~~~sh
npm ci --prefix mcp
npm run mcp:build
node mcp/dist/mcp/src/markCli.js serve --root /absolute/path/to/project
~~~

MCP 服务入口是 `mcp/dist/mcp/src/index.js`，连接后检查版本为 0.3.1。旧的 `mcp/dist/index.js` 可能仍是 0.1.0，构建会提示但保留旧文件。修改客户端配置并重启连接。

## 权限和复核

| 模式 | 可自动记录的类型 |
| --- | --- |
| off | 禁止 Agent 写入 |
| manual | 默认模式。每次 Agent 写入都需要明确授权 |
| uncertain | uncertain、assumption、unverified |
| core | critical |
| strict | 除 user 外的五类发现 |
| custom | 自选一至五类，不能包含 user |

项目策略限定权限上限。可以为启动方声明的 Agent 再收紧权限。user 类型始终需要明确指令和授权，off 模式拒绝写入。

1. 先调用 `get_mark_policy`、`list_marks`、`get_mark_context` 核对策略、已有记录和版本。
2. 在需要授权时，普通请求只返回 `approval_required`。用户明确要求后传 `requestApproval: true`。支持询问的客户端会弹窗，其他客户端会在工作台排队。核对会话短引用、模型、请求编号、具体位置、原因和验证步骤。批准后原会话须在五分钟内原样重试一次。源码、版本、策略或请求参数变化都需要重新核对。非交互 CLI 用 `--request-approval` 排队时，必须设置稳定的 `TODO_TREE_CONVERSATION_ID`。
3. 同会话重试不重复记账。其他会话补报时，来源和验证建议写入同一记录的历史。已解决问题复发会关联原记录，已忽略项不会自动重开。
4. Agent 用 `resolve_mark` 提交结果，由人确认解决。文件变动使现有证据过期。重新打开或重新定位后进入新一轮，交接不沿用旧验证。原始提交、定位依据和历史仍可核对。定位不明时请人工检查，即使显示定位一致也可以纠正。

## 隐私和位置

默认数据库在用户主目录下、项目之外的 `~/.todo-tree-next/marks/<标识>.sqlite`。可用 `TODO_TREE_MARK_HOME` 指定项目之外的绝对路径。原始会话 ID 仅供私有库和工作台使用。公开的 `sessionRef` 是 Agent 名、NUL 分隔符和会话 ID 的 SHA-256 前 12 位十六进制字符。同一组合跨项目也相同，可用于核对，不能当作认证凭据。工具不会自动保存聊天全文，原因、备注和验证步骤会被交接，请勿填入敏感内容。

- 保存快照默认关闭。开启后，新建和重新定位会在本机保存覆盖到的完整源码行。工作台可直接读取当前行用于人工复核。
- 独立的选区预览默认开启。MCP 标记详情和 CLI `show` 只返回当前精确选区，关闭后省略源码。行列从 1 开始，列按 UTF-16 计数，结束列不包含在选区内。列表、公开历史和交接不自动附带源码。磁盘扫描与 Agent Context 仍可能返回代码及上下文。
- 文件有变化时，原先重复的语句或歧义位置需要人工重新定位。找不到文件或源码已变更时，工作台保留原始位置。VS Code 只显示已保存且定位可靠的可见文件标记。

## 升级和迁移

项目绝对路径、根目录和最近的 Git 管理目录或工作树文件共同确定私有库。切换分支或拉取对象可继续使用原库。移动目录、更换仓库或新建工作树会使用独立空间，默认 manual。无 Git 项目依赖目录自身的文件系统身份。只替换目录内容可能保留身份，请为无关项目使用不同目录。

- 从 1.3.0 升级时，先在原路径确认项目和旧库归属。新库尚无标记时，在交互终端运行 `todo-tree-marks import`，核对后输入 `APPROVE`。无法确认归属时不要导入。
- 移动当前版本的项目之前，用 `todo-tree-marks store-id` 记下库标识。移动后使用同一数据目录，执行 `todo-tree-marks import --from <库标识>`。标识是去掉 .sqlite 后缀的 64 位文件名。
- 导入复制历史和已有私有快照，原库以只读方式打开并保留。遇到不完整记录会回滚。旧授权和自动策略不会复制，待复核状态回到待处理。请逐项核对定位后再配置权限。新旧库互相独立，不会自动同步。

旧版 `annotate_finding` 和 `clear_annotations` 写接口默认关闭。只有启动方显式设置 `TODO_TREE_LEGACY_ANNOTATIONS=1` 且标记策略允许时才可用，操作的是项目内的 `.todo-tree/annotations.json`。空白来源被拒绝，省略来源会清除所有旧注释。
