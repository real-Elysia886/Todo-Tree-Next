# AI Agent TODO Interface

Todo Tree Next provides machine-readable task context and commands for posting temporary editor diagnostics. The [MCP and CLI guide](../mcp/README.md) covers standalone clients, persistence and Git patch review.

## VS Code Commands

### `todo-tree.getAgentContext`

Returns the current workspace TODO context as JSON.

```javascript
const context = await vscode.commands.executeCommand('todo-tree.getAgentContext');
```

Optionally pass the root of a trusted project.

```javascript
const context = await vscode.commands.executeCommand('todo-tree.getAgentContext', {
  root: 'E:/project'
});
```

### `todo-tree.annotateAgentFinding`

Adds one or more temporary diagnostics to the editor. This is intended for AI review results, TODO risk notes, PR warnings, or suggested follow-up actions.

```javascript
await vscode.commands.executeCommand('todo-tree.annotateAgentFinding', {
  file: 'src/auth.ts',
  line: 42,
  column: 5,
  severity: 'warning',
  message: 'P0 TODO touches authentication code; review before merge.',
  source: 'My Agent',
  code: 'review-before-merge'
});
```

You can also pass an array of annotations, or pass `items` from `todo-tree.getAgentContext` directly. Agent TODO items are converted into diagnostics using their priority and recommended action.

### `todo-tree.clearAgentAnnotations`

Clears all diagnostics created through `todo-tree.annotateAgentFinding`.

```javascript
await vscode.commands.executeCommand('todo-tree.clearAgentAnnotations');
```

## Working with the live VS Code index

Run **Todo Tree · Preview Agent TODO Context** to inspect a read-only JSON document. Generated previews stay out of the task index. The command `todo-tree.getAgentContext` remains available for programmatic use. It requires a trusted workspace with the Rust scanner enabled and reads the disk workspace. It includes nearby code. Review source sharing requirements before forwarding the result.

Use the read-only index when your integration needs the currently selected scope, including unsaved document overlays and staged snapshots.

```javascript
const result = await vscode.commands.executeCommand('todo-tree.queryTasks', {
  query: 'is:active owner:lin',
  order: 'priority',
  page: 0
});
```

Pages start at zero, contain at most 40 rows and clamp to the final page. Supported orders are `priority`, `file` and `due`. Queries may contain up to 500 characters. Results include `scope`, `busy`, unfiltered `stats`, filtered `count`, `page`, `pageSize` and `rows`. Calls read the latest published snapshot without triggering a scan or changing the UI. Row IDs are page-local. File positions are one-based with UTF-16 columns.

## CLI

The Rust scanner also exposes the context directly:

```bash
dist/bin/todo-scanner agent-context --root . --config bench/config.json
```

This example uses the raw Rust configuration shape. On Windows the executable ends in .exe. The [MCP server and review CLI](../mcp/README.md) use the higher-level project configuration.

## Agent Context Schema

The [default schema 2](schemas/agent-context.schema.json) includes `completed` for checked tasks. A checked task contributes to the total and is excluded from urgent, overdue and unassigned counts. The native scanner, the MCP resource and the VS Code command publish this schema. IDs now include the UTF-16 column to distinguish adjacent tasks. Treat them as opaque snapshot identifiers.

For clients consuming the [original schema 1](schemas/agent-context-v1.schema.json), use `get_agent_context` with `{"schemaVersion":1}` or append `--schema-version 1` to the scanner command. This maps completed items to the legacy `schedule-maintenance` enum. Check the `[x]` tag before scheduling work. Both versions are tested against the same source fixture.

`text` is the full line and `context` is the individual task. This scan may include nearby source. Mark preview settings apply only to mark details. Queries use the task body and slash-separated workspace-relative paths.

```json
{
  "schemaVersion": 2,
  "workspace": "E:/project",
  "generatedAt": 1779539579,
  "summary": {
    "total": 128,
    "highPriority": 6,
    "overdue": 2,
    "unassigned": 31,
    "changedInCurrentBranch": 7
  },
  "items": [
    {
      "id": "src/auth.ts:42:5:TODO",
      "file": "E:/project/src/auth.ts",
      "relativePath": "src/auth.ts",
      "line": 42,
      "column": 5,
      "tag": "TODO",
      "priority": "P0",
      "severity": "normal",
      "assignee": "alice",
      "dueDate": "2026-06-01",
      "labels": ["security"],
      "gitStatus": "modified",
      "ageDays": 86,
      "text": "// TODO:P0 fix auth bypass @alice due:2026-06-01 #security",
      "context": "// TODO:P0 fix auth bypass @alice due:2026-06-01 #security",
      "contextSnippet": "function validateToken(token) {\n  // TODO:P0 fix auth bypass @alice due:2026-06-01 #security\n}",
      "recommendedOrder": 1,
      "recommendedAction": "fix-first"
    }
  ]
}
```

## Ranking Rules

`recommendedOrder` is calculated from a simple deterministic score:

- Priority contributes 100, 75, 45, 20 or 5 points from P0 through unprioritized. Overdue adds 40, another recorded due date adds 10. A completed checkbox scores -1.
- A local Git status adds 25. The legacy summary key `changedInCurrentBranch` counts items with a local Git status, including untracked files. Use the branch report for committed changes.
- Missing ownership adds 10.
- Every 14 days of file age adds one point up to 30. This is based on file history. A staged rename follows its previous path. Newly added paths do not inherit older ages. Unavailable history, including a shallow boundary or the Git history timeout, contributes zero. In a multi-root editor, per-root ranks are interleaved and renumbered.

`recommendedAction` currently uses these values:

| Action | Meaning |
| --- | --- |
| `fix-first` | Highest urgency, usually `P0` or overdue |
| `review-before-merge` | High priority, should be considered before PR merge |
| `triage-owner` | No assignee is present |
| `investigate-risk` | `FIXME` or `BUG` needs investigation |
| `schedule-maintenance` | Lower-risk maintenance item |
| `completed` | Completed checkbox, excluded from urgent, unassigned and overdue totals |

## Annotation Schema

```json
{
  "file": "src/auth.ts",
  "line": 42,
  "column": 5,
  "severity": "warning",
  "message": "Review before merge.",
  "source": "Todo Tree Agent",
  "code": "review-before-merge"
}
```

The following severities are supported.

- `error`
- `warning`
- `information`
- `hint`

Relative paths are resolved against the first workspace folder. Absolute paths are used as-is.

## Intended Agent Workflows

- Code review: flag TODOs that affect files touched by the current branch.
- Technical debt analysis: group TODOs by owner, age, priority, and tag.
- Task decomposition: turn TODOs into ordered implementation tasks.
- Auto-fix suggestions: annotate TODOs where a safe local fix appears possible.
- PR risk warnings: surface newly added or modified high-priority TODOs.
