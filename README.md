# Todo Tree Next

> **v1.4.0 · Hand off and verify AI review marks**
> Use the [MCP, CLI and private workbench](docs/AGENT_MARKS.md) without VS Code to record, trace, verify and hand off virtual code marks. The extension keeps compatibility and shows read-only diagnostics.


[简体中文](README_CN.md) · [Architecture](docs/REWRITE.md) · [Benchmarks](docs/BENCHMARK.md) · [MCP & CLI](mcp/README.md)

## Start with an agent

Use Node.js 22.17 or newer. Download and extract `todo-tree-next-agent` from a successful [main build](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml). In the folder containing the archive, install the three commands and launch a disposable demo.

```sh
npm install -g ./real-elysia886-todo-tree-mcp-0.4.0.tgz
todo-tree-marks demo --lang en
```

Open the private link from the terminal. Pick a mark, inspect the source, then reattach it to another line. Its previous evidence stays in the timeline. Stop the demo with Ctrl+C. In the project you want to review, run `todo-tree-marks serve` and point your client at `todo-tree-mcp` with the same absolute project path. The default `manual` mode asks before every agent write. [Set up Claude Code or another client](docs/AGENT_MARKS.md).

**Continue in another clone.** Run `todo-tree-marks doctor` in each project. In the [Agent Inbox](docs/AGENT_MARKS.md#handoff-between-clones), select marks, edit the export preview, then import the file in the second project. Confirm moves before attaching a new location. The [optional CI review](docs/REVIEW_CI.md) checks a separate minimal manifest against the target commit.

**Upgrading from 1.3.1** Keep your current workspace and private store. Back up the closed database, install Agent 0.4.0 and check the reported version and policy. [Rollback steps](docs/COMPATIBILITY.md).

**Upgrading from 1.3.0** Each working directory now has a private store tied to its filesystem identity. Before creating new marks, verify ownership and run `todo-tree-marks import` in the original project to copy its history. Existing approvals and automatic policies stay behind. [Migration and recovery](docs/COMPATIBILITY.md).

## Try it in VS Code

Find code tasks by owner, priority and deadline. Review staged changes before a commit, then reuse the query on a pull request or from an MCP client.

![Light theme with sample tasks, query controls, staged review and Git history](resources/inbox-en.png)

Open the latest successful `main` build in [GitHub Actions](https://github.com/real-Elysia886/Todo-Tree-Next/actions/workflows/ci.yml). Under Artifacts, download and extract your platform package. For a browser demo, download `todo-tree-next-demo` and open `demo-light.html` for English or `demo.html` for Chinese.

Install the VSIX for your OS and architecture using **Extensions · Install from VSIX** in VS Code 1.120 or later. The package includes its native scanner. Git features require a local Git installation.

Add a comment to a source file.

```ts
// TODO P1 Cover expired sessions @lin #auth
// FIXME P2 Handle duplicate callbacks @chen #payments due:2030-09-01
```

1. Run **Todo Tree · Open Dashboard**. Search for `is:active owner:lin label:auth`. Press `/` to focus search, use the arrow keys to navigate and press Enter on a row to open it. Pin frequent searches, apply them to the tree or copy all matches as a Markdown checklist.
2. On a task line, press `Ctrl+.` or `⌘.` to change priority or toggle a Markdown checkbox. These edits support Undo. Save when ready.
3. Stage the file and then change P1 to P3 in the working copy. **Scan Staged Files** opens the read-only P1 snapshot. **Review Staged TODOs** evaluates added lines in the index, even after the working copy changes.
4. Save and stage the P3 change, then review again. The default rule clears the first task and still flags any other urgent or overdue additions.

**Find Task** opens the quick picker. Switch between tree, flat and tags-only views or keep using the original highlighting and grouping commands.

## Pick the right source

| Command or scope | What it reads |
| --- | --- |
| Workspace | Files on disk overlaid with open documents by default. Current file, open files and disk-only modes are available |
| Scan Changed Files | Working files on disk reported by Git, including untracked files |
| Scan Staged Files | Whole files from the Git index, identified by object ID |
| Review Staged TODOs | Added and removed lines in the staged patch. Only unfinished additions count toward the threshold |
| Export TODO Debt Report | Committed changes from the merge base with a selected ref to HEAD, as Markdown or JSON |

## Query examples

Different fields combine with AND. Repeated values of the same field combine with OR. Use a leading minus to exclude matches. Quote phrases containing spaces.

| Query | Result |
| --- | --- |
| `is:urgent is:overdue` | Unfinished P0, P1 or overdue tasks |
| `owner:lin is:active -path:vendor` | Lin’s active tasks outside vendor paths |
| `label:api is:unassigned` | Unowned active API work |
| `tag:FIXME tag:BUG file:auth text:"refresh token"` | Find a phrase in matching files and tags |
| `priority:P2 due:upcoming` | Unfinished P2 work with a future deadline |
| `status:open` or `status:done` | Unchecked or checked Markdown items. Ordinary comments have status `unknown` |

Paths in queries are relative to the containing workspace folder. Text searches use each task's own comment. Two tasks on one line can have different owners and priorities. A checked list item remains complete even if its description includes TODO.

Use `P0` through `P3`, `TODO!` for P0, `TODO?` for P2, `@owner`, `#label` and `due:YYYY-MM-DD`. Deadlines use UTC days. `is:active` includes ordinary comments. Besides exact dates, `due:today`, `due:none` and `due:overdue` are supported.

With `todo-tree.tree.autoRefresh` enabled, the extension groups disk changes from terminals and coding assistants into a single refresh. After staging again, refresh the staged snapshot explicitly.

## Check a Git patch

```sh
npm ci --prefix mcp
npm run mcp:build
npm run --silent review -- --staged
npm run --silent review -- --base origin/main --query "is:urgent" --max 0 --format sarif > review.sarif
```

The CLI only needs Node.js, its package dependencies and Git. Use `--root` for another repository. The default rule is `is:urgent is:overdue` with a maximum of zero. Removing tasks never offsets an addition. Exit codes are `0` for pass, `1` for review and `2` for input or execution errors. The equivalent editor settings are `todo-tree.review.query` and `todo-tree.review.max`. See the [CLI and MCP guide](mcp/README.md) for configuration and working examples.

## Build, preview and verify

Use Node.js 22.17+, npm, Git and a stable Rust toolchain with rustfmt and Clippy. From this repository run the following commands.

```sh
npm ci
npm ci --prefix mcp
npm run verify
npm run preview
npm run package:vsix
```

- Press F5 in VS Code for a development host. Open `output/playwright/demo-light.html` or `demo.html` in a browser for a standalone preview with sample data. Pick **Review staged**, then **Simulate staging P3**. The demo evaluates an embedded patch locally without reading your workspace.
- `npm run verify` checks Rust, strict TypeScript, lint, formatting, extension tests, compiled MCP and CLI integration tests, then bundles the extension.
- Set `VSCODE_EXECUTABLE` to the absolute path of the desktop executable. `npm run test:vsix` packages, compares the compiled assets byte for byte and runs an isolated host against the extracted VSIX.
- `npm run test:all` also verifies the installed Agent package, the browser workbench and all twelve regression cases in a desktop host. Use local Chrome or Edge and set `VSCODE_EXECUTABLE`. See the [v1.4.0 verification matrix](docs/RELIABILITY.md).
- The default `auto` engine tries Rust and falls back to ripgrep for unsupported features such as multiline regex. Choose `rust` to surface failures explicitly. The default file limit is 1 MiB.
- Git history and agent context require a trusted workspace. Read the [agent interface](docs/AGENT_INTERFACE.md) before connecting a client that may receive source excerpts.

On a Windows x64 synthetic fixture with 5,000 files, the median repeat workspace scan fell from 150.42 ms to 60.02 ms across 21 paired runs. [See the protocol, raw samples and limitations](docs/BENCHMARK.md).

[Compatibility](docs/COMPATIBILITY.md) · [Changelog](CHANGELOG.md) · [MIT license](License.txt)

Derived from Gruntfuggly’s [Todo Tree](https://github.com/Gruntfuggly/todo-tree).
