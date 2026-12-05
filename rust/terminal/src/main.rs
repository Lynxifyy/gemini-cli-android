use std::env;
use std::io::Read;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = env::args().collect();
    args.iter()
        .position(|value| value == name)
        .and_then(|index| args.get(index + 1))
        .cloned()
}

fn escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 16);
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

fn main() {
    let command = match arg("--command") {
        Some(value) => value,
        None => {
            eprintln!("usage: rustterm --command CMD [--cwd DIR] [--timeout SECONDS]");
            std::process::exit(2);
        }
    };
    let cwd = arg("--cwd").unwrap_or_else(|| "/".to_string());
    let timeout = arg("--timeout")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(120);
    let mut child = match Command::new("/system/bin/sh")
        .arg("-c")
        .arg(&command)
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            println!(
                "{{\"ok\":false,\"code\":127,\"stdout\":\"\",\"stderr\":\"{}\"}}",
                escape(&error.to_string())
            );
            return;
        }
    };
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let out_thread = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stdout.read_to_end(&mut buffer);
        buffer
    });
    let err_thread = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        buffer
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() > Duration::from_secs(timeout) => {
                let _ = child.kill();
                break child.wait().ok();
            }
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => break None,
        }
    };
    let out = out_thread.join().unwrap_or_default();
    let err = err_thread.join().unwrap_or_default();
    let code = status.and_then(|value| value.code()).unwrap_or(-1);
    let ok = code == 0;
    println!(
        "{{\"ok\":{},\"code\":{},\"stdout\":\"{}\",\"stderr\":\"{}\"}}",
        ok,
        code,
        escape(&String::from_utf8_lossy(&out)),
        escape(&String::from_utf8_lossy(&err))
    );
}
