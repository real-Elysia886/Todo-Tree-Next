# Compatibility and migration

The extension retains the publisher and identifier `real-Elysia886.elysia-todo-tree` and the `todo-tree.*` settings namespace. Version 1.3 targets VS Code 1.120+ on desktop. Install a VSIX that matches the extension host OS and architecture. The development build stores the scanner under `dist/bin`. Old copies in the repository’s top-level `bin` folder are ignored.

| Workflow | Implementation |
| --- | --- |
| Tree, tags-only, flat views, grouping, compact folders, custom labels and counts | [tree.ts](../src/tree.ts), [utils.ts](../src/utils.ts) |
| Navigation, jump to location, editor and gutter highlighting | [navigationCommands.ts](../src/navigationCommands.ts), [highlights.ts](../src/highlights.ts) |
| Include and exclude filters, folder scope, settings migration | [scopeManager.ts](../src/scopeManager.ts), [globUtils.ts](../src/globUtils.ts), [configMigrator.ts](../src/configMigrator.ts) |
| Open documents, dirty buffers and current file | [fileWatcher.ts](../src/fileWatcher.ts), [bufferScanner.ts](../src/bufferScanner.ts) |
| Workspace and single-file scanning | [scannerClient.ts](../src/scannerClient.ts), [ripgrep.ts](../src/ripgrep.ts) |
| Tree export and status bar | [exportManager.ts](../src/exportManager.ts), [statusBar.ts](../src/statusBar.ts) |
| Search, deadlines, labels and owners | [tasks.ts](../core/tasks.ts), [inbox.ts](../src/inbox.ts) |
| Staged snapshots and branch review | [gitIndex.ts](../src/gitIndex.ts), [review.ts](../core/review.ts), [policy.ts](../core/policy.ts) |
| Agent context, read-only marks and annotations | [agent API](AGENT_INTERFACE.md), [MCP server](../mcp/README.md) |

## Settings and trade-offs

| Setting | Default | Notes |
| --- | --- | --- |
| `todo-tree.scanner.engine` | `auto` | Try Rust then ripgrep. Use `rust` to surface scanner errors or `ripgrep` to force the fallback |
| `todo-tree.scanner.path` | empty | Optional absolute path to a compatible executable. Workspace overrides are restricted in untrusted projects |
| `todo-tree.scanner.maxFileSize` | 1,048,576 | Bytes for native and staged files. ripgrep also receives the limit unless its arguments override it |
| `todo-tree.tree.scanMode` | `workspace` | Includes open documents. Other values are `workspace only`, `open files` and `current file` |
| `todo-tree.review.query` | `is:urgent is:overdue` | Empty means every unfinished addition |
| `todo-tree.review.max` | 0 | Number of permitted matching additions |

- Custom regular expressions remain in effect. The default expression supports Markdown list markers `-`, `+`, `*`, `1.` and `1)`. If an old pattern was explicitly saved, reset just `todo-tree.regex.regex` to adopt the new default. Keep `[ ]` and `[x]` in the configured tag list to enable native checkbox handling.
- Rust scans UTF-8 text and skips binary files. It uses the ignore walker, filters common output and dependency folders, and does not follow symlinks by default. Editor buffers and Git patches have different sources. The diff reviewer uses line-level task syntax and tags independently of custom workspace regex and globs.
- The Git trend counts lines containing a tag in committed snapshots of the first folder. It is an estimate. Git features require a trusted local workspace with Git on PATH. The dashboard is a local VS Code Webview.
- MCP 0.3 builds under `mcp/dist/mcp/src` so it can share `dist/core`. Update any local launcher that still points at `mcp/dist/index.js`. The VS Code extension and npm package are separate artifacts. See the [MCP guide](../mcp/README.md).
