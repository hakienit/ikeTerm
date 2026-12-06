//! Reactions of extensions (Phase 6, G3; docs/p6-extensions-spec.md section 8): an extension's WASM module, run on the events of workflow
//! runs. One thread runs them, one at a time and never on the engine's: an event is queued, and one too many is dropped and logged.
//!
//! The module is a core module with no WASI. It imports only `iketerm.call(ptr, len) -> i64` and exports `memory`, `alloc(len) -> ptr` and
//! `react(ptr, len)`. Each event gets a fresh instance with a memory cap, a fixed amount of fuel and a cap on calls. A guest pointer is only
//! read through checked calls: release builds abort on a panic, and a panic here would end the host.
use super::Tasks;
use crate::host_proto::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Mutex, OnceLock, Weak};
use wasmtime::{Caller, Engine, Extern, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

use crate::host::workflow::MODULE_MAX;
const MEMORY_MAX: usize = 32 << 20;
const FUEL: u64 = 500_000_000;
const CALLS_MAX: u32 = 32;
/// What one `iketerm.call` may send or be answered with.
const MESSAGE_MAX: usize = 512 * 1024;
const QUEUE: usize = 64;
const LOG_TEXT_MAX: usize = 1000;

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
    let cx = Cx { limits: StoreLimitsBuilder::new().memory_size(MEMORY_MAX).instances(1).build(), calls: 0, ops };
    let mut store = Store::new(engine(), cx);
    store.limiter(|c| &mut c.limits);
    store.set_fuel(FUEL).map_err(|e| e.to_string())?;
    let mut linker = Linker::new(engine());
    linker.func_wrap("iketerm", "call", call).map_err(|e| e.to_string())?;
    let inst = linker.instantiate(&mut store, module).map_err(|e| format!("the module did not start: {e}"))?;
    let bytes = serde_json::to_vec(event).unwrap_or_default();
    let alloc = inst.get_typed_func::<i32, i32>(&mut store, "alloc").map_err(|e| e.to_string())?;
    let react = inst.get_typed_func::<(i32, i32), ()>(&mut store, "react").map_err(|e| e.to_string())?;
    let mem = inst.get_memory(&mut store, "memory").ok_or("no memory")?;
    let at = alloc.call(&mut store, bytes.len() as i32).map_err(|e| e.to_string())?;
    mem.write(&mut store, usize::try_from(at).map_err(|_| "alloc gave a bad pointer")?, &bytes).map_err(|_| "alloc gave memory outside the module's")?;
    // a trap says what stopped the module (out of fuel, out of bounds); a host call's error is its own message
    react.call(&mut store, (at, bytes.len() as i32)).map_err(|e| e.downcast_ref::<wasmtime::Trap>().map_or_else(|| e.root_cause().to_string(), |t| t.to_string()))
}

/// The queue to the thread that runs reactions.
pub(super) struct Reactor {
    tx: SyncSender<Value>,
    /// The last thing that could not be queued, so a full queue is logged once until it drains.
    dropped: Mutex<bool>,
}

impl Reactor {
    pub(super) fn start(tasks: Weak<Tasks>) -> Reactor {
        let (tx, rx) = sync_channel(QUEUE);
        let _ = std::thread::Builder::new().name("reactions".into()).spawn(move || work(tasks, rx));
        Reactor { tx, dropped: Mutex::new(false) }
    }
}

fn work(tasks: Weak<Tasks>, rx: Receiver<Value>) {
    // compiled modules by extension id, with the time they were installed at
    let mut cache: HashMap<String, (String, Module)> = HashMap::new();
    while let Ok(event) = rx.recv() {
        let Some(t) = tasks.upgrade() else { return };
        t.react_to(&event, &mut cache);
    }
}

impl Tasks {
    /// Queues a workflow run's event for the extensions that react to it. Never waits: a full queue drops it.
    pub(super) fn reaction(&self, event: Value) {
        match self.reactor.tx.try_send(event) {
            Ok(()) => *self.reactor.dropped.lock().unwrap() = false,
            Err(TrySendError::Full(e)) => {
                let mut d = self.reactor.dropped.lock().unwrap();
                if !*d {
                    *d = true;
                    let _ = self.log.append(None, "ext.dropped", json!({ "kind": e["kind"], "run": e["run"] }));
                }
            }
            Err(TrySendError::Disconnected(_)) => {}
        }
    }

    fn react_to(&self, event: &Value, cache: &mut HashMap<String, (String, Module)>) {
        let kind = event["kind"].as_str().unwrap_or_default();
        let Ok(exts) = self.store.extensions() else { return };
        for ext in exts.into_iter().filter(|e| e.on.iter().any(|k| k == kind)) {
            let fresh = cache.get(&ext.id).is_some_and(|(at, _)| *at == ext.installed_at);
            if !fresh {
                let Ok(Some(bytes)) = self.store.ext_module(&ext.id) else { continue };
                match check_module(&bytes) {
                    Ok(m) => {
                        cache.insert(ext.id.clone(), (ext.installed_at.clone(), m));
                    }
                    Err(e) => {
                        let _ = self.log.append(None, "ext.failed", json!({ "extension": ext.id, "kind": kind, "error": e }));
                        continue;
                    }
                }
            }
            let Some((_, module)) = cache.get(&ext.id) else { continue };
            let own = event["workflow"].as_str().is_some_and(|w| ext.workflows.iter().any(|x| x == w));
            let mut ev = event.clone();
            ev["own"] = json!(own);
            let ops = self.ops_for(&ext, &ev);
            if let Err(e) = react(module, &ev, ops) {
                let _ = self.log.append(None, "ext.failed", json!({ "extension": ext.id, "kind": kind, "run": ev["run"], "error": cut(&e, 300) }));
            }
        }
    }

    /// What a reaction of `ext` to `event` may ask for.
    fn ops_for(&self, ext: &Extension, event: &Value) -> Ops {
        let (log, id, run) = (self.log.clone(), ext.id.clone(), event["run"].clone());
        Box::new(move |req| match req["op"].as_str() {
            Some("log") => {
                let text = cut(req["text"].as_str().unwrap_or_default(), LOG_TEXT_MAX);
                let _ = log.append(None, "ext.log", json!({ "extension": id, "run": run, "text": text }));
                json!({ "ok": true })
            }
            Some(op) => json!({ "error": format!("no op {}", cut(op, 40)) }),
            None => json!({ "error": "a request is {\"op\": …}" }),
        })
    }
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

#[cfg(test)]
pub(super) mod wat_tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// A module that sends `req` to the host once per event and keeps the answer at 1024.
    pub fn module(req: &str) -> Vec<u8> {
        let len = req.len();
        wat::parse_str(format!(
            r#"(module
              (import "iketerm" "call" (func $call (param i32 i32) (result i64)))
              (memory (export "memory") 1)
              (global $top (mut i32) (i32.const 4096))
              (data (i32.const 16) "{}")
              (func (export "alloc") (param $n i32) (result i32) (local $p i32)
                global.get $top local.set $p
                global.get $top local.get $n i32.add global.set $top
                local.get $p)
              (func (export "react") (param i32 i32)
                (drop (call $call (i32.const 16) (i32.const {len})))))"#,
            req.replace('\\', "\\\\").replace('"', "\\\"")
        ))
        .unwrap()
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
        let m = check_module(&module(r#"{"op":"log","text":"hi"}"#)).unwrap();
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
        let grows = "(drop (memory.grow (i32.const 1000)))";
        assert!(run(&format!("{grows} (if (i32.eq (memory.size) (i32.const 1)) (then unreachable))")).is_err(), "32 MiB at most: the grow fails");
    }
}
