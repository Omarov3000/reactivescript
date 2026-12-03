use reactivescript::parse::{parse_declarations, parse_program_recovering};
use regex::Regex;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

const CHILD_FIXTURE: &str = "RX_TERMINATION_FIXTURE";

fn fixtures(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let kind = entry.file_type().unwrap();
        let path = entry.path();
        if kind.is_dir() {
            if !matches!(entry.file_name().to_str(), Some("node_modules" | "target" | ".git")) {
                fixtures(&path, out);
            }
        } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "rx") {
            out.push(path);
        }
    }
}

#[test]
fn mutation_child() {
    let Some(path) = std::env::var_os(CHILD_FIXTURE) else { return };
    let source = fs::read_to_string(&path).unwrap();
    // Lexical spans keep literals and operators intact. Whitespace and comments are trivia.
    let tokens = Regex::new(r#"(?s:/\*.*?\*/)|//[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[\p{XID_Start}_$][\p{XID_Continue}$]*|\d[\d_]*(?:\.\d+)?|===|!==|\.\.\.|\?\.|:=|=>|->|==|!=|<=|>=|\?\?|&&|\|\||\S"#).unwrap();
    let declaration = Path::new(&path).to_string_lossy().ends_with(".d.rx");
    let parse = |text: &str| {
        if declaration {
            let _ = parse_declarations(text);
        } else {
            let (_, diagnostics) = parse_program_recovering(text);
            assert!(diagnostics.len() <= 32);
        }
    };
    parse(&source);
    println!("parsed original");
    for token in tokens.find_iter(&source) {
        if token.as_str().starts_with("//") || token.as_str().starts_with("/*") {
            continue;
        }
        let before = &source[..token.start()];
        let after = &source[token.end()..];
        parse(&format!("{before} {after}"));
        println!("parsed delete {}", token.start());
        let value = token.as_str();
        parse(&format!("{before}{value} {value}{after}"));
        println!("parsed duplicate {}", token.start());
    }
    println!("finished");
}

#[test]
fn deleted_or_duplicated_tokens_cannot_stall_parsing() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut paths = Vec::new();
    for dir in ["examples", "eval", "compiler/test", "compiler/tests"] {
        fixtures(&root.join(dir), &mut paths);
    }
    paths.sort();
    assert!(!paths.is_empty());
    let start = std::env::var_os("RX_TERMINATION_FROM").map_or(0, |name| {
        let path = root.join(name);
        paths.binary_search(&path).expect("start at an existing fixture")
    });
    let paths = &paths[start..];
    let mut checked = 0;
    for (offset, path) in paths.iter().enumerate() {
        // Keep parser memory and crashes out of the parent. There is one live child,
        // with a fresh two-second deadline for each original or mutated parse.
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "mutation_child", "--nocapture"])
            .env(CHILD_FIXTURE, path)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, receiver) = mpsc::channel();
        let reader = std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() { break; }
            }
        });
        let mut last = String::new();
        let result = loop {
            match receiver.recv_timeout(Duration::from_secs(2)) {
                Ok(line) if line.starts_with("parsed ") => {
                    last = line;
                    checked += 1;
                }
                Ok(line) if line == "finished" => break Ok(()),
                Ok(_) => {}
                Err(error) => break Err(error),
            }
        };
        if result.is_err() { let _ = child.kill(); }
        let status = child.wait().unwrap();
        reader.join().unwrap();
        assert!(result.is_ok() && status.success(), "{} after {last}: {result:?}, {status}", path.display());
        eprintln!("finished fixture {} {}", start + offset + 1, path.strip_prefix(root).unwrap().display());
    }
    println!("{} fixtures, {checked} original and single-token variants returned", paths.len());
}
