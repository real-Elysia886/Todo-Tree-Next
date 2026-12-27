use crate::config::ScannerConfig;
use crate::matcher::TodoMatcher;
use crate::output::{ScanOutput, TodoItem};
use crate::walker::{read_text, FileWalker};
use anyhow::{anyhow, Context, Result};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::{self, BufRead};
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

#[derive(Debug, Deserialize)]
struct RequestMessage {
    id: u64,
    method: String,
    params: Value,
}

#[derive(Debug, Serialize)]
struct ResponseMessage {
    id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct InitializeParams {
    root: String,
    config: ScannerConfig,
}

#[derive(Debug, Deserialize)]
struct ScanFileParams {
    file: String,
}

struct DaemonState {
    root: PathBuf,
    config: ScannerConfig,
    matcher: TodoMatcher,
    walker: FileWalker,
    // Maps clean absolute path to TodoItems
    cache: HashMap<String, CachedFile>,
    scanned_files: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FileSignature {
    len: u64,
    modified_ns: Option<u128>,
}

struct CachedFile {
    signature: FileSignature,
    items: Vec<TodoItem>,
}

pub fn run_daemon() -> Result<()> {
    let stdin = io::stdin();
    let mut state: Option<DaemonState> = None;

    for line_result in stdin.lock().lines() {
        let line = match line_result {
            Ok(l) => l,
            Err(e) => {
                eprintln!("Daemon: failed to read line: {e}");
                break;
            }
        };

        let request: RequestMessage = match serde_json::from_str(&line) {
            Ok(req) => req,
            Err(e) => {
                eprintln!("Daemon: failed to parse request: {e}");
                continue;
            }
        };

        let response = match handle_request(request.method.as_str(), request.params, &mut state) {
            Ok(result) => ResponseMessage {
                id: request.id,
                result: Some(result),
                error: None,
            },
            Err(err) => ResponseMessage {
                id: request.id,
                result: None,
                error: Some(format!("{err:#}")),
            },
        };

        if let Ok(res_str) = serde_json::to_string(&response) {
            println!("{res_str}");
        }
    }

    Ok(())
}

fn handle_request(method: &str, params: Value, state: &mut Option<DaemonState>) -> Result<Value> {
    match method {
        "initialize" => {
            let init_params: InitializeParams = serde_json::from_value(params)?;
            let root = PathBuf::from(&init_params.root)
                .canonicalize()
                .with_context(|| format!("failed to canonicalize root {}", init_params.root))?;

            let matcher = TodoMatcher::new(&init_params.config)?;
            let walker = FileWalker::new(&root, &init_params.config)?;

            let next_state = DaemonState {
                root,
                config: init_params.config,
                matcher,
                walker,
                cache: HashMap::new(),
                scanned_files: 0,
            };
            // Lazy cold start: a scan-file request must not walk the whole workspace.

            *state = Some(next_state);

            Ok(serde_json::to_value("initialized")?)
        }
        "scan-workspace" => {
            let s = state
                .as_mut()
                .ok_or_else(|| anyhow!("Daemon not initialized"))?;
            let started = Instant::now();
            rebuild_cache(s);

            let mut items = Vec::new();
            let mut matched_files = 0;
            for CachedFile {
                items: file_items, ..
            } in s.cache.values()
            {
                if !file_items.is_empty() {
                    matched_files += 1;
                    items.extend(file_items.clone());
                }
            }

            items.sort_by(|a, b| a.file.cmp(&b.file).then(a.line.cmp(&b.line)));
            let output = ScanOutput {
                workspace: clean_path(&s.root),
                elapsed_ms: started.elapsed().as_millis(),
                scanned_files: s.scanned_files,
                matched_files,
                total_items: items.len(),
                items,
            };

            Ok(serde_json::to_value(&output)?)
        }
        "scan-file" => {
            let s = state
                .as_mut()
                .ok_or_else(|| anyhow!("Daemon not initialized"))?;
            let started = Instant::now();

            let scan_params: ScanFileParams = serde_json::from_value(params)?;
            let file = PathBuf::from(&scan_params.file);
            let file_canon = resolve_file_under_root(&s.root, &file)?;

            let clean_key = clean_path(&file_canon);

            // A targeted request is also an explicit invalidation (e.g. same-size edit).
            s.cache.remove(&clean_key);
            let mut items = Vec::new();
            if file_canon.is_file() && s.walker.is_included(&file_canon) {
                let signature = FileSignature::from_metadata(fs::metadata(&file_canon)?);
                if signature.len <= s.config.max_file_size {
                    if let Some(content) = read_text(&file_canon)? {
                        items = s.matcher.scan_text(&file_canon, &content);
                        s.cache.insert(
                            clean_key,
                            CachedFile {
                                signature,
                                items: items.clone(),
                            },
                        );
                    }
                }
            }

            let output = ScanOutput {
                workspace: clean_path(&s.root),
                elapsed_ms: started.elapsed().as_millis(),
                scanned_files: 1,
                matched_files: usize::from(!items.is_empty()),
                total_items: items.len(),
                items,
            };

            Ok(serde_json::to_value(&output)?)
        }
        "agent-context" => {
            let s = state
                .as_mut()
                .ok_or_else(|| anyhow!("Daemon not initialized"))?;
            rebuild_cache(s);
            let items = s.cache.values().flat_map(|file| &file.items).collect();
            let context = crate::build_agent_context(&s.root, items);
            Ok(serde_json::to_value(&context)?)
        }
        other => Err(anyhow!("unknown daemon method {other}")),
    }
}

fn rebuild_cache(state: &mut DaemonState) {
    let paths = state.walker.collect_files(&state.config);
    state.scanned_files = paths.len();
    // Move unchanged entries into the next snapshot. Removed files fall out automatically.
    let mut next = HashMap::with_capacity(paths.len());
    let mut changed = Vec::new();
    for entry in paths {
        // ignore reuses the metadata returned during enumeration on Windows.
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let signature = FileSignature::from_metadata(metadata);
        if signature.len > state.config.max_file_size {
            continue;
        }
        let key = clean_path(entry.path());
        if let Some(cached) = state.cache.remove(&key) {
            if signature.modified_ns.is_some() && cached.signature == signature {
                next.insert(key, cached);
                continue;
            }
        }
        changed.push((key, entry.into_path(), signature));
    }
    let matcher = &state.matcher;
    let scanned: Vec<_> = changed
        .into_par_iter()
        .filter_map(|(key, path, signature)| {
            let content = read_text(&path).ok()??;
            let items = matcher.scan_text(&path, &content);
            Some((key, CachedFile { signature, items }))
        })
        .collect();
    next.extend(scanned);
    state.cache = next;
}

impl FileSignature {
    fn from_metadata(metadata: fs::Metadata) -> Self {
        let modified_ns = metadata
            .modified()
            .ok()
            .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos());
        Self {
            len: metadata.len(),
            modified_ns,
        }
    }
}

fn resolve_file_under_root(root: &Path, file: &Path) -> Result<PathBuf> {
    let candidate = if file.is_absolute() {
        file.to_path_buf()
    } else {
        root.join(file)
    };

    let resolved = match candidate.canonicalize() {
        Ok(path) => path,
        Err(_) => {
            let parent = candidate
                .parent()
                .unwrap_or(root)
                .canonicalize()
                .with_context(|| {
                    format!("failed to canonicalize parent for {}", candidate.display())
                })?;
            let name = candidate
                .file_name()
                .ok_or_else(|| anyhow!("failed to resolve file name {}", candidate.display()))?;
            parent.join(name)
        }
    };

    if !resolved.starts_with(root) {
        return Err(anyhow!(
            "refusing to scan file outside root: {} is outside {}",
            resolved.display(),
            root.display()
        ));
    }

    Ok(resolved)
}

fn clean_path(path: &Path) -> String {
    path.display()
        .to_string()
        .trim_start_matches("\\\\?\\")
        .to_string()
}
