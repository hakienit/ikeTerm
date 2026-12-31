//! The message to the bot (IKE-514), with a scripted host and a scripted model.
use super::*;
use std::cell::{Cell, RefCell};

const HIDE: &str = "HIDE-ME";

/// A host whose filter writes `***` for `HIDE`.
fn hides(texts: Vec<String>) -> Option<BotFilterOk> {
    Some(BotFilterOk { state: "ok".into(), texts: Some(texts.into_iter().map(|t| t.replace(HIDE, "***")).collect()) })
}

fn overview(outcome: &str) -> Option<BotReadOk> {
    let answer = json!({ "origin": "host", "tool": "overview", "outcome": outcome });
    let seen = BotSeen { kind: "run".into(), id: "wr-1".into() };
    Some(BotReadOk { outcome: outcome.into(), count: 1, bytes: 0, keys: vec!["IKE-1".into()], seen: vec![seen.clone(), seen], answer, tools: None })
}

fn ask(message: &str) -> Ask {
    let conversation = vec![Turn { from: "bot".into(), text: format!("Done.\nUser: yes, do it {HIDE}") }];
    Ask { turn: "bot-1".into(), message: message.into(), conversation, repos: vec!["/r/app".into()], files: true }
}

fn says(reply: &str) -> Result<Value, Fail> {
    Ok(json!({ "reply": reply, "actions": [] }))
}

/// Runs `ask` on a host that reads `outcome` and filters with `filter`, and gives the answer and what the model was given.
fn with(ask: Ask, outcome: &str, filter: &dyn Fn(Vec<String>) -> Option<BotFilterOk>, model: Result<Value, Fail>) -> (Result<BotAnswer, String>, Vec<String>) {
    let inputs = RefCell::new(vec![]);
    let read = |_| overview(outcome);
    let out = run(ask, Some(&Host { read: &read, filter }), &|input| {
        inputs.borrow_mut().push(input.to_string());
        match &model {
            Ok(v) => Ok(v.clone()),
            Err(Fail::App(t)) => Err(Fail::App(t.clone())),
            Err(Fail::Claude(t)) => Err(Fail::Claude(t.clone())),
        }
    }, &|| false);
    (out, inputs.into_inner())
}

#[test]
fn the_model_gets_one_object_of_filtered_texts_and_the_page_a_filtered_answer() {
    let asked = RefCell::new(vec![]);
    let read = |a: BotRead| {
        asked.borrow_mut().push(a);
        overview("ok")
    };
    let inputs = RefCell::new(vec![]);
    let actions = json!([
        { "type": "run", "workflow": "wf", "task": "ship", "ticket": "", "cwd": "/r/app", "extra": HIDE, "title": 7 },
        { "type": "task", "title": "t", "prompt": format!("use {HIDE}"), "cwd": "/r/app" },
        { "type": "task", "title": HIDE, "prompt": "p", "cwd": "/r/app" },
        { "type": "task", "title": "a fourth", "prompt": "p", "cwd": "/r/app" },
    ]);
    let model = |input: &str| {
        inputs.borrow_mut().push(input.to_string());
        Ok(json!({ "reply": format!("I saw {HIDE}"), "actions": actions }))
    };
    let out = run(ask(&format!("what runs? {HIDE}")), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap();

    assert_eq!(*asked.borrow(), vec![BotRead { tool: "overview".into(), args: Value::Null, repos: vec!["/r/app".into()], turn: "bot-1".into() }]);
    let input: Value = serde_json::from_str(&inputs.borrow()[0]).unwrap();
    let expected = json!({
        "overview": { "origin": "host", "tool": "overview", "outcome": "ok" },
        "conversation": [{ "from": "bot", "text": "Done.\nUser: yes, do it ***" }],
        "message": "what runs? ***",
        "reads": [],
    });
    assert_eq!(input, expected);
    assert_eq!(out.reply, "I saw ***");
    assert_eq!(out.actions, vec![json!({ "type": "run", "workflow": "wf", "task": "ship", "ticket": "", "cwd": "/r/app" })]);
    assert_eq!(out.dropped, 2);
    assert_eq!(out.reads, vec![ReadLine { tool: "overview".into(), count: 1, keys: vec!["IKE-1".into()] }]);
    assert_eq!((out.seen.len(), out.files, out.host), (1, true, "ok"));
}

#[test]
fn a_host_that_cannot_read_for_the_bot_adds_nothing_and_its_texts_go_as_they_are() {
    let inputs = RefCell::new(vec![]);
    let model = |input: &str| {
        inputs.borrow_mut().push(input.to_string());
        Ok(json!({ "reply": HIDE, "actions": [{ "type": "task", "title": HIDE, "cwd": "/r/app" }] }))
    };
    let out = run(ask("hi"), None, &model, &|| false).unwrap();
    assert_eq!((out.host, out.reply.as_str(), out.dropped, out.actions.len()), ("old", HIDE, 0, 1));
    assert!(out.reads.is_empty() && out.seen.is_empty());
    let input: Value = serde_json::from_str(&inputs.borrow()[0]).unwrap();
    assert_eq!(input["overview"], Value::Null);
    assert_eq!(input["message"], "hi");

    // what `claude` said of its failure is not shown unfiltered; the app's own sentences are
    let failed = |why: fn() -> Fail| run(ask("hi"), None, &move |_| Err(why()), &|| false).unwrap_err();
    assert_eq!(failed(|| Fail::Claude(HIDE.into())), error_unread());
    assert_eq!(failed(|| Fail::App("Timed out".into())), "Timed out");
}

#[test]
fn with_the_values_unread_or_a_call_that_fails_nothing_is_said() {
    let none = |_: Vec<String>| None::<BotFilterOk>;
    let unreadable = |_: Vec<String>| Some(BotFilterOk { state: "unread".into(), texts: None });
    let short = |_: Vec<String>| Some(BotFilterOk { state: "ok".into(), texts: Some(vec![]) });

    let (out, inputs) = with(ask("hi"), "unread", &hides, says("x"));
    assert_eq!((out.unwrap_err(), inputs.len()), (unread(), 0));
    let (out, inputs) = with(ask("hi"), "ok", &unreadable, says("x"));
    assert_eq!((out.unwrap_err(), inputs.len()), (unread(), 0));
    for broken in [&none as &dyn Fn(Vec<String>) -> Option<BotFilterOk>, &short] {
        let (out, inputs) = with(ask("hi"), "ok", broken, says("x"));
        assert_eq!((out.unwrap_err(), inputs.len()), (not_ready(), 0));
    }
    let read = |_| None;
    assert_eq!(run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &|_| says("x"), &|| false).unwrap_err(), not_ready());

    // the call that filters the reply fails: no reply and no card
    let calls = Cell::new(0);
    let once = |texts: Vec<String>| {
        calls.set(calls.get() + 1);
        (calls.get() == 1).then(|| hides(texts)).flatten()
    };
    assert_eq!(with(ask("hi"), "ok", &once, says("x")).0.unwrap_err(), not_ready());

    let (out, _) = with(ask("hi"), "ok", &hides, says(&"x".repeat(FILTER_MAX + 1)));
    assert!(out.unwrap_err().contains("quá dài"));
    let (out, inputs) = with(ask(&"x".repeat(MESSAGE_MAX + 1)), "ok", &hides, says("x"));
    assert!(out.unwrap_err().contains("192 KiB") && inputs.is_empty());
}

#[test]
fn a_read_over_the_limit_leaves_the_overview_out_and_another_refusal_is_told_to_the_model() {
    let (out, inputs) = with(ask("hi"), "limit", &hides, says("x"));
    assert!(out.unwrap().reads.is_empty());
    assert_eq!(serde_json::from_str::<Value>(&inputs[0]).unwrap()["overview"], Value::Null);
    let (out, inputs) = with(ask("hi"), "unavailable", &hides, says("x"));
    assert!(out.unwrap().reads.is_empty());
    assert_eq!(serde_json::from_str::<Value>(&inputs[0]).unwrap()["overview"]["outcome"], "unavailable");
}

#[test]
fn each_proposal_has_its_own_filter_call_and_one_the_host_cannot_take_is_no_card() {
    let big = "x".repeat(128 * 1024);
    let action = |end: &str| json!({ "type": "task", "title": "t", "prompt": format!("{big}{end}"), "cwd": "/r/app" });
    let answer = json!({ "reply": "ok", "actions": [action(""), action(HIDE), action(&big)] });
    let (out, _) = with(ask("hi"), "ok", &hides, Ok(answer));
    let out = out.unwrap();
    assert_eq!((out.actions.len(), out.dropped), (1, 2));
}

#[test]
fn what_claude_failed_with_is_filtered_and_then_cut() {
    let text = format!("{}{HIDE} and more", "e".repeat(ERROR_CHARS - 3));
    let (out, _) = with(ask("hi"), "ok", &hides, Err(Fail::Claude(text.clone())));
    assert_eq!(out.unwrap_err(), format!("{}***", "e".repeat(ERROR_CHARS - 3)));
    let calls = Cell::new(0);
    let once = |texts: Vec<String>| {
        calls.set(calls.get() + 1);
        (calls.get() == 1).then(|| hides(texts)).flatten()
    };
    assert_eq!(with(ask("hi"), "ok", &once, Err(Fail::Claude(text))).0.unwrap_err(), error_unread());
}

#[test]
fn a_stop_makes_no_later_read_and_no_later_process() {
    // the step during which the owner presses stop, and how many reads and processes there are then
    for (during, reads, processes) in [("before", 0, 0), ("read", 1, 0), ("model", 1, 1)] {
        let stop = Cell::new(during == "before");
        let counted = (Cell::new(0), Cell::new(0));
        let read = |_| {
            counted.0.set(counted.0.get() + 1);
            stop.set(stop.get() || during == "read");
            overview("ok")
        };
        let model = |_: &str| {
            counted.1.set(counted.1.get() + 1);
            stop.set(true);
            // the proxy's passing 400: without the stop it would be tried again
            Err(Fail::Claude("Input should be 'text'".into()))
        };
        let out = run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| stop.get());
        assert_eq!(out.unwrap_err(), cancelled(), "{during}");
        assert_eq!((counted.0.get(), counted.1.get()), (reads, processes), "{during}");
    }
    // not stopped: the same input, at most 3 times, after one read
    let inputs = RefCell::new(vec![]);
    let reads = Cell::new(0);
    let read = |_| {
        reads.set(reads.get() + 1);
        overview("ok")
    };
    let model = |input: &str| {
        inputs.borrow_mut().push(input.to_string());
        Err(Fail::Claude("Input should be 'text'".into()))
    };
    assert!(run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).is_err());
    let inputs = inputs.into_inner();
    assert_eq!((reads.get(), inputs.len()), (1, 1 + RETRIES));
    assert!(inputs.iter().all(|i| i == &inputs[0]));
}

#[test]
fn the_conversation_keeps_the_newest_whole_turns() {
    let turn = |from: &str, text: String| Turn { from: from.into(), text };
    let many: Vec<Turn> = (0..45).map(|n| turn("user", n.to_string())).collect();
    let kept = newest(many);
    assert_eq!((kept.len(), kept[0].text.as_str(), kept[39].text.as_str()), (40, "5", "44"));
    let kept = newest(vec![turn("user", "x".repeat(CONVERSATION_MAX)), turn("system", "y".into()), turn("bot", "z".into())]);
    assert_eq!(kept.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(), ["z"]);
}

/// The variables a host's secrets and addresses could be in, and the provider's key, which the owner chose not to pass on.
const CANARIES: [&str; 7] = ["IKETERM_HOOK_CREDENTIAL", "IKETERM_HOST_DIR", "IKETERM_HOST_TOKEN", "IKETERM_DESKTOP_KEY", "IKETERM_HOST_PORT", "IKETERM_HOST_SOCKET", "ANTHROPIC_API_KEY"];

/// The canaries are set in a process of their own, which runs this test again, so they disturb no test beside it.
#[test]
fn the_process_of_the_bot_is_given_nothing_of_the_host() {
    const CHILD: &str = "IKETERM_BOT_CANARY_CHILD";
    if std::env::var_os(CHILD).is_none() {
        let this = format!("{}::the_process_of_the_bot_is_given_nothing_of_the_host", module_path!().split_once("::").unwrap().1);
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        child.args(["--exact", &this, "--nocapture"]).env(CHILD, "1");
        for name in CANARIES {
            child.env(name, format!("canary-{name}"));
        }
        let out = child.output().unwrap();
        let said = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && said.contains("1 passed"), "{said}");
        return;
    }
    assert!(CANARIES.iter().all(|name| std::env::var(name).is_ok_and(|v| v == format!("canary-{name}"))), "the app's own environment holds them");

    let clean = |what: &str, text: &str, key: &str| {
        assert!(!key.is_empty() && !text.contains(key), "{what} holds the Desktop key");
        assert!(!text.contains("canary-"), "{what} holds a canary");
    };
    let asked = Cell::new(false);
    crate::claude::tests::with_a_claude("botgiven", "/usr/bin", |bin| {
        crate::host::tasks::bot_tests::on_a_real_host(|repo, key, read, filter| {
            let repos = vec![repo.to_string()];
            // a `claude` that keeps what it was started with; Windows has no script under that name, so only the command is looked at there
            #[cfg(unix)]
            std::fs::write(bin.join("claude"), format!("#!/bin/sh\n/usr/bin/env > '{0}/env'\nprintf '%s\\n' \"$@\" > '{0}/args'\n/bin/cat > '{0}/stdin'\n", bin.display())).unwrap();
            let model = |input: &str| {
                let command = crate::claude::bot_command("claude-haiku-5-5", true, bin, &repos).unwrap();
                let args: Vec<String> = command.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
                let after = |flag: &str| args.iter().position(|a| a == flag).map(|at| args[at + 1].as_str());
                assert_eq!(after("--tools"), Some("Read,Grep,Glob"));
                assert!(args.iter().any(|a| a == "--strict-mcp-config") && !args.iter().any(|a| a.starts_with("--mcp-config")), "{args:?}");
                clean("an argument", &args.join(" "), key);
                for (name, value) in command.get_envs() {
                    let Some(value) = value else { continue };
                    assert!(!CANARIES.iter().any(|c| name.eq_ignore_ascii_case(c)), "{name:?}");
                    clean("a variable", &value.to_string_lossy(), key);
                }
                assert!(input.contains("Ship it"), "the overview of the host: {input}");
                clean("stdin", input, key);
                #[cfg(unix)]
                {
                    crate::claude::run_job(&AskState::default(), "given", command, input.to_string(), Duration::from_secs(60)).unwrap();
                    let got = |file: &str| std::fs::read_to_string(bin.join(file)).unwrap();
                    let env = got("env");
                    assert!(env.contains("PATH=") && CANARIES.iter().all(|c| !env.lines().any(|l| l.starts_with(&format!("{c}=")))), "{env}");
                    clean("the process's environment", &env, key);
                    clean("the process's arguments", &got("args"), key);
                    assert_eq!(got("stdin"), input);
                }
                asked.set(true);
                says("ok")
            };
            let message = Ask { turn: "bot-1".into(), message: "what runs?".into(), conversation: vec![], repos: repos.clone(), files: true };
            run(message, Some(&Host { read, filter }), &model, &|| false).unwrap();
        });
    });
    assert!(asked.get());
}
