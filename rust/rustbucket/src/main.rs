//! Rustbucket: a small, dependency-free local coding brain.
//!
//! The binary has two jobs:
//!   1. Deterministic workspace intelligence that works without a model API.
//!   2. A compact local planner/assistant that the Android worker can use when
//!      a hosted model is missing, rate-limited, or simply unnecessary.

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const VERSION: &str = "0.2.0";
const SKIP: &[&str] = &[
    ".git",
    ".gemini",
    "node_modules",
    "target",
    "build",
    ".gradle",
    ".idea",
    "dist",
    "out",
    ".rustbucket",
    ".openhands",
    ".kotlin",
    "bundle",
    "coverage",
    ".cache",
    ".venv",
];
const MAX_TEXT: u64 = 2 * 1024 * 1024;

#[derive(Clone)]
struct FileInfo {
    path: PathBuf,
    rel: String,
    size: u64,
    lines: usize,
    text: Option<String>,
}

struct Hit {
    path: String,
    line: usize,
    snippet: String,
    score: usize,
}

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = env::args().collect();
    args.iter()
        .position(|value| value == name)
        .and_then(|index| args.get(index + 1))
        .cloned()
}

fn has(name: &str) -> bool {
    env::args().any(|value| value == name)
}

fn workspace() -> PathBuf {
    let value = arg("--workspace")
        .or_else(|| env::var("AGENT_CWD").ok())
        .unwrap_or_else(|| ".".into());
    PathBuf::from(value.clone())
        .canonicalize()
        .unwrap_or_else(|_| PathBuf::from(value))
}

fn json(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 8);
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn json_array(values: &[String]) -> String {
    format!(
        "[{}]",
        values
            .iter()
            .map(|value| format!("\"{}\"", json(value)))
            .collect::<Vec<_>>()
            .join(",")
    )
}

fn walk(root: &Path, dir: &Path, files: &mut Vec<FileInfo>) {
    let entries = match fs::read_dir(dir) {
        Ok(value) => value,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if SKIP.contains(&name.as_str()) {
                continue;
            }
            walk(root, &path, files);
            continue;
        }
        if !path.is_file() {
            continue;
        }
        let metadata = match fs::metadata(&path) {
            Ok(value) => value,
            Err(_) => continue,
        };
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let text = if metadata.len() <= MAX_TEXT {
            fs::read(&path)
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())
        } else {
            None
        };
        let lines = text
            .as_ref()
            .map(|value| value.lines().count().max(1))
            .unwrap_or(0);
        files.push(FileInfo {
            path,
            rel,
            size: metadata.len(),
            lines,
            text,
        });
    }
}

fn scan(root: &Path) -> Vec<FileInfo> {
    let mut files = Vec::new();
    walk(root, root, &mut files);
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    files
}

fn language(ext: &str) -> &'static str {
    match ext {
        "rs" => "Rust",
        "kt" | "kts" => "Kotlin",
        "java" => "Java",
        "js" | "mjs" | "cjs" => "JavaScript",
        "ts" | "tsx" => "TypeScript",
        "py" => "Python",
        "go" => "Go",
        "c" | "h" => "C",
        "cc" | "cpp" | "hpp" | "cxx" => "C++",
        "swift" => "Swift",
        "rb" => "Ruby",
        "php" => "PHP",
        "cs" => "C#",
        "sh" | "bash" => "Shell",
        "json" => "JSON",
        "md" => "Markdown",
        "xml" => "XML",
        "gradle" => "Gradle",
        "toml" => "TOML",
        "yml" | "yaml" => "YAML",
        "html" | "htm" => "HTML",
        "css" => "CSS",
        "sql" => "SQL",
        _ => "Other",
    }
}

fn ext(path: &Path) -> String {
    path.extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn is_textual(ext: &str) -> bool {
    matches!(
        ext,
        "rs" | "kt"
            | "kts"
            | "java"
            | "js"
            | "mjs"
            | "cjs"
            | "ts"
            | "tsx"
            | "py"
            | "go"
            | "c"
            | "h"
            | "cc"
            | "cpp"
            | "hpp"
            | "cxx"
            | "swift"
            | "rb"
            | "php"
            | "cs"
            | "sh"
            | "bash"
            | "json"
            | "md"
            | "xml"
            | "gradle"
            | "toml"
            | "yml"
            | "yaml"
            | "html"
            | "htm"
            | "css"
            | "sql"
            | "txt"
    )
}

fn tokenize(value: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            current.push(ch.to_ascii_lowercase());
        } else if !current.is_empty() {
            if current.len() > 1 {
                out.push(current.clone());
            }
            current.clear();
        }
    }
    if current.len() > 1 {
        out.push(current);
    }
    out.sort();
    out.dedup();
    out
}

fn language_counts(files: &[FileInfo]) -> Vec<(String, usize)> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for file in files {
        let lang = language(&ext(&file.path)).to_string();
        *counts.entry(lang).or_insert(0) += 1;
    }
    let mut values: Vec<(String, usize)> = counts.into_iter().collect();
    values.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    values
}

fn todos(files: &[FileInfo], limit: usize) -> Vec<String> {
    let mut out = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        for (number, line) in text.lines().enumerate() {
            let upper = line.to_uppercase();
            if upper.contains("TODO")
                || upper.contains("FIXME")
                || upper.contains("HACK")
                || upper.contains("XXX")
            {
                out.push(format!("{}:{}: {}", file.rel, number + 1, line.trim()));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

fn findings(files: &[FileInfo]) -> Vec<String> {
    let patterns = [
        ("unwrap()", "panic risk: unwrap on a fallible value"),
        ("expect(", "panic risk: expect on a fallible value"),
        ("panic!(", "explicit panic"),
        ("unsafe {", "unsafe block"),
        ("eval(", "dynamic code execution"),
        ("exec(", "process execution"),
        ("system(", "process execution"),
        ("child_process", "process execution"),
        ("rm -rf", "destructive shell command"),
        ("chmod 777", "world-writable permission"),
        ("http://", "plaintext HTTP URL"),
        ("BEGIN PRIVATE KEY", "private key material"),
        ("AKIA", "possible AWS access key"),
        ("ghp_", "possible GitHub token"),
        ("sk-", "possible API token"),
        ("password", "possible secret"),
        ("api_key", "possible secret"),
    ];
    let mut out = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        let extension = ext(&file.path);
        if !is_textual(&extension) {
            continue;
        }
        for (number, line) in text.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            for (needle, label) in patterns {
                if !line.contains(needle) {
                    continue;
                }
                if matches!(needle, "password" | "api_key")
                    && !line.contains('=')
                    && !line.contains(':')
                {
                    continue;
                }
                if line.contains("${{") {
                    continue;
                }
                out.push(format!(
                    "{}:{}: {}: {}",
                    file.rel,
                    number + 1,
                    label,
                    trimmed
                ));
                if out.len() >= 1000 {
                    return out;
                }
            }
        }
        if file.rel.ends_with(".env") {
            out.push(format!("{}: secret-bearing env file", file.rel));
        }
    }
    out
}

fn search(files: &[FileInfo], query: &str, limit: usize) -> Vec<Hit> {
    let tokens = tokenize(query);
    if tokens.is_empty() {
        return Vec::new();
    }
    let phrase = query.trim().to_lowercase();
    let mut hits = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        let lower = text.to_lowercase();
        let mut score = 0usize;
        for token in &tokens {
            let count = lower.matches(token).count();
            if count > 0 {
                score += count.min(40);
                if file.rel.to_lowercase().contains(token) {
                    score += 8;
                }
            }
        }
        if score == 0 {
            continue;
        }
        let line_index = lower
            .find(&phrase)
            .map(|offset| lower[..offset].matches('\n').count());
        let line = line_index.unwrap_or(0);
        let snippet = text
            .lines()
            .nth(line)
            .unwrap_or("")
            .trim()
            .chars()
            .take(240)
            .collect::<String>();
        hits.push(Hit {
            path: file.rel.clone(),
            line: line + 1,
            snippet,
            score: score + if line_index.is_some() { 12 } else { 0 },
        });
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then(a.path.cmp(&b.path)));
    hits.truncate(limit.max(1).min(200));
    hits
}

fn symbol_name(line: &str) -> Option<String> {
    let trimmed = line.trim();
    let keywords = [
        "pub fn ",
        "fn ",
        "class ",
        "interface ",
        "object ",
        "struct ",
        "enum ",
        "trait ",
        "impl ",
        "fun ",
        "function ",
        "def ",
        "const ",
        "let ",
        "var ",
        "type ",
        "export class ",
    ];
    for keyword in keywords {
        if let Some(rest) = trimmed.strip_prefix(keyword) {
            let name = rest
                .chars()
                .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '$')
                .collect::<String>();
            if !name.is_empty() {
                return Some(name);
            }
        }
    }
    None
}

fn symbols_from(text: &str) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    for (number, line) in text.lines().enumerate() {
        if let Some(name) = symbol_name(line) {
            out.push((number + 1, name));
        }
    }
    out
}

fn symbols(files: &[FileInfo], query: &str, limit: usize) -> Vec<(String, usize, String)> {
    let needle = query.to_lowercase();
    let mut out = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        for (line, name) in symbols_from(text) {
            if needle.is_empty() || name.to_lowercase().contains(&needle) {
                out.push((file.rel.clone(), line, name));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

fn outline(files: &[FileInfo], target: &str) -> Option<(String, usize, Vec<(usize, String)>)> {
    let target = target.trim_start_matches("./");
    files
        .iter()
        .find(|file| file.rel == target)
        .and_then(|file| {
            file.text
                .as_ref()
                .map(|text| (file.rel.clone(), file.lines, symbols_from(text)))
        })
}

fn metrics(files: &[FileInfo]) -> (usize, u64, usize, usize, usize) {
    let bytes = files.iter().map(|file| file.size).sum();
    let lines = files.iter().map(|file| file.lines).sum();
    let symbols = files
        .iter()
        .filter_map(|file| file.text.as_ref())
        .map(|text| symbols_from(text).len())
        .sum();
    let mut tokens = 0usize;
    for file in files {
        if let Some(text) = &file.text {
            tokens += tokenize(text).len();
        }
    }
    (files.len(), bytes, lines, symbols, tokens)
}

fn plan(files: &[FileInfo], findings: &[String], task: &str) -> Vec<String> {
    let (file_count, _bytes, lines, symbols, _tokens) = metrics(files);
    let todo = todos(files, 20);
    let mut out = vec![format!(
        "Map the workspace: {} files, {} lines, {} symbols.",
        file_count, lines, symbols
    )];
    if !findings.is_empty() {
        out.push(format!(
            "Review {} high-signal finding(s), starting with panic/secret/process risks.",
            findings.len()
        ));
    }
    if !todo.is_empty() {
        out.push(format!(
            "Resolve or explicitly defer {} TODO/FIXME item(s).",
            todo.len()
        ));
    }
    if task.to_lowercase().contains("fix") {
        out.push("Apply only focused edits; preserve unrelated code and formatting.".into());
    }
    if task.to_lowercase().contains("test") || task.to_lowercase().contains("build") {
        out.push("Run the detected test/build command and capture the exact failure.".into());
    } else {
        out.push("Run tests or a build after edits; do not claim success without output.".into());
    }
    out.push("Verify changed files, report the commands run, and summarize the result.".into());
    out
}

fn command_for(root: &Path) -> Vec<String> {
    let mut commands = Vec::new();
    if root.join("Cargo.toml").is_file() {
        commands.push("cargo test --quiet".into());
    }
    if root.join("package.json").is_file() {
        commands.push("npm test -- --runInBand".into());
    }
    if root.join("gradlew").is_file() {
        commands.push("./gradlew test --console=plain".into());
    }
    if root.join("pyproject.toml").is_file() || root.join("pytest.ini").is_file() {
        commands.push("python3 -m pytest -q".into());
    }
    if root.join("Makefile").is_file() {
        commands.push("make test".into());
    }
    commands
}

fn fix(files: &[FileInfo]) -> Vec<String> {
    let mut changed = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        let extension = ext(&file.path);
        if !is_textual(&extension) || matches!(extension.as_str(), "md" | "json" | "toml") {
            continue;
        }
        let mut cleaned = String::with_capacity(text.len());
        for line in text.lines() {
            cleaned.push_str(line.trim_end());
            cleaned.push('\n');
        }
        if cleaned != *text && fs::write(&file.path, cleaned).is_ok() {
            changed.push(file.rel.clone());
        }
    }
    changed
}

fn run(command: &str, root: &Path) -> String {
    let output = Command::new("sh")
        .arg("-c")
        .arg(command)
        .current_dir(root)
        .output();
    match output {
        Ok(value) => {
            let stdout = String::from_utf8_lossy(&value.stdout);
            let stderr = String::from_utf8_lossy(&value.stderr);
            format!("$ {}\n{}\n{}", command, stdout.trim(), stderr.trim())
        }
        Err(error) => format!("$ {}\nnot available: {}", command, error),
    }
}

fn write_report(root: &Path, body: &str) -> PathBuf {
    let dir = root.join(".gemini");
    let _ = fs::create_dir_all(&dir);
    let path = dir.join("rustbucket-report.md");
    let _ = fs::write(&path, body);
    path
}

fn summary(files: &[FileInfo]) -> String {
    let (file_count, bytes, lines, symbols, tokens) = metrics(files);
    let languages = language_counts(files)
        .into_iter()
        .take(8)
        .map(|(name, count)| format!("{} {}", name, count))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "Workspace: {} files, {} lines, {} symbols, {} tokens, {:.1} KiB. Languages: {}.",
        file_count,
        lines,
        symbols,
        tokens,
        bytes as f64 / 1024.0,
        if languages.is_empty() {
            "none".into()
        } else {
            languages
        }
    )
}

fn code_answer(task: &str) -> Option<String> {
    let lower = task.to_lowercase();
    let asks_for_code = lower.contains("write")
        || lower.contains("create")
        || lower.contains("generate")
        || lower.contains("example")
        || lower.contains("function")
        || lower.contains("class")
        || lower.contains("program")
        || lower.contains("script")
        || lower.contains("page");
    if !asks_for_code
        || lower.contains("review")
        || lower.contains("audit")
        || lower.contains("fix")
        || lower.contains("search")
    {
        return None;
    }
    if lower.contains("rust") {
        return Some(
            "```rust\nfn main() {\n    let message = \"Rustbucket local brain\";\n    println!(\"{}\", message);\n}\n```\n\nThis is a complete, runnable Rust program. Save it as `main.rs` and run `cargo run` (or `rustc main.rs`).".into(),
        );
    }
    if lower.contains("c++") || lower.contains("cpp") {
        return Some(
            "```cpp\n#include <iostream>\n\nint main() {\n    std::cout << \"Rustbucket local brain\" << std::endl;\n    return 0;\n}\n```\n\nSave it as `main.cpp` and build with `g++ -std=c++20 main.cpp -o app`.".into(),
        );
    }
    if lower.contains("kotlin") {
        return Some(
            "```kotlin\nclass Rustbucket {\n    fun hello(): String = \"Rustbucket local brain\"\n}\n```\n\nThis class has no Android dependencies and can be unit-tested directly.".into(),
        );
    }
    if lower.contains("python") {
        return Some(
            "```python\ndef main():\n    print(\"Rustbucket local brain\")\n\nif __name__ == \"__main__\":\n    main()\n```\n\nSave it as `main.py` and run `python3 main.py`.".into(),
        );
    }
    if lower.contains("html") || lower.contains("website") {
        return Some(
            "```html\n<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>Rustbucket</title></head>\n<body><h1>Rustbucket local brain</h1></body>\n</html>\n```\n\nSave it as `index.html` and open it in a browser.".into(),
        );
    }
    if lower.contains("shell") || lower.contains("bash") {
        return Some(
            "```sh\n#!/system/bin/sh\nset -eu\necho \"Rustbucket local brain\"\n```\n\nSave it as `script.sh`, run `chmod +x script.sh`, then execute it.".into(),
        );
    }
    None
}

fn generate_template_for(task: &str) -> Option<&'static str> {
    let lower = task.to_lowercase();
    let wants_scaffold = lower.contains("cli")
        || lower.contains("project")
        || lower.contains("app")
        || lower.contains("program")
        || lower.contains("template")
        || lower.contains("website")
        || lower.contains("readme")
        || lower.contains("class");
    if !wants_scaffold {
        return None;
    }
    if lower.contains("rust") {
        Some("rust-cli")
    } else if lower.contains("c++") || lower.contains("cpp") {
        Some("cpp-cli")
    } else if lower.contains("kotlin") {
        Some("kotlin-class")
    } else if lower.contains("python") {
        Some("python-cli")
    } else if lower.contains("html") || lower.contains("website") {
        Some("html")
    } else if lower.contains("readme") {
        Some("readme")
    } else {
        None
    }
}

fn knowledge_answer(task: &str) -> Option<String> {
    let lower = task.to_lowercase();
    if lower.contains("discord")
        && (lower.contains("time")
            || lower.contains("timestamp")
            || lower.contains("symbol")
            || lower.contains("emoji")
            || lower.contains("schedule")
            || lower.contains("event"))
    {
        return Some(
            "Discord does not have one special \"chat symbol\" for time. Use a timestamp or an emoji, then post it in the channel.\n\n\
**Best option: Discord timestamp**\n\
Type this in any message:\n\
```\n\
<t:1765101600:F>\n\
```\n\
`1765101600` is a Unix timestamp in seconds. `F` shows the full date and time in each reader's own timezone. Other styles: `t` short time, `T` long time, `d` short date, `D` long date, `R` relative (for example \"in 2 hours\").\n\n\
Get the number with:\n\
```sh\n\
date +%s\n\
```\n\
or use an online Unix timestamp converter. Example: `<t:1765101600:F>` becomes a full date/time for everyone.\n\n\
**Simple emoji option**\n\
Use ⏰ before the time, for example: `⏰ Game night at 8 PM`. Other useful symbols: 📅 date, 🕒 time, 🔔 reminder, 📌 pinned info.\n\n\
**If you want Discord to notify everyone**\n\
1. Make sure you have permission to mention everyone.\n\
2. Type `@everyone` or `@here` only when it is appropriate.\n\
3. Put the timestamp next to it: `@everyone game night <t:1765101600:F>`.\n\n\
**If this is a scheduled event**\n\
Open the server, choose Events, create an event, set the start time, and invite the channel. Discord will show the event time in each member's timezone.\n\n\
**If you are building a bot**\n\
Send the same `<t:...>` text through the Discord API. Do not use a self-bot. Use a bot token or webhook and set `allowed_mentions` carefully."
                .into(),
        );
    }
    if lower.contains("google")
        && (lower.contains("403")
            || lower.contains("access_denied")
            || lower.contains("verification")
            || lower.contains("sign in"))
    {
        return Some(
            "That Google error is an OAuth consent-screen block, not a Rustbucket bug. Google is saying the app is still in Testing and the signed-in account is not an approved test user.\n\n\
Fix it in the Google Cloud project that owns the OAuth client:\n\
1. Open Google Cloud Console → APIs & Services → OAuth consent screen.\n\
2. Add the Gmail address as a Test user, or publish the app to Production.\n\
3. If the app uses sensitive scopes (for example Drive app-data), complete Google verification before Production.\n\
4. Wait a few minutes, then sign out of Google in the app and sign in again.\n\n\
The app can still be used without Google. GitHub sign-in, local chats, Rustbucket, and repository tools do not need Google."
                .into(),
        );
    }
    if lower.contains("github")
        && (lower.contains("token") || lower.contains("pat") || lower.contains("app"))
    {
        return Some(
            "Rustbucket can use a GitHub personal access token or the GitHub App session already stored by the Android app. The token is passed to the worker as `GITHUB_TOKEN`; it is never printed in tool output.\n\n\
For a fine-grained PAT, grant only the repositories you need and these permissions: Contents (read/write), Pull requests (read/write), Issues (read/write), Actions (read), Metadata (read).\n\
Then use tools such as `rb_github_repos`, `rb_github_file`, `rb_github_put_file`, `rb_github_create_branch`, `rb_github_create_pr`, `rb_github_pulls`, `rb_github_commits`, `rb_github_workflows`, and `rb_github_releases`.\n\n\
If GitHub is not connected, open Settings → GitHub and sign in with the GitHub App or paste a PAT."
                .into(),
        );
    }
    None
}

fn deep_findings(files: &[FileInfo]) -> Vec<String> {
    let patterns = [
        ("!!", "Kotlin non-null assertion can crash at runtime"),
        ("lateinit", "lateinit must be initialized before use"),
        (
            "GlobalScope",
            "GlobalScope can leak work past the screen lifecycle",
        ),
        (
            "runBlocking",
            "runBlocking on the main thread can freeze the UI",
        ),
        (
            "Dispatchers.Main",
            "main-thread dispatcher: check blocking work",
        ),
        ("innerHTML", "HTML sink: sanitize untrusted input"),
        (
            "dangerouslySetInnerHTML",
            "React HTML sink: sanitize untrusted input",
        ),
        (
            "document.write",
            "document.write can break rendering and enable XSS",
        ),
        ("JSON.parse(", "unguarded JSON.parse can throw"),
        ("catch {}", "empty catch hides failures"),
        (
            "catch (",
            "catch block: verify it does not swallow the error",
        ),
        ("unwrap()", "Rust panic risk on a fallible value"),
        ("expect(", "Rust panic risk on a fallible value"),
        ("unsafe {", "Rust unsafe block needs a safety argument"),
        ("strcpy(", "C++ buffer overflow risk"),
        ("sprintf(", "C++ buffer overflow risk"),
        ("gets(", "C++ unsafe input function"),
        ("memcpy(", "C++ memory copy: verify destination size"),
        ("new ", "C++ raw allocation: verify ownership"),
        (
            "delete ",
            "C++ manual delete: verify ownership and double-free",
        ),
        (
            "setOnClickListener",
            "Android click listener: check lifecycle and duplicate registration",
        ),
        (
            "LaunchedEffect",
            "Compose effect: check keys and cancellation",
        ),
        (
            "remember {",
            "Compose state: check whether it should be remembered",
        ),
        ("allowBackup", "Android backup setting may expose app data"),
        (
            "usesCleartextTraffic",
            "Android cleartext traffic may expose data",
        ),
        (
            "exported=\"true\"",
            "Android exported component needs permission protection",
        ),
    ];
    let mut out = Vec::new();
    for file in files {
        let Some(text) = &file.text else { continue };
        let extension = ext(&file.path);
        if !is_textual(&extension) {
            continue;
        }
        for (number, line) in text.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with("//") || trimmed.starts_with('#') {
                continue;
            }
            for (needle, label) in patterns {
                if line.contains(needle) {
                    out.push(format!(
                        "{}:{}: {}: `{}`",
                        file.rel,
                        number + 1,
                        label,
                        trimmed.chars().take(160).collect::<String>()
                    ));
                    if out.len() >= 300 {
                        return out;
                    }
                }
            }
        }
    }
    out
}

fn runtime_model(files: &[FileInfo]) -> String {
    let mut has_android = false;
    let mut has_unity = false;
    let mut has_godot = false;
    let mut has_web = false;
    let mut has_rust = false;
    let mut has_cpp = false;
    for file in files {
        let rel = file.rel.to_lowercase();
        has_android |=
            rel.contains("androidmanifest") || rel.ends_with(".kt") || rel.ends_with(".java");
        has_unity |=
            rel.ends_with(".unity") || rel.contains("projectsettings") || rel.ends_with(".cs");
        has_godot |= rel.ends_with("project.godot") || rel.ends_with(".gd");
        has_web |= rel.ends_with(".html") || rel.ends_with(".js") || rel.ends_with(".ts");
        has_rust |= rel.ends_with(".rs");
        has_cpp |= rel.ends_with(".cpp") || rel.ends_with(".cc") || rel.ends_with(".hpp");
    }
    let mut kinds = Vec::new();
    if has_android {
        kinds.push("Android/Kotlin/Java app");
    }
    if has_unity {
        kinds.push("Unity/C# game");
    }
    if has_godot {
        kinds.push("Godot game");
    }
    if has_web {
        kinds.push("web app");
    }
    if has_rust {
        kinds.push("Rust program");
    }
    if has_cpp {
        kinds.push("C++ program");
    }
    if kinds.is_empty() {
        "plain text or unknown project".into()
    } else {
        kinds.join(" + ")
    }
}

fn deep_review(root: &Path, task: &str) -> String {
    let files = scan(root);
    let findings = findings(&files);
    let deep = deep_findings(&files);
    let model = runtime_model(&files);
    let lower = task.to_lowercase();
    let mut out = String::from("Rustbucket deep reasoning\n\n");
    out.push_str(&format!("Focus: {}\n\n", task));
    out.push_str("1. What I inspected\n");
    out.push_str(&format!(
        "   - {} files, {} lines, {} symbols.\n",
        files.len(),
        files.iter().map(|f| f.lines).sum::<usize>(),
        metrics(&files).3
    ));
    out.push_str(&format!("   - Runtime shape: {}.\n\n", model));
    out.push_str("2. How this would run\n");
    if lower.contains("game") && !model.contains("game") {
        out.push_str("   - You asked whether this works as a game, but I do not see a Unity, Godot, or game-loop project here. A plain app/UI codebase will not become a playable game just by running it. You need a game engine, a scene, a render/update loop, input, and assets. That is the first blocker.\n");
    } else if lower.contains("app") && !model.contains("Android") && !model.contains("web") {
        out.push_str("   - You asked whether this works as an app, but I do not see an Android manifest, Compose/Android entry point, or web entry point. Running the files as-is will not produce an installable app.\n");
    } else {
        out.push_str(&format!(
            "   - The files match a {} project. The first thing to verify is the real entry point and build command, not the folder name.\n",
            model
        ));
    }
    out.push_str("   - I do not claim runtime proof from reading alone. I mark each issue as a hypothesis until a build, test, or device run confirms it.\n\n");
    out.push_str("3. Highest-confidence bug hypotheses\n");
    if deep.is_empty() && findings.is_empty() {
        out.push_str("   - No high-signal pattern matched. That is not proof of correctness; it means the next step is a build/test run and a targeted review of state, lifecycle, and error handling.\n");
    } else {
        for item in deep.iter().take(30) {
            out.push_str(&format!("   - {}\n", item));
        }
        for item in findings.iter().take(10) {
            out.push_str(&format!("   - {}\n", item));
        }
    }
    out.push_str("\n4. Checks that would prove or disprove this\n");
    let commands = command_for(root);
    if commands.is_empty() {
        out.push_str("   - No standard build command was detected. Add or identify the real entry point first.\n");
    } else {
        for command in commands {
            out.push_str(&format!("   - `{}`\n", command));
        }
    }
    out.push_str("\n5. Recommended next action\n");
    out.push_str("   - Fix the highest-risk item first, rerun the build/test command, and only then broaden the change. Do not rewrite the project to hide a runtime mismatch.\n");
    out
}

fn brain_answer(root: &Path, task: &str) -> String {
    let files = scan(root);
    let lower = task.to_lowercase();
    let findings = findings(&files);
    let todo = todos(&files, 20);
    if let Some(answer) = knowledge_answer(task) {
        return answer;
    }
    if lower.contains("deep")
        || lower.contains("reason")
        || lower.contains("static")
        || lower.contains("100%")
        || lower.contains("accuracy")
        || lower.contains("wouldn't work")
        || lower.contains("would not work")
    {
        return deep_review(root, task);
    }
    if lower.contains("scan")
        || lower.contains("audit")
        || lower.contains("overview")
        || lower.contains("status")
        || lower.contains("metric")
        || lower.contains("summar")
    {
        let mut out = format!("Rustbucket local brain\n\n{}\n", summary(&files));
        if !findings.is_empty() {
            out.push_str(&format!("\nTop findings ({}):\n", findings.len()));
            for finding in findings.iter().take(12) {
                out.push_str(&format!("- {}\n", finding));
            }
        }
        if !todo.is_empty() {
            out.push_str(&format!("\nTODOs ({}):\n", todo.len()));
            for item in todo.iter().take(10) {
                out.push_str(&format!("- {}\n", item));
            }
        }
        return out;
    }
    if lower.contains("review")
        || lower.contains("risk")
        || lower.contains("bug")
        || lower.contains("security")
    {
        if findings.is_empty() {
            return format!(
                "Rustbucket local review found no high-signal panic, secret, unsafe, or destructive-command patterns.{}",
                skill_suffix(root, task)
            );
        }
        let mut out = format!("Rustbucket local review: {} finding(s).\n", findings.len());
        for finding in findings.iter().take(40) {
            out.push_str(&format!("- {}\n", finding));
        }
        out.push_str(&skill_suffix(root, task));
        return out;
    }
    if lower.contains("todo") || lower.contains("fixme") {
        if todo.is_empty() {
            return "Rustbucket local brain found no TODO/FIXME/HACK/XXX markers.".into();
        }
        return format!(
            "Rustbucket local TODOs:\n{}",
            todo.iter()
                .map(|item| format!("- {}", item))
                .collect::<Vec<_>>()
                .join("\n")
        );
    }
    if lower.contains("test") || lower.contains("build") || lower.contains("check") {
        let commands = command_for(root);
        let mut out = String::from("Rustbucket local verification plan:\n");
        if commands.is_empty() {
            out.push_str("- No standard test command was detected; inspect the project files.\n");
        } else {
            for command in &commands {
                out.push_str(&format!("- `{}`\n", command));
            }
        }
        if has("--run-checks") {
            for command in commands {
                out.push_str(&format!("\n{}\n", run(&command, root)));
            }
        }
        return out;
    }
    if lower.contains("plan") || lower.contains("next step") || lower.contains("task list") {
        let plan = plan(&files, &findings, task);
        return format!(
            "Rustbucket local plan:\n{}{}",
            plan.iter()
                .enumerate()
                .map(|(index, item)| format!("{}. {}", index + 1, item))
                .collect::<Vec<_>>()
                .join("\n"),
            skill_suffix(root, task)
        );
    }
    if lower.contains("fix") || lower.contains("clean") || lower.contains("whitespace") {
        if has("--apply") || has("--fix") {
            let changed = fix(&files);
            return if changed.is_empty() {
                "Rustbucket local fix found no trailing-whitespace changes.".into()
            } else {
                format!(
                    "Rustbucket local fix changed {} file(s):\n{}",
                    changed.len(),
                    changed
                        .iter()
                        .map(|file| format!("- {}", file))
                        .collect::<Vec<_>>()
                        .join("\n")
                )
            };
        }
        return "Rustbucket local fix is ready. Re-run with `--apply` to trim trailing whitespace; no model is needed.".into();
    }
    if (lower.contains("create") || lower.contains("generate") || lower.contains("make"))
        && generate_template_for(task).is_some()
    {
        let template = generate_template_for(task).unwrap_or("readme");
        let path = arg("--path").unwrap_or_else(|| format!("generated/{}/", template));
        let name = arg("--name").unwrap_or_else(|| "Rustbucket".into());
        return format!(
            "Rustbucket local generator (no model required):\n{}\n\nOpen the file to inspect it.",
            generate(root, template, &path, &name)
        );
    }
    if let Some(code) = code_answer(task) {
        return code;
    }
    if lower.contains("explain") || lower.contains("outline") {
        let path = arg("--path").or_else(|| {
            task.split_whitespace()
                .find(|word| word.contains('/') || word.contains('.'))
                .map(|word| {
                    word.trim_matches(|ch| ch == '`' || ch == '\'' || ch == '"')
                        .to_string()
                })
        });
        if let Some(path) = path {
            if let Some((rel, lines, symbols)) = outline(&files, &path) {
                let mut out = format!("Rustbucket outline for {} ({} lines):\n", rel, lines);
                for (line, name) in symbols.iter().take(120) {
                    out.push_str(&format!("- {}: {}\n", line, name));
                }
                return out;
            }
        }
    }
    let query = task
        .split_whitespace()
        .filter(|word| {
            !matches!(
                word.to_lowercase().as_str(),
                "search" | "find" | "where" | "locate" | "in" | "the" | "for" | "a" | "an"
            )
        })
        .collect::<Vec<_>>()
        .join(" ");
    let hits = search(&files, &query, 12);
    if !hits.is_empty() {
        let mut out = format!(
            "Rustbucket local context for `{}`:\n\n{}\n\nRelevant matches:\n",
            task,
            summary(&files)
        );
        for hit in &hits {
            out.push_str(&format!("- {}:{}: {}\n", hit.path, hit.line, hit.snippet));
        }
        out.push_str(&skill_suffix(root, task));
        return out;
    }
    let plan = plan(&files, &findings, task);
    format!(
        "Rustbucket local brain answered without a hosted model.\n\n{}\n\nSuggested next steps:\n{}{}",
        summary(&files),
        plan.iter()
            .enumerate()
            .map(|(index, item)| format!("{}. {}", index + 1, item))
            .collect::<Vec<_>>()
            .join("\n"),
        skill_suffix(root, task)
    )
}

fn brain_json(root: &Path, task: &str) -> String {
    let files = scan(root);
    let mut findings = findings(&files);
    findings.truncate(40);
    let todo = todos(&files, 40);
    let plan = plan(&files, &findings, task);
    let hits = search(&files, task, 20);
    let answer = brain_answer(root, task);
    let mut matches = Vec::new();
    for hit in hits {
        matches.push(format!(
            "{{\"path\":\"{}\",\"line\":{},\"snippet\":\"{}\",\"score\":{}}}",
            json(&hit.path),
            hit.line,
            json(&hit.snippet),
            hit.score
        ));
    }
    format!(
        "{{\"local\":true,\"kind\":\"brain\",\"answer\":\"{}\",\"summary\":\"{}\",\"plan\":{},\"findings\":{},\"todos\":{},\"matches\":[{}]}}",
        json(&answer),
        json(&summary(&files)),
        json_array(&plan),
        json_array(&findings),
        json_array(&todo),
        matches.join(",")
    )
}

fn print_scan(root: &Path, files: &[FileInfo], as_json: bool) {
    let counts = language_counts(files);
    let todo = todos(files, 20);
    let large = files
        .iter()
        .filter(|file| file.size > 512 * 1024)
        .map(|file| file.rel.clone())
        .collect::<Vec<_>>();
    if as_json {
        println!(
            "{{\"workspace\":\"{}\",\"files\":{},\"languages\":[{}],\"todos\":{},\"largeFiles\":{}}}",
            json(&root.to_string_lossy()),
            files.len(),
            counts
                .iter()
                .map(|(name, count)| format!("{{\"name\":\"{}\",\"files\":{}}}", json(name), count))
                .collect::<Vec<_>>()
                .join(","),
            todo.len(),
            large.len()
        );
        return;
    }
    println!("Rustbucket scan: {}", root.display());
    println!("{} files", files.len());
    for (name, count) in counts {
        println!("  {:<12} {}", name, count);
    }
    println!("TODOs/FIXMEs: {}", todo.len());
    for line in todo.iter().take(20) {
        println!("  {}", line);
    }
    if !large.is_empty() {
        println!("Large files:");
        for file in large.iter().take(10) {
            println!("  {}", file);
        }
    }
}

fn generate(root: &Path, template: &str, path: &str, name: &str) -> String {
    let target = Path::new(path);
    let file = root.join(target);
    let (body, default_name) = match template {
        "rust-cli" => (
            "fn main() {\n    println!(\"{}\");\n}\n".replace("{}", name),
            "main.rs",
        ),
        "cpp-cli" => (
            "#include <iostream>\n\nint main() {\n    std::cout << \"{}\" << std::endl;\n    return 0;\n}\n"
                .replace("{}", name),
            "main.cpp",
        ),
        "python-cli" => (
            "def main():\n    print(\"{}\")\n\nif __name__ == \"__main__\":\n    main()\n"
                .replace("{}", name),
            "main.py",
        ),
        "kotlin-class" => (
            "class {} {\n    fun hello(): String = \"hello\"\n}\n".replace("{}", name),
            "Main.kt",
        ),
        "html" => (
            "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><title>{}</title></head><body><h1>{}</h1></body></html>\n"
                .replace("{}", name)
                .replace("{}", name),
            "index.html",
        ),
        "readme" => (
            "# {}\n\nGenerated locally by Rustbucket.\n".replace("{}", name),
            "README.md",
        ),
        _ => (
            format!("# {}\n\nGenerated locally by Rustbucket.\n", name),
            "README.md",
        ),
    };
    let final_path =
        if path.is_empty() || path.ends_with('/') || Path::new(path).extension().is_none() {
            file.join(default_name)
        } else {
            file
        };
    if let Some(parent) = final_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    match fs::write(&final_path, body) {
        Ok(_) => format!(
            "generated {}",
            final_path
                .strip_prefix(root)
                .unwrap_or(&final_path)
                .display()
        ),
        Err(error) => format!("could not generate {}: {}", final_path.display(), error),
    }
}

fn subagents(root: &Path, task: &str) -> String {
    let roles = [
        "bug hunter: find runtime failures, null/panic paths, and wrong assumptions",
        "security: find injection, secret, permission, and data-exposure risks",
        "performance: find hot loops, blocking work, and memory growth",
        "concurrency: find races, leaks, cancellation gaps, and lifecycle bugs",
        "api contracts: check callers, return types, and error handling",
        "tests: identify missing or weak coverage for the changed behavior",
        "build: check entry points, manifests, dependencies, and toolchain mismatch",
        "data integrity: check parsing, persistence, migrations, and edge cases",
        "architecture: check coupling, duplicate logic, and layering",
        "reviewer: challenge every claim and list the smallest proving step",
    ];
    let exe = env::current_exe().unwrap_or_else(|_| PathBuf::from("rustbucket"));
    let mut children = Vec::new();
    for role in roles {
        let child = Command::new(&exe)
            .arg("deep")
            .arg("--task")
            .arg(format!("{} Sub-agent focus: {}", task, role))
            .arg("--workspace")
            .arg(root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn();
        if let Ok(child) = child {
            children.push((role, child));
        }
    }
    let mut out = format!(
        "Rustbucket Rust sub-agents: {}/10 spawned for `{}`.\n",
        children.len(),
        task
    );
    for (role, child) in children {
        match child.wait_with_output() {
            Ok(output) => {
                let body = String::from_utf8_lossy(&output.stdout);
                let trimmed = body.trim();
                out.push_str(&format!(
                    "\n## {} (exit {})\n{}\n",
                    role,
                    output.status.code().unwrap_or(-1),
                    trimmed.chars().take(1600).collect::<String>()
                ));
            }
            Err(error) => out.push_str(&format!("\n## {} failed: {}\n", role, error)),
        }
    }
    out
}

fn skill_files(root: &Path) -> Vec<(String, String, u64)> {
    let dir = root.join(".agents").join("skills");
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(&dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let file = path.join("SKILL.md");
        if !file.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let rel = file
            .strip_prefix(root)
            .unwrap_or(&file)
            .to_string_lossy()
            .replace('\\', "/");
        let bytes = fs::metadata(&file).map(|meta| meta.len()).unwrap_or(0);
        out.push((name, rel, bytes));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn read_skill(root: &Path, name: &str) -> Option<(String, String)> {
    let file = root
        .join(".agents")
        .join("skills")
        .join(name)
        .join("SKILL.md");
    let body = fs::read_to_string(file).ok()?;
    Some((name.to_string(), body))
}

fn matching_skills(root: &Path, task: &str) -> Vec<(String, String)> {
    let terms = task
        .to_lowercase()
        .split(|ch: char| !ch.is_alphanumeric() && ch != '_')
        .filter(|term| term.len() >= 3)
        .map(|term| term.to_string())
        .collect::<Vec<_>>();
    let mut scored = Vec::new();
    for (name, _path, _bytes) in skill_files(root) {
        if let Some((_, body)) = read_skill(root, &name) {
            let haystack = format!("{}\n{}", name, body).to_lowercase();
            let score = terms
                .iter()
                .filter(|term| haystack.contains(term.as_str()))
                .count();
            if score > 0 {
                scored.push((score, name, body));
            }
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(3)
        .map(|(_, name, body)| (name, body))
        .collect()
}

fn skill_suffix(root: &Path, task: &str) -> String {
    let skills = matching_skills(root, task);
    if skills.is_empty() {
        return String::new();
    }
    let mut out = String::from("\n\nImported skills:\n");
    for (name, body) in skills {
        out.push_str(&format!("\n## {}\n", name));
        for line in body.lines().take(18) {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

fn main() {
    let root = workspace();
    let command = env::args().nth(1).unwrap_or_else(|| "help".into());
    match command.as_str() {
        "scan" => print_scan(&root, &scan(&root), has("--json")),
        "review" => {
            let findings = findings(&scan(&root));
            if has("--json") {
                println!("{}", json_array(&findings));
            } else if findings.is_empty() {
                println!("Rustbucket review: no high-signal findings.");
            } else {
                for finding in findings {
                    println!("{}", finding);
                }
            }
        }
        "search" => {
            let query = arg("--query")
                .or_else(|| arg("--task"))
                .unwrap_or_default();
            let limit = arg("--limit")
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(30);
            let hits = search(&scan(&root), &query, limit);
            if has("--json") {
                println!(
                    "[{}]",
                    hits.iter()
                        .map(|hit| format!(
                            "{{\"path\":\"{}\",\"line\":{},\"snippet\":\"{}\",\"score\":{}}}",
                            json(&hit.path),
                            hit.line,
                            json(&hit.snippet),
                            hit.score
                        ))
                        .collect::<Vec<_>>()
                        .join(",")
                );
            } else {
                for hit in hits {
                    println!("{}:{}: {}", hit.path, hit.line, hit.snippet);
                }
            }
        }
        "symbols" => {
            let query = arg("--query").unwrap_or_default();
            let limit = arg("--limit")
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(80);
            let values = symbols(&scan(&root), &query, limit);
            if has("--json") {
                println!(
                    "[{}]",
                    values
                        .iter()
                        .map(|(path, line, name)| format!(
                            "{{\"path\":\"{}\",\"line\":{},\"name\":\"{}\"}}",
                            json(path),
                            line,
                            json(name)
                        ))
                        .collect::<Vec<_>>()
                        .join(",")
                );
            } else {
                for (path, line, name) in values {
                    println!("{}:{}: {}", path, line, name);
                }
            }
        }
        "outline" => {
            let path = arg("--path").unwrap_or_default();
            match outline(&scan(&root), &path) {
                Some((rel, lines, symbols)) => {
                    if has("--json") {
                        println!(
                            "{{\"path\":\"{}\",\"lines\":{},\"symbols\":[{}]}}",
                            json(&rel),
                            lines,
                            symbols
                                .iter()
                                .map(|(line, name)| format!(
                                    "{{\"line\":{},\"name\":\"{}\"}}",
                                    line,
                                    json(name)
                                ))
                                .collect::<Vec<_>>()
                                .join(",")
                        );
                    } else {
                        println!("{} ({} lines)", rel, lines);
                        for (line, name) in symbols {
                            println!("  {}: {}", line, name);
                        }
                    }
                }
                None => println!("not found: {}", path),
            }
        }
        "todos" => {
            let values = todos(&scan(&root), 200);
            if has("--json") {
                println!("{}", json_array(&values));
            } else {
                for item in values {
                    println!("{}", item);
                }
            }
        }
        "metrics" => {
            let files = scan(&root);
            let (file_count, bytes, lines, symbols, tokens) = metrics(&files);
            if has("--json") {
                println!(
                    "{{\"files\":{},\"bytes\":{},\"lines\":{},\"symbols\":{},\"tokens\":{}}}",
                    file_count, bytes, lines, symbols, tokens
                );
            } else {
                println!(
                    "files: {}\nbytes: {}\nlines: {}\nsymbols: {}\ntokens: {}",
                    file_count, bytes, lines, symbols, tokens
                );
            }
        }
        "brain" | "ask" => {
            let task = arg("--task")
                .or_else(|| arg("prompt"))
                .unwrap_or_else(|| "audit this workspace".into());
            if has("--json") {
                println!("{}", brain_json(&root, &task));
            } else {
                println!("{}", brain_answer(&root, &task));
            }
        }
        "deep" => {
            let task = arg("--task").unwrap_or_else(|| "deep static review".into());
            println!("{}", deep_review(&root, &task));
        }
        "subagents" => {
            let task = arg("--task").unwrap_or_else(|| "review this workspace".into());
            println!("{}", subagents(&root, &task));
        }
        "plan" => {
            let task = arg("--task").unwrap_or_default();
            let files = scan(&root);
            let values = plan(&files, &findings(&files), &task);
            if has("--json") {
                println!("{}", json_array(&values));
            } else {
                for (index, item) in values.iter().enumerate() {
                    println!("{}. {}", index + 1, item);
                }
            }
        }
        "generate" => {
            let template = arg("--template").unwrap_or_else(|| "readme".into());
            let path = arg("--path").unwrap_or_default();
            let name = arg("--name").unwrap_or_else(|| "Rustbucket".into());
            println!("{}", generate(&root, &template, &path, &name));
        }
        "fix" => {
            let changed = fix(&scan(&root));
            if changed.is_empty() {
                println!("Rustbucket fix: no safe whitespace fixes needed.");
            } else {
                for file in changed {
                    println!("fixed {}", file);
                }
            }
        }
        "assist" => {
            let task = arg("--task").unwrap_or_default();
            let files = scan(&root);
            let found = findings(&files);
            let fix_output = if has("--fix") { fix(&files) } else { Vec::new() };
            let mut body = format!("# Rustbucket report\n\nWorkspace: `{}`\n\n", root.display());
            if !task.is_empty() {
                body.push_str(&format!("Task: {}\n\n", task));
            }
            body.push_str(&summary(&files));
            body.push_str("\n\n## Findings\n\n");
            if found.is_empty() {
                body.push_str("No high-signal review findings.\n");
            } else {
                for finding in found.iter().take(100) {
                    body.push_str(&format!("- {}\n", finding));
                }
            }
            if !fix_output.is_empty() {
                body.push_str("\n## Safe fixes\n\n");
                for file in &fix_output {
                    body.push_str(&format!("- {}\n", file));
                }
            }
            let path = write_report(&root, &body);
            println!(
                "Rustbucket assisted with: {}",
                if task.is_empty() { "workspace audit" } else { &task }
            );
            println!("Files scanned: {}", files.len());
            println!("Findings: {}", found.len());
            println!("Report: {}", path.display());
            for finding in found.iter().take(12) {
                println!("- {}", finding);
            }
        }
        "task" => {
            let name = arg("--name").unwrap_or_else(|| "Rustbucket task".into());
            let progress = arg("--progress")
                .and_then(|value| value.parse::<i32>().ok())
                .unwrap_or(0)
                .clamp(0, 100);
            let status = arg("--status")
                .unwrap_or_else(|| if progress >= 100 { "done".into() } else { "running".into() });
            let dir = root.join(".gemini");
            let _ = fs::create_dir_all(&dir);
            let id = name.to_lowercase().replace(|c: char| !c.is_alphanumeric(), "-");
            let body = format!(
                "{{\"tasks\":[{{\"id\":\"{}\",\"name\":\"{}\",\"description\":\"Rustbucket local task\",\"progress\":{},\"status\":\"{}\"}}]}}",
                json(&id),
                json(&name),
                progress,
                json(&status)
            );
            let _ = fs::write(dir.join("tasks.json"), body);
            println!("{}: {}% {}", name, progress, status);
        }
        "credit" => println!(
            "Rustbucket is a native Rust local coding brain plus tool agent. Credit it as \"Rustbucket helped with this.\""
        ),
        "skills" => {
            let values = skill_files(&root);
            if has("--json") {
                println!(
                    "[{}]",
                    values
                        .iter()
                        .map(|(name, path, bytes)| format!(
                            "{{\"name\":\"{}\",\"path\":\"{}\",\"bytes\":{}}}",
                            json(name),
                            json(path),
                            bytes
                        ))
                        .collect::<Vec<_>>()
                        .join(",")
                );
            } else if values.is_empty() {
                println!("Rustbucket skills: none imported.");
            } else {
                for (name, path, bytes) in values {
                    println!("{} ({} bytes) {}", name, bytes, path);
                }
            }
        }
        "skill" => {
            let name = arg("--name").unwrap_or_default();
            match read_skill(&root, &name) {
                Some((name, body)) => {
                    if has("--json") {
                        println!(
                            "{{\"name\":\"{}\",\"body\":\"{}\"}}",
                            json(&name),
                            json(&body)
                        );
                    } else {
                        println!("{}", body);
                    }
                }
                None => println!("skill not found: {}", name),
            }
        }
        "version" => println!("rustbucket {}", VERSION),
        _ => {
            println!("Rustbucket: native local coding brain (v{})", VERSION);
            println!("usage:");
            println!("  rustbucket brain --task TEXT [--json] [--workspace DIR]");
            println!("  rustbucket search --query TEXT [--json] [--workspace DIR]");
            println!("  rustbucket symbols --query TEXT [--json]");
            println!("  rustbucket outline --path FILE [--json]");
            println!("  rustbucket scan [--json]");
            println!("  rustbucket review [--json]");
            println!("  rustbucket todos [--json]");
            println!("  rustbucket metrics [--json]");
            println!("  rustbucket plan [--task TEXT] [--json]");
            println!("  rustbucket generate --template rust-cli|cpp-cli|python-cli|kotlin-class|html|readme [--path DIR] [--name NAME]");
            println!("  rustbucket fix [--workspace DIR]");
            println!("  rustbucket assist [--task TEXT] [--run-checks] [--fix]");
            println!("  rustbucket task --name NAME [--progress 0-100] [--status running|done]");
            println!("  rustbucket skills [--json]");
            println!("  rustbucket skill --name NAME [--json]");
            println!("  rustbucket version");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_workspace() -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("rustbucket-test-{}-{}", std::process::id(), stamp))
    }

    #[test]
    fn discovers_and_matches_skills() {
        let root = temp_workspace();
        let skill_dir = root.join(".agents").join("skills").join("reviewer");
        fs::create_dir_all(&skill_dir).unwrap();
        fs::write(
            skill_dir.join("SKILL.md"),
            "# Reviewer\n\nReview code for correctness and security.\n",
        )
        .unwrap();

        let listed = skill_files(&root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].0, "reviewer");

        let matched = matching_skills(&root, "review this code for security");
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0].0, "reviewer");
        assert!(matched[0].1.contains("Review code"));

        let suffix = skill_suffix(&root, "review this code");
        assert!(suffix.contains("Imported skills"));
        assert!(suffix.contains("reviewer"));

        let _ = fs::remove_dir_all(root);
    }
}
