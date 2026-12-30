//! Reactions of extensions (Phase 6, G3; docs/p6-extensions-spec.md section 8): an extension's WASM module, run on the events of workflow
//! runs. One thread runs them, one at a time and never on the engine's: an event is queued, and one too many is dropped and logged.
//!
//! The module is a core module with no WASI. It imports only `iketerm.call(ptr, len) -> i64` and exports `memory`, `alloc(len) -> ptr` and
//! `react(ptr, len)`. Each event gets a fresh instance with a memory cap, a fixed amount of fuel and a cap on calls. A guest pointer is only
//! read through checked calls: release builds abort on a panic, and a panic here would end the host.
use super::{err, from_store, Tasks};
use crate::host::store::{Decider, STOP_REASON};
use crate::host_proto::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use wasmtime::{Caller, Engine, Extern, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

use crate::host::workflow::MODULE_MAX;
const MEMORY_MAX: usize = 32 << 20;
const FUEL: u64 = 500_000_000;
const CALLS_MAX: u32 = 32;
/// What one `iketerm.call` may send or be answered with.
const MESSAGE_MAX: usize = 512 * 1024;
const QUEUE: usize = 64;
const LOG_TEXT_MAX: usize = 1000;
const PANEL_MAX: usize = 64 * 1024;
const HTTP_BODY_MAX: u64 = 256 * 1024;
const FILE_MAX: u64 = 256 * 1024;
const HTTP_SECONDS: u64 = 10;
/// How long a reaction may take in all, its calls to the host included (fuel counts only the module's own work).
const REACT_SECONDS: u64 = 60;
/// How long drawing a panel may take: the Desktop waits 20 s for an answer.
const PANEL_SECONDS: u64 = 15;
/// How many runs an extension's reactions may start in an hour.
const RUNS_PER_HOUR: usize = 10;
/// How many Tasks an extension's reactions and panels may make in an hour.
const TASKS_PER_HOUR: usize = 20;
const TERMINAL: &[&str] = &["wfrun.done", "wfrun.failed", "wfrun.cancelled"];

type Env = BTreeMap<String, String>;

/// What a reaction needs of the run it reacts to, kept from its start: the run's context is gone by its last event.
#[derive(Clone, Default)]
struct Of {
    /// How the run was started (`RunCtx::template`), none for a run that started before this host did.
    start: Option<WfRunStart>,
}

pub(super) fn engine() -> &'static Engine {
    static E: OnceLock<Engine> = OnceLock::new();
    E.get_or_init(|| {
        let mut c = wasmtime::Config::new();
        c.consume_fuel(true);
        // ponytail: a failed engine falls back to the default config, without fuel; then `react` refuses to run (set_fuel fails)
        Engine::new(&c).unwrap_or_default()
    })
}

/// Compiles a module and checks its imports and exports, as at install.
pub(super) fn check_module(bytes: &[u8]) -> Result<Module, String> {
    if bytes.len() > MODULE_MAX {
        return Err(format!("the reactions module is at most {} KiB", MODULE_MAX / 1024));
    }
    let m = Module::new(engine(), bytes).map_err(|e| format!("the reactions module is not WASM this host runs: {e}"))?;
    if let Some(i) = m.imports().find(|i| (i.module(), i.name()) != ("iketerm", "call")) {
        return Err(format!("the reactions module imports {}.{}: it may import iketerm.call only", i.module(), i.name()));
    }
    for name in ["memory", "alloc", "react"] {
        if m.get_export(name).is_none() {
            return Err(format!("the reactions module exports no {name}"));
        }
    }
    Ok(m)
}

/// What a reaction asks the host for (`{op, …}`), answered as JSON.
pub(super) type Ops = Box<dyn FnMut(&Value) -> Value + Send>;

struct Cx {
    limits: StoreLimits,
    calls: u32,
    ops: Ops,
    deadline: Instant,
}

fn fail(why: impl Into<String>) -> wasmtime::Error {
    wasmtime::Error::msg(why.into())
}

/// `iketerm.call`: reads the request from the guest's memory, answers it, and writes the answer to memory the guest's `alloc` gives.
fn call(mut caller: Caller<'_, Cx>, ptr: i32, len: i32) -> wasmtime::Result<i64> {
    caller.data_mut().calls += 1;
    if caller.data().calls > CALLS_MAX {
        return Err(fail(format!("a reaction calls the host at most {CALLS_MAX} times")));
    }
    if Instant::now() >= caller.data().deadline {
        return Err(fail("out of time"));
    }
    let Some(Extern::Memory(mem)) = caller.get_export("memory") else { return Err(fail("no memory")) };
    let (ptr, len) = (usize::try_from(ptr).map_err(|_| fail("bad pointer"))?, usize::try_from(len).map_err(|_| fail("bad length"))?);
    if len > MESSAGE_MAX {
        return Err(fail("a request is at most 512 KiB"));
    }
    let mut buf = vec![0; len];
    mem.read(&caller, ptr, &mut buf).map_err(|_| fail("the request is outside the module's memory"))?;
    let req: Value = serde_json::from_slice(&buf).unwrap_or_else(|_| json!({}));
    let mut answer = serde_json::to_vec(&(caller.data_mut().ops)(&req)).unwrap_or_default();
    if answer.len() > MESSAGE_MAX {
        answer = br#"{"error":"the answer is over 512 KiB"}"#.to_vec();
    }
    let alloc = caller.get_export("alloc").and_then(Extern::into_func).ok_or_else(|| fail("no alloc"))?.typed::<i32, i32>(&caller)?;
    let at = alloc.call(&mut caller, answer.len() as i32)?;
    let at = usize::try_from(at).map_err(|_| fail("alloc gave a bad pointer"))?;
    mem.write(&mut caller, at, &answer).map_err(|_| fail("alloc gave memory outside the module's"))?;
    Ok(((at as i64) << 32) | answer.len() as i64)
}

/// Runs one event through a module: a fresh instance, capped, with `ops` answering its calls.
pub(super) fn react(module: &Module, event: &Value, ops: Ops) -> Result<(), String> {
    invoke(module, "react", event, ops, Instant::now() + Duration::from_secs(REACT_SECONDS)).map(|_| ())
}

/// What a panel shows now: `render` of the module, given `ask`, gives JSON (G4).
pub(super) fn render(module: &Module, ask: &Value, ops: Ops) -> Result<Value, String> {
    let bytes = invoke(module, "render", ask, ops, Instant::now() + Duration::from_secs(PANEL_SECONDS))?.ok_or("the module gave nothing to show")?;
    serde_json::from_slice(&bytes).map_err(|_| "the module gave a panel that is not JSON".to_string())
}

/// Calls `export` with `input` on a fresh, capped instance. `react` gives nothing; `render` gives `(ptr << 32) | len` of its answer.
fn invoke(module: &Module, export: &str, input: &Value, ops: Ops, deadline: Instant) -> Result<Option<Vec<u8>>, String> {
    let cx = Cx { limits: StoreLimitsBuilder::new().memory_size(MEMORY_MAX).memories(1).tables(1).table_elements(10_000).instances(1).build(), calls: 0, ops, deadline };
    let mut store = Store::new(engine(), cx);
    store.limiter(|c| &mut c.limits);
    store.set_fuel(FUEL).map_err(|e| e.to_string())?;
    let mut linker = Linker::new(engine());
    linker.func_wrap("iketerm", "call", call).map_err(|e| e.to_string())?;
    let inst = linker.instantiate(&mut store, module).map_err(|e| format!("the module did not start: {e}"))?;
    let bytes = serde_json::to_vec(input).unwrap_or_default();
    let alloc = inst.get_typed_func::<i32, i32>(&mut store, "alloc").map_err(|e| e.to_string())?;
    let mem = inst.get_memory(&mut store, "memory").ok_or("no memory")?;
    let at = alloc.call(&mut store, bytes.len() as i32).map_err(|e| e.to_string())?;
    mem.write(&mut store, usize::try_from(at).map_err(|_| "alloc gave a bad pointer")?, &bytes).map_err(|_| "alloc gave memory outside the module's")?;
    // a trap says what stopped the module (out of fuel, out of bounds); a host call's error is its own message
    let why = |e: wasmtime::Error| e.downcast_ref::<wasmtime::Trap>().map_or_else(|| e.root_cause().to_string(), |t| t.to_string());
    let args = (at, bytes.len() as i32);
    if export == "react" {
        let f = inst.get_typed_func::<(i32, i32), ()>(&mut store, export).map_err(|e| e.to_string())?;
        return f.call(&mut store, args).map(|_| None).map_err(why);
    }
    let f = inst.get_typed_func::<(i32, i32), i64>(&mut store, export).map_err(|_| format!("the module exports no {export}(ptr, len) -> i64"))?;
    let packed = f.call(&mut store, args).map_err(why)?;
    let (ptr, len) = (usize::try_from(packed >> 32).map_err(|_| "a bad answer")?, usize::try_from(packed & 0xffff_ffff).map_err(|_| "a bad answer")?);
    if len > PANEL_MAX {
        return Err("a panel is at most 64 KiB".into());
    }
    let mut out = vec![0; len];
    mem.read(&store, ptr, &mut out).map_err(|_| "the answer is outside the module's memory")?;
    Ok(Some(out))
}

/// What a panel may hold, checked before it goes to the Desktop: a node or a list of them, of the kinds the Desktop draws as text.
pub(super) fn check_content(v: &Value) -> Result<Value, String> {
    fn node(v: &Value, depth: usize, count: &mut usize) -> Result<(), String> {
        *count += 1;
        if depth > 6 || *count > 500 {
            return Err("a panel is at most 500 nodes, 6 deep".into());
        }
        let text = |k: &str| v[k].as_str().is_some_and(|t| t.chars().count() <= 2000);
        let texts = |a: &Value, max: usize| a.as_array().is_some_and(|a| a.len() <= max && a.iter().all(|t| t.as_str().is_some_and(|t| t.chars().count() <= 500)));
        let ok = match v["type"].as_str().unwrap_or_default() {
            "text" => text("text") && (v["tone"].is_null() || ["muted", "warning"].contains(&v["tone"].as_str().unwrap_or_default())),
            "list" => texts(&v["items"], 200),
            "table" => {
                let cols = v["columns"].as_array().map_or(0, Vec::len);
                texts(&v["columns"], 12) && v["rows"].as_array().is_some_and(|r| r.len() <= 200 && r.iter().all(|row| texts(row, 12) && row.as_array().map_or(0, Vec::len) == cols))
            }
            "button" => text("label") && v["action"].as_str().is_some_and(crate::host::workflow::plain_id),
            "stack" => {
                let Some(children) = v["children"].as_array() else { return Err("a stack has children".into()) };
                for c in children {
                    node(c, depth + 1, count)?;
                }
                true
            }
            t => return Err(format!("{} is not a kind of panel node (text, list, table, button, stack)", cut(t, 40))),
        };
        if ok { Ok(()) } else { Err(format!("a {} node is not as the panel kinds say", v["type"].as_str().unwrap_or_default())) }
    }
    let root = if v.is_array() { json!({ "type": "stack", "children": v }) } else { v.clone() };
    node(&root, 0, &mut 0)?;
    Ok(root)
}

/// The queue to the thread that runs reactions.
pub(super) struct Reactor {
    tx: SyncSender<(Value, Of)>,
    /// Compiled modules by extension id, with the hash of the module's bytes: an update with another module is compiled again.
    modules: Mutex<HashMap<String, (Vec<u8>, Module)>>,
    /// Of each run that is going, by run id.
    runs: Mutex<HashMap<String, Of>>,
    /// The runs a reaction started, by run id, to the extension that started it: their events are not that extension's to react to, so
    /// a reaction cannot start itself again and again.
    started_by: Mutex<HashMap<String, String>>,
    /// When each extension's reactions started runs (`<id>`) or made Tasks (`<id>:task`), within the last hour.
    starts: Mutex<HashMap<String, Vec<std::time::Instant>>>,
    /// The last thing that could not be queued, so a full queue is logged once until it drains.
    dropped: Mutex<bool>,
    /// An event was dropped because the kill switch's state could not be read: logged once for each streak (V1-7).
    unread: Mutex<bool>,
    /// Tests: what `reaction` was given.
    #[cfg(test)]
    pub(super) seen: Mutex<Vec<Value>>,
}

impl Reactor {
    pub(super) fn start(tasks: Weak<Tasks>) -> Reactor {
        let (tx, rx) = sync_channel(QUEUE);
        let _ = std::thread::Builder::new().name("reactions".into()).spawn(move || work(tasks, rx));
        Reactor { tx, modules: Mutex::new(HashMap::new()), runs: Mutex::new(HashMap::new()), started_by: Mutex::new(HashMap::new()), starts: Mutex::new(HashMap::new()), dropped: Mutex::new(false), unread: Mutex::new(false), #[cfg(test)] seen: Mutex::default() }
    }
}

fn work(tasks: Weak<Tasks>, rx: Receiver<(Value, Of)>) {
    while let Ok((event, of)) = rx.recv() {
        let Some(t) = tasks.upgrade() else { return };
        t.react_to(&event, &of);
    }
}

impl Tasks {
    /// Queues a workflow run's event for the extensions that react to it. Never waits: a full queue drops it.
    pub(super) fn reaction(&self, event: Value) {
        #[cfg(test)]
        self.reactor.seen.lock().unwrap().push(event.clone());
        let event = self.stamped(event);
        let (kind, run) = (event["kind"].as_str().unwrap_or_default(), event["run"].as_str().unwrap_or_default().to_string());
        let of = {
            let mut runs = self.reactor.runs.lock().unwrap();
            if kind == "wfrun.started"
                && let Some(c) = self.wf_runs.lock().unwrap().get(&run)
            {
                runs.insert(run.clone(), Of { start: Some(c.template()) });
            }
            let of = runs.get(&run).cloned().unwrap_or_default();
            if TERMINAL.contains(&kind) {
                runs.remove(&run);
            }
            of
        };
        match self.reactor.tx.try_send((event, of)) {
            Ok(()) => *self.reactor.dropped.lock().unwrap() = false,
            Err(TrySendError::Full(e)) => {
                let mut d = self.reactor.dropped.lock().unwrap();
                if !*d {
                    *d = true;
                    let _ = self.log.append(None, "ext.dropped", json!({ "kind": e.0["kind"], "run": e.0["run"] }));
                }
            }
            Err(TrySendError::Disconnected(_)) => {}
        }
    }

    /// V1-7: the one place that says an event was announced while the host was stopped, or could not say (every caller of `reaction` goes through it).
    /// An event handled after re-arm is then dropped. The stamp goes to modules and not to the log.
    pub(super) fn stamped(&self, mut event: Value) -> Value {
        if !matches!(self.store.guard_stopped(), Ok(false)) {
            event["stopped"] = json!(true);
        }
        event
    }

    /// A run that ended goes on (`wfrun_resume`): its reactions know again how it runs, and an extension that started it does not react to it.
    pub(super) fn reaction_resumed(&self, run: &str, start: WfRunStart, decided_by: &str) {
        self.reactor.runs.lock().unwrap().insert(run.to_string(), Of { start: Some(start) });
        if let Some(ext) = decided_by.strip_prefix("extension:") {
            self.reactor.started_by.lock().unwrap().insert(run.to_string(), ext.to_string());
        }
    }

    /// The compiled module of an extension, if it has one.
    fn module_of(&self, id: &str) -> Result<Option<Module>, String> {
        let Some(bytes) = self.store.ext_module(id)? else { return Ok(None) };
        let hash = <sha2::Sha256 as sha2::Digest>::digest(&bytes).to_vec();
        let mut cache = self.reactor.modules.lock().unwrap();
        if let Some((h, m)) = cache.get(id)
            && *h == hash
        {
            return Ok(Some(m.clone()));
        }
        let m = check_module(&bytes)?;
        cache.insert(id.to_string(), (hash, m.clone()));
        Ok(Some(m))
    }

    /// Hands one event to the reactor's own handler, as the thread of the queue does (tests).
    #[cfg(test)]
    pub(super) fn react_for_tests(&self, event: &Value) {
        self.react_to(event, &Of::default());
    }

    /// How many entries the reactor's `runs` and `started_by` maps hold (tests).
    #[cfg(test)]
    pub(super) fn reactor_maps_for_tests(&self) -> (usize, usize) {
        (self.reactor.runs.lock().unwrap().len(), self.reactor.started_by.lock().unwrap().len())
    }

    fn react_to(&self, event: &Value, of: &Of) {
        let kind = event["kind"].as_str().unwrap_or_default();
        let Ok(exts) = self.store.extensions() else { return };
        let run = event["run"].as_str().unwrap_or_default();
        let starter = {
            let mut by = self.reactor.started_by.lock().unwrap();
            if TERMINAL.contains(&kind) { by.remove(run) } else { by.get(run).cloned() }
        };
        // V1-7, after the maps were tidied: the stop's own events reach no module, and nothing of the stopped time is replayed after re-arm. A
        // stamped event whose state cannot be read now is dropped too (one `ext.dropped` line for each streak).
        if event["endReason"] == STOP_REASON {
            return;
        }
        if event["stopped"] == true {
            match self.store.guard_stopped() {
                Ok(true) => *self.reactor.unread.lock().unwrap() = false,
                Ok(false) => {
                    *self.reactor.unread.lock().unwrap() = false;
                    return;
                }
                Err(_) => {
                    let mut said = self.reactor.unread.lock().unwrap();
                    if !*said {
                        *said = true;
                        let _ = self.log.append(None, "ext.dropped", json!({ "kind": kind, "run": run, "why": "unread" }));
                    }
                    return;
                }
            }
        }
        for ext in exts.into_iter().filter(|e| e.on.iter().any(|k| k == kind) && starter.as_ref() != Some(&e.id)) {
            let module = match self.module_of(&ext.id) {
                Ok(Some(m)) => m,
                Ok(None) => continue,
                Err(e) => {
                    let _ = self.log.append(None, "ext.failed", json!({ "extension": ext.id, "kind": kind, "error": e }));
                    continue;
                }
            };
            let own = event["workflow"].as_str().is_some_and(|w| ext.workflows.iter().any(|x| x == w));
            let mut ev = event.clone();
            ev["own"] = json!(own);
            // the run's variables are its own runs' only, and only those it asked for
            let env: Env = if own { of.start.iter().flat_map(|s| &s.env).filter(|(k, _)| ext.permissions.env.contains(k)).map(|(k, v)| (k.clone(), v.clone())).collect() } else { Env::new() };
            let ops = self.ops_for(&ext, &ev, env, of.start.clone(), Instant::now() + Duration::from_secs(REACT_SECONDS));
            if let Err(e) = react(&module, &ev, ops) {
                let _ = self.log.append(None, "ext.failed", json!({ "extension": ext.id, "kind": kind, "run": ev["run"], "error": cut(&e, 300) }));
            }
        }
    }

    /// What a reaction of `ext` to `event` may ask for.
    /// What a reaction of `ext` to `event` (or a panel's draw) may ask for, until `deadline`. A draw with no `action` only looks: it may
    /// not write, make a Task or start a run, as opening a view would otherwise do those.
    fn ops_for(&self, ext: &Extension, event: &Value, env: Env, start: Option<WfRunStart>, deadline: Instant) -> Ops {
        let (log, id, run, network) = (self.log.clone(), ext.id.clone(), event["run"].clone(), ext.permissions.network.clone());
        // the folder of the run, for its own runs only: a module with network that could read any run's folder could read any repo
        let own = event["own"] == true;
        let folder = own.then(|| self.store.task_get(event["task"].as_str().unwrap_or_default()).ok().flatten().map(|t| std::path::PathBuf::from(t.cwd))).flatten();
        let looking = event["panel"].is_string() && event["action"].is_null();
        let writes = ext.permissions.level != "read" && !looking;
        let (me, ext2) = (self.me.clone(), ext.clone());
        // the first refusal of this reaction: one `unattended.refused` line for the reaction, and the later ops that act answer the same words
        let refused: Mutex<Option<String>> = Mutex::new(None);
        Box::new(move |req| {
            // V1-7: while the host is stopped, the ops that act answer the module with the stop's words; `read` and `log` still answer. A host
            // that is gone answers none of them.
            if let Some(op @ ("task" | "run" | "write" | "http")) = req["op"].as_str() {
                if let Some(said) = refused.lock().unwrap_or_else(|e| e.into_inner()).clone() {
                    return json!({ "error": said });
                }
                match me.upgrade() {
                    Some(t) => {
                        if let Err(e) = t.refuse_stopped(&format!("extension:{}", ext2.id), op) {
                            *refused.lock().unwrap_or_else(|e| e.into_inner()) = Some(e.message.clone());
                            return json!({ "error": e.message });
                        }
                    }
                    None => return json!({ "error": "the host is ending" }),
                }
            }
            match req["op"].as_str() {
                Some("task" | "run") if looking => json!({ "error": "a panel starts things on a button only" }),
                Some(op @ ("task" | "run")) => match (&folder, me.upgrade()) {
                    (Some(dir), Some(t)) if ext2.permissions.actions.iter().any(|a| a == op) => {
                        let done = if op == "task" { t.reaction_task(&ext2, req, dir) } else { t.reaction_run(&ext2, req, dir, start.clone()) };
                        done.unwrap_or_else(|e| json!({ "error": e }))
                    }
                    (None, _) => json!({ "error": "tasks and runs are started for the extension's own runs only" }),
                    _ => json!({ "error": format!("the extension did not ask for the action {op}") }),
                },
                Some(op @ ("read" | "write")) => match &folder {
                    None => json!({ "error": "files are read and written for the extension's own runs only" }),
                    Some(dir) => file(op, req, dir, writes).unwrap_or_else(|e| json!({ "error": e })),
                },
                Some("http") => {
                    let left = deadline.saturating_duration_since(Instant::now()).min(Duration::from_secs(HTTP_SECONDS));
                    if left.is_zero() { json!({ "error": "out of time" }) } else { http(req, &network, &env, left).unwrap_or_else(|e| json!({ "error": e })) }
            }
            Some("log") => {
                let text = cut(req["text"].as_str().unwrap_or_default(), LOG_TEXT_MAX);
                let _ = log.append(None, "ext.log", json!({ "extension": id, "run": run, "text": text }));
                json!({ "ok": true })
            }
            Some(op) => json!({ "error": format!("no op {}", cut(op, 40)) }),
            None => json!({ "error": "a request is {\"op\": …}" }),
            }
        })
    }
}

/// `{op: "http", method, url, headers?, body?}`: HTTPS to a domain the extension asked for, no redirect, not to this machine or its
/// network, capped in time and size. `${VAR}` in a header is a variable of the run (the caller gives only those the extension may read).
fn http(req: &Value, network: &[String], env: &Env, timeout: Duration) -> Result<Value, String> {
    let url = req["url"].as_str().filter(|u| u.len() <= 2000 && !u.chars().any(char::is_control)).ok_or("url is an https:// URL of up to 2000 characters")?;
    let host = crate::host::workflow::https_host(url).ok_or("url is https://, with no user or password")?;
    if !network.iter().any(|d| d.eq_ignore_ascii_case(host)) {
        return Err(format!("the extension did not ask for {host} in network"));
    }
    let mut headers = vec![];
    for (k, v) in req["headers"].as_object().into_iter().flatten().take(16) {
        let v = v.as_str().ok_or("a header is text")?;
        if k.is_empty() || k.len() > 100 || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || v.len() > 4000 || v.chars().any(char::is_control) {
            return Err(format!("{} is not a header", cut(k, 40)));
        }
        headers.push((k.clone(), fill(v, env)?));
    }
    let method = req["method"].as_str().unwrap_or("GET");
    if !["GET", "POST", "PUT", "PATCH", "DELETE"].contains(&method) {
        return Err("method is GET, POST, PUT, PATCH or DELETE".into());
    }
    let body = req["body"].as_str().unwrap_or_default();
    if body.len() > MESSAGE_MAX {
        return Err("a body is at most 512 KiB".into());
    }
    let port = url["https://".len()..].split(['/', '?', '#']).next().and_then(|a| a.rsplit_once(':')).and_then(|(_, p)| p.parse().ok()).unwrap_or(443u16);
    // ponytail: checked before the request, so a name that resolves elsewhere the moment after is not caught; a resolver of our own if
    // that matters (the domain is one the user approved)
    let addrs = std::net::ToSocketAddrs::to_socket_addrs(&(host, port)).map_err(|e| format!("{host}: {e}"))?.collect::<Vec<_>>();
    if addrs.is_empty() || addrs.iter().any(|a| !public(a.ip())) {
        return Err(format!("{host} is this machine or a private network"));
    }
    let agent = https_agent(true, timeout);
    let mut out = match method {
        "GET" | "DELETE" => {
            let mut r = if method == "DELETE" { agent.delete(url) } else { agent.get(url) };
            for (k, v) in &headers {
                r = r.header(k, v);
            }
            r.call()
        }
        m @ ("POST" | "PUT" | "PATCH") => {
            let mut r = match m {
                "POST" => agent.post(url),
                "PUT" => agent.put(url),
                _ => agent.patch(url),
            };
            for (k, v) in &headers {
                r = r.header(k, v);
            }
            r.send(body)
        }
        _ => return Err("method is GET, POST, PUT, PATCH or DELETE".into()),
    }
    .map_err(|e| cut(&e.to_string(), 200))?;
    let status = out.status().as_u16();
    let text = out.body_mut().with_config().limit(HTTP_BODY_MAX).read_to_string().map_err(|e| cut(&e.to_string(), 200))?;
    Ok(json!({ "status": status, "body": text }))
}

/// An agent that follows no redirect and returns a status as it is, not as an error. `https_only` is off for tests against a local server.
// ponytail: ring, which the app has already, over aws-lc (a C build on every OS); ring has no post-quantum key exchange, which a
// webhook does without. aws-lc-rs if that changes
pub(super) fn https_agent(https_only: bool, timeout: Duration) -> ureq::Agent {
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let tls = ureq::tls::TlsConfig::builder().unversioned_rustls_crypto_provider(std::sync::Arc::new(provider)).build();
    ureq::Agent::config_builder().https_only(https_only).max_redirects(0).http_status_as_error(false).timeout_global(Some(timeout)).tls_config(tls).build().into()
}

impl Tasks {
    /// `extension.panel`: what one of an extension's panels shows now. In a run, the run is one of the extension's own; the module's
    /// calls are held as a reaction's are.
    pub fn extension_panel(&self, a: &ExtPanelAsk) -> Result<Value, ErrorBody> {
        let bad = |m: &str| err(ErrorCode::InvalidArgs, m);
        let ext = self.store.extensions().map_err(from_store)?.into_iter().find(|e| e.id == a.extension).ok_or_else(|| err(ErrorCode::NotFound, format!("no extension {}", a.extension)))?;
        let panel = ext.panels.iter().find(|p| p.id == a.panel).ok_or_else(|| err(ErrorCode::NotFound, format!("{} has no panel {}", ext.id, a.panel)))?;
        if a.action.as_deref().is_some_and(|x| !crate::host::workflow::plain_id(x)) {
            return Err(bad("an action is letters, digits, - and _"));
        }
        let mut ask = json!({ "panel": panel.id, "own": false, "action": a.action });
        let mut start = None;
        if let Some(id) = &a.run {
            let run = self.wfrun_get(id)?;
            if !panel.places.iter().any(|p| p == "run") || !ext.workflows.contains(&run.workflow_id) {
                return Err(bad("a panel is shown in a run of its extension's own workflows"));
            }
            ask = json!({ "panel": panel.id, "own": true, "action": a.action, "run": run.id, "task": run.task_id, "workflow": run.workflow_id });
            start = self.reactor.runs.lock().unwrap().get(id).and_then(|o| o.start.clone());
        } else if !panel.places.iter().any(|p| p == "tab") {
            return Err(bad("this panel is shown in a run"));
        }
        let env: Env = start.iter().flat_map(|s| &s.env).filter(|(k, _)| ext.permissions.env.contains(k)).map(|(k, v)| (k.clone(), v.clone())).collect();
        let module = self.module_of(&ext.id).map_err(|e| bad(&e))?.ok_or_else(|| bad("the extension has no module"))?;
        let ops = self.ops_for(&ext, &ask, env, start, Instant::now() + Duration::from_secs(PANEL_SECONDS));
        let content = render(&module, &ask, ops).and_then(|v| check_content(&v)).map_err(|e| err(ErrorCode::Internal, format!("the panel {}: {}", panel.id, cut(&e, 300))))?;
        Ok(content)
    }

    /// Counts one more for `key` in the last hour, or refuses when `max` are there.
    fn within_hour(&self, key: &str, max: usize, what: &str) -> Result<(), String> {
        let mut starts = self.reactor.starts.lock().unwrap();
        let mine = starts.entry(key.to_string()).or_default();
        mine.retain(|at| at.elapsed() < Duration::from_secs(3600));
        if mine.len() >= max {
            return Err(format!("an extension makes at most {max} {what} an hour"));
        }
        mine.push(Instant::now());
        Ok(())
    }

    /// `{op: "task", title, prompt}`: a Task in the run's folder, not started.
    fn reaction_task(&self, ext: &Extension, req: &Value, dir: &std::path::Path) -> Result<Value, String> {
        self.within_hour(&format!("{}:task", ext.id), TASKS_PER_HOUR, "Tasks")?;
        let text = |k: &str| req[k].as_str().map(str::to_string).ok_or(format!("{k} is text"));
        let new = NewTask { title: text("title")?, prompt: text("prompt")?, cwd: dir.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None };
        let task = self.create_by(&new, &Decider::by(format!("extension:{}", ext.id))).map_err(|e| e.message)?;
        let _ = self.log.append(None, "ext.task", json!({ "extension": ext.id, "task": task.id }));
        Ok(json!({ "task": task.id }))
    }

    /// `{op: "run", workflow, task}`: one of the extension's own workflows, by name, in the run's folder, at the level approved for it.
    /// `{op: "run", workflow, task}`: one of the extension's own workflows, by name, in the run's folder, started as the run it reacted
    /// to was (permissions, limits, account, model, runtime, variables): those passed the extension's permissions when that run began.
    fn reaction_run(&self, ext: &Extension, req: &Value, dir: &std::path::Path, start: Option<WfRunStart>) -> Result<Value, String> {
        let start = start.ok_or("the run reacted to began before this host did: its settings are not known")?;
        // by its name, as the module knows it: ids are made at install
        let named = req["workflow"].as_str().unwrap_or_default();
        let workflow = ext
            .workflows
            .iter()
            .find(|id| *id == named || self.store.wf_workflows().ok().into_iter().flatten().any(|w| &w.id == *id && w.name == named))
            .ok_or("workflow is the name of one of the extension's own")?
            .clone();
        // V1-7: no hour's slot is used and no key asked while stopped (`ops_for` asks first; this holds the other way in)
        self.refuse_stopped(&format!("extension:{}", ext.id), "run").map_err(|e| e.message)?;
        // the record's key before the hour's slot is counted and before `started_by` is held (docs/v1-2-audit-spec.md 9.9): a locked Keychain
        // neither uses up an extension's runs of the hour nor holds the reactor for the key store's wait
        let signer = self.audit_signer(crate::host::audit::Class::Refused).map_err(|e| e.message)?;
        self.within_hour(&ext.id, RUNS_PER_HOUR, "runs")?;
        let a = WfRunStart { workflow, task: req["task"].as_str().unwrap_or_default().into(), cwd: dir.to_string_lossy().into_owned(), ..start };
        // held while it starts: its first event is queued before `wfrun_start` returns, and a panel's button runs this off the thread
        // that hears events, which waits here for the mark (nothing `wfrun_start` does takes this lock)
        let mut by = self.reactor.started_by.lock().unwrap();
        // the user approved `actions: run` at install; who started this run is the extension, not the Desktop (IKE-194)
        let run = self.wfrun_start_with(&a, &Decider::by(format!("extension:{}", ext.id)), Some(signer)).map_err(|e| e.body.message)?;
        by.insert(run.id.clone(), ext.id.clone());
        drop(by);
        let _ = self.log.append(None, "ext.run", json!({ "extension": ext.id, "run": run.id }));
        Ok(json!({ "run": run.id }))
    }
}

/// `{op: "read", path}` or `{op: "write", path, text}`: a file in the run's folder, by a relative path that stays inside it once links are
/// followed. Writing needs the level edit or run.
fn file(op: &str, req: &Value, dir: &std::path::Path, writes: bool) -> Result<Value, String> {
    use std::path::{Component, Path};
    let rel = req["path"].as_str().filter(|p| !p.is_empty() && p.len() <= 1000).ok_or("path is a path in the run's folder")?;
    if !Path::new(rel).components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("path is relative, with no .. in it".into());
    }
    // git's own files: a written config or hook runs commands on the next git command, which is more than the level edit
    let gitty = |c: &str| {
        let c = c.trim_end_matches(['.', ' ']).to_ascii_lowercase();
        c == ".git" || c.starts_with("git~")
    };
    if rel.contains(':') || Path::new(rel).components().any(|c| gitty(&c.as_os_str().to_string_lossy())) {
        return Err("files in .git are not an extension's".into());
    }
    let root = dir.canonicalize().map_err(|e| format!("the run's folder: {e}"))?;
    let full = root.join(rel);
    // the folder it is in, once links are followed, is inside; and the file itself is no link
    let parent = full.parent().ok_or("path names a file")?.canonicalize().map_err(|e| format!("{rel}: {e}"))?;
    if !parent.starts_with(&root) || full.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("{rel} leads outside the run's folder"));
    }
    if op == "read" {
        if std::fs::metadata(&full).map_err(|e| format!("{rel}: {e}"))?.len() > FILE_MAX {
            return Err(format!("{rel} is bigger than 256 KiB"));
        }
        return Ok(json!({ "text": std::fs::read_to_string(&full).map_err(|e| format!("{rel}: {e}"))? }));
    }
    if !writes {
        return Err("the extension may only read files".into());
    }
    let text = req["text"].as_str().ok_or("text is the file's new text")?;
    if text.len() as u64 > FILE_MAX {
        return Err("a file written is at most 256 KiB".into());
    }
    std::fs::write(&full, text).map_err(|e| format!("{rel}: {e}"))?;
    Ok(json!({ "ok": true }))
}

/// Fills in the `${VAR}`s of a header value from `env`; one it has no value for is refused.
fn fill(v: &str, env: &Env) -> Result<String, String> {
    let (mut out, mut rest) = (String::new(), v);
    while let Some(i) = rest.find("${") {
        let end = rest[i..].find('}').ok_or("a ${ with no }")? + i;
        let name = &rest[i + 2..end];
        out.push_str(&rest[..i]);
        out.push_str(env.get(name).ok_or_else(|| format!("no value for {}: a variable the extension asked for, of its own run", cut(name, 40)))?);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// An address on the internet: not this machine, a private network, link-local, multicast or unspecified.
fn public(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(a) => !(a.is_loopback() || a.is_private() || a.is_link_local() || a.is_unspecified() || a.is_multicast() || a.is_broadcast() || a.octets()[0] == 100 && a.octets()[1] & 0xc0 == 64),
        std::net::IpAddr::V6(a) => {
            if let Some(v4) = a.to_ipv4_mapped() {
                return public(v4.into());
            }
            let s = a.segments()[0];
            !(a.is_loopback() || a.is_unspecified() || a.is_multicast() || s & 0xfe00 == 0xfc00 || s & 0xffc0 == 0xfe80)
        }
    }
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// IKE-306: the record's key and the extension's run.
#[cfg(test)]
mod audit_key_tests {
    use super::*;
    use crate::host::audit::{KeyMode, KeySource, MemKeys, NewRow, Refusal, Signer};
    use crate::host::eventlog::EventLog;
    use crate::host::store::Store;
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::sync::Arc;

    /// With the key store locked an extension's run is refused with the fixed words, before the hour's slot is counted (a locked Keychain does
    /// not use up the extension's runs) and with `started_by` free: the key was asked outside that lock and the signer goes into the start.
    #[test]
    fn a_locked_key_store_refuses_an_extension_run_before_its_hour_is_counted() {
        let d = std::env::temp_dir().join(format!("iketerm-react-locked-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let mem = MemKeys::new();
        t.audit_source_for_tests(KeySource::Mem(mem.clone()));
        t.store.audit_write(&NewRow::of_audit("key.created", Some("keychain"), None), &Signer::test()).unwrap();
        mem.answer(KeyMode::Locked);
        let ext: Extension = serde_json::from_value(json!({
            "id": "ext-1", "name": "E", "version": "1", "description": "", "source": "", "workflows": ["wf-x"], "roles": [],
            "permissions": { "level": "run", "actions": ["run"] }, "installedAt": "x"
        }))
        .unwrap();
        let ask = || t.reaction_run(&ext, &json!({ "workflow": "wf-x", "task": "t" }), &d, Some(WfRunStart::default()));
        for _ in 0..3 {
            assert_eq!(ask().unwrap_err(), Refusal::Locked.text(), "the fixed words, never the key store's");
        }
        assert!(t.reactor.starts.lock().unwrap().get("ext-1").is_none_or(|v| v.is_empty()), "no slot of the hour was used");
        assert!(t.reactor.started_by.try_lock().is_ok(), "and the reactor is free");
        assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod file_tests {
    use super::*;

    #[test]
    fn a_file_is_read_and_written_inside_the_runs_folder_and_written_only_at_edit() {
        let d = std::env::temp_dir().join(format!("iketerm-react-files-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("run/sub")).unwrap();
        std::fs::write(d.join("secret.txt"), "no").unwrap();
        let dir = d.join("run");
        let go = |req: Value, writes: bool| file(req["op"].as_str().unwrap(), &req, &dir, writes);
        assert_eq!(go(json!({ "op": "write", "path": "sub/a.txt", "text": "hi" }), true).unwrap(), json!({ "ok": true }));
        assert_eq!(go(json!({ "op": "read", "path": "sub/a.txt" }), false).unwrap(), json!({ "text": "hi" }));
        assert!(go(json!({ "op": "write", "path": "b.txt", "text": "x" }), false).unwrap_err().contains("only read"));
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        assert!(go(json!({ "op": "write", "path": ".git/config", "text": "x" }), true).unwrap_err().contains(".git"));
        for git in ["sub/.GIT/config", ".git./config", "GIT~1/config", "a.txt:stream"] {
            assert!(go(json!({ "op": "read", "path": git }), true).unwrap_err().contains(".git"), "{git}");
        }
        for bad in ["../secret.txt", "/etc/hosts", "sub/../../secret.txt", ""] {
            assert!(go(json!({ "op": "read", "path": bad }), true).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.join("secret.txt"), dir.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(&d, dir.join("up")).unwrap();
            assert!(go(json!({ "op": "read", "path": "link.txt" }), true).unwrap_err().contains("outside"));
            assert!(go(json!({ "op": "write", "path": "link.txt", "text": "x" }), true).unwrap_err().contains("outside"));
            assert!(go(json!({ "op": "read", "path": "up/secret.txt" }), true).unwrap_err().contains("outside"));
            assert_eq!(std::fs::read_to_string(d.join("secret.txt")).unwrap(), "no");
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod http_tests {
    use super::*;

    #[test]
    fn a_request_goes_only_over_https_to_a_domain_asked_for_on_the_internet_with_the_variables_of_its_run() {
        let net = ["example.com".to_string(), "localhost".to_string()];
        let env: Env = [("TOKEN".to_string(), "t0k".to_string())].into();
        let ask = |url: &str| http(&json!({ "op": "http", "url": url }), &net, &env, Duration::from_secs(5)).unwrap_err();
        assert!(ask("http://example.com/").contains("https://"));
        assert!(ask("https://other.org/").contains("did not ask for other.org"));
        assert!(ask("https://u:p@example.com/").contains("no user"));
        assert!(ask("https://example.com@other.org/").contains("no user"));
        assert!(ask("https://localhost:8443/").contains("private network"), "a domain asked for that is this machine");
        assert!(http(&json!({ "url": "https://example.com/", "method": "TRACE" }), &net, &env, Duration::from_secs(5)).unwrap_err().contains("method"), "checked before any lookup");
        assert!(http(&json!({ "url": "https://example.com/", "headers": { "A": "${OTHER}" } }), &net, &env, Duration::from_secs(5)).unwrap_err().contains("no value"));
        assert_eq!(fill("Bearer ${TOKEN}", &env).unwrap(), "Bearer t0k");
        assert!(fill("Bearer ${OTHER}", &env).unwrap_err().contains("no value for OTHER"));
        assert!(fill("${TOKEN", &env).is_err());
        for (ip, ok) in [("10.1.2.3", false), ("192.168.0.1", false), ("169.254.169.254", false), ("100.64.0.1", false), ("::1", false), ("fd00::1", false), ("::ffff:127.0.0.1", false), ("93.184.215.14", true), ("2606:2800::1", true)] {
            assert_eq!(public(ip.parse().unwrap()), ok, "{ip}");
        }
    }

    /// Over the internet, so run by hand: `cargo test --lib real_https -- --ignored`. A TLS handshake with the ring provider, a status and a
    /// body, and no panic on the way.
    #[test]
    #[ignore]
    fn real_https_request_is_answered() {
        let got = http(&json!({ "url": "https://example.com/" }), &["example.com".to_string()], &Env::new(), Duration::from_secs(10)).unwrap();
        assert_eq!(got["status"], 200);
        assert!(got["body"].as_str().unwrap().contains("Example Domain"));
    }
}

#[cfg(test)]
pub(super) mod wat_tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// A module that sends each of `reqs` to the host, in turn, once per event.
    pub fn module(reqs: &[&str]) -> Vec<u8> {
        let (mut data, mut calls, mut at) = (String::new(), String::new(), 16);
        for r in reqs {
            data.push_str(&format!("(data (i32.const {at}) \"{}\")\n", r.replace('\\', "\\\\").replace('"', "\\\"")));
            calls.push_str(&format!("(drop (call $call (i32.const {at}) (i32.const {})))\n", r.len()));
            at += r.len() + 16;
        }
        wat::parse_str(format!(
            r#"(module
              (import "iketerm" "call" (func $call (param i32 i32) (result i64)))
              (memory (export "memory") 1)
              (global $top (mut i32) (i32.const 8192))
              {data}
              (func (export "alloc") (param $n i32) (result i32) (local $p i32)
                global.get $top local.set $p
                global.get $top local.get $n i32.add global.set $top
                local.get $p)
              (func (export "react") (param i32 i32) {calls}))"#
        ))
        .unwrap()
    }

    /// A module that reacts to nothing and draws `content` (JSON), after sending each of `reqs` to the host.
    pub fn panel_module(content: &str, reqs: &[&str]) -> Vec<u8> {
        let esc = |t: &str| t.replace('\\', "\\\\").replace('"', "\\\"");
        let (mut data, mut calls, mut at) = (format!("(data (i32.const 16) \"{}\")\n", esc(content)), String::new(), 16 + content.len() + 16);
        for r in reqs {
            data.push_str(&format!("(data (i32.const {at}) \"{}\")\n", esc(r)));
            calls.push_str(&format!("(drop (call $call (i32.const {at}) (i32.const {})))\n", r.len()));
            at += r.len() + 16;
        }
        wat::parse_str(format!(
            r#"(module
              (import "iketerm" "call" (func $call (param i32 i32) (result i64)))
              (memory (export "memory") 2)
              (global $top (mut i32) (i32.const 65536))
              {data}
              (func (export "alloc") (param $n i32) (result i32) (local $p i32)
                global.get $top local.set $p
                global.get $top local.get $n i32.add global.set $top
                local.get $p)
              (func (export "react") (param i32 i32))
              (func (export "render") (param i32 i32) (result i64) {calls}
                (i64.or (i64.shl (i64.const 16) (i64.const 32)) (i64.const {}))))"#,
            content.len()
        ))
        .unwrap()
    }

    #[test]
    fn a_panel_holds_only_the_kinds_the_desktop_draws_as_text() {
        let ok = json!([{ "type": "text", "text": "Ready", "tone": "muted" }, { "type": "table", "columns": ["a", "b"], "rows": [["1", "2"]] }, { "type": "button", "label": "Go", "action": "go" }]);
        assert_eq!(check_content(&ok).unwrap()["type"], "stack", "a list is a stack");
        for bad in [
            json!({ "type": "html", "html": "<b>x</b>" }),
            json!({ "type": "text", "text": 1 }),
            json!({ "type": "text", "text": "x", "tone": "red" }),
            json!({ "type": "button", "label": "x", "action": "a b" }),
            json!({ "type": "table", "columns": ["a"], "rows": [["1", "2"]] }),
            json!({ "type": "stack" }),
        ] {
            assert!(check_content(&bad).is_err(), "{bad}");
        }
        let mut deep = json!({ "type": "text", "text": "x" });
        for _ in 0..8 {
            deep = json!({ "type": "stack", "children": [deep] });
        }
        assert!(check_content(&deep).unwrap_err().contains("6 deep"));
        let many = json!({ "type": "stack", "children": vec![json!({ "type": "text", "text": "x" }); 600] });
        assert!(check_content(&many).is_err());
        let m = check_module(&panel_module(r#"{"type":"text","text":"hi"}"#, &[])).unwrap();
        assert_eq!(render(&m, &json!({}), heard().1).unwrap(), json!({ "type": "text", "text": "hi" }));
        let not_json = check_module(&panel_module("nope", &[])).unwrap();
        assert!(render(&not_json, &json!({}), heard().1).unwrap_err().contains("not JSON"));
        assert!(render(&check_module(&module(&[])).unwrap(), &json!({}), heard().1).unwrap_err().contains("no render"));
        let gives = |packed: &str| {
            let w = format!(r#"(module (import "iketerm" "call" (func (param i32 i32) (result i64))) (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 0) (func (export "react") (param i32 i32)) (func (export "render") (param i32 i32) (result i64) i64.const {packed}))"#);
            render(&check_module(&wat::parse_str(w).unwrap()).unwrap(), &json!({}), heard().1)
        };
        assert!(gives("-1").is_err(), "a negative answer");
        assert!(gives(&format!("{}", 70_000i64)).unwrap_err().contains("64 KiB"), "too long");
        assert!(gives(&format!("{}", (65_000i64 << 32) | 1000)).unwrap_err().contains("outside"), "past the memory");
    }

    fn heard() -> (Arc<Mutex<Vec<Value>>>, Ops) {
        let seen = Arc::new(Mutex::new(vec![]));
        let s = seen.clone();
        (seen, Box::new(move |r| {
            s.lock().unwrap().push(r.clone());
            json!({ "ok": true })
        }))
    }

    #[test]
    fn a_module_is_checked_at_install_and_reacts_with_only_the_calls_it_is_allowed() {
        let m = check_module(&module(&[r#"{"op":"log","text":"hi"}"#])).unwrap();
        let (seen, ops) = heard();
        react(&m, &json!({ "kind": "wfrun.done" }), ops).unwrap();
        assert_eq!(seen.lock().unwrap().as_slice(), &[json!({ "op": "log", "text": "hi" })]);

        let wasi = wat::parse_str(r#"(module (import "wasi_snapshot_preview1" "fd_write" (func (param i32 i32 i32 i32) (result i32))) (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 0) (func (export "react") (param i32 i32)))"#).unwrap();
        assert!(check_module(&wasi).unwrap_err().contains("iketerm.call only"));
        let no_react = wat::parse_str(r#"(module (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 0))"#).unwrap();
        assert!(check_module(&no_react).unwrap_err().contains("no react"));
        assert!(check_module(b"not wasm").is_err());
        assert!(check_module(&vec![0; MODULE_MAX + 1]).unwrap_err().contains("512 KiB"));
    }

    #[test]
    fn a_module_that_loops_reads_outside_its_memory_or_calls_too_often_is_stopped_and_the_host_goes_on() {
        let base = r#"(import "iketerm" "call" (func $call (param i32 i32) (result i64))) (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 64)"#;
        let run = |body: &str| {
            let m = check_module(&wat::parse_str(format!("(module {base} (func (export \"react\") (param i32 i32) {body}))")).unwrap()).unwrap();
            react(&m, &json!({}), heard().1)
        };
        assert!(run("(loop $l (br $l))").unwrap_err().contains("fuel"), "a loop runs out of fuel");
        assert!(run("(drop (call $call (i32.const 65000) (i32.const 4096)))").unwrap_err().contains("outside"), "a request past the memory");
        assert!(run("(drop (call $call (i32.const -1) (i32.const 4)))").is_err(), "a negative pointer");
        assert!(run("(loop $l (drop (call $call (i32.const 0) (i32.const 2))) (br $l))").unwrap_err().contains("at most 32"));
        let table = format!("(module {base} (table 1 funcref) (func (export \"react\") (param i32 i32) (if (i32.eq (table.grow (ref.null func) (i32.const 100000)) (i32.const -1)) (then unreachable))))");
        let m = check_module(&wat::parse_str(table).unwrap()).unwrap();
        assert!(react(&m, &json!({}), heard().1).is_err(), "a table grows to 10 000 elements at most");
        let two = r#"(module (import "iketerm" "call" (func (param i32 i32) (result i64))) (memory (export "memory") 1) (memory 1) (func (export "alloc") (param i32) (result i32) i32.const 64) (func (export "react") (param i32 i32)))"#;
        if let Ok(b) = wat::parse_str(two) && let Ok(m) = check_module(&b) {
            assert!(react(&m, &json!({}), heard().1).is_err(), "one memory");
        }
        let grows = "(drop (memory.grow (i32.const 1000)))";
        assert!(run(&format!("{grows} (if (i32.eq (memory.size) (i32.const 1)) (then unreachable))")).is_err(), "32 MiB at most: the grow fails");
    }
}

/// V1-7 (AC40, the four ops): while the host is stopped a reaction's ops that act answer the module with the stop's words and make nothing.
#[cfg(test)]
mod stopped_tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::{Decider, Store};
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::sync::Arc;

    fn ext() -> Extension {
        serde_json::from_value(json!({
            "id": "ext-1", "name": "E", "version": "1", "description": "", "source": "", "workflows": ["wf-x"], "roles": [],
            "permissions": { "level": "run", "actions": ["task", "run"], "network": ["example.com"] }, "installedAt": "x"
        }))
        .unwrap()
    }

    /// A host with a root Task in a folder that holds `note.txt`, an `ops_for` of the extension for an event of its own run, and a count of what
    /// an op could make: Tasks, runs, files.
    struct Rig {
        t: Arc<Tasks>,
        log: Arc<EventLog>,
        d: std::path::PathBuf,
        ops: Ops,
    }

    fn rig(name: &str) -> Rig {
        let d = std::env::temp_dir().join(format!("iketerm-react-stopped-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("note.txt"), "hello").unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let root = t.store.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let event = json!({ "kind": "wfrun.started", "run": "wr-1", "task": root.id, "own": true });
        let ops = t.ops_for(&ext(), &event, Env::new(), Some(WfRunStart::default()), Instant::now() + Duration::from_secs(5));
        Rig { t, log, d, ops }
    }

    impl Rig {
        /// While stopped `req` answers the stop's words, makes no Task, no run and no file, uses no hour's slot, and logs one refusal that names
        /// the extension and the op and holds no text of the request.
        fn refused_while_stopped(mut self, req: Value, op: &str, secret: &str) {
            self.t.store.set_stopped_for_tests(true);
            assert_eq!((self.ops)(&req), json!({ "error": super::super::stopped_text() }));
            let made = (self.t.store.task_list(None, 50, None).unwrap().len(), self.t.wfrun_list(&WfRunList::default()).unwrap().len(), self.d.join("made.txt").exists());
            assert_eq!(made, (1, 0, false), "nothing was made, started or written");
            assert!(self.t.reactor.starts.lock().unwrap().is_empty(), "no hour's slot was used");
            let refused: Vec<Value> = self.log.tail(0, 100).into_iter().filter(|e| e["type"] == "unattended.refused").map(|e| e["data"].clone()).collect();
            assert_eq!(refused, [json!({ "by": "extension:ext-1", "what": op, "reason": "stopped" })]);
            assert!(!serde_json::to_string(&self.log.tail(0, 100)).unwrap().contains(secret), "no text of the request in the log");
            let _ = std::fs::remove_dir_all(&self.d);
        }
    }

    #[test]
    fn while_stopped_a_reaction_makes_no_task() {
        rig("task").refused_while_stopped(json!({ "op": "task", "title": "Follow up", "prompt": "Look." }), "task", "Follow up");
    }

    #[test]
    fn while_stopped_a_reaction_starts_no_run() {
        rig("run").refused_while_stopped(json!({ "op": "run", "workflow": "wf-x", "task": "again" }), "run", "again");
    }

    #[test]
    fn while_stopped_a_reaction_writes_no_file() {
        rig("write").refused_while_stopped(json!({ "op": "write", "path": "made.txt", "text": "yes" }), "write", "made.txt");
    }

    #[test]
    fn while_stopped_a_reaction_sends_no_request() {
        rig("http").refused_while_stopped(json!({ "op": "http", "method": "GET", "url": "https://example.com/secret-path" }), "http", "secret-path");
    }

    /// C-m5: one reaction that asks for several acting ops logs ONE refusal, and each op still answers the stop's words.
    #[test]
    fn while_stopped_a_reaction_that_asks_for_several_acting_ops_logs_one_refusal() {
        let mut r = rig("once");
        r.t.store.set_stopped_for_tests(true);
        let want = json!({ "error": super::super::stopped_text() });
        for req in [json!({ "op": "task", "title": "a", "prompt": "b" }), json!({ "op": "write", "path": "made.txt", "text": "y" }), json!({ "op": "run", "workflow": "wf-x", "task": "t" }), json!({ "op": "http", "method": "GET", "url": "https://example.com/" })] {
            assert_eq!((r.ops)(&req), want, "{req}");
        }
        let refused = r.log.tail(0, 100).into_iter().filter(|e| e["type"] == "unattended.refused").count();
        assert_eq!(refused, 1, "one line for the reaction, not one for each op");
        assert!(!r.d.join("made.txt").exists());
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn while_stopped_a_reaction_can_still_read_and_log_and_after_the_lift_its_ops_work_again() {
        let mut r = rig("readlog");
        r.t.store.set_stopped_for_tests(true);
        assert_eq!((r.ops)(&json!({ "op": "read", "path": "note.txt" }))["text"], "hello");
        assert_eq!((r.ops)(&json!({ "op": "log", "text": "hi" })), json!({ "ok": true }));
        assert!(r.log.tail(0, 100).iter().all(|e| e["type"] != "unattended.refused"), "no refusal for them");
        r.t.store.set_stopped_for_tests(false);
        assert!(((r.ops)(&json!({ "op": "task", "title": "Follow up", "prompt": "Look." })))["task"].is_string());
        assert_eq!((r.ops)(&json!({ "op": "write", "path": "made.txt", "text": "yes" })), json!({ "ok": true }));
        assert!(r.d.join("made.txt").exists());
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_stopped_host_refuses_an_extension_run_before_the_hours_slot_and_the_key() {
        let d = std::env::temp_dir().join(format!("iketerm-react-stopped-hours-slot-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        t.store.set_stopped_for_tests(true);
        let why = t.reaction_run(&ext(), &json!({ "workflow": "wf-x", "task": "t" }), &d, Some(WfRunStart::default())).unwrap_err();
        assert_eq!(why, super::super::stopped_text());
        assert!(t.reactor.starts.lock().unwrap().get("ext-1").is_none_or(|v| v.is_empty()), "no slot of the hour was used");
        assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
