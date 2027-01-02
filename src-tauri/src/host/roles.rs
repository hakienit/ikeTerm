//! Who may send which command (IKE-277, docs/h5-host-roles-spec.md section 8). A connection has one role, which the host decides from what the
//! connection showed, never from the `client` it says:
//!
//! - Desktop: it proved a key `desktops.json` accepts. Every command.
//! - Hook of one run: its `hello` showed that run's credential. `runtime.event` of that run, nothing else.
//! - Read-only: it showed the host token and nothing more (a Desktop that has not proved, or whose key waits, is one). The commands marked
//!   `Need::Read`.
//!
//! `need` is one exhaustive `match`: a new `Command` has no role until someone writes its line, so it does not compile before that.
use crate::host_proto::Command;

/// What a command asks of the connection that sends it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Need {
    /// A proven Desktop.
    Desktop,
    /// The hook of the run the command names.
    Hook,
    /// Any connection that passed `hello`, but a hook.
    Read,
    /// Any connection that passed `hello`, but a hook, and it changes state: the kill switch's stop (V1-7), which only stops and never starts.
    /// `automatic.stop` is the only command of this level.
    Stop,
}

/// The role of a command. Read-only are the ones that move nothing and carry no user text beyond what the lists cut: `detach` (its own
/// connection's attachment), `list`, `task.list`, `task.watch` (what is pushed follows its pull twin, see `server`), `plan.list`,
/// `workflow.list`, `wfrun.list`, and (V1-7) `automatic.get`. The `item.*` commands are the Desktop's, reads too: they carry the user's text. Everything else that is not the hook's `runtime.event` is the Desktop's.
pub fn need(cmd: &Command) -> Need {
    match cmd {
        // the first frame, and the one command that changes who a connection is (the gate lets it through, `serve` answers it)
        Command::Hello(_) | Command::DesktopProve(_) => Need::Read,
        Command::Detach(_) | Command::List(_) | Command::TaskList(_) | Command::TaskWatch(_) | Command::PlanList(_) | Command::WorkflowList(_) | Command::WfRunList(_) => Need::Read,
        Command::RuntimeEvent(_) => Need::Hook,
        // V1-7: a state anyone who passed `hello` may read (no text, no device id), the one stop a token-only connection may send, and the lift
        // that only a proven Desktop may
        Command::AutomaticGet(_) => Need::Read,
        Command::AutomaticStop(_) => Need::Stop,
        Command::AutomaticRearm(_) => Need::Desktop,
        Command::Spawn(_)
        | Command::Write(_)
        | Command::Resize(_)
        | Command::Attach(_)
        | Command::Seen(_)
        | Command::Kill(_)
        | Command::EventsTail(_)
        | Command::EventsPage(_)
        | Command::Shutdown(_)
        | Command::TaskCreate(_)
        | Command::TaskGet(_)
        | Command::TaskCancel(_)
        | Command::ExecutionStart(_)
        | Command::ExecutionCancel(_)
        | Command::GateList(_)
        | Command::GateDecide(_)
        | Command::GatePushEdit(_)
        | Command::GatePushRetry(_)
        | Command::PlanPropose(_)
        | Command::PlanGet(_)
        | Command::PlanDecide(_)
        | Command::PlanCancel(_)
        | Command::RoleSave(_)
        | Command::RoleList(_)
        | Command::RoleDelete(_)
        | Command::WorkflowSave(_)
        | Command::WorkflowGet(_)
        | Command::WorkflowDelete(_)
        | Command::GraphList(_)
        | Command::GraphGet(_)
        | Command::WorkflowExport(_)
        | Command::WorkflowImport(_)
        | Command::ExtensionInstall(_)
        | Command::ExtensionList(_)
        | Command::ExtensionRemove(_)
        | Command::ExtensionPanel(_)
        | Command::FrameworkImport(_)
        | Command::WfRunStart(_)
        | Command::WfRunGet(_)
        | Command::WfRunNodes(_)
        | Command::WfRunNodeText(_)
        | Command::WfRunCompare(_)
        | Command::WfRunCancel(_)
        | Command::WfRunResume(_)
        | Command::WfRunStageDone(_)
        | Command::WfRunDelete(_)
        | Command::EvalStats(_)
        | Command::NoteList(_)
        | Command::NoteAdd(_)
        | Command::NoteUpdate(_)
        | Command::NoteDelete(_)
        | Command::HostLoad(_)
        | Command::LanguageSet(_)
        | Command::ApiTokenCreate(_)
        | Command::ApiTokenList(_)
        | Command::ApiTokenRevoke(_)
        | Command::ApiRequestList(_)
        | Command::ApiRequestGet(_)
        | Command::ApiRequestApprove(_)
        | Command::ApiRequestReject(_)
        | Command::PhoneStatus(_)
        | Command::PhonePair(_)
        | Command::PhoneEnable(_)
        | Command::PhoneProfileGet(_)
        | Command::PhoneProfileSet(_)
        | Command::PhoneRevoke(_)
        | Command::PhoneWebStatus(_)
        | Command::PhoneWebEnable(_)
        | Command::PhoneWebPair(_)
        | Command::PhoneWebSet(_)
        | Command::PhoneWebUnlock(_)
        | Command::PhoneWebRevoke(_)
        | Command::MonitorList(_)
        | Command::MonitorSave(_)
        | Command::MonitorDelete(_)
        | Command::MonitorRun(_)
        | Command::MonitorSecretSet(_)
        | Command::MonitorRuleApprove(_)
        | Command::MonitorTest(_)
        | Command::MonitorWebhookSecret(_)
        | Command::ReviewRead(_)
        | Command::ReviewDiff(_)
        | Command::ReviewPrCreate(_)
        | Command::SandboxGet(_)
        | Command::SandboxSet(_)
        | Command::SecretStore(_)
        | Command::DesktopKeys(_)
        | Command::DesktopKeyAccept(_)
        | Command::DesktopKeyRemove(_)
        | Command::ItemCreate(_)
        | Command::ItemGet(_)
        | Command::ItemList(_)
        | Command::ItemEdit(_)
        | Command::ItemMove(_)
        | Command::ItemClose(_)
        | Command::ItemBlock(_)
        | Command::ItemLink(_)
        | Command::ItemUnlink(_)
        | Command::ItemBoard(_)
        | Command::ItemDetail(_)
        | Command::ItemEvents(_)
        // V1-8: column rules, every one the proven Desktop's (the reads too: a rule holds the owner's template)
        | Command::ColumnRuleList(_)
        | Command::ColumnRuleSave(_)
        | Command::ColumnRuleApprove(_)
        | Command::ColumnRuleDisable(_)
        | Command::ColumnRuleDelete(_)
        // V4-1: the check lists, the read too: they hold the owner's commands
        | Command::CheckList(_)
        | Command::CheckSave(_)
        | Command::CheckRun(_)
        | Command::CheckStop(_)
        | Command::CheckResults(_)
        | Command::CheckGet(_)
        | Command::WorkflowPut(_)
        | Command::CheckUnmet(_)
        // V2-1: agent definitions, every one the proven Desktop's (the list too: a definition holds the owner's text)
        | Command::AgentDefList(_)
        | Command::AgentActivity(_)
        // V3-4: the limit of runs and what waits for a place
        | Command::PlaceList(_)
        | Command::PlaceLimit(_)
        | Command::PlaceCancel(_)
        | Command::TranscriptGet(_)
        | Command::TranscriptKeep(_)
        | Command::AgentDefSave(_)
        | Command::AgentDefMove(_)
        // V2-3: Đội and departments, every one the proven Desktop's (the lists too: a record holds the owner's text)
        | Command::TeamList(_)
        | Command::TeamSave(_)
        | Command::TeamDelete(_)
        | Command::DepartmentList(_)
        | Command::DepartmentSave(_)
        | Command::DepartmentDelete(_)
        // V2-4: the workflow uses, every one the proven Desktop's (the list too: a use holds the owner's folders)
        | Command::WorkflowUseList(_)
        | Command::WorkflowUseSave(_)
        | Command::WorkflowUseDelete(_)
        | Command::AuditList(_)
        | Command::AuditVerify(_)
        | Command::BotRead(_)
        | Command::BotFilter(_)
        | Command::BotCancel(_) => Need::Desktop,
    }
}

/// What the host decided a connection is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Role {
    Desktop,
    /// The hook of this execution.
    Hook(String),
    /// Read-only; `unproven`: it said `desktop` and has not proved it (or its key waits, or was removed).
    Read { unproven: bool },
}

/// A Desktop that said so and did not prove it is told the way out (`server` writes the same text over any `Forbidden` the Tasks give).
pub const NOT_ACCEPTED: &str = "this Desktop is not accepted by this host yet: accept it in Settings › Agent of a Desktop the host knows";
pub const HOOK_ONLY: &str = "a hook reports only the run it belongs to";
const NEEDS_DESKTOP: &str = "this needs a proven Desktop";
const NOT_A_DESKTOP_COMMAND: &str = "only the hook of a run sends runtime.event";

/// Why `role` may not send `cmd`, or `None`. A hook's `runtime.event` is checked here for the run it names; that the run is still live is
/// the server's (it asks the adapter on every event).
pub fn refusal(role: &Role, cmd: &Command) -> Option<&'static str> {
    match (role, need(cmd)) {
        (Role::Hook(x), _) => match cmd {
            Command::RuntimeEvent(a) if &a.execution == x => None,
            _ => Some(HOOK_ONLY),
        },
        (Role::Desktop, Need::Hook) => Some(NOT_A_DESKTOP_COMMAND),
        (Role::Desktop, _) => None,
        (Role::Read { .. }, Need::Read | Need::Stop) => None,
        (Role::Read { .. }, Need::Hook) => Some(HOOK_ONLY),
        (Role::Read { unproven: true }, Need::Desktop) => Some(NOT_ACCEPTED),
        (Role::Read { unproven: false }, Need::Desktop) => Some(NEEDS_DESKTOP),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::Role;
    use crate::host_proto::*;

    fn cmd(json: serde_json::Value) -> Command {
        serde_json::from_value(json).unwrap_or_else(|e| panic!("{e}"))
    }

    fn event(execution: &str) -> Command {
        Command::RuntimeEvent(RuntimeEventArgs { execution: execution.into(), event: "Stop".into(), session_id: None, notification_type: None })
    }

    /// AC1: `need` has no `_` arm (a new command does not compile without a role); the read-only ones are exactly these.
    #[test]
    fn every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists() {
        let read = [
            cmd(serde_json::json!({ "cmd": "hello", "args": { "proto": 1, "token": "t", "client": "x", "version": "v" } })),
            cmd(serde_json::json!({ "cmd": "detach", "args": { "session": "s" } })),
            cmd(serde_json::json!({ "cmd": "list", "args": {} })),
            cmd(serde_json::json!({ "cmd": "task.watch", "args": {} })),
            cmd(serde_json::json!({ "cmd": "task.list", "args": {} })),
            cmd(serde_json::json!({ "cmd": "plan.list", "args": {} })),
            cmd(serde_json::json!({ "cmd": "workflow.list", "args": {} })),
            cmd(serde_json::json!({ "cmd": "wfrun.list", "args": {} })),
            // V1-7: the state of the kill switch carries no text and no device id
            cmd(serde_json::json!({ "cmd": "automatic.get", "args": {} })),
        ];
        for c in &read {
            assert_eq!(need(c), Need::Read, "{c:?}");
        }
        // IKE-305 (and V1-8's five of column rules): the commands of the Việc are the Desktop's, the reads too (they carry the user's text); a hook, an unproven Desktop and a
        // read-only connection get none of them
        let items = [
            serde_json::json!({ "cmd": "item.create", "args": { "title": "x", "type": "task" } }),
            serde_json::json!({ "cmd": "item.get", "args": { "id": "x" } }),
            serde_json::json!({ "cmd": "item.list", "args": {} }),
            serde_json::json!({ "cmd": "item.edit", "args": { "id": "x" } }),
            serde_json::json!({ "cmd": "item.move", "args": { "id": "x", "to": "doing", "shownStatus": "todo", "shownRev": 1 } }),
            serde_json::json!({ "cmd": "item.close", "args": { "id": "x", "shownStatus": "doing", "shownRev": 1 } }),
            serde_json::json!({ "cmd": "item.block", "args": { "id": "x", "blocked": false } }),
            serde_json::json!({ "cmd": "item.link", "args": { "item": "x", "task": "y" } }),
            serde_json::json!({ "cmd": "item.unlink", "args": { "task": "y" } }),
            // V1-8 (AC3): the five commands of column rules, the read too
            serde_json::json!({ "cmd": "column_rule.list", "args": {} }),
            serde_json::json!({ "cmd": "column_rule.save", "args": { "repo": "/r", "status": "doing", "workflow": "w", "prompt": "p", "rule": { "perHour": 1 } } }),
            serde_json::json!({ "cmd": "column_rule.approve", "args": { "id": "cr-1", "approvalHash": "h" } }),
            serde_json::json!({ "cmd": "column_rule.disable", "args": { "id": "cr-1" } }),
            serde_json::json!({ "cmd": "column_rule.delete", "args": { "id": "cr-1" } }),
            // V4-1 (AC6): the two commands of check lists, the read too
            serde_json::json!({ "cmd": "check.list", "args": {} }),
            serde_json::json!({ "cmd": "check.save", "args": { "repo": "/r", "checks": [], "prepare": null, "canFence": true } }),
            // V4-2: running them, reading the results too
            serde_json::json!({ "cmd": "check.run", "args": { "folder": "/r" } }),
            serde_json::json!({ "cmd": "check.stop", "args": { "id": "ck-1" } }),
            serde_json::json!({ "cmd": "check.results", "args": { "folder": "/r" } }),
            serde_json::json!({ "cmd": "check.get", "args": { "id": "ck-1" } }),
            serde_json::json!({ "cmd": "workflow.put", "args": { "workflow": { "id": "wf", "name": "n", "stages": [] }, "roles": [], "seen": null } }),
            serde_json::json!({ "cmd": "graph.list", "args": {} }),
            serde_json::json!({ "cmd": "graph.get", "args": { "id": "wf" } }),
            serde_json::json!({ "cmd": "check.unmet", "args": { "item": "wi-1" } }),
            // V2-1 (AC14): the three agent definition commands, every one the proven Desktop's, the list too
            serde_json::json!({ "cmd": "agent_def.list", "args": {} }),
            // V3-2 (AC55)
            serde_json::json!({ "cmd": "agent.activity", "args": {} }),
            serde_json::json!({ "cmd": "agent_def.save", "args": { "role": "dev", "version": 0, "limits": { "runtime": "claude" } } }),
            serde_json::json!({ "cmd": "agent_def.move", "args": { "role": "dev", "version": 1, "to": "paused" } }),
            // V2-3 (AC97): the six commands of the Đội and the departments, every one the proven Desktop's, the lists too
            serde_json::json!({ "cmd": "team.list", "args": {} }),
            serde_json::json!({ "cmd": "team.save", "args": { "version": 0, "name": "n", "lead": "dev", "members": ["dev"] } }),
            serde_json::json!({ "cmd": "team.delete", "args": { "id": "tm-1", "version": 1 } }),
            serde_json::json!({ "cmd": "department.list", "args": {} }),
            serde_json::json!({ "cmd": "department.save", "args": { "version": 0, "name": "n", "lead": "dev" } }),
            serde_json::json!({ "cmd": "department.delete", "args": { "id": "dp-1", "version": 1 } }),
        ];
        // IKE-306: the two commands of the audit record are the Desktop's too, and no other role reads a row
        let audit = [serde_json::json!({ "cmd": "audit.list", "args": {} }), serde_json::json!({ "cmd": "audit.verify", "args": {} })];
        // IKE-308 (AC22): the three reads of the read model are the Desktop's too, never `Need::Read`
        let view = [
            serde_json::json!({ "cmd": "item.board", "args": {} }),
            serde_json::json!({ "cmd": "item.detail", "args": { "id": "x" } }),
            serde_json::json!({ "cmd": "item.events", "args": { "item": "x" } }),
        ];
        for c in items.iter().chain(audit.iter()).chain(view.iter()).map(|j| cmd(j.clone())) {
            assert_ne!(need(&c), Need::Read, "{c:?}");
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
            assert_eq!(refusal(&Role::Desktop, &c), None);
            assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
            assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
            assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
        }
        assert_eq!(need(&Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })), Need::Desktop);
        assert_eq!(need(&Command::Kill(SessionRef { session: "s".into() })), Need::Desktop);
        assert_eq!(need(&event("x")), Need::Hook);
        // V1-7: `automatic.stop` is the ONLY command of the level that changes state and is open to a token; nothing above or in the lists below is
        for c in read.iter().chain(items.iter().chain(audit.iter()).chain(view.iter()).map(|j| cmd(j.clone())).collect::<Vec<_>>().iter()) {
            assert_ne!(need(c), Need::Stop, "{c:?}");
        }
        assert_eq!(need(&Command::AutomaticStop(Empty {})), Need::Stop);
    }

    /// V1-7 (AC4, AC13): who may stop and who may lift. A token-only connection and an unproven Desktop may stop and not lift; a hook gets neither;
    /// the proven Desktop gets both; the state is read by everyone but a hook.
    #[test]
    fn a_token_may_stop_and_read_the_state_and_only_a_proven_desktop_may_lift_it() {
        let (get, stop, rearm) = (Command::AutomaticGet(Empty {}), Command::AutomaticStop(Empty {}), Command::AutomaticRearm(Empty {}));
        for read in [Role::Read { unproven: false }, Role::Read { unproven: true }] {
            assert_eq!(refusal(&read, &get), None, "{read:?}");
            assert_eq!(refusal(&read, &stop), None, "{read:?}");
        }
        assert_eq!(refusal(&Role::Read { unproven: false }, &rearm), Some(NEEDS_DESKTOP));
        assert_eq!(refusal(&Role::Read { unproven: true }, &rearm), Some(NOT_ACCEPTED));
        for c in [&get, &stop, &rearm] {
            assert_eq!(refusal(&Role::Hook("ex-1".into()), c), Some(HOOK_ONLY), "a hook credential reaches none of the three");
            assert_eq!(refusal(&Role::Desktop, c), None);
        }
        assert_eq!((need(&get), need(&stop), need(&rearm)), (Need::Read, Need::Stop, Need::Desktop));
    }

    /// V3-4 (AC127): the limit of runs and what waits are the proven Desktop's alone.
    #[test]
    fn the_place_commands_are_the_desktops_only() {
        for c in [cmd(serde_json::json!({ "cmd": "place.list", "args": {} })), cmd(serde_json::json!({ "cmd": "place.limit", "args": { "limit": 2 } })), cmd(serde_json::json!({ "cmd": "place.cancel", "args": { "id": "rq-1" } }))] {
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
            assert_eq!(refusal(&Role::Desktop, &c), None);
            assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
            assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
            assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
        }
    }

    #[test]
    fn the_node_reads_are_the_desktops_only() {
        for c in [cmd(serde_json::json!({ "cmd": "wfrun.nodes", "args": { "id": "wr-1" } })), cmd(serde_json::json!({ "cmd": "wfrun.node_text", "args": { "id": "wr-1", "node": "s:a" } }))] {
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
        }
    }

    /// V5-8 (AC55).
    #[test]
    fn the_comparison_of_two_runs_is_the_desktops_only() {
        let c = cmd(serde_json::json!({ "cmd": "wfrun.compare", "args": { "id": "wr-1", "with": "wr-2" } }));
        assert_eq!(need(&c), Need::Desktop);
        assert_eq!(refusal(&Role::Desktop, &c), None);
        assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
        assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
        assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
    }

    /// V3-6 (AC188, AC195): the record of a run is read, and its switch read and set, by the proven Desktop alone.
    #[test]
    fn the_transcript_commands_are_the_desktops_only() {
        for c in [cmd(serde_json::json!({ "cmd": "transcript.get", "args": { "execution": "ex-1" } })), cmd(serde_json::json!({ "cmd": "transcript.keep", "args": {} })), cmd(serde_json::json!({ "cmd": "transcript.keep", "args": { "keep": false } }))] {
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
            assert_eq!(refusal(&Role::Desktop, &c), None);
            assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
            assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
            assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
        }
    }

    /// `bot.read`, `bot.filter` (IKE-514) and `bot.cancel` (IKE-524) are the proven Desktop's alone.
    #[test]
    fn the_bot_commands_are_the_desktops_only() {
        for c in [cmd(serde_json::json!({ "cmd": "bot.read", "args": { "tool": "overview" } })), cmd(serde_json::json!({ "cmd": "bot.filter", "args": { "texts": [] } })), cmd(serde_json::json!({ "cmd": "bot.cancel", "args": { "kind": "run", "id": "wr-1", "shown": "running" } }))] {
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
            assert_eq!(refusal(&Role::Desktop, &c), None);
            assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
            assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
            assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
        }
    }

    /// AC24 (IKE-306): `audit.list` and `audit.verify` are the proven Desktop's alone: a hook, an unproven Desktop and a read-only connection
    /// (a token-only client, a connection of an API token or a paired phone is never more than that) get neither, and neither is `Need::Read`.
    #[test]
    fn the_audit_commands_are_the_desktops_only() {
        for c in [cmd(serde_json::json!({ "cmd": "audit.list", "args": { "limit": 5 } })), cmd(serde_json::json!({ "cmd": "audit.verify", "args": {} }))] {
            assert_eq!(need(&c), Need::Desktop, "{c:?}");
            assert_ne!(need(&c), Need::Read);
            assert_eq!(refusal(&Role::Desktop, &c), None);
            assert_eq!(refusal(&Role::Read { unproven: true }, &c), Some(NOT_ACCEPTED));
            assert_eq!(refusal(&Role::Read { unproven: false }, &c), Some(NEEDS_DESKTOP));
            assert_eq!(refusal(&Role::Hook("ex-1".into()), &c), Some(HOOK_ONLY));
        }
    }

    #[test]
    fn only_the_proven_desktop_says_the_language() {
        let set = Command::LanguageSet(LanguageSet { lang: "en".into() });
        assert_eq!(need(&set), Need::Desktop);
        assert_eq!(refusal(&Role::Desktop, &set), None);
        assert_eq!(refusal(&Role::Hook("ex-1".into()), &set), Some(HOOK_ONLY));
        assert_eq!(refusal(&Role::Read { unproven: true }, &set), Some(NOT_ACCEPTED));
        assert_eq!(refusal(&Role::Read { unproven: false }, &set), Some(NEEDS_DESKTOP));
    }

    #[test]
    fn a_hook_may_send_the_event_of_its_own_run_and_nothing_else() {
        let hook = Role::Hook("ex-1".into());
        assert_eq!(refusal(&hook, &event("ex-1")), None);
        assert!(refusal(&hook, &event("ex-2")).is_some(), "another run");
        assert!(refusal(&hook, &Command::List(Empty {})).is_some(), "not even a read");
        assert!(refusal(&hook, &Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).is_some());
        assert!(refusal(&hook, &Command::Hello(Hello { proto: 1, token: "t".into(), client: "hook".into(), version: "v".into() })).is_some());
    }

    #[test]
    fn a_read_only_connection_reads_and_the_desktop_does_the_rest_but_never_sends_the_hooks_event() {
        let list = Command::List(Empty {});
        let kill = Command::Kill(SessionRef { session: "s".into() });
        for read in [Role::Read { unproven: false }, Role::Read { unproven: true }] {
            assert_eq!(refusal(&read, &list), None);
            assert!(refusal(&read, &kill).is_some());
            assert!(refusal(&read, &event("ex-1")).is_some(), "an older hook (the host token) is read-only");
        }
        assert_eq!(refusal(&Role::Read { unproven: true }, &kill), Some(NOT_ACCEPTED));
        assert_ne!(refusal(&Role::Read { unproven: false }, &kill), Some(NOT_ACCEPTED));
        assert_eq!(refusal(&Role::Desktop, &kill), None);
        assert_eq!(refusal(&Role::Desktop, &list), None);
        assert!(refusal(&Role::Desktop, &event("ex-1")).is_some());
    }
}
