//! The Node-API build (`--features node`): the crate in process for `@reactivescript/compiler` and its Vite front end
//! (`vite.mjs`), in place of spawning `rxc app`.
use napi_derive::napi;
use serde_json::json;

/// `rxc app`'s answer, as JSON text: the program `entry` (an absolute path) starts, for `target` (dom, ssr or
/// universal; dom by default) over `module_name` (`@solidjs/web` by default). `spa`: a client-only build (dom, not
/// hydratable), checked under 08 CN-3d.
#[napi]
pub fn app(entry: String, target: Option<String>, module_name: Option<String>, spa: Option<bool>) -> String {
    let target = crate::app::target(target.as_deref().unwrap_or("dom"));
    crate::app::app(&entry, target, module_name.as_deref().unwrap_or("@solidjs/web"), spa.unwrap_or(false)).to_string()
}

/// The editor projection and diagnostics for `file`, with its in-memory `content` overlaid on disk.
#[napi]
pub fn analyze(file: String, content: String, prelude: String) -> String {
    let params = json!({ "file": file, "overlays": { (file): content }, "prelude": prelude });
    crate::serve::analyze(&params, &|path| std::fs::read_to_string(path).ok()).to_string()
}

/// The parser's syntax tree as JSON text. Declaration paths use the declaration grammar.
#[napi]
pub fn parse(source: String, path: String) -> napi::Result<String> {
    let parse_error = |error| napi::Error::from_reason(format!("{path}: {error}"));
    let json = if path.ends_with(".d.rx") {
        serde_json::to_string(&crate::parse::parse_declarations(&source).map_err(parse_error)?)
    } else {
        serde_json::to_string(&crate::parse::parse_program(&source).map_err(parse_error)?)
    };
    json.map_err(|error| napi::Error::from_reason(format!("{path}: {error}")))
}

/// The TypeScript declarations used by the editor projection.
#[napi]
pub fn projection_prelude() -> String {
    crate::project::PRELUDE.to_string()
}

#[napi]
pub struct CompilerSession {
    inner: crate::session::Session,
}

#[napi]
impl CompilerSession {
    #[napi]
    pub fn build(&mut self) -> String {
        self.inner.build().to_string()
    }

    #[napi]
    pub fn update(&mut self, path: String, text: Option<String>) -> String {
        self.inner.update_input(&path, text).to_string()
    }

    #[napi]
    pub fn inputs(&self) -> Vec<String> {
        self.inner.inputs()
    }

    #[napi]
    pub fn stats(&self) -> crate::session::SessionStats {
        self.inner.stats()
    }
}

#[napi]
pub fn create_session(entry: String, target: Option<String>, module_name: Option<String>, spa: Option<bool>) -> CompilerSession {
    let target = crate::app::target(target.as_deref().unwrap_or("dom"));
    let inner = crate::session::Session::new(
        &entry, target, module_name.unwrap_or_else(|| "@solidjs/web".into()), spa.unwrap_or(false),
    );
    CompilerSession { inner }
}
