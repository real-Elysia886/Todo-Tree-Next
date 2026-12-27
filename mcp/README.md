# Todo Tree MCP, CLI and AI review marks

The MCP server and CLI work without VS Code. They share the staged and branch TODO reviewer with the extension and add local-first AI review marks.

- [AI Agent mark guide](../docs/AGENT_MARKS.md)
- [中文代码标记指南](../docs/AGENT_MARKS_CN.md)

## Build and run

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

Two executable entry points share the same query and Git review modules. The CLI checks a staged patch or a branch without an editor. The stdio server adds source scans, context, risk analysis and annotation resources.

## Local build

Use Node.js 22.17+ and Git. From the repository root run the following commands. Rust is needed for native scans and agent context.

```sh
npm ci --prefix mcp
npm run mcp:build
npm run scanner:build
node mcp/dist/mcp/src/index.js /absolute/path/to/workspace
```

The final command starts a stdio server and waits for an MCP client. Logging and fatal errors go to stderr. For a packaged installation point `TODO_TREE_SCANNER_PATH` at a trusted native `todo-scanner` binary. The npm archive contains the JS for both commands and their shared modules. It does not bundle a platform-specific executable.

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

`scan_workspace`, `filter_todos` and `get_agent_context` accept `offset` starting at zero and `limit` from 1 to 500. Omit both for all items. Pagination limits the returned content after a scan. The context summary still describes the entire scan. `get_branch_todo_risk` also considers existing risks. Use `review_todo_changes` for a patch-only decision.

## Resources and subscriptions

Build the URI by appending `encodeURIComponent(absoluteWorkspacePath)` to `todo-tree://agent-context/` or `todo-tree://annotations/`. The payload is JSON. An ordinary read starts no watcher. Subscribe to receive resource-updated notifications and read again to get the latest value. Unsubscribing from the last URI for a root releases its watcher. Annotations are local files and separate from VS Code’s transient diagnostics.

## Configuration

Tool parameters take precedence over defaults. The first available configuration file is used in this order.

1. `TODO_TREE_CONFIG` if defined. The path must exist.
2. `.todo-tree/config.json` under the selected root.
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

Additional fields are `regex` with the `($TAGS)` placeholder and `includeGlobs`. Set `TODO_TREE_TAGS` or `TODO_TREE_EXCLUDE_GLOBS` to comma-separated overrides. Executable paths come from the launcher environment or the local build layout. An invalid explicit configuration fails visibly. `TODO_TREE_GIT_TIMEOUT_MS` adjusts the shared Git command timeout, which defaults to 15 seconds.

Run `npm run mcp:test` from the project root after building the scanner to exercise the compiled stdio transport, resource updates and CLI. To create a local npm archive from the repository root, run `npm pack ./mcp`.
