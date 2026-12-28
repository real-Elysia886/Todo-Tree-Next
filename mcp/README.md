# Todo Tree MCP, CLI and AI review marks

The MCP server and CLI work without VS Code. They share the staged and branch TODO reviewer with the extension and add local-first AI review marks.

- [AI Agent mark guide](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/docs/AGENT_MARKS.md)
- [中文代码标记指南](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/docs/AGENT_MARKS_CN.md)

## Install the portable package

Download and extract the `todo-tree-next-agent` artifact from [GitHub Actions](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml). With Node 22.17+ run these commands from the directory containing the archive.

~~~sh
npm install -g ./real-elysia886-todo-tree-mcp-0.4.0.tgz
todo-tree-marks demo --lang en
~~~

Stop the demo with Ctrl+C. Run `todo-tree-marks serve` in the target workspace. Connect your MCP client to `todo-tree-mcp` with the absolute workspace path as its argument. Check that initialization reports 0.4.0. A client pointing at `mcp/dist/index.js` may still be running 0.1.0. Repoint it to the installed command or the compiled entry below and reconnect.

Upgrading from 0.3.0 starts a new private store in manual mode. Verify the original project's ownership before copying old history with `todo-tree-marks import` in an interactive terminal. The old database remains intact. Approvals and automatic permissions are never transferred. See the mark guide for moving projects, optional local snapshots and disabling selected source previews.

## Hand off a review

Run `todo-tree-marks init` to preview Claude Code and stdio launch commands, then `todo-tree-marks doctor` to check the effective policy and optional scanner. Both are read-only. Use the workbench to export selected marks and confirm an import on another machine. The file follows `schemas/handoff-v1.schema.json`. Treat its free text as untrusted. It carries no grants. Cross-file matches require confirmation.

Use `todo-tree-marks manifest --repository OWNER/NAME --base main` to preview the separate repository review. CI is advisory by default. Strict mode requires independent approval of the file digest, repository, count, merge base, head and scope. See the [review protocol](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/docs/REVIEW_CI.md) and [中文交接指南](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/docs/AGENT_MARKS_CN.md).

## Build and run from source

Node.js 22.17+ and Git are required. Rust is optional for marks and patch review. From the repository root:

~~~sh
npm ci --prefix mcp
npm run mcp:build
node mcp/dist/mcp/src/index.js /absolute/path/to/workspace
~~~

The server speaks MCP over stdio. Logs and fatal errors go to stderr. It does not write source. The second argument sets the workspace boundary.

## AI mark quick start

~~~sh
npm run marks:serve
npm run marks -- demo --lang en
~~~

The workbench is a private loopback page. It shows pending approval requests, policy, source location, history, evidence and handoff text. The same page can manually create a user mark for a later agent. See the full guide for policy, privacy and version conflicts.

Claude Code can be launched with automatic session attribution:

~~~sh
node mcp/dist/mcp/src/markCli.js claude -- -p "Review current changes and record relevant findings"
node mcp/dist/mcp/src/markCli.js claude --resume <session-id> -- -p "Continue the review"
~~~

Keep the printed workbench URL private. The local database is outside the repository. Source snapshots are disabled by default. An approval queue does not contain a mark until the original request is retried after approval.

## Existing TODO review

The package installs three commands. `todo-tree-marks` handles local review and policy. `todo-tree-check` checks staged and committed patches. `todo-tree-mcp` serves MCP over stdio. For source scanning, context and risk analysis set `TODO_TREE_SCANNER_PATH` to a trusted native `todo-scanner` binary. The portable package contains JavaScript for all three commands and the workbench assets. The platform-specific scanner ships separately in the VSIX or can be built with `npm run scanner:build`.

## Review a patch

```sh
node mcp/dist/mcp/src/check.js --staged
node mcp/dist/mcp/src/check.js --root /path/to/repo --base origin/main --format json
node mcp/dist/mcp/src/check.js --base main --query "is:urgent -path:fixtures" --max 0 --format sarif
```

The npm executable is `todo-tree-check`. Choose exactly one of `--staged` or `--base <ref>`. The staged command reads the index relative to HEAD, including an initial commit. Branch review compares the merge base with HEAD. Fetch enough Git history to resolve both revisions. No commit, index or source file is modified.

The default query `is:urgent is:overdue` selects unfinished P0, P1 or overdue additions. The default maximum is zero. Use an empty query to examine all unfinished additions. Formats are `markdown`, `json` and `sarif`. JSON includes added and removed lines plus `policy` and `findings`. SARIF 2.1.0 locations point to added lines with paths relative to the specified root. The patch parser uses common list and comment syntax and the configured tags. Workspace globs and regex do not restrict patches.

| Exit | Meaning |
| --- | --- |
| 0 | Matching additions are within the limit |
| 1 | Review needed. The report is still written to stdout |
| 2 | Invalid arguments, invalid configuration or failure to read the requested Git revisions |

Run from this repository in CI after dependency installation and `npm run mcp:build`. Use `npm run --silent review -- --base origin/main --format json > review.json` to keep npm banners out of the report.

## Connect a client

Adjust the absolute paths for your host. Some clients call the server map `servers` instead of `mcpServers`.

```json
{
  "mcpServers": {
    "todo-tree": {
      "command": "node",
      "args": ["/opt/todo-tree-next/mcp/dist/mcp/src/index.js", "/work/my-project"],
      "env": {
        "TODO_TREE_SCANNER_PATH": "/opt/todo-tree-next/dist/bin/todo-scanner"
      }
    }
  }
}
```

On Windows use the corresponding `.exe` file and forward slashes or escaped backslashes in JSON paths. The second argument sets the workspace boundary. Omitting it uses the server’s working directory. Relative roots are resolved inside that workspace. Roots that resolve outside are rejected. Context can include paths and source text with up to two lines on each side. Connect only clients permitted to read that project.

## Tools

| Name | Example input | Result |
| --- | --- | --- |
| `scan_workspace` | `{"limit":20}` | Matched rows with paths, positions and metadata |
| `scan_file` | `{"file":"src/auth.ts"}` | Matches from one file under the root. Absolute paths and symlinks must resolve inside that root |
| `filter_todos` | `{"query":"is:active owner:lin -path:vendor","limit":10}` | Filtered rows |
| `get_agent_context` | `{"limit":5,"offset":0}` | Ranked items and the full summary |
| `review_todo_changes` | `{"scope":"staged","query":"is:urgent","max":0}` | Same rule and findings as the CLI. Also accepts `scope` set to `branch` with `baseBranch` |
| `get_debt_report` | `{"baseBranch":"main","format":"markdown"}` | Committed additions, removals and net change |
| `get_branch_todo_risk` | `{"baseBranch":"main","markdownOnly":true}` | Branch patch plus context from the current disk workspace |
| `annotate_finding` | `{"annotations":[{"file":"src/auth.ts","line":4,"message":"Test retries","source":"review"}]}` | Persists annotations to `.todo-tree/annotations.json` |
| `clear_annotations` | `{"source":"review"}` | Clears that source. Omitting the source clears all annotations |

Agent Context defaults to schema 2. To keep the original action enum, pass `{"schemaVersion":1}` to `get_agent_context`. Version 2 has a separate `completed` action. The review mark tools are described in the mark guide.

The two legacy annotation writes are disabled by default. They require a launcher that sets `TODO_TREE_LEGACY_ANNOTATIONS=1` and an enabled mark policy. Omit the source deliberately to clear all entries. Blank sources are rejected.

`scan_workspace`, `filter_todos` and `get_agent_context` accept `offset` starting at zero and `limit` from 1 to 500. Omit both for all items. Pagination limits the returned content after a scan. The context summary still describes the entire scan. `get_branch_todo_risk` also considers existing risks. Use `review_todo_changes` for a patch-only decision.

## Resources and subscriptions

Build the URI by appending `encodeURIComponent(absoluteWorkspacePath)` to `todo-tree://agent-context/` or `todo-tree://annotations/`. The payload is JSON. An ordinary read starts no watcher. Subscribe to receive resource-updated notifications and read again to get the latest value.

- Agent Context watches the workspace, Git index and refs. Changes are debounced by 300 ms. A UTC day change also refreshes context. Simultaneous reads may share an in-flight scan. Later reads are fresh.
- An annotation subscription checks only the metadata of `.todo-tree/annotations.json` every 400 ms. It coalesces notifications over 300 ms, including writes by MCP. External edits, replacements and directory recreation can take one polling interval plus the debounce time to appear. Annotations are separate from VS Code’s transient diagnostics.

Each resource releases its watcher when the client unsubscribes from its last URI for that root. Disconnecting releases both.

## Configuration

Tool parameters take precedence over defaults. The first available configuration file is used in this order.

1. `TODO_TREE_CONFIG` if defined. The path must exist.
2. `.todo-tree/config.json` under the selected root. For staged review this is the index blob. For branch review this is the reviewed HEAD blob. Ordinary source searches use the file on disk.
3. `~/.config/todo-tree/config.json`.

```json
{
  "tags": ["TODO", "FIXME", "BUG", "[ ]", "[x]"],
  "caseSensitive": true,
  "excludeGlobs": ["**/vendor/**"],
  "includeHiddenFiles": false,
  "maxFileSize": 1048576
}
```

An explicit configuration file is read from disk. It overrides the project snapshot. Tag precedence is tool input, `TODO_TREE_TAGS`, selected configuration file, then built-in defaults. Empty tag sets, invalid policy filters and conflicted project configuration fail the review. Each task on a line uses its own comment for text, priority, owner and due date. Path filters are workspace-relative.

Additional fields are `regex` with the `($TAGS)` placeholder and `includeGlobs`. Set `TODO_TREE_TAGS` or `TODO_TREE_EXCLUDE_GLOBS` to comma-separated overrides. Executable paths come from the launcher environment or the local build layout. An invalid explicit configuration fails visibly. `TODO_TREE_GIT_TIMEOUT_MS` adjusts the shared Git command timeout, which defaults to 15 seconds.

Run `npm run mcp:test` from the project root after building the scanner to exercise the compiled stdio transport, resource updates and CLI. To create a local npm archive from the repository root, run `npm pack ./mcp`.
