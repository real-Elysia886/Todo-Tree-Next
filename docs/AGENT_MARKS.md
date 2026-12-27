# AI Agent review marks

Todo Tree Next v1.3.0 adds a local-first review record for AI-assisted development. It works without VS Code through MCP, the todo-tree-marks CLI and a private loopback workbench. The VS Code extension only shows read-only diagnostics for saved files.

## Why this exists

An agent can produce correct-looking code while relying on an unstated assumption, an unverified behavior or a temporary workaround. The conversation may disappear after the task ends. A review mark keeps the finding, source anchor, requested verification and a safe reference to the originating conversation available to the next reviewer.

A mark is virtual. It never inserts a TODO comment, changes a source file or stores a chat transcript in the repository.

## Start the workbench

~~~sh
npm run marks:serve
npm run marks:demo
npm run marks -- demo --lang en
~~~

The command prints a loopback URL containing a random session key. Keep that URL private. The server accepts only requests from the exact loopback host, the key and a JSON content type. The workbench can search, filter, inspect source anchors, review evidence, reassign a mark, change policy and delete a local record.

## Connect an MCP client

Start the server with the target repository as its second argument.

~~~json
{
  "mcpServers": {
    "todo-tree": {
      "command": "node",
      "args": ["/absolute/path/to/todo-tree-next/mcp/dist/mcp/src/index.js", "/absolute/path/to/project"],
      "env": {
        "TODO_TREE_AGENT": "Claude Code",
        "TODO_TREE_CONVERSATION_ID": "launcher-session-id",
        "TODO_TREE_CONVERSATION_TITLE": "Payment retry review"
      }
    }
  }
}
~~~

The launcher should supply a stable conversation ID. Normal MCP output uses a salted reference. The private database retains the original ID for local resume. A conversation URL is accepted only as a plain HTTPS URL without credentials, query parameters or fragments.

For Claude Code, use the managed launcher.

~~~sh
npm run mcp:build
node mcp/dist/mcp/src/markCli.js claude -- -p "Review the current changes and record relevant findings"
node mcp/dist/mcp/src/markCli.js claude --resume <session-id> -- -p "Continue the review"
~~~

The launcher creates the session ID, configures MCP for the selected repository and rejects forwarded connection and workspace flags. Set TODO_TREE_CLAUDE_PATH to an absolute Claude Code executable when it is not on PATH.

## Policy modes

| Mode | Automatic kinds | Writes requiring approval |
| --- | --- | --- |
| off | none | all writes are rejected |
| manual | none | every agent write |
| uncertain | uncertain, assumption, unverified | critical, workaround, user |
| core | critical | every other kind |
| strict | all kinds except user | user |
| custom | selected non-user kinds | all other kinds |

A launcher identity may narrow a workspace policy. A client-provided name cannot expand it. Policy changes revoke old grants.

Automatic mode still requires the agent to explain why the code needs review and how another person or agent can verify the finding. user marks always represent an explicit request.

## Approval and review

An agent can call create_mark, update_mark or resolve_mark.

- Without explicit approval, the operation returns approval_required and saves nothing.
- A client with MCP elicitation can ask the user directly when the user requested the operation.
- A client without elicitation can submit requestApproval: true. The exact request appears in the workbench queue. The user approves or rejects it after checking the agent, operation, file, line, reason and verification. Approval is single-use and expires after five minutes.
- After approval the agent must retry the identical request. A changed file, policy, actor or argument invalidates the grant.
- resolve_mark submits evidence and changes the mark to review. Only a human reviewer can close it as resolved.
- Every update uses an optimistic version. A stale Agent cannot overwrite another Agent's evidence.
- Two matching findings share one fingerprint. Concurrent Agents produce one mark and one duplicate result.

The history records the tool, actor, source, operation, approval path, note, assignee, source anchor and verification. It omits hidden reasoning and full chat text.

## Location and privacy guarantees

An anchor stores a relative source path, line and UTF-16 columns, a file hash, a selected-line hash and neighboring line hashes. A changed file is re-located only when there is one safe match. Repeated text is reported as ambiguous and requires manual reattachment.

The private SQLite database is outside the repository by default at ~/.todo-tree-next/marks/<workspace-hash>.sqlite. Set TODO_TREE_MARK_HOME to an absolute directory outside the repository. The database directory is 0700 and the file is 0600 on POSIX systems. The implementation rejects symlinks, hard links, project paths, sensitive source paths and files with unsafe UTF-8 content. Source snapshots are disabled by default.

list_marks and normal MCP context use redacted actor references. The local workbench is the privileged surface for searching private conversation IDs. handoff labels all text as review data and tells the receiving agent to verify it independently.

## CLI

~~~sh
todo-tree-marks policy
todo-tree-marks list --status review
todo-tree-marks show <mark-id>
todo-tree-marks handoff <mark-id>
todo-tree-marks mode strict
todo-tree-marks approve <request-id>
todo-tree-marks create --file src/payment.ts --line 42 --kind uncertain --reason "Retry may duplicate a charge" --verification "Replay the same order after a dropped response"
~~~

The CLI does not need Rust or VS Code. Administrative commands require an interactive terminal. Agent writes return exit code 3 when approval is required. todo-tree-check remains the separate staged and branch TODO reviewer.

## VS Code compatibility

The extension keeps the existing real-Elysia886.elysia-todo-tree identifier and task settings. It reads only the open, saved source file and the active review queue. It follows a moved anchor when the match is unique. It hides stale, changed, ambiguous and unavailable anchors. Dirty documents are never shown as current review evidence.

Use Todo Tree: Refresh Agent Review Marks to refresh diagnostics. Authorization, policy administration and final review stay in the workbench.
