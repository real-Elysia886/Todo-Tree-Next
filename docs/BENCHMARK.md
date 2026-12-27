# 扫描性能与复现方法

同机对比以重构前的 `2408767` 为基线。两版均使用 `cargo build --release --locked`，基线取自该提交的 `scanner/` 源码。机器为 Windows 11 x64、i7-14650HX、24 个逻辑处理器，Node.js 22.17.0、Rust 1.99.0、Git 2.54.0.windows.1。两个测试都先预热一轮，再交替调整两版程序的执行顺序。

## 结果

单位均为毫秒，P50 是中位数，P95 采用最近秩法。下表比较相同工作量的端到端墙钟耗时，包含进程通信和 JSON 解析。

| 场景 | 有效轮数 / 版本 | 基线 P50 | 当前 P50 | 基线 P95 | 当前 P95 | P50 降幅 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 新进程首次扫描一个文件 | 21 | 391.81 | 29.94 | 419.61 | 37.17 | 92.4% |
| 新进程首次扫描整个工作区 | 21 | 546.19 | 188.19 | 590.35 | 206.53 | 65.5% |
| 同一进程重复扫描工作区 | 21 | 150.42 | 60.02 | 171.14 | 71.18 | 60.1% |
| 生成 64 个已提交文件的 Agent 上下文 | 11 | 4,345.93 | 261.89 | 4,773.43 | 296.00 | 94.0% |

[工作区原始样本](../bench/windows-x64.json) · [上下文原始样本](../bench/agent-windows-x64.json) · [数据生成器](../bench/generate-corpus.js)

### 工作区

[bench/run.js](../bench/run.js) 在临时目录生成 5,000 个 JavaScript 文件。其中 500 个文件各含一条任务，包含四种标签、行号、优先级和负责人。新进程从启动计时，到初始化、执行第一次请求和解析结果为止。单文件请求与工作区请求分别启动进程。第二次工作区请求使用同一个已预热的进程，文件内容保持不变。

每次请求核对文件数、结果数、文件编号和去重、行号、标签、优先级与负责人。Rust 守护进程现在按需建立索引，单文件请求不再触发完整遍历。工作区刷新仍会检查目录和文件元数据，对文件大小和修改时间均未变化的条目复用解析结果。若外部工具保留修改时间并写入相同长度的新内容，需要重启扫描器使缓存失效。

### Agent 上下文

[bench/agent.js](../bench/agent.js) 创建 64 个文件、两次提交和一次重命名，每轮启动 CLI 获取完整上下文，验证总数、紧急项、路径唯一性、重命名目标、文件年龄、负责人和行号。原实现对不同任务文件逐个启动 Git 历史查询。新实现合并为一次 `git log --name-status -z`，反向跟踪重命名，全部目标解析后提前停止。文件年龄代表 Git 可追溯的文件创建时间，不能直接推断某条注释出现的时间。

## 本地复测

从项目根目录运行。基线压缩包和构建产物放在已忽略的 `scanner/target` 下。首次构建耗时不计入基准。以下示例适用于 PowerShell。

```powershell
npm run scanner:build
$base = Join-Path $PWD "scanner/target/bench-baseline"
New-Item -ItemType Directory -Force -Path $base | Out-Null
git archive --format=zip --output="$base/source.zip" 2408767 scanner
Expand-Archive -LiteralPath "$base/source.zip" -DestinationPath $base -Force
cargo build --release --locked --manifest-path "$base/scanner/Cargo.toml"
$env:BASELINE = "$base/scanner/target/release/todo-scanner.exe"
$env:ROUNDS = "21"
$env:BENCH_OUTPUT = "scanner/target/local-workspace.json"
npm run bench
$env:ROUNDS = "11"
$env:BENCH_OUTPUT = "scanner/target/local-agent.json"
npm run bench:agent
Remove-Item Env:BASELINE,Env:ROUNDS,Env:BENCH_OUTPUT
```

其他系统请将 `BASELINE` 设为对应平台无 `.exe` 后缀的可执行文件。省略 `BASELINE` 时只运行当前版本。省略 `BENCH_OUTPUT` 时结果只写到标准输出。

## 解释边界

- 数据来自单机合成负载。未清空 OS 文件缓存，首次请求只表示新进程。多仓库、海量历史、病毒扫描、慢磁盘和并行负载均可能改变结果。
- 这里比较两个 Rust 版本。未测量 VS Code 绘制、网络、模型推理或用户实际开发耗时。11 轮样本的 P95 等于该组最大值。
- 复测时保留整组样本，并明确标注测试日期和环境。跨机器比较时优先看原始延迟和工作量。
