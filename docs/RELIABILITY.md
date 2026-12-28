# Release checks for 1.4.0

The original 31-case baseline is [517d09c](https://github.com/real-Elysia886/Todo-Tree-Next/commit/517d09c). The checks below cover the 31 findings in the 11:43 review. The twelve P1 cases are A01–A05, G01–G04, S01, E01 and E02. A green portable run alone covers only ten of them.

The upgrade baseline is [1.3.1](https://github.com/real-Elysia886/Todo-Tree-Next/commit/f9f894a). See the [additional v1.4.0 checks and results](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/docs/v1.4.0/RESULTS.md). CI selects Node 24 for the matrix and Node 22.17.0 for a separate Linux compatibility job. The JavaScript runtime used by a GitHub Action is independent of the Node version selected for project commands.

## Reproduce the release checks

Use a clean clone, Node.js 22.17+, Git, stable Rust with rustfmt and Clippy, Chrome or Edge and desktop VS Code. Set `VSCODE_EXECUTABLE` to the desktop executable. Install dependencies in both directories. Tests use disposable source files, editor profiles and private stores. Never provide a production database.

```sh
npm ci
npm ci --prefix mcp
npm run test:all
npm run preview
```

`test:all` runs the Rust, TypeScript, extension and MCP checks, builds the workbench and Agent archive, tests the unpacked native VSIX in a desktop host and runs the twelve-case regression suite. The final JSON must name the checked-out commit, contain twelve successful records and have empty `failed` and `skipped` arrays. Check the Git status separately. The commit alone does not identify a locally modified build.

Run `npm run test:host` and `npm run test:vsix` in **separate** clean clones after installing dependencies to check that neither command relies on old build products. The first loads a development bundle. The second verifies and extracts the packaged extension. Both exercise single-folder and multi-root workspaces. They require the same desktop executable.

For a server without a desktop, run `npm run verify` and `node scripts/p1-regression.mjs --project . --headless`. The JSON explicitly lists the two omitted editor cases. Use `npm run test:p1` after a full desktop build for the release gate. CI runs the portable checks on Linux, Windows and macOS. Linux also runs the browser checks, opens the packaged extension in VS Code under Xvfb and runs the full twelve-case suite. Each platform checks the packaged files against the build inputs before upload.

## 01 · Project identity and authorization

| ID | Condition | Automated evidence |
| --- | --- | --- |
| A01 | Replacing a project or Git directory, a second worktree and a move isolate history and grants. Checkout and fetch preserve identity. An explicit copy keeps the old database intact. | [Ownership and migration](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts) |
| A02 | Recheck actor, operation, source, position, policy revision and version on approval. A successful grant is consumed once. | [Authorization](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts), [prompts and expiry](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/marks.test.ts) |
| A06 | Same-name agents have distinguishable session references. Only the selected request is approved. | [Browser approval flow](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/workbench.browser.mjs) |

## 02 · Location and handoff

| ID | Condition | Automated evidence |
| --- | --- | --- |
| A03 | Repeated statements and braces require review after edits. Reordering functions must not silently retarget the mark. Unique code with stable context follows an insertion. | [Function swap](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/p1-regression.mjs), [location cases](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts) |
| A04 | Reattaching or reopening starts another round. The old evidence is readable only as history. A changed source expires the current verification. | [Evidence tests](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts), [browser](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/workbench.browser.mjs) |
| A05 | Coalesce retries and track a second reporter. Link a recurrence without reviving dismissed findings. | [Independent connections and retries](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts) |
| A07 | A duplicate from another page or filter opens the returned ID. Review and removal affect only that ID. | [Browser pagination](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/workbench.browser.mjs) |
| A10 | Local snapshots and exact selection previews are independent. Validate single and multiline UTF-16 selections, emoji and omitted adjacent text. | [Four privacy combinations](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts) |

## 03 · Git review and task interpretation

| ID | Condition | Automated evidence |
| --- | --- | --- |
| G01 | Read the configuration blob from the same index or commit as the patch, including an unborn branch, subdirectory, deletion or explicit override. | [Snapshot review](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts) |
| G02 | Distinguish a passing review, a finding and a bad rule by CLI exits 0, 1 and 2. Reject invalid MCP filters. | [CLI and stdio](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts), [portable regressions](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/p1-regression.mjs) |
| G03 | A later P0 on a line must block even when the first task is P3. Keep each task's own owner and column through scanning and export. | [Native and MCP](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts), [editor](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs), [export](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/test/treeIndex.test.js) |
| G04 | Preserve explicit TODOs inside unchecked lists with checkbox tags disabled. Avoid a second task for completed descriptions. | [Tag combinations](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts) |
| S01 | Canonicalize upper-case completed boxes in lists, comments and plain lines. Omit completed tasks from urgent, unassigned and overdue counts. | [Native context](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/agentContextContract.test.ts) |
| S02 | Validate the legacy and current schema on the same source. | [Schema checks](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/agentContextContract.test.ts), [client migration](AGENT_INTERFACE.md) |
| S03 | Recognize valid dates next to Chinese punctuation and full-width spaces, skip invalid dates and use UTC boundaries. | [Matcher](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scanner/src/matcher.rs), [context](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/agentContextContract.test.ts), [query tests](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/test/inbox.test.js) |
| S04 | Match workspace-relative paths and individual task text regardless of the parent directory. Compute filters from the scanner's canonical paths even when the launcher uses a directory alias. | [MCP and CLI](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts), [directory alias](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/scannerConcurrency.test.ts), [desktop](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs) |

## 04 · Desktop compatibility

| ID | Condition | Automated evidence |
| --- | --- | --- |
| E01 | Offer edits for genuine comments and checklists. Withhold them on assignments, optional chaining, strings, templates and ambiguous lines. Exercise apply and undo without saving. | [Code actions](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs), [desktop regressions](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/p1-host.cjs) |
| E02 | Apply root-relative includes and excludes to each root in scans, dirty buffers and the index. Patch review remains independent of globs. | [Two-folder workspace](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs), [separator checks](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/test/tests.js) |
| E03 | Invalid grouping and subtag patterns report a useful error and preserve the last successful view. A corrected scan succeeds. | [Host error recovery](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs) |
| E04 | Settings retain the selected source. The staged version, saved file and unsaved editor have distinct priorities. | [Scope checks](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs) |
| E05 | Keep notebook cell URI fragments separate through update, removal and export in all three views. | [Tree tests](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/test/treeIndex.test.js) |
| E06 | Resolve saved visible files off the extension thread. Check over 500 marks, ambiguous locations, switching and dirty buffers. Print refresh P50, P95 and event-loop timer gaps. | [Fixture](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/test-host.cjs), [host measurements](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/host-suite.cjs) |

## 05 · Long sessions and compatibility

| ID | Condition | Automated evidence |
| --- | --- | --- |
| A08 | Save 30 multibyte agent restrictions, switch to manual or off, remove a rule and reject stale revisions. | [Browser](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/workbench.browser.mjs), [HTTP policy revisions](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reliability.test.ts) |
| A09 | Show field-specific feedback for empty, multiline and excessive input in both languages and preserve the original value. | [Browser validation](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/workbench.browser.mjs) |
| S05 | Preserve age on staged renames, avoid history inheritance on path reuse and omit unknown ages at a shallow boundary. Exercise a history of more than 1,200 commits. | [Git integration](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts), [history parsing](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scanner/src/history.rs) |
| M01 | Invalidate context on Git changes, build-directory edits and UTC rollover. Compare resource reads and direct calls. Notify annotation subscribers on first write, external edits, atomic replacement, directory recreation and clearing. | [Subscriptions](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/stdio.test.ts), [annotation lifecycle](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/annotations.test.ts), [clock](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts) |
| M02 | Unsubscribe cleanly and handle EOF with a subscription or in-flight scan. The test allows three seconds after EOF. | [Process tests](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/reviewIntegration.test.ts) |
| M03 | Reject blank annotation sources without modifying the file. A supplied source clears only its own records. Legacy writes default to off. | [Annotations](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/annotations.test.ts), [stdio](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/test/stdio.test.ts) |

## 06 · Distribution

| ID | Condition | Automated evidence |
| --- | --- | --- |
| D01 | Match VSIX platform and version, compare the native executable and notices with build inputs, and exclude local notes. | [VSIX inspection](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/package.cjs), [CI fixture](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/.github/workflows/ci.yml) |
| D02 | Build missing dependencies and run both desktop commands independently. | [Build commands](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/package.json), [desktop runner](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/test-host.cjs) |
| D03 | Verify the installed commands, MCP version, demo assets, defaults and migration guidance. Warn about obsolete launcher paths. | [Installed package](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/scripts/package-agent.cjs), [entry check](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/mcp/scripts/check-entry.cjs), [rollback](COMPATIBILITY.md) |

For each release, retain the tested commit, actual package filenames, CI run, test results and any exceptions. Compare downloaded archives with that run. Keep private workbench URLs, database contents and raw conversation IDs out of reports.
