//! A program compiled for a bundler (spec/11 CP-4b): every module of the program `entry` starts, through Solid's
//! compiler for `target`, each importing its dependencies by `.rx` path, with the program's stylesheet. What `rxc app`
//! prints and the Node-API build (`src/node.rs`) returns to `@reactivescript/compiler/vite`.
use crate::check::{check_modules, Diagnostic};
use crate::emit::{compile_linked, lower_view, Target};
use crate::modules::load_modules;
use crate::parse::ParseError;
use serde_json::{json, Map, Value};
use std::path::Path;

pub fn read_disk(p: &str) -> Option<String> {
    if Path::new(p).is_file() {
        std::fs::read_to_string(p).ok()
    } else {
        None
    }
}

pub fn target(name: &str) -> Target {
    match name {
        "ssr" => Target::Ssr,
        "universal" => Target::Universal,
        _ => Target::Dom,
    }
}

/// `{entry, css, modules: {path: {code, map, css}}}` (the program's stylesheet, and each module's own), or `{diagnostics: [...]}` / `{error}`. `entry` is an absolute path.
/// `spa`: a client-only build, checked under 08 CN-3d.
pub fn app(entry: &str, target: Target, module_name: &str, spa: bool) -> Value {
    // module keys are POSIX paths (`modules::join_path`); Windows takes `D:/a/b.rx` as it takes `D:\a\b.rx`
    let entry = &entry.replace('\\', "/");
    (|| {
        if read_disk(entry).is_none() {
            return Err(json!({ "error": format!("{entry}: no such file") }));
        }
        let set = load_modules(entry, &read_disk).map_err(|e| parse_diagnostics(entry, &e, &read_disk))?;
        let checked = check_modules(&set, spa);
        if !checked.diags.is_empty() {
            return Err(diagnostics(entry, &checked.diags));
        }
        let out = compile_linked(&set, &[], true, target).map_err(|e| compile_error(entry, &e.0))?;
        let mut modules = Map::new();
        for (name, module) in &out.files {
            let path = &out.paths[name];
            let text = read_disk(path).unwrap_or_default();
            let l = lower_view(module, path, target, module_name, Some((path, &text)), spa).map_err(|e| json!({ "error": e }))?;
            modules.insert(path.clone(), json!({ "code": l.code, "map": l.map, "css": out.module_css[name] }));
        }
        Ok(json!({ "entry": set.entry, "css": out.css, "modules": modules }))
    })()
    .unwrap_or_else(|e| e)
}

pub(crate) fn compile_error(entry: &str, error: &str) -> Value {
    json!({ "error": format!("{entry}: not compiled: {error}") })
}

pub(crate) fn parse_diagnostics(entry: &str, e: &ParseError, read: &dyn Fn(&str) -> Option<String>) -> Value {
    let file = e.2.as_deref().unwrap_or(entry);
    let mut d = crate::serve::parse_error_in(file, e, read(file).as_deref());
    d["msg"] = json!(crate::serve::parse_message(e));
    json!({ "diagnostics": [d] })
}

pub(crate) fn diagnostics(entry: &str, diags: &[Diagnostic]) -> Value {
    let diags: Vec<_> = diags.iter().map(|d| {
        let mut j = d.to_json();
        if j["file"].is_null() {
            j["file"] = json!(entry);
        }
        j
    }).collect();
    json!({ "diagnostics": diags })
}
