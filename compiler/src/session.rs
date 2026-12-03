//! An app compilation session. The loader and emitter still determine the same graph order and generated names as app().
use crate::app::{compile_error, diagnostics, parse_diagnostics, read_disk};
use crate::ast::{Decl, DynamicImportTarget, Program, Side};
use crate::check::{check_modules, imported_paths, Checker, Diagnostic, ModuleNeeds, Opts};
use crate::emit::{compile_linked, emit_module, import_binding, Counters, ImportBinding, Target};
use crate::modules::{join_path, load_with_parser, ModuleParser, ModuleSet};
use crate::parse::{parse_declarations, parse_program, JsDecl, ParseError};
use crate::signature::{parse_signature, ModSig};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[cfg_attr(feature = "node", napi_derive::napi(object))]
#[derive(Clone, Copy, Default)]
pub struct SessionStats {
    pub parsed: u32,
    pub checked: u32,
    pub emitted: u32,
}

#[derive(Clone, Default, PartialEq, Eq)]
struct ImportResolution {
    path: Option<String>,
    declaration: Option<String>,
    errors: Option<Vec<String>>,
    pure: Option<Vec<String>>,
    side: Option<Vec<(String, Side)>>,
}

fn import_resolutions(program: &Program) -> impl Iterator<Item = (&str, ImportResolution)> {
    program.decls.iter().filter_map(|decl| {
        let Decl::Import { from, resolved, declared, declared_errors, declared_pure, declared_side, .. } = decl else { return None };
        Some((from.as_str(), ImportResolution {
            path: resolved.clone(), declaration: declared.clone(), errors: declared_errors.clone(),
            pure: declared_pure.clone(), side: declared_side.clone(),
        }))
    })
}

fn reuse_resolutions(old: &Program, new: &mut Program) -> bool {
    fn from(decl: &Decl) -> Option<&str> {
        match decl {
            Decl::Import { from, .. } => Some(from.as_str()),
            _ => None,
        }
    }
    if !old.decls.iter().filter_map(from).eq(new.decls.iter().filter_map(from))
        || !old.dynamic_imports.keys().eq(new.dynamic_imports.keys()) {
        return false;
    }
    let mut resolutions = import_resolutions(old);
    for decl in &mut new.decls {
        if let Decl::Import { resolved, declared, declared_errors, declared_pure, declared_side, .. } = decl {
            let (_, link) = resolutions.next().unwrap();
            *resolved = link.path;
            *declared = link.declaration;
            *declared_errors = link.errors;
            *declared_pure = link.pure;
            *declared_side = link.side;
        }
    }
    new.dynamic_imports.clone_from(&old.dynamic_imports);
    true
}

#[derive(Default)]
struct Module {
    revision: u64,
    imports: Vec<(String, Vec<String>)>,
    declarations: Vec<String>,
    checked: Option<Checked>,
    emitted: Option<Emission>,
}

struct Checked {
    source: u64,
    imports: Vec<u64>,
    diags: Vec<Diagnostic>,
    needs: ModuleNeeds,
}

struct Emission {
    source: u64,
    imports: Vec<u64>,
    /// Revalidate raw import bindings and legacy numeric module names after a dependency or graph edit.
    graph: u64,
    dependency_sources: Vec<u64>,
    bindings: Vec<(usize, Vec<ImportBinding>)>,
    imported_paths: Option<HashSet<String>>,
    start: Counters,
    counters: Counters,
    css: Vec<String>,
    output: Arc<Value>,
}

impl Module {
    fn update(&mut self, program: &Program, revision: u64) {
        self.revision = revision;
        self.imports.clear();
        self.declarations.clear();
        for decl in &program.decls {
            if let Decl::Import { names, resolved, declared, .. } = decl {
                if let Some(path) = resolved {
                    self.imports.push((path.clone(), names.iter().map(|name| name.name.clone()).collect()));
                }
                if let Some(path) = declared {
                    self.declarations.push(path.clone());
                }
            }
        }
        self.declarations.extend(program.dynamic_imports.values().filter_map(|target| match target {
            DynamicImportTarget::Foreign(Some(path)) => Some(path.clone()),
            _ => None,
        }));
    }

    fn inputs(&self, signatures: &Signatures, declarations: &HashMap<String, u64>) -> Vec<u64> {
        let mut inputs = Vec::new();
        for (path, names) in &self.imports {
            let versions = signatures.versions.get(path);
            inputs.extend(names.iter().map(|name| versions.and_then(|s| s.get(name)).copied().unwrap_or(0)));
        }
        inputs.extend(self.declarations.iter().map(|path| declarations.get(path).copied().unwrap_or(0)));
        inputs
    }
}

#[derive(Default)]
struct Signatures {
    values: IndexMap<String, ModSig>,
    versions: HashMap<String, HashMap<String, u64>>,
}

impl Signatures {
    fn set(&mut self, path: &str, sig: ModSig, revision: u64) {
        let versions = self.versions.entry(path.to_owned()).or_default();
        let previous = self.values.get(path);
        versions.retain(|name, _| sig.exports.contains_key(name));
        for (name, export) in &sig.exports {
            if previous.and_then(|s| s.exports.get(name)) != Some(export) {
                versions.insert(name.clone(), revision);
            }
        }
        self.values.insert(path.to_owned(), sig);
    }
}

#[derive(Default)]
struct Files(RefCell<HashMap<String, Option<String>>>);

impl Files {
    fn read(&self, path: &str) -> Option<String> {
        self.0.borrow_mut().entry(path.to_owned()).or_insert_with(|| read_disk(path)).clone()
    }
}

#[derive(Default)]
struct Parsed {
    programs: HashMap<String, Result<Program, ParseError>>,
    declarations: HashMap<String, Result<Vec<JsDecl>, ParseError>>,
    signatures: HashMap<String, Result<ModSig, ParseError>>,
}

impl Parsed {
    fn remove(&mut self, path: &str) {
        self.programs.remove(path);
        self.declarations.remove(path);
        self.signatures.remove(path);
    }
}

struct MemoParser<'a> {
    parsed: &'a mut Parsed,
    stats: &'a mut SessionStats,
}

impl ModuleParser for MemoParser<'_> {
    fn program(&mut self, path: &str, text: &str) -> Result<Program, ParseError> {
        memo_parse(&mut self.parsed.programs, self.stats, path, || parse_program(text))
    }

    fn declaration(&mut self, path: &str, text: &str) -> Result<Vec<JsDecl>, ParseError> {
        memo_parse(&mut self.parsed.declarations, self.stats, path, || parse_declarations(text))
    }

    fn signature(&mut self, path: &str, text: &str, module: &str) -> Result<ModSig, ParseError> {
        memo_parse(&mut self.parsed.signatures, self.stats, path, || {
            parse_signature(text, module).map_err(|e| ParseError(e.0, None, Some(path.to_owned()), "PARSE"))
        })
    }
}

fn memo_parse<T: Clone>(
    cache: &mut HashMap<String, Result<T, ParseError>>,
    stats: &mut SessionStats,
    path: &str,
    parse: impl FnOnce() -> Result<T, ParseError>,
) -> Result<T, ParseError> {
    cache.entry(path.to_owned()).or_insert_with(|| {
        stats.parsed += 1;
        parse()
    }).clone()
}

pub struct Session {
    entry: String,
    target: Target,
    module_name: String,
    spa: bool,
    files: Files,
    parsed: Parsed,
    set: Option<ModuleSet>,
    load_dirty: bool,
    graph: u64,
    indices: HashMap<String, usize>,
    revision: u64,
    modules: HashMap<String, Module>,
    signatures: Signatures,
    declarations: HashMap<String, u64>,
    paths_dirty: bool,
    imported_paths: HashMap<String, HashSet<String>>,
    published: IndexMap<String, Arc<Value>>,
    stats: SessionStats,
}

impl Session {
    pub fn new(entry: &str, target: Target, module_name: String, spa: bool) -> Self {
        Self {
            entry: entry.replace('\\', "/"), target, module_name, spa,
            files: Files::default(), parsed: Parsed::default(), set: None, load_dirty: true,
            graph: 0, indices: HashMap::new(), revision: 1, modules: HashMap::new(),
            signatures: Signatures::default(), declarations: HashMap::new(),
            paths_dirty: false, imported_paths: HashMap::new(),
            published: IndexMap::new(), stats: SessionStats::default(),
        }
    }

    pub fn stats(&self) -> SessionStats {
        self.stats
    }

    pub fn build(&mut self) -> Value {
        self.stats = SessionStats::default();
        self.compile(false).unwrap_or_else(|error| error)
    }

    /// Files and resolution candidates read by this session, including missing files.
    pub fn inputs(&self) -> Vec<String> {
        self.files.0.borrow().keys().cloned().collect()
    }

    pub fn update(&mut self, path: &str, text: String) -> Value {
        self.update_input(path, Some(text))
    }

    pub(crate) fn update_input(&mut self, path: &str, text: Option<String>) -> Value {
        self.stats = SessionStats::default();
        let path = path.replace('\\', "/");
        let absolute = path.starts_with('/') || path.as_bytes().get(1) == Some(&b':');
        let path = if absolute { path } else { join_path(&self.entry, &path) };
        if self.files.read(&path) != text {
            self.revision += 1;
            self.files.0.get_mut().insert(path.clone(), text.clone());
            self.parsed.remove(&path);
            if !text.is_some_and(|text| self.replace_body(&path, text)) {
                self.load_dirty = true;
            }
        }
        self.compile(true).unwrap_or_else(|error| error)
    }

    /// The import spellings determine the graph. Most edits only replace one program in that graph.
    fn replace_body(&mut self, path: &str, text: String) -> bool {
        let Some(set) = self.set.as_mut().filter(|s| !self.load_dirty && s.diags.is_empty()) else { return false };
        let Some(old) = set.programs.get_mut(path) else { return false };
        let mut parser = MemoParser { parsed: &mut self.parsed, stats: &mut self.stats };
        let Ok(mut program) = parser.program(path, &text) else { return false };
        if !reuse_resolutions(old, &mut program) {
            return false;
        }
        let module = self.modules.get_mut(path).unwrap();
        module.update(&program, self.revision);
        *old = program;
        set.sources.insert(path.to_owned(), text);
        true
    }

    fn load(&mut self) -> Result<(), Value> {
        if !self.load_dirty {
            return Ok(());
        }
        let read = |path: &str| self.files.read(path);
        if read(&self.entry).is_none() {
            return Err(json!({ "error": format!("{}: no such file", self.entry) }));
        }
        let mut parser = MemoParser { parsed: &mut self.parsed, stats: &mut self.stats };
        let next = load_with_parser(&self.entry, &read, false, &mut parser)
            .map_err(|error| parse_diagnostics(&self.entry, &error, &read))?;

        self.graph += 1;
        self.indices = next.order.iter().chain(next.signatures.keys()).enumerate().map(|(i, path)| (path.clone(), i)).collect();
        self.modules.retain(|path, module| {
            let keep = next.programs.contains_key(path);
            self.paths_dirty |= !keep && module.checked.as_ref().is_some_and(|c| !c.needs.imported_paths.is_empty());
            keep
        });
        for path in &next.order {
            let module = self.modules.entry(path.clone()).or_default();
            let program = &next.programs[path];
            let same_source = self.set.as_ref().is_some_and(|old| old.sources.get(path) == next.sources.get(path));
            if !same_source || self.set.as_ref().is_some_and(|old| {
                let prior = &old.programs[path];
                prior.dynamic_imports != program.dynamic_imports || !import_resolutions(prior).eq(import_resolutions(program))
            }) {
                module.update(program, self.revision);
            }
        }

        let active = |path: &str| next.programs.contains_key(path) || next.signatures.contains_key(path);
        self.signatures.values.retain(|path, _| active(path));
        self.signatures.versions.retain(|path, _| active(path));
        for (path, sig) in &next.signatures {
            self.signatures.set(path, sig.clone(), self.revision);
        }
        self.update_declarations(&next.declarations);
        self.set = Some(next);
        self.load_dirty = false;
        Ok(())
    }

    fn update_declarations(&mut self, next: &IndexMap<String, Vec<JsDecl>>) {
        self.declarations.retain(|path, _| next.contains_key(path));
        for (path, decls) in next {
            if self.set.as_ref().and_then(|set| set.declarations.get(path)) != Some(decls) {
                self.declarations.insert(path.clone(), self.revision);
            }
        }
    }

    fn compile(&mut self, delta: bool) -> Result<Value, Value> {
        self.load()?;
        let set = self.set.as_ref().unwrap();
        // Match the checker's missing and forward signatures on invalid graphs. The memoized pass expects a DAG.
        if !set.diags.is_empty() {
            self.stats.checked += set.order.len() as u32;
            return Err(diagnostics(&self.entry, &check_modules(set, self.spa).diags));
        }

        let mut diags = Vec::new();
        for path in &set.order {
            let module = self.modules.get_mut(path).unwrap();
            let inputs = module.inputs(&self.signatures, &self.declarations);
            if !module.checked.as_ref().is_some_and(|c| c.source == module.revision && c.imports == inputs) {
                self.stats.checked += 1;
                let mut checker = Checker::new(Opts {
                    sigs: &self.signatures.values, file: Some(path.clone()),
                    declarations: &set.declarations, dynamic_imports: &set.programs[path].dynamic_imports, spa: self.spa,
                });
                checker.run(&set.programs[path]);
                let signature = checker.signature(&set.programs[path]);
                self.paths_dirty |= match &module.checked {
                    Some(old) => old.needs.imported_paths != checker.needs.imported_paths,
                    None => !checker.needs.imported_paths.is_empty(),
                };
                module.checked = Some(Checked { source: module.revision, imports: inputs, diags: checker.diags, needs: checker.needs });
                self.signatures.set(path, signature, self.revision);
            }
            diags.extend_from_slice(&module.checked.as_ref().unwrap().diags);
        }
        if !diags.is_empty() {
            return Err(diagnostics(&self.entry, &diags));
        }

        if self.paths_dirty {
            self.imported_paths = imported_paths(self.modules.values().filter_map(|m| m.checked.as_ref().map(|c| &c.needs)));
            self.paths_dirty = false;
        }
        if let Err(error) = self.emit() {
            // app reports whole-program lowering errors before any target compiler error.
            let set = self.set.as_ref().unwrap();
            let needs = set.order.iter().map(|path| (path.clone(), self.modules[path].checked.as_ref().unwrap().needs.clone())).collect();
            return Err(match compile_linked(set, &needs, &[], true, self.target) {
                Err(e) => compile_error(e.0),
                Ok(_) => error,
            });
        }
        Ok(self.publish(delta))
    }

    fn emit(&mut self) -> Result<(), Value> {
        let set = self.set.as_ref().unwrap();
        let mut start = Counters::default();
        for path in &set.order {
            let module = &self.modules[path];
            let inputs = &module.checked.as_ref().unwrap().imports;
            let dependency_sources: Vec<_> = module.imports.iter()
                .map(|(dep, _)| self.modules.get(dep).map_or(0, |m| m.revision)).collect();
            let bindings = || module.imports.iter().map(|(dep, names)| {
                let imports = names.iter().map(|name| import_binding(set, dep, name)).collect();
                (self.indices[dep], imports)
            }).collect::<Vec<_>>();
            let source = module.revision;
            let imported = self.imported_paths.get(path);
            if let Some(cached) = &module.emitted {
                if cached.source == source && &cached.imports == inputs
                    && start.same_used_offsets(cached.start, cached.counters)
                    && cached.imported_paths.as_ref() == imported
                {
                    let old_graph = cached.graph == self.graph && cached.dependency_sources == dependency_sources;
                    if old_graph || cached.bindings == bindings() {
                        let cached = self.modules.get_mut(path).unwrap().emitted.as_mut().unwrap();
                        cached.graph = self.graph;
                        cached.dependency_sources = dependency_sources;
                        start.advance(cached.counters);
                        continue;
                    }
                }
            }

            self.stats.emitted += 1;
            let result = emit_module(set, path, start, self.target, &self.module_name, self.spa, &module.checked.as_ref().unwrap().needs, imported)
                .map_err(|error| json!({ "error": error }))?;
            let output = json!({ "code": result.code, "map": result.map, "css": result.css.join("\n") });
            let bindings = bindings();
            let inputs = inputs.clone();
            let module = self.modules.get_mut(path).unwrap();
            let output = match &module.emitted {
                Some(old) if *old.output == output => old.output.clone(),
                _ => Arc::new(output),
            };
            module.emitted = Some(Emission {
                source, imports: inputs, graph: self.graph, dependency_sources, bindings,
                imported_paths: imported.cloned(), start, counters: result.counters,
                css: result.css, output,
            });
            start.advance(result.counters);
        }
        Ok(())
    }

    fn publish(&mut self, delta: bool) -> Value {
        let set = self.set.as_ref().unwrap();
        let mut modules = Map::new();
        let mut current = IndexMap::new();
        let mut styles = Vec::new();
        for path in &set.order {
            let result = self.modules[path].emitted.as_ref().unwrap();
            styles.extend(result.css.iter().map(String::as_str));
            if !delta || self.published.get(path).is_none_or(|prev| {
                !Arc::ptr_eq(prev, &result.output) && **prev != *result.output
            }) {
                modules.insert(path.clone(), (*result.output).clone());
            }
            current.insert(path.clone(), result.output.clone());
        }
        let mut output = json!({ "entry": self.entry, "css": styles.join("\n"), "modules": modules });
        if delta {
            output["removed"] = json!(self.published.keys().filter(|path| !current.contains_key(*path)).collect::<Vec<_>>());
        }
        self.published = current;
        output
    }
}
