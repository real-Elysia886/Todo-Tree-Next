//! Read file creation times in one Git walk. Filenames are NUL-delimited,
//! so spaces, tabs, newlines, and names resembling status codes are data.
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};

type Targets = HashMap<String, Vec<String>>;

pub fn file_ages(
    root: &Path,
    paths: impl Iterator<Item = String>,
    now: u64,
) -> HashMap<String, u64> {
    let mut targets = Targets::new();
    for name in paths {
        targets.entry(name.clone()).or_insert_with(|| vec![name]);
    }
    if targets.is_empty() {
        return HashMap::new();
    }
    // A shallow boundary looks like an initial commit to git log. Omit ages
    // that cannot be established without the missing parent history.
    let shallow = Command::new("git")
        .current_dir(root)
        .args(["rev-parse", "--git-path", "shallow"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| {
            std::fs::read_to_string(root.join(String::from_utf8_lossy(&out.stdout).trim_end())).ok()
        })
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect::<HashSet<_>>();
    let Ok(mut child) = Command::new("git")
        .current_dir(root)
        .args([
            "log",
            "--no-color",
            "--no-ext-diff",
            "--format=%ct:%H",
            "--name-status",
            "-z",
            "--diff-filter=AR",
            "--find-renames",
            "--relative",
            "--",
            ".",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return HashMap::new();
    };
    let Some(output) = child.stdout.take() else {
        let _ = child.wait();
        return HashMap::new();
    };
    // Limit the optional history walk even when Git has not emitted a single
    // record. Reap the process on timeout and keep only proven creation dates.
    let (finished, done) = std::sync::mpsc::channel();
    let timeout = std::env::var("TODO_TREE_GIT_TIMEOUT_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|&ms| ms > 0)
        .unwrap_or(15_000);
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let _ = done.recv_timeout(std::time::Duration::from_millis(timeout));
            let _ = child.kill();
            let _ = child.wait();
        });
        let ages = read_ages(BufReader::new(output), &mut targets, now, &shallow);
        let _ = finished.send(());
        ages
    })
}

fn read_ages(
    input: impl BufRead,
    targets: &mut Targets,
    now: u64,
    shallow: &HashSet<String>,
) -> HashMap<String, u64> {
    let mut ages = HashMap::new();
    let mut parts = input
        .split(0)
        .map_while(Result::ok)
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
    let mut timestamp = None;
    while !targets.is_empty() {
        let Some(field) = parts.next() else { break };
        let token = field.trim_start_matches('\n');
        if token == "A" {
            let Some(file) = parts.next() else { break };
            let names = targets.remove(&file);
            if let Some(created) = timestamp {
                for key in names.into_iter().flatten() {
                    ages.insert(key, now.saturating_sub(created) / 86400);
                }
            }
        } else if token.starts_with('R') {
            let (Some(from), Some(to)) = (parts.next(), parts.next()) else {
                break;
            };
            if let Some(names) = targets.remove(&to) {
                targets.entry(from).or_default().extend(names);
            }
        } else if let Some((date, id)) = token.split_once(':') {
            if shallow.contains(id) {
                timestamp = None;
            } else {
                timestamp = date.parse::<u64>().ok();
            }
        } else if let Ok(epoch) = token.parse::<u64>() {
            timestamp = Some(epoch);
        }
    }
    ages
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_renames_and_stops_at_latest_creation() {
        let records="259200\0\nR100\0a\nb\0中 foo\0A\0R098\0A\x001234\x00172800\0\nR064\0old\0a\nb\x0086400\0\nA\0old\0";
        let mut paths = Targets::from_iter(
            ["中 foo", "R098", "1234", "untracked"]
                .map(|path| (path.to_owned(), vec![path.to_owned()])),
        );
        let ages = read_ages(records.as_bytes(), &mut paths, 345600, &HashSet::new());
        assert_eq!(ages["中 foo"], 3);
        assert_eq!(ages["R098"], 1);
        assert_eq!(ages["1234"], 1);
        assert!(!ages.contains_key("untracked"));
    }
    #[test]
    fn path_reuse_and_future_timestamps() {
        let records = b"259200\0\nA\0x\x00100\0\nA\0x\0";
        let mut paths = Targets::from([("x".to_owned(), vec!["x".to_owned()])]);
        assert_eq!(
            read_ages(&records[..], &mut paths, 12345, &HashSet::new())["x"],
            0
        );
    }
}
