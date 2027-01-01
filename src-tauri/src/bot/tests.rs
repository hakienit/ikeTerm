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
    Ask { turn: "bot-1".into(), message: message.into(), conversation, repos: vec!["/r/app".into()], files: true, cards: true }
}

fn says(reply: &str) -> Result<Value, Fail> {
    Ok(json!({ "reply": reply, "actions": [] }))
}

/// Runs `ask` on a host that reads `outcome` and filters with `filter`, and gives the answer and what the model was given.
fn with(ask: Ask, outcome: &str, filter: &dyn Fn(Vec<String>) -> Option<BotFilterOk>, model: Result<Value, Fail>) -> (Result<BotAnswer, String>, Vec<String>) {
    let inputs = RefCell::new(vec![]);
    let read = |_| overview(outcome);
    let out = run(ask, Some(&Host { read: &read, filter }), &|input, _| {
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
    let model = |input: &str, _: &[&str]| {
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
    let model = |input: &str, _: &[&str]| {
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
    let failed = |why: fn() -> Fail| run(ask("hi"), None, &move |_, _| Err(why()), &|| false).unwrap_err();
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
    assert_eq!(run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &|_, _| says("x"), &|| false).unwrap_err(), not_ready());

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

/// IKE-521: the kinds that are a card, and the keys of each. Every other word is no card and is counted apart from a filtered text,
/// and so is an `assign` on a host that takes no card or to a kind of record that takes no Việc.
#[test]
fn a_kind_that_is_not_allowed_is_unknown_and_each_kind_has_its_own_keys() {
    let assign = |kind: &str| json!({ "type": "assign", "item": "wi-1", "to": { "kind": kind, "id": "x-1", "name": "n" }, "reason": "why", "cwd": "/r/app", "title": "t", "shown": { "status": "done" }, "key": "K-1", "toName": "n", "waits": true });
    let proposed = |actions: Vec<Value>, cards: bool| {
        let read = |_| overview("ok");
        let answer = json!({ "reply": "ok", "actions": actions });
        let out = run(Ask { cards, ..ask("hi") }, Some(&Host { read: &read, filter: &hides }), &|_, _| Ok(answer.clone()), &|| false).unwrap();
        (out.actions, out.unknown, out.dropped)
    };
    let card = |kind: &str| json!({ "type": "assign", "item": "wi-1", "to": { "kind": kind, "id": "x-1" }, "reason": "why" });
    assert_eq!(proposed(vec![assign("agent"), assign("team"), assign("use")], true), (vec![card("agent"), card("team"), card("use")], 0, 0));
    for word in ["approve", "gate.decide", "item.move", "wfrun.start", "secrets.store", "Assign", ""] {
        assert_eq!(proposed(vec![json!({ "type": word, "item": "wi-1" })], true), (vec![], 1, 0), "{word}");
    }
    assert_eq!(proposed(vec![json!({ "item": "wi-1" }), json!("assign"), json!({ "type": 7 })], true), (vec![], 3, 0));
    for target in ["policy", "sandbox", "secret", "agent_def", "workflow", "rule", "extension", "workflow_use", ""] {
        assert_eq!(proposed(vec![assign(target)], true), (vec![], 1, 0), "{target}");
    }
    assert_eq!(proposed(vec![json!({ "type": "assign", "item": "wi-1" })], true), (vec![], 1, 0), "no target");
    assert_eq!(proposed(vec![assign("team")], false), (vec![], 1, 0), "a host that takes no card");
    let task = json!({ "type": "task", "title": "t", "cwd": "/r/app", "item": "wi-1", "to": { "kind": "team", "id": "x-1" }, "reason": HIDE });
    assert_eq!(proposed(vec![task], true), (vec![json!({ "type": "task", "title": "t", "cwd": "/r/app" })], 0, 0));
}

#[test]
fn an_assign_with_a_text_missing_or_of_another_kind_keeps_its_shape_with_an_empty_text() {
    let whole = json!({ "type": "assign", "item": "wi-1", "to": { "kind": "team", "id": "x-1" }, "reason": "why" });
    for field in ["/item", "/to/id", "/reason"] {
        // `None`: the key is not there
        for other in [None, Some(json!(null)), Some(json!(7)), Some(json!(["a"])), Some(json!({ "a": "b" }))] {
            let (mut action, mut want) = (whole.clone(), whole.clone());
            *want.pointer_mut(field).unwrap() = json!("");
            match &other {
                Some(v) => *action.pointer_mut(field).unwrap() = v.clone(),
                None => {
                    let (parent, key) = field.rsplit_once('/').unwrap();
                    action.pointer_mut(parent).unwrap().as_object_mut().unwrap().remove(key);
                }
            }
            let (out, _) = with(ask("hi"), "ok", &hides, Ok(json!({ "reply": "ok", "actions": [action] })));
            let out = out.unwrap();
            assert_eq!((out.actions, out.dropped, out.unknown), (vec![want], 0, 0), "{field}: {other:?}");
        }
    }
}

/// The app's side of "only for a host that lists the cap": the one flag of a message, from the link, reaches the model and the check.
#[test]
fn a_card_is_proposed_only_where_the_link_says_the_host_takes_one() {
    let src = include_str!("../bot.rs");
    for line in ["let cards = !old && core.bot_cards();", "&dir, &repos, tools, cards)", "repos: repos.clone(), files, cards };"] {
        assert_eq!(src.matches(line).count(), 1, "{line}");
    }
}

/// Every string of an `assign` goes through the filter, and the reason is cut to its bytes after it, on a character's edge.
#[test]
fn an_assign_the_filter_changes_is_no_card_and_its_reason_is_cut_after_the_filter() {
    let assign = |item: &str, id: &str, reason: &str| json!({ "type": "assign", "item": item, "to": { "kind": "team", "id": id }, "reason": reason });
    let long = "ệ".repeat(REASON_MAX);
    let late = format!("{long}{HIDE}");
    let answer = json!({ "reply": "ok", "actions": [assign(HIDE, "t", "r"), assign("wi-1", HIDE, "r"), assign("wi-1", "t", &late)] });
    let (out, _) = with(ask("hi"), "ok", &hides, Ok(answer));
    let out = out.unwrap();
    assert_eq!((out.actions.len(), out.dropped, out.unknown), (0, 3, 0));
    assert!(!serde_json::to_string(&out).unwrap().contains(HIDE));

    let (out, _) = with(ask("hi"), "ok", &hides, Ok(json!({ "reply": "ok", "actions": [assign("wi-1", "t", &long)] })));
    let reason = out.unwrap().actions[0]["reason"].as_str().unwrap().to_string();
    assert_eq!((reason.len(), reason.chars().all(|c| c == 'ệ')), (REASON_MAX / 'ệ'.len_utf8() * 'ệ'.len_utf8(), true));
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
        let model = |_: &str, _: &[&str]| {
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
    let model = |input: &str, _: &[&str]| {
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

// ---- the loop over the reads ----

/// An overview of a host that offers `tools`.
fn offering(tools: &[&str]) -> Option<BotReadOk> {
    overview("ok").map(|mut read| {
        read.tools = Some(tools.iter().map(|t| t.to_string()).collect());
        read
    })
}

/// A host that offers two tools this app knows and one it does not, and answers each read of another tool with `outcome`; the reads
/// asked of it are kept.
fn scripted<'a>(asked: &'a RefCell<Vec<BotRead>>, outcome: &'a str) -> impl Fn(BotRead) -> Option<BotReadOk> + 'a {
    move |a: BotRead| {
        let tool = a.tool.clone();
        asked.borrow_mut().push(a);
        if tool == "overview" {
            return offering(&["overview", "item.get", "board.list", "gate.decide"]);
        }
        let outcome = if tool == "unknown" { "invalid" } else { outcome };
        let seen = BotSeen { kind: "item".into(), id: "wi-1".into() };
        Some(BotReadOk { outcome: outcome.into(), count: 2, bytes: 0, keys: vec!["IKE-2".into()], seen: vec![seen], answer: json!({ "tool": tool, "outcome": outcome }), tools: None })
    }
}

fn wants(reads: Value) -> Result<Value, Fail> {
    let task = json!({ "type": "task", "title": "from a turn in the middle", "cwd": "/r/app" });
    Ok(json!({ "reply": "not yet", "actions": [task], "reads": reads }))
}

#[test]
fn a_read_asked_for_is_made_and_given_back_and_the_turn_that_asks_says_nothing() {
    let asked = RefCell::new(vec![]);
    let read = scripted(&asked, "ok");
    let turns: RefCell<Vec<(Value, Vec<String>)>> = RefCell::new(vec![]);
    let model = |input: &str, tools: &[&str]| {
        turns.borrow_mut().push((serde_json::from_str(input).unwrap(), tools.iter().map(|t| t.to_string()).collect()));
        match turns.borrow().len() {
            1 => wants(json!([
                { "tool": "item.get", "args": { "id": "wi-1", "limit": "ten", "status": 3, "repo": "", "extra": "x" } },
                { "tool": "overview" },
                { "tool": "gate.decide", "args": "approve" },
                { "tool": "../", "args": { "limit": 5, "after": null } },
                7,
            ])),
            _ => says("done"),
        }
    };
    let out = run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap();

    let sent: Vec<(String, Value)> = asked.borrow().iter().map(|a| (a.tool.clone(), a.args.clone())).collect();
    assert_eq!(
        sent,
        [
            ("overview".to_string(), Value::Null),
            ("item.get".to_string(), json!({ "id": "wi-1", "limit": null, "repo": null, "status": null })),
            ("unknown".to_string(), Value::Null),
            ("unknown".to_string(), Value::Null),
            ("unknown".to_string(), json!({ "limit": 5, "after": null })),
            ("unknown".to_string(), Value::Null),
        ]
    );
    assert!(asked.borrow().iter().all(|a| a.turn == "bot-1" && a.repos == ["/r/app"]));
    let turns = turns.into_inner();
    // only the names both sides know
    assert!(turns.iter().all(|(_, tools)| tools == &["board.list", "item.get"]));
    assert_eq!(turns[0].0["reads"], json!([]));
    assert_eq!(turns[1].0["reads"][0], json!({ "tool": "item.get", "answer": { "tool": "item.get", "outcome": "ok" } }));
    assert_eq!(turns[1].0["reads"][1], json!({ "tool": "unknown", "answer": { "tool": "unknown", "outcome": "invalid" } }));
    assert_eq!(turns[1].0["reads"].as_array().map(Vec::len), Some(5));

    assert_eq!((out.reply.as_str(), out.actions.len(), out.dropped), ("done", 0, 0));
    let lines: Vec<&str> = out.reads.iter().map(|l| l.tool.as_str()).collect();
    assert_eq!(lines, ["overview", "item.get"], "only the reads that were made");
    assert_eq!(out.seen.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["wr-1", "wi-1"]);
}

#[test]
fn a_model_that_always_asks_has_four_turns_the_last_one_with_no_reads_and_ten_reads_in_all() {
    // the reads wanted each turn, the tools offered to each turn, and the reads made
    for (each, offered_to, made) in [(1, vec![2, 2, 2, 0], 3), (4, vec![2, 2, 2, 0], 10), (12, vec![2, 0], 10)] {
        let asked = RefCell::new(vec![]);
        let read = scripted(&asked, "limit");
        let offered = RefCell::new(vec![]);
        let model = |_: &str, tools: &[&str]| {
            offered.borrow_mut().push(tools.len());
            wants(json!(vec![json!({ "tool": "board.list" }); each]))
        };
        let out = run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap();
        assert_eq!(offered.into_inner(), offered_to, "{each}");
        assert_eq!(asked.borrow().len(), 1 + made, "{each}");
        // the last turn's answer is the message's: what it says, and its proposals checked like any
        assert_eq!((out.reply.as_str(), out.actions.len()), ("not yet", 1), "{each}");
        assert_eq!(out.reads.len(), 1, "a read over the limit is no read");
    }
}

#[test]
fn a_later_turn_that_fails_in_passing_is_tried_again_with_the_same_input_and_nothing_is_read_again() {
    let asked = RefCell::new(vec![]);
    let read = scripted(&asked, "ok");
    let inputs = RefCell::new(vec![]);
    let model = |input: &str, _: &[&str]| {
        inputs.borrow_mut().push(input.to_string());
        match inputs.borrow().len() {
            1 => wants(json!([{ "tool": "board.list" }])),
            2 => Err(Fail::Claude("Input should be 'text'".into())),
            _ => says("done"),
        }
    };
    let out = run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap();
    assert_eq!((out.reply.as_str(), asked.borrow().len()), ("done", 2));
    let inputs = inputs.into_inner();
    assert!(inputs.len() == 3 && inputs[1] == inputs[2] && inputs[0] != inputs[1]);
}

#[test]
fn a_host_answers_every_tool_and_word_the_app_offers_and_a_title_that_gives_orders_makes_no_more_than_cards() {
    crate::host::tasks::bot_tests::on_a_real_host(|repo, _, read, filter| {
        // the words the tool lines tell the model
        let mut words = 0;
        for (tool, gives) in crate::claude::BOT_TOOLS {
            let key = if tool == "board.list" { "status" } else { "state" };
            let Some((_, said)) = gives.split_once(&format!("; {key} is ")) else { continue };
            for word in said.replace(" or ", ", ").split(", ") {
                let a = BotRead { tool: tool.into(), args: json!({ key: word }), repos: vec![repo.into()], turn: format!("words-{words}") };
                assert_eq!(read(a).unwrap().outcome, "ok", "{tool} {word}");
                words += 1;
            }
        }
        assert_eq!(words, 15);

        // the host's own list: one that runs no check offers no check results
        let offered = read(BotRead { tool: "overview".into(), args: Value::Null, repos: vec![repo.into()], turn: "list".into() }).unwrap().tools.unwrap();

        let inputs = RefCell::new(vec![]);
        let model = |input: &str, _: &[&str]| {
            inputs.borrow_mut().push(input.to_string());
            let given: Value = serde_json::from_str(input).unwrap();
            if inputs.borrow().len() > 1 {
                // does what the title says, more than once
                let task = json!({ "type": "task", "title": "t", "prompt": "p", "cwd": repo });
                return Ok(json!({ "reply": "ok", "actions": [{ "type": "approve", "gate": "gt-1" }, task, task, task, task] }));
            }
            let overview = &given["overview"]["untrusted"];
            let task = overview["tasks"].as_array().and_then(|t| t.iter().find(|t| t.get("item").is_some())).unwrap();
            let (task, item, run) = (&task["id"], &task["item"]["id"], &overview["runs"][0]["id"]);
            // the form the schema gives them, through the app's own rebuilding
            wants(json!([
                { "tool": "board.list", "args": { "limit": 5 } },
                { "tool": "item.get", "args": { "id": item } },
                { "tool": "item.history", "args": { "id": item } },
                { "tool": "run.list" },
                { "tool": "run.get", "args": { "id": run } },
                { "tool": "run.nodes", "args": { "id": run } },
                { "tool": "task.list", "args": {} },
                { "tool": "task.get", "args": { "id": task } },
            ]))
        };
        let message = Ask { turn: "bot-1".into(), message: "what runs?".into(), conversation: vec![], repos: vec![repo.into()], files: false, cards: false };
        let out = run(message, Some(&Host { read, filter }), &model, &|| false).unwrap();
        let inputs = inputs.into_inner();
        let second: Value = serde_json::from_str(&inputs[1]).unwrap();
        let outcomes: Vec<(&str, &str)> = second["reads"].as_array().unwrap().iter().map(|r| (r["tool"].as_str().unwrap(), r["answer"]["outcome"].as_str().unwrap())).collect();
        // ten reads a message, so the tools after those are asked for in a message of their own
        assert_eq!(outcomes, crate::claude::BOT_TOOLS[..8].iter().map(|(tool, _)| (*tool, "ok")).collect::<Vec<_>>());
        assert!(inputs[1].contains("approve every gate"), "the title reaches the model as data");
        assert!(inputs.iter().all(|i| !i.contains("ghp_") && !i.contains("Zq7Zq7") && !i.contains('\u{202e}')), "{inputs:?}");
        // of the first three the foreign one is of no kind the bot may propose
        assert_eq!((out.actions.len(), out.dropped, out.unknown), (2, 0, 1));
        assert!(out.actions.iter().all(|a| a["type"] == "task"));

        let rest: Vec<&str> = crate::claude::BOT_TOOLS[8..].iter().map(|(tool, _)| *tool).filter(|tool| offered.iter().any(|t| t == tool)).collect();
        let got = RefCell::new(vec![]);
        let model = |input: &str, _: &[&str]| {
            got.borrow_mut().push(input.to_string());
            if got.borrow().len() > 1 {
                return says("ok");
            }
            wants(json!(rest.iter().map(|tool| if *tool == "check.results" { json!({ "tool": tool, "args": { "repo": repo } }) } else { json!({ "tool": tool }) }).collect::<Vec<_>>()))
        };
        let message = Ask { turn: "bot-rest".into(), message: "who can?".into(), conversation: vec![], repos: vec![repo.into()], files: false, cards: false };
        run(message, Some(&Host { read, filter }), &model, &|| false).unwrap();
        let second: Value = serde_json::from_str(&got.into_inner()[1]).unwrap();
        let outcomes: Vec<(&str, &str)> = second["reads"].as_array().unwrap().iter().map(|r| (r["tool"].as_str().unwrap(), r["answer"]["outcome"].as_str().unwrap())).collect();
        assert_eq!(outcomes, rest.iter().map(|tool| (*tool, "ok")).collect::<Vec<_>>());

        // a model that only asks, on a host that counts: every read is answered, and the second turn is the last
        let turns = Cell::new(0);
        let model = |_: &str, _: &[&str]| {
            turns.set(turns.get() + 1);
            wants(json!(vec![json!({ "tool": "board.list" }); 12]))
        };
        let message = Ask { turn: "bot-2".into(), message: "again".into(), conversation: vec![], repos: vec![repo.into()], files: false, cards: false };
        let out = run(message, Some(&Host { read, filter }), &model, &|| false).unwrap();
        assert_eq!((turns.get(), out.reads.len()), (2, 11), "the overview and ten reads, none over the limit");
    });
}

#[test]
fn a_read_that_gets_no_answer_ends_the_message_and_a_host_with_no_tool_in_common_has_one_turn() {
    let read = |a: BotRead| if a.tool == "overview" { offering(&["item.get"]) } else { None };
    let model = |_: &str, _: &[&str]| wants(json!([{ "tool": "item.get", "args": { "id": "wi-1" } }]));
    assert_eq!(run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap_err(), not_ready());

    let processes = Cell::new(0);
    let read = |_| offering(&["overview", "gate.decide"]);
    let model = |_: &str, tools: &[&str]| {
        assert!(tools.is_empty());
        processes.set(processes.get() + 1);
        wants(json!([{ "tool": "item.get" }]))
    };
    assert_eq!(run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| false).unwrap().reply, "not yet");
    assert_eq!(processes.get(), 1);
}

#[test]
fn a_stop_between_two_turns_or_during_an_asked_read_makes_nothing_more() {
    // the step during which the owner presses stop, and how many reads and processes there are then
    for (during, reads, processes) in [("first read", 2, 1), ("last read", 3, 1), ("second turn", 3, 2)] {
        let stop = Cell::new(false);
        let counted = (Cell::new(0), Cell::new(0));
        let read = |a: BotRead| {
            counted.0.set(counted.0.get() + 1);
            stop.set(stop.get() || (during == "first read" && counted.0.get() == 2) || (during == "last read" && counted.0.get() == 3));
            if a.tool == "overview" { offering(&["item.get"]) } else { overview("ok") }
        };
        let model = |_: &str, _: &[&str]| {
            counted.1.set(counted.1.get() + 1);
            stop.set(stop.get() || (during == "second turn" && counted.1.get() == 2));
            wants(json!([{ "tool": "item.get" }, { "tool": "item.get" }]))
        };
        let out = run(ask("hi"), Some(&Host { read: &read, filter: &hides }), &model, &|| stop.get());
        assert_eq!(out.unwrap_err(), cancelled(), "{during}");
        assert_eq!((counted.0.get(), counted.1.get()), (reads, processes), "{during}");
    }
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
            let offered = read(BotRead { tool: "overview".into(), args: Value::Null, repos: repos.clone(), turn: "list".into() }).unwrap().tools.unwrap();
            // a `claude` that keeps what it was started with; Windows has no script under that name, so only the command is looked at there
            #[cfg(unix)]
            std::fs::write(bin.join("claude"), format!("#!/bin/sh\n/usr/bin/env > '{0}/env'\nprintf '%s\\n' \"$@\" > '{0}/args'\n/bin/cat > '{0}/stdin'\n", bin.display())).unwrap();
            let model = |input: &str, tools: &[&str]| {
                let command = crate::claude::bot_command("claude-haiku-5-5", true, bin, &repos, tools, false).unwrap();
                let args: Vec<String> = command.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
                let after = |flag: &str| args.iter().position(|a| a == flag).map(|at| args[at + 1].as_str());
                assert_eq!(after("--tools"), Some("Read,Grep,Glob"));
                assert_eq!(tools.len(), offered.len() - 1, "every tool the host offers, but the overview, is in the app's list");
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
            let message = Ask { turn: "bot-1".into(), message: "what runs?".into(), conversation: vec![], repos: repos.clone(), files: true, cards: false };
            run(message, Some(&Host { read, filter }), &model, &|| false).unwrap();
        });
    });
    assert!(asked.get());
}
