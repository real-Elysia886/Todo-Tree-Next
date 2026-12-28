# Compatibility and migration

The extension retains the publisher and identifier `real-Elysia886.elysia-todo-tree` and the `todo-tree.*` settings namespace. Version 1.4 targets VS Code 1.120+ on desktop. Install a VSIX that matches the extension host OS and architecture. The development build stores the scanner under `dist/bin`. Old copies in the repository’s top-level `bin` folder are ignored.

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
- MCP 0.4 builds under `mcp/dist/mcp/src` so it can share `dist/core`. Update any local launcher that still points at `mcp/dist/index.js`. The VS Code extension and npm package are separate artifacts. See the [MCP guide](../mcp/README.md).

## 1.4.0 upgrade and rollback

Agent 0.4.0 keeps the 0.3.1 SQLite schema (user version 3) in the original workspace. Existing records default to round 1 when absent. A critical kind always carries critical risk. Other records default to normal risk. Versions, grants and policies stay in the private store. A move or a 1.3.0 path-based store requires the explicit import described below.

Close clients and make a consistent backup first. Compare the mark and history counts and run `todo-tree-marks doctor` after upgrading. Reopen and verify older decisions without a commit or source binding before relying on them for CI. To roll back, stop writers, preserve the newer database separately, reinstall 0.3.1 and restore the original matching backup. Older readers can show history but do not enforce the new review rules. Do not mix old writers with a current review.

Run `node mcp/test/upgrade.mjs <path-to-installed-0.3.1-dist>` after building 0.4.0 to exercise a synthetic database. The fixture checks a failed write, a successful update, an old CLI read, restore and reopening the newer copy.

### Older stores and moves

- Check that the connected MCP server reports **0.4.0** and exposes `get_mark_policy`. The old build path can still contain a working 0.1.0 server. The source build reports that path without deleting local files. The Agent archive provides `todo-tree-mcp`, `todo-tree-check` and `todo-tree-marks`.
- [Agent Context](AGENT_INTERFACE.md) defaults to schema 2. The scanner and MCP tool still accept an explicit request for schema 1. The resource and editor publish schema 2. Review queries use the task's own text and relative path. Index and branch review read the selected Git snapshot configuration unless the launcher explicitly supplies a file. The editor retains its configured VS Code tags.
- Stop local writers and close the workbench before backing up a database. Use an SQLite consistent backup or copy the closed database and any journal sidecars together. Keep that backup outside the repository. Record the old schema version, number of marks and per-mark history counts. Keep snapshots, raw session IDs and access links private.
- A newly identified workspace starts empty. In the original project verify ownership and follow [the explicit copy procedure](AGENT_MARKS.md#upgrade-from-130-or-move-a-project) before creating new marks. Verify the record count, one extra import event per record, a fresh verification round and manual permissions. The legacy file is preserved. No automatic migration or approval transfer occurs.
- On rollback, stop writers again, separately back up any new data, reinstall the matching older client and use the original database or its consistent backup. Check the old policy and revoke stale approvals before reconnecting agents. Do not replace the new database with an older schema or assume later changes were copied back.
- See [the regression matrix](RELIABILITY.md) for the full build and desktop checks.
