# AI Agent 代码标记（v1.3.0）

Todo Tree Next 现在可以在不打开 VS Code 的情况下，为 AI 辅助编程保存可追溯的代码复核记录。MCP、todo-tree-marks CLI 和独立工作台共享同一个本地数据源。VS Code 只显示已保存文件中的只读提示。

## 核心规则

标记是虚拟记录。它不会向源码写入 TODO，不会改动项目文件，也不会把聊天全文放进 Git。每条记录包括代码相对路径、行列位置、定位指纹、标记原因、可执行的验证步骤、Agent 工具和对话的本地引用。

- off 完全禁止 Agent 写入。
- manual 是默认值，每次 Agent 写入都需要明确授权。
- uncertain 自动记录不确定实现、业务假设和未验证行为。
- core 自动记录核心变更。
- strict 自动记录五类 Agent 发现，用户指定项仍需授权。
- custom 由项目选择允许自动记录的类型。

Agent 可以缩小项目策略，不能靠请求参数扩大权限。策略发生变化会让之前的授权码失效。

## 授权与复核

没有授权时，MCP 只返回 approval_required，不会保存标记。用户明确要求标记后，支持 MCP 询问的客户端可直接弹窗。其他客户端可以提交 requestApproval: true，工作台会展示完整的 Agent、操作、文件、行号、原因和验证步骤。用户核对后批准一次，五分钟内只能重试相同请求。

Agent 提交验证证据后，状态变成待复核。最终关闭由人完成。更新使用版本号，旧 Agent 的写入会被拒绝。相同发现由指纹合并，两个 Agent 同时提交时只保留一条记录。

## 推荐流程

~~~sh
npm run mcp:build
npm run marks:serve
node mcp/dist/mcp/src/markCli.js claude -- -p "复核当前改动并记录需要人工检查的发现"
node mcp/dist/mcp/src/markCli.js claude --resume <会话 ID> -- -p "继续复核"
~~~

将 MCP 服务指向目标项目后，让 Agent 先调用 get_mark_policy，再调用 list_marks 和 get_mark_context。Agent 只在范围内记录具体风险，并写出一条可以证伪的验证步骤。

## 数据安全

标记数据库默认位于用户目录之外的项目目录之外：

~~~text
~/.todo-tree-next/marks/<项目哈希>.sqlite
~~~

正常 MCP 输出会隐藏原始对话 ID。完整引用只在本地工作台和私有数据库中使用。源码快照默认关闭，数据库拒绝符号链接、硬链接、敏感文件路径和工作区内的数据目录。

代码移动后只有唯一匹配时才会自动定位。重复代码会显示多个匹配位置，需要人手动重新定位。源码、标记和聊天引用之间保持分离。

更多设计细节见 [English guide](AGENT_MARKS.md)。
