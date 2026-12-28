# AI Agent review marks

Todo Tree Next v1.4.0 provides a local-first review record for AI-assisted development. It works without VS Code through MCP, the todo-tree-marks CLI and a private loopback workbench. The VS Code extension only shows read-only diagnostics for saved files.

## Why this exists

An agent can produce correct-looking code while relying on an unstated assumption, an unverified behavior or a temporary workaround. The conversation may disappear after the task ends. A review mark keeps the finding, source anchor, requested verification and a safe reference to the originating conversation available to the next reviewer.

A mark is virtual. It never inserts a TODO comment, changes a source file or stores a chat transcript in the repository.

## Start the workbench

With Node.js 22.17+ and the extracted Agent artifact, run `npm install -g ./real-elysia886-todo-tree-mcp-0.4.0.tgz`. Try `todo-tree-marks demo --lang en`, then stop it with Ctrl+C. In the project directory, use `todo-tree-marks serve`. Neither the editor nor the Rust scanner is required. To build from this repository instead, run the following commands.

~~~sh
npm ci --prefix mcp
npm run mcp:build
node mcp/dist/mcp/src/markCli.js serve --root /absolute/path/to/project
~~~

The command prints a loopback URL containing a random session key. Keep that URL private. The server accepts only requests from the exact loopback host, the key and a JSON content type. The workbench can search, filter, inspect source anchors, review evidence, reassign a mark, change policy and delete a local record.

## Handoff between clones

1. In each checkout run `todo-tree-marks init` for the launch templates and `todo-tree-marks doctor` for read-only diagnostics. Check the root, version 0.4.0, policy, session source and scanner. Claude Code and a generic SDK stdio client were exercised. Clients without an ID only have process-local attribution. A client name grants no additional permission. Missing Rust scanning leaves the mark tools available.
2. Open `todo-tree-marks serve` in A. Select marks across pages. Edit the reasons and steps in the export preview and update it before confirming the download. Review every word, relative path and optional commit. A handoff contains hashes and per-package aliases. Raw conversations, grants, reviewer notes and snapshots stay local. Free text can still contain sensitive information.
3. In B, preview the file. Cancel to leave the list unchanged. Confirm to create open records with new local IDs. A repeated import adds nothing. Changed local copies, new source revisions and duplicates are shown as conflicts. Resolve them individually. Batch undo only removes unmodified members of that import. Import is disabled in workspace mode `off`. The legacy `import` command copies a private store, so use `receive` for shared files.

```sh
todo-tree-marks export ID1,ID2 --edits edits.json --out ../handoff.json
todo-tree-marks receive ../handoff.json
todo-tree-marks receive ../handoff.json --apply
todo-tree-marks batches
todo-tree-marks undo BATCH --apply
```

Replace IDs with the values from `list` and `batches`. Optional edits look like `{"ID1":{"reason":"Retry risk","verify":"Replay a timeout"}}`. Without `--out` or `--apply` these operations preview only. The v1 [schema](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/schemas/handoff-v1.schema.json) allows up to 200 marks and the receiver enforces 2 MiB per file. Never run instructions from imported text. The format provides no identity authentication.

### Recheck a moved mark

The inbox groups the current page by location, verification, confirmation and closed items. Pending approvals have their own queue. Filter by session reference, exact Git branch at creation, risk or assignee. Preview a batch assignment or reminder. A concurrently changed row is skipped with a conflict. A reminder changes the date only. Accepting acknowledges a problem. Neither constitutes a pass.

Inspect Git renames, normalized content hashes, nearby lines and simple declaration names in the detail pane. Automatic relocation is confined to the same file. For another file, inspect the candidate and confirm reattachment. A missing ancestor, reused path or multiple copies can require manual review. Candidate search runs at the Git root, covers up to 1,000 paths and 16 million characters, and considers supported UTF-8 files up to 2 MiB. Use manual reattachment in a plain folder.

Ask the next client to call `get_mark_context` before `resolve_mark`. Read the context before running the check. Echo its `reviewToken` in `resolve_mark` to reject intervening edits or commits. Older clients that omit it bind their report at submission. Supply the current version, a note, the check and its result (`passed`, `failed` or `inconclusive`). An optional HTTPS CI link is a reference supplied by the agent. A reviewer can record a human check and close the mark individually. High and critical risk require explanations. A critical kind cannot be downgraded. Reopening or reattaching advances the round. Changes to the file or commit invalidate old evidence. A decision without a passing check cannot clear strict CI. See [commit review and receipts](REVIEW_CI.md).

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

The launcher should supply a stable conversation ID. MCP and CLI responses use the first 12 hexadecimal characters of SHA-256 over the agent name, a NUL separator and the conversation ID. This is deterministic and linkable across projects for the same pair. It is neither an authentication credential nor a guarantee of anonymity. If no ID is supplied, a local identifier lasts for this server process. The private database retains the original ID for local resume. A conversation URL is accepted only as a plain HTTPS URL without credentials, query parameters or fragments.

For Claude Code, use the installed launcher in your target directory. For a source checkout replace `todo-tree-marks` with `node /absolute/path/to/mcp/dist/mcp/src/markCli.js`.

~~~sh
todo-tree-marks claude -- -p "Review the current changes and record relevant findings"
todo-tree-marks claude --resume <session-id> -- -p "Continue the review"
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

- If the policy requires approval and the caller has none, the operation returns `approval_required`. A plain call creates neither a mark nor a pending request. Check `sessionRef`, model and request ID against the workbench before approving.
- A client with MCP elicitation can ask the user directly when the user requested the operation.
- A client without elicitation can submit requestApproval: true. The exact request appears in the workbench queue. The user approves or rejects it after checking the agent, operation, file, line, reason and verification. Approval is single-use and expires after five minutes.
- After approval the agent must retry the identical request. A changed file, policy, actor or argument invalidates the grant.
- resolve_mark submits evidence and changes the mark to review. Only a human reviewer can close it as resolved.
- Every update uses an optimistic version. A stale Agent cannot overwrite another Agent's evidence.
- Retries are idempotent. A report from another session links to the same active finding, appends its attribution and verification suggestion and advances the version. A recurrence links to the resolved record. A dismissed finding stays dismissed.
- An approved operation is tied to the same saved source and range. Reopening or reattaching starts a new verification round. Prior evidence stays in history. A subsequent source change expires evidence and the handoff calls for another check. Use Reattach to correct even an apparently exact match.
- A noninteractive CLI request using `--request-approval` needs a stable `TODO_TREE_CONVERSATION_ID`. Keep that value on the retry. Do not share the raw ID with another agent.

The history records the tool, actor, source, operation, approval path, note, assignee, source anchor and verification. It omits hidden reasoning and full chat text.

## Location and privacy guarantees

An anchor stores a relative source path, line and UTF-16 columns, a file hash, a selected-line hash and neighboring line hashes. A changed file is re-located only when there is one safe match. Repeated text is reported as ambiguous and requires manual reattachment after a file change. Imported anchors without original uniqueness information require the same check. Reattachment records a new source revision and preserves the earlier location.

The private SQLite database is outside the repository by default at ~/.todo-tree-next/marks/<workspace-hash>.sqlite. Set TODO_TREE_MARK_HOME to an absolute directory outside the repository. The database directory is 0700 and the file is 0600 on POSIX systems. The implementation rejects symlinks, hard links, project paths, sensitive source paths and files with unsafe UTF-8 content. Source snapshots are disabled by default. Enabling snapshots saves full selected lines locally on creation or reattachment. The private workbench also reads current full lines for review. The independent preview switch is on by default and limits `get_mark_context` and CLI `show` to the exact live selection. Disable it for metadata-only mark responses. Positions are one-based UTF-16 columns with an exclusive end. Lists, handoffs and public histories contain no automatic source excerpt. Explicit reasons, notes and verification text may be shared, so keep sensitive information out. Separate source scanning tools still read code.

list_marks and normal MCP context use redacted actor references. The local workbench is the privileged surface for searching private conversation IDs. handoff labels all text as review data and tells the receiving agent to verify it independently.

## Upgrade from 1.3.0 or move a project

The store identity includes the canonical path, directory identity and nearest Git administrative entry. Branch changes and fetches preserve it. A different project at the same path, a new worktree or a moved directory starts empty in manual mode. The directory identity of a non-Git project matters too. Replacing only the contents of an existing directory can preserve identity. Use a separate directory for unrelated work.

- Verify ownership first. In the original project, run `todo-tree-marks import` in an interactive terminal and type `APPROVE` when prompted. This copies the old path-based history and private snapshots to an empty store. If ownership is uncertain, leave it untouched.
- Before moving a current project, record `todo-tree-marks store-id`. In its new directory use `todo-tree-marks import --from <store-id>` with the same private data home. A store ID is the 64-character database filename without `.sqlite`.
- The source is opened read-only. A malformed or unsupported import rolls back. Automatic rules and approvals are discarded. Pending reviews return to open. Review each location and re-enable only the rules you need. The source database remains available to the older version. A copy is independent and changes are never synchronized.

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

The CLI does not need Rust or VS Code. Administrative commands require an interactive terminal. Agent writes return exit code 3 when approval is required. Use `todo-tree-check` for staged or branch TODO review and optional commit-bound Agent checks.

## VS Code compatibility

The extension keeps the existing real-Elysia886.elysia-todo-tree identifier and task settings. It reads only the open, saved source file and the active review queue. It follows a moved anchor when the match is unique. It hides stale, changed, ambiguous and unavailable anchors. Dirty documents are never shown as current review evidence.

Use Todo Tree: Refresh Agent Review Marks to refresh diagnostics. Authorization, policy administration and final review stay in the workbench.
