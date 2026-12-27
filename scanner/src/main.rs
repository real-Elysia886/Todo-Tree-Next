mod config;
mod daemon;
mod history;
mod matcher;
mod output;
mod walker;

use anyhow::{bail, Context, Result};
use config::ScannerConfig;
use matcher::TodoMatcher;
use output::{AgentContext, AgentSummary, AgentTodoItem, ScanOutput, TodoItem};
use rayon::prelude::*;
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use walker::{read_single_file, FileWalker};

fn main() {
    if let Err(error) = run() {
        eprintln!("{error:#}");
        std::process::exit(1);
    }
}

fn run() -> Result<()> {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        bail!("missing command: daemon, scan-workspace, scan-file, agent-context, or benchmark");
    }

    let command = args[1].as_str();

    if command == "daemon" {
        return daemon::run_daemon();
    }

    let root = required_arg(&args, "--root")?;
    let config_path = required_arg(&args, "--config")?;
    let config = ScannerConfig::from_path(Path::new(&config_path))?;

    let output = match command {
        "scan-workspace" => scan_workspace(Path::new(&root), &config)?,
        "scan-file" => {
            let file = required_arg(&args, "--file")?;
            scan_file(Path::new(&root), Path::new(&file), &config)?
        }
        "agent-context" => {
            let mut context = agent_context(Path::new(&root), &config)?;
            match optional_arg(&args, "--schema-version").as_deref() {
                Some("1") => {
                    context.schema_version = 1;
                    for item in &mut context.items {
                        if item.recommended_action == "completed" {
                            item.recommended_action = "schedule-maintenance".to_string();
                        }
                    }
                }
                Some("2") | None => (),
                _ => bail!("Unsupported schema version"),
            }
            println!("{}", serde_json::to_string(&context)?);
            return Ok(());
        }
        "benchmark" => {
            let iterations = optional_arg(&args, "--iterations")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(5);
            run_benchmark(Path::new(&root), &config, iterations)?
        }
        other => bail!("unknown command {other}"),
    };

    println!("{}", serde_json::to_string(&output)?);
    Ok(())
}

fn scan_workspace(root: &Path, config: &ScannerConfig) -> Result<ScanOutput> {
    let started = Instant::now();
    let root = root
        .canonicalize()
        .with_context(|| format!("failed to canonicalize root {}", root.display()))?;
    let matcher = TodoMatcher::new(config)?;
    let walker = FileWalker::new(&root, config)?;
    let paths = walker.collect_files(config);
    let scanned_files = paths.len();

    let file_items: Vec<Vec<TodoItem>> = paths
        .into_par_iter()
        .filter_map(|entry| {
            if entry.metadata().ok()?.len() > config.max_file_size {
                return None;
            }
            let content = walker::read_text(entry.path()).ok()??;
            Some(matcher.scan_text(entry.path(), &content))
        })
        .filter(|items| !items.is_empty())
        .collect();

    let matched_files = file_items.len();
    let mut items = file_items.into_iter().flatten().collect::<Vec<_>>();
    items.sort_by(|a, b| a.file.cmp(&b.file).then(a.line.cmp(&b.line)));

    Ok(ScanOutput {
        workspace: clean_path(&root),
        elapsed_ms: started.elapsed().as_millis(),
        scanned_files,
        matched_files,
        total_items: items.len(),
        items,
    })
}

fn scan_file(root: &Path, file: &Path, config: &ScannerConfig) -> Result<ScanOutput> {
    let started = Instant::now();
    let root = root
        .canonicalize()
        .with_context(|| format!("failed to canonicalize root {}", root.display()))?;
    let file = canonicalize_under_root(&root, file)?;
    let walker = FileWalker::new(&root, config)?;

    let items = if walker.is_included(&file) {
        match read_single_file(&file, config.max_file_size)? {
            Some(content) => TodoMatcher::new(config)?.scan_text(&file, &content),
            None => Vec::new(),
        }
    } else {
        Vec::new()
    };

    Ok(ScanOutput {
        workspace: clean_path(&root),
        elapsed_ms: started.elapsed().as_millis(),
        scanned_files: 1,
        matched_files: usize::from(!items.is_empty()),
        total_items: items.len(),
        items,
    })
}

fn agent_context(root: &Path, config: &ScannerConfig) -> Result<AgentContext> {
    let output = scan_workspace(root, config)?;
    Ok(build_agent_context(
        Path::new(&output.workspace),
        output.items.iter().collect(),
    ))
}

fn build_agent_context(root: &Path, tasks: Vec<&TodoItem>) -> AgentContext {
    let root_path = clean_path(root);
    let root = Path::new(&root_path);
    let mut last_file = String::new();
    let mut source_lines: Vec<String> = Vec::new();
    let now = now_secs();
    let today = (now / 86_400) as i64;
    let mut sources = HashMap::new();
    let git_status = collect_git_status(root, &mut sources);
    let ages = git_status
        .as_ref()
        .map(|_| {
            history::file_ages(
                root,
                tasks
                    .iter()
                    .map(|task| relative_path(root, Path::new(&task.file)))
                    .filter_map(|name| match sources.get(&name) {
                        Some(path) => path.clone(),
                        None => Some(name),
                    }),
                now,
            )
        })
        .unwrap_or_default();
    let mut items: Vec<(i64, AgentTodoItem)> = tasks
        .into_iter()
        .map(|item| {
            let relative_path = relative_path(root, Path::new(&item.file));
            let git = git_status
                .as_ref()
                .and_then(|status| status.get(&relative_path))
                .cloned();
            let age_days = match sources.get(&relative_path) {
                Some(Some(path)) => ages.get(path),
                Some(None) => None,
                None => ages.get(&relative_path),
            }
            .copied();
            if last_file != item.file {
                source_lines = fs::read_to_string(&item.file)
                    .map(|text| text.lines().map(String::from).collect())
                    .unwrap_or_default();
                last_file.clone_from(&item.file);
            }
            let overdue = item.tag != "[x]"
                && item
                    .due_date
                    .as_ref()
                    .and_then(|date| parse_date_days(date))
                    .map(|due| due < today)
                    .unwrap_or(false);
            let score = recommendation_score(item, git.as_deref(), age_days, overdue);

            (
                score,
                AgentTodoItem {
                    id: format!(
                        "{}:{}:{}:{}",
                        relative_path, item.line, item.column, item.tag
                    ),
                    file: item.file.clone(),
                    relative_path,
                    line: item.line,
                    column: item.column,
                    tag: item.tag.clone(),
                    priority: item.priority.clone(),
                    severity: item.severity.clone(),
                    assignee: item.assignee.clone(),
                    due_date: item.due_date.clone(),
                    labels: item.labels.clone(),
                    git_status: git,
                    age_days,
                    text: item.text.clone(),
                    context: item.context.clone(),
                    context_snippet: context_snippet(&source_lines, item.line, 2)
                        .unwrap_or_else(|| item.context.clone()),
                    recommended_order: 0,
                    recommended_action: recommended_action(item, overdue),
                },
            )
        })
        .collect();

    items.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.file.cmp(&b.1.file))
            .then_with(|| a.1.line.cmp(&b.1.line))
    });

    let mut agent_items: Vec<AgentTodoItem> = Vec::with_capacity(items.len());
    for (index, (_, mut item)) in items.into_iter().enumerate() {
        item.recommended_order = index + 1;
        agent_items.push(item);
    }

    let summary = AgentSummary {
        total: agent_items.len(),
        high_priority: agent_items
            .iter()
            .filter(|item| item.tag != "[x]" && (item.priority == "P0" || item.priority == "P1"))
            .count(),
        overdue: agent_items
            .iter()
            .filter(|item| {
                item.tag != "[x]"
                    && item
                        .due_date
                        .as_ref()
                        .and_then(|date| parse_date_days(date))
                        .map(|due| due < today)
                        .unwrap_or(false)
            })
            .count(),
        unassigned: agent_items
            .iter()
            .filter(|item| item.tag != "[x]" && item.assignee.is_none())
            .count(),
        changed_in_current_branch: agent_items
            .iter()
            .filter(|item| item.git_status.is_some())
            .count(),
    };

    AgentContext {
        schema_version: 2,
        workspace: root_path,
        generated_at: now,
        summary,
        items: agent_items,
    }
}

fn clean_path(path: &Path) -> String {
    path.display()
        .to_string()
        .trim_start_matches("\\\\?\\")
        .to_string()
}

fn canonicalize_under_root(root: &Path, file: &Path) -> Result<PathBuf> {
    let file = file
        .canonicalize()
        .with_context(|| format!("failed to canonicalize file {}", file.display()))?;
    if !file.starts_with(root) {
        bail!(
            "refusing to scan file outside root: {} is outside {}",
            file.display(),
            root.display()
        );
    }
    Ok(file)
}

fn required_arg(args: &[String], name: &str) -> Result<String> {
    args.windows(2)
        .find(|pair| pair[0] == name)
        .map(|pair| pair[1].clone())
        .with_context(|| format!("missing required argument {name}"))
}

fn optional_arg(args: &[String], name: &str) -> Option<String> {
    args.windows(2)
        .find(|pair| pair[0] == name)
        .map(|pair| pair[1].clone())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn relative_path(root: &Path, file: &Path) -> String {
    file.strip_prefix(root)
        .unwrap_or(file)
        .display()
        .to_string()
        .replace('\\', "/")
}

fn collect_git_status(
    root: &Path,
    sources: &mut HashMap<String, Option<String>>,
) -> Option<HashMap<String, String>> {
    let mut map = HashMap::new();
    let prefix = Command::new("git")
        .current_dir(root)
        .args(["rev-parse", "--show-prefix"])
        .output()
        .ok()?;
    if !prefix.status.success() {
        return None;
    }
    let prefix = String::from_utf8_lossy(&prefix.stdout);
    let prefix = prefix.trim_end_matches(['\r', '\n']);
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .arg("status")
        .arg("--porcelain")
        .arg("--untracked-files=all")
        .args(["-z", "--", "."])
        .output();

    let Ok(output) = output else {
        return None;
    };
    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let records: Vec<&str> = text
        .split('\0')
        .filter(|record| !record.is_empty())
        .collect();
    let mut index = 0;
    while index < records.len() {
        let record = records[index];
        if record.len() < 4 {
            index += 1;
            continue;
        }

        let status = &record[0..2];
        let rel = record[3..].to_string();
        if let Some(key) = rel.strip_prefix(prefix) {
            if status.starts_with('R') {
                sources.insert(
                    key.to_owned(),
                    records
                        .get(index + 1)
                        .and_then(|old| old.strip_prefix(prefix))
                        .map(str::to_owned),
                );
            } else if status.starts_with(['A', 'C', '?']) {
                sources.insert(key.to_owned(), None);
            }
        }
        if (status.starts_with('R') || status.starts_with('C')) && index + 1 < records.len() {
            index += 1;
            // The second NUL-delimited name is the old path.
        }

        if !status.contains('D') {
            if let Some(key) = rel.strip_prefix(prefix) {
                map.insert(key.to_owned(), git_status_label(status));
            }
        }
        index += 1;
    }

    Some(map)
}

fn git_status_label(status: &str) -> String {
    if status == "??" {
        return "untracked".to_string();
    }

    let mut chars = status.chars();
    let index = chars.next().unwrap_or(' ');
    let worktree = chars.next().unwrap_or(' ');
    if index != ' ' && worktree != ' ' {
        "staged+modified".to_string()
    } else if index != ' ' {
        "staged".to_string()
    } else if worktree != ' ' {
        "modified".to_string()
    } else {
        "clean".to_string()
    }
}

fn context_snippet(lines: &[String], line: usize, radius: usize) -> Option<String> {
    if line == 0 || line > lines.len() {
        return None;
    }
    let start = line.saturating_sub(radius + 1);
    let end = usize::min(lines.len(), line + radius);
    Some(lines[start..end].join("\n"))
}

fn recommendation_score(
    item: &TodoItem,
    git_status: Option<&str>,
    age_days: Option<u64>,
    overdue: bool,
) -> i64 {
    if item.tag == "[x]" {
        return -1;
    }
    let priority = match item.priority.as_str() {
        "P0" => 100,
        "P1" => 75,
        "P2" => 45,
        "P3" => 20,
        _ => 5,
    };
    let git = if git_status.is_some() { 25 } else { 0 };
    let due = if overdue {
        40
    } else if item.due_date.is_some() {
        10
    } else {
        0
    };
    let owner = if item.assignee.is_none() { 10 } else { 0 };
    let age = age_days
        .map(|days| i64::min(days as i64 / 14, 30))
        .unwrap_or(0);
    priority + git + due + owner + age
}

fn recommended_action(item: &TodoItem, overdue: bool) -> String {
    if item.tag == "[x]" {
        return "completed".to_string();
    }
    if overdue || item.priority == "P0" {
        "fix-first".to_string()
    } else if item.priority == "P1" {
        "review-before-merge".to_string()
    } else if item.assignee.is_none() {
        "triage-owner".to_string()
    } else if item.tag == "FIXME" || item.tag == "BUG" {
        "investigate-risk".to_string()
    } else {
        "schedule-maintenance".to_string()
    }
}

fn parse_date_days(date: &str) -> Option<i64> {
    let mut parts = date.split('-');
    let year = parts.next()?.parse::<i64>().ok()?;
    let month = parts.next()?.parse::<i64>().ok()?;
    let day = parts.next()?.parse::<i64>().ok()?;
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let max_day = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if date.len() != 10
        || date.as_bytes()[4] != b'-'
        || date.as_bytes()[7] != b'-'
        || parts.next().is_some()
        || !(1..=12).contains(&month)
        || !(1..=max_day).contains(&day)
    {
        return None;
    }
    Some(days_from_civil(year, month, day))
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - if month <= 2 { 1 } else { 0 };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let month_prime = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * month_prime + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn run_benchmark(root: &Path, config: &ScannerConfig, iterations: u32) -> Result<ScanOutput> {
    if iterations == 0 {
        bail!("iterations must be positive");
    }
    let mut times: Vec<u128> = Vec::with_capacity(iterations as usize);
    let mut last_output = None;

    for _ in 0..iterations {
        let output = scan_workspace(root, config)?;
        times.push(output.elapsed_ms);
        last_output = Some(output);
    }

    let mut output = last_output.unwrap();
    let min = *times.iter().min().unwrap_or(&0);
    let max = *times.iter().max().unwrap_or(&0);
    let avg = times.iter().sum::<u128>() / iterations as u128;

    // Report benchmark stats via elapsed_ms = avg, workspace field carries full stats
    output.elapsed_ms = avg;
    output.workspace = format!(
        "{} [benchmark: {}x, avg={}ms, min={}ms, max={}ms]",
        output.workspace, iterations, avg, min, max
    );

    Ok(output)
}
