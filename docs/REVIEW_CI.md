# Commit review with Agent marks

[中文说明](#提交审查) · [Agent Inbox](AGENT_MARKS.md) · [Manual workflow](https://github.com/real-Elysia886/Todo-Tree-Next/blob/main/.github/workflows/review.yml)

## Choose the data to share

Use a handoff to share reasons and suggested checks with another person. Use a **review manifest** to check a commit. The latter lists all records in the exporting workspace, including closed marks. It contains references, versions, risk, status, rounds, a target path, line and blob when verifiable, and compact evidence and decision fields. It omits source text, conversations, notes, URLs, approvals and local absolute paths. A relative filename or commit can itself be sensitive. Inspect the preview before sharing.

Run these from the Git root on the target branch with the base history available. Replace the repository and base. Write to a new file outside the worktree. Confirm the exact preview at the interactive prompt.

```sh
todo-tree-marks manifest --repository OWNER/NAME --base origin/main --out ../review.json
todo-tree-check --base origin/main --agent-manifest ../review.json --format json
```

The format is `todo-tree-review` version 1. Scope is `repository`, base is the merge base and head is the full target commit. Limits are 100,000 unique references and 32 MiB. Generation checks the saved file against the Git blob. A dirty file cannot supply a verified location. No Git history is needed for the separate handoff format.

## Decisions and exit codes

| Check | Effect |
| --- | --- |
| No Agent flags | Existing staged or branch TODO policy only |
| Manifest supplied | Report risks as advice. A valid advisory report does not change the TODO exit code |
| `--agent-strict` | Verify the independent approval, the exact bytes, expected scope, commit pair, count and each claimed location. Require resolution or a scoped exception for each risk at or above the threshold |
| `--agent-min-risk high` | Include high and critical. The default is critical. The stricter of the approved and requested rules wins. Supported levels ascend from low, normal, high to critical |
| `--agent-receipt FILE` | In verified strict mode, write a new summary of the Agent decision and print its SHA-256 to stderr. The TODO policy can fail independently |

Exit 0 means the enabled policies passed. Exit 1 means the TODO policy or strict Agent review blocked. Exit 2 means a required input was missing, malformed, mismatched or unverifiable. A valid approved count of zero is distinct from a missing manifest. JSON and Markdown summarize all blockers. SARIF adds source annotations only for verified locations and retains the Agent summary in `runs[0].properties.agent`.

An open, accepted, pending, deferred, unlocated or stale critical item cannot pass on an Agent report alone. Obtain a passing check on the current round, file and commit, followed by an individual human resolution. For a justified dismissal, record a local human reason and explicitly add `--exception ID=duplicate` when generating this review. Other codes are `false-positive`, `accepted-risk` and `out-of-scope`. Each exception binds to this merge base and target. A new commit requires a fresh manifest and review.

## Establish trust outside the change

1. A maintainer checks the full record set and any exceptions, then approves the raw file digest and the expected repository, scope, count, base, head and threshold through a trusted channel. Calculate the **raw file** SHA-256 with `sha256sum review.json` or `Get-FileHash -Algorithm SHA256 review.json`. Do not use the surrounding ZIP digest. Do not derive the approval from the PR, the supplied JSON or a sidecar in the same artifact.
2. From the trusted default branch dispatch **Reviewed Agent manifest**. Supply a same-repository run ID whose `agent-review` artifact contains `review.json` at its root. Alternatively supply the exact bytes of a small public file as base64 in `inline`. Use only one of these inputs. Base64 offers no privacy. For a synthetic test select `exercise` to suppress receipts. The workflow runs checker code from the default branch and reads the target checkout as data. It takes the reviewer from the workflow actor and the repository from GitHub. It does not change branch protection or install a required check.
3. For another CI system, provide the following JSON as `TODO_TREE_REVIEW_TRUST` only to trusted checker code. Replace every sample value with independently approved inputs. Run `todo-tree-check --root target --base BASE --agent-manifest reviewed/review.json --agent-strict --agent-receipt receipt.json --format json`. Never run PR scripts or install PR dependencies in the approval job.

```json
{"repository":"OWNER/NAME","scope":"repository","base":"FULL_MERGE_BASE","head":"FULL_HEAD","count":2,"sha256":"RAW_FILE_SHA256","minimum":"critical","reviewer":"maintainer"}
```

To display a receipt, get the digest independently from the trusted run log. Set `TODO_TREE_CI_RECEIPT_SHA256` to the lowercase hex digest, then run `todo-tree-marks serve --repository OWNER/NAME --ci-receipt ../receipt.json`. Refresh after changing commits. An earlier commit displays a historical result. The receipt never changes private marks. Strict mode relies on who controls the trusted inputs and checker. It attests only to the declared set. It cannot enumerate private stores on other machines or prove that an external test ran.

## 提交审查

在目标分支的 Git 根目录使用上方两条命令。将仓库名和基准替换为实际值。交接包供人接手，CI 使用独立的 `todo-tree-review` v1 清单。清单覆盖导出工作区内全部标记，包含已关闭项，最多 100,000 个不同引用和 32 MiB。清单只保留检查所需的引用、风险、状态、轮次、可核对的相对位置和复核结论。相对路径和提交也可能敏感，确认后再外发。磁盘内容与目标 Git 对象不一致时，该位置不能放行。

- 没有 Agent 参数时，保留原来的暂存区和分支 TODO 规则。指定清单后默认提示。Agent 规则要求 `--base` 和已提交的目标版本。
- 严格模式使用 `--agent-strict`，默认阻断 `critical`。可用 `--agent-min-risk high` 同时检查高风险和严重风险。授权及命令行阈值取更严格者。接纳、延期、定位不明、证据过期或只有 Agent 自述均不足以放行。请逐条核对同一轮次、文件和提交的通过结果并由人确认解决。
- 人工驳回须先在本地记录原因，导出时逐条指定 `--exception ID=duplicate` 等原因码。另可选 `false-positive`、`accepted-risk`、`out-of-scope`。详细备注保留在本地。例外与合并基点和目标提交绑定。追加提交后须重新检查。
- 通过返回 0，存在阻断项返回 1，必需输入缺失、格式错误、版本不符或来源无法核验返回 2。真实审核过的空清单可以通过。SARIF 只在可靠行标注，其余原因在汇总里。

维护者独立核对覆盖范围、条数、例外、合并基点、目标提交和原始 JSON 的 SHA-256。请勿信任 PR 提供的通过字段、同包摘要或直接从待查清单生成授权。在可信默认分支手动运行 **Reviewed Agent manifest**。提供同仓库运行 ID，制品名为 `agent-review`，根目录放 `review.json`。小型公开文件也可单独用 `inline` 传入原始字节的 base64，编码没有保密作用。演练勾选 `exercise`，不签发回执。工作流使用默认分支的检查程序，把目标提交作为数据读取。其他 CI 可按上方 JSON 示例在可信任务中设置 `TODO_TREE_REVIEW_TRUST`。禁止在该任务执行 PR 提供的脚本。

从可信运行日志独立取得回执摘要，将小写十六进制值设为 `TODO_TREE_CI_RECEIPT_SHA256`，执行 `todo-tree-marks serve --repository OWNER/NAME --ci-receipt ../receipt.json`。切换提交后刷新，旧回执只供查阅。回执只反映 Agent 规则，原有 TODO 规则独立判断。它不修改私有记录。可信度取决于审批者和检查程序。结论仅覆盖已声明范围，无法证明所有人的私有库都没有风险，也无法证明外部测试实际执行过。
