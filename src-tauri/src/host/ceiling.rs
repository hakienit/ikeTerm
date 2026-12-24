//! The ceiling of an agent definition on the request of a run (V2-2, IKE-338, docs/v2-agent-definitions-spec.md 13.3 and 14.4).
//!
//! Pure: no store, no `Tasks`, no clock, no disk. `within` is the table of 13.3 row by row: a request inside the ceiling comes back with what
//! the ceiling adds (its model, its never-allowed tools, its limits); a request outside is refused by the bound path it breaks. A definition
//! never adds a tool, a mode or a limit that the request did not have, and an empty list allows nothing.
//!
//! The word that is outside the ceiling (a tool or a mode, which may hold a path or a secret) travels in a `Word`. It cannot be printed: it has
//! no `Display`, no `Serialize`, and its `Debug` says nothing, so an error that holds one cannot leak it into a log, an event or a test report.
use crate::host::grant::Effective;
use crate::host_proto::{AgentLimits, ExecutionStart, LimitsArg, PermissionsArg, RunMode};
use std::fmt;

/// A word of a request that is outside a ceiling. Read only by `as_str`, on purpose and by name; never formatted by accident.
pub struct Word(String);

impl Word {
    pub fn new(word: impl Into<String>) -> Word {
        Word(word.into())
    }

    /// The word itself, for the one text that is allowed to show it (the owner's own Desktop answer).
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Word {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Word(..)")
    }
}

/// Why a request is outside a ceiling: the bound path it breaks (the `AGENT_BOUND` names), and for the two tool lists the word and its place in
/// the request's list, counted from 1.
#[derive(Debug)]
pub struct Outside {
    pub path: &'static str,
    pub word: Option<Word>,
    pub pos: Option<usize>,
}

impl Outside {
    fn at(path: &'static str) -> Outside {
        Outside { path, word: None, pos: None }
    }

    fn word(path: &'static str, word: &str, pos: usize) -> Outside {
        Outside { path, word: Some(Word::new(word)), pos: Some(pos) }
    }
}

/// The modes no ceiling can allow, whatever its list says (the same two `claude::build` refuses).
const NEVER_MODES: [&str; 2] = ["auto", "bypassPermissions"];

/// `req` against the ceiling `l`, for a run of `runtime` in `mode`: the request with what the ceiling adds, or the path it is outside of.
pub fn within(l: &AgentLimits, req: &ExecutionStart, runtime: &str, mode: RunMode) -> Result<ExecutionStart, Outside> {
    let c = &l.ceiling;
    if runtime != l.runtime {
        return Err(Outside::at("runtime"));
    }
    if !c.modes.contains(&mode) {
        return Err(Outside::at("ceiling.modes"));
    }
    let model = match (&req.model, &c.model) {
        (Some(asked), Some(held)) if asked != held => return Err(Outside::at("ceiling.model")),
        (None, Some(held)) => Some(held.clone()),
        (asked, _) => asked.clone(),
    };
    let asked = req.permissions.clone().unwrap_or_default();
    let permission_mode = asked.mode.as_deref().unwrap_or("default");
    if NEVER_MODES.contains(&permission_mode) || !c.permission_modes.iter().any(|m| m == permission_mode) {
        return Err(Outside::at("ceiling.permissionModes"));
    }
    for (i, word) in asked.allow.iter().enumerate() {
        if !c.allow.contains(word) {
            return Err(Outside::word("ceiling.allow", word, i + 1));
        }
        if c.deny.contains(word) {
            return Err(Outside::word("ceiling.deny", word, i + 1));
        }
    }
    let mut deny = asked.deny.clone();
    deny.extend(c.deny.iter().filter(|w| !asked.deny.contains(w)).cloned());
    let limits = limits_within(l, req.limits.as_ref())?;
    let mut out = req.clone();
    out.model = model;
    out.permissions = Some(PermissionsArg { mode: asked.mode, allow: asked.allow, deny });
    out.limits = limits;
    Ok(out)
}

/// Each limit of the request at most the ceiling's; a limit the request does not name takes the ceiling's. With no limit on either side, the
/// request's own stays as it was (none).
fn limits_within(l: &AgentLimits, asked: Option<&LimitsArg>) -> Result<Option<LimitsArg>, Outside> {
    let b = &l.budget;
    if b.max_turns.is_none() && b.max_budget_usd.is_none() && b.max_seconds.is_none() {
        return Ok(asked.cloned());
    }
    let a = asked.cloned().unwrap_or_default();
    // a number that is not a number is outside too
    if let (Some(x), Some(cap)) = (a.max_turns, b.max_turns)
        && x > cap
    {
        return Err(Outside::at("budget.maxTurns"));
    }
    if let (Some(x), Some(cap)) = (a.max_budget_usd, b.max_budget_usd)
        && (!x.is_finite() || x > cap)
    {
        return Err(Outside::at("budget.maxBudgetUsd"));
    }
    if let (Some(x), Some(cap)) = (a.max_seconds, b.max_seconds)
        && x > cap
    {
        return Err(Outside::at("budget.maxSeconds"));
    }
    Ok(Some(LimitsArg { max_turns: a.max_turns.or(b.max_turns), max_budget_usd: a.max_budget_usd.or(b.max_budget_usd), max_seconds: a.max_seconds.or(b.max_seconds) }))
}

/// After the Grant: the Grant hands its own `allow` to a request that names none (`grant::compose`), and a ceiling does not hold those tools.
/// The step of a definition keeps only the tools its request named (14.1 decision 4).
pub fn after_grant(asked: &ExecutionStart, eff: &mut Effective) {
    let named = asked.permissions.as_ref().map(|p| p.allow.as_slice()).unwrap_or_default();
    eff.permissions.allow.retain(|t| named.contains(t));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host_proto::{AgentBudget, AgentCeiling};

    /// A ceiling that allows everything the tests ask for, one field at a time narrowed by each case.
    fn limits() -> AgentLimits {
        AgentLimits {
            runtime: "claude".into(),
            ceiling: AgentCeiling {
                modes: vec![RunMode::Headless],
                model: Some("claude-haiku-5-5".into()),
                permission_modes: vec!["default".into(), "acceptEdits".into()],
                allow: vec!["Edit".into(), "Bash(ls:*)".into()],
                deny: vec!["WebFetch".into()],
            },
            budget: AgentBudget { max_turns: Some(10), max_budget_usd: Some(2.0), max_seconds: Some(600) },
        }
    }

    fn start(f: impl FnOnce(&mut ExecutionStart)) -> ExecutionStart {
        let mut r = ExecutionStart { task: "tk-1".into(), ..Default::default() };
        f(&mut r);
        r
    }

    fn perms(mode: Option<&str>, allow: &[&str], deny: &[&str]) -> Option<PermissionsArg> {
        Some(PermissionsArg { mode: mode.map(String::from), allow: allow.iter().map(|s| s.to_string()).collect(), deny: deny.iter().map(|s| s.to_string()).collect() })
    }

    fn outside(l: &AgentLimits, r: &ExecutionStart) -> (&'static str, Option<String>, Option<usize>) {
        let o = within(l, r, "claude", RunMode::Headless).expect_err("outside the ceiling");
        (o.path, o.word.map(|w| w.as_str().to_string()), o.pos)
    }

    /// AC47: for each of the nine bound paths, a request that does not name it, one inside and one outside.
    #[test]
    fn each_bound_path_has_an_absent_an_inside_and_an_outside_case() {
        let l = limits();
        let run = |r: &ExecutionStart| within(&l, r, "claude", RunMode::Headless);
        // runtime: the request has none of its own; the run's runtime is compared
        assert!(within(&l, &start(|_| {}), "claude", RunMode::Headless).is_ok());
        assert_eq!(within(&l, &start(|_| {}), "fake", RunMode::Headless).unwrap_err().path, "runtime");
        assert_eq!(within(&AgentLimits { runtime: String::new(), ..limits() }, &start(|_| {}), "claude", RunMode::Headless).unwrap_err().path, "runtime");
        // ceiling.modes
        assert_eq!(within(&l, &start(|_| {}), "claude", RunMode::Interactive).unwrap_err().path, "ceiling.modes");
        assert_eq!(within(&l, &start(|_| {}), "claude", RunMode::Terminal).unwrap_err().path, "ceiling.modes");
        let both = AgentLimits { ceiling: AgentCeiling { modes: vec![RunMode::Headless, RunMode::Interactive], ..limits().ceiling }, ..limits() };
        assert!(within(&both, &start(|_| {}), "claude", RunMode::Interactive).is_ok());
        // ceiling.model: absent takes the ceiling's, inside equals it, outside differs
        assert_eq!(run(&start(|_| {})).unwrap().model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(run(&start(|r| r.model = Some("claude-haiku-5-5".into()))).unwrap().model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(outside(&l, &start(|r| r.model = Some("claude-opus-5-5".into()))), ("ceiling.model", None, None));
        let free = AgentLimits { ceiling: AgentCeiling { model: None, ..limits().ceiling }, ..limits() };
        assert_eq!(within(&free, &start(|r| r.model = Some("any".into())), "claude", RunMode::Headless).unwrap().model.as_deref(), Some("any"));
        assert_eq!(within(&free, &start(|_| {}), "claude", RunMode::Headless).unwrap().model, None, "a ceiling with no model adds none");
        // ceiling.permissionModes: absent is `default`, inside is listed, outside is not
        assert_eq!(run(&start(|_| {})).unwrap().permissions.unwrap().mode, None, "absent stays absent: nothing is added");
        assert_eq!(run(&start(|r| r.permissions = perms(Some("acceptEdits"), &[], &[]))).unwrap().permissions.unwrap().mode.as_deref(), Some("acceptEdits"));
        assert_eq!(outside(&l, &start(|r| r.permissions = perms(Some("plan"), &[], &[]))).0, "ceiling.permissionModes");
        let no_default = AgentLimits { ceiling: AgentCeiling { permission_modes: vec!["acceptEdits".into()], ..limits().ceiling }, ..limits() };
        assert_eq!(outside(&no_default, &start(|_| {})).0, "ceiling.permissionModes", "no mode asked means `default`, which is not listed");
        // ceiling.allow and ceiling.deny: the word and its place (from 1) in the request's list
        assert_eq!(run(&start(|_| {})).unwrap().permissions.unwrap().allow, Vec::<String>::new(), "a request with no tool gets none");
        assert_eq!(run(&start(|r| r.permissions = perms(None, &["Bash(ls:*)", "Edit"], &[]))).unwrap().permissions.unwrap().allow, ["Bash(ls:*)", "Edit"]);
        assert_eq!(outside(&l, &start(|r| r.permissions = perms(None, &["Edit", "Bash(rm:*)"], &[]))), ("ceiling.allow", Some("Bash(rm:*)".into()), Some(2)));
        let bar = AgentLimits { ceiling: AgentCeiling { allow: vec!["WebFetch".into(), "Edit".into()], ..limits().ceiling }, ..limits() };
        assert_eq!(outside(&bar, &start(|r| r.permissions = perms(None, &["Edit", "WebFetch"], &[]))), ("ceiling.deny", Some("WebFetch".into()), Some(2)), "a word the ceiling denies is outside even when it lists it");
        // budget: absent takes the ceiling's, inside stays, outside is refused, each of the three
        let got = run(&start(|_| {})).unwrap().limits.unwrap();
        assert_eq!((got.max_turns, got.max_budget_usd, got.max_seconds), (Some(10), Some(2.0), Some(600)));
        let got = run(&start(|r| r.limits = Some(LimitsArg { max_turns: Some(10), max_budget_usd: Some(0.5), max_seconds: Some(1) }))).unwrap().limits.unwrap();
        assert_eq!((got.max_turns, got.max_budget_usd, got.max_seconds), (Some(10), Some(0.5), Some(1)));
        for (over, path) in [
            (LimitsArg { max_turns: Some(11), ..Default::default() }, "budget.maxTurns"),
            (LimitsArg { max_budget_usd: Some(2.5), ..Default::default() }, "budget.maxBudgetUsd"),
            (LimitsArg { max_budget_usd: Some(f64::NAN), ..Default::default() }, "budget.maxBudgetUsd"),
            (LimitsArg { max_seconds: Some(601), ..Default::default() }, "budget.maxSeconds"),
        ] {
            assert_eq!(outside(&l, &start(|r| r.limits = Some(over))).0, path);
        }
    }

    #[test]
    fn a_request_inside_gets_the_ceilings_never_allowed_list_after_its_own_and_nothing_it_did_not_have() {
        let l = limits();
        let r = start(|r| r.permissions = perms(Some("acceptEdits"), &["Edit"], &["Bash(rm:*)", "WebFetch"]));
        let got = within(&l, &r, "claude", RunMode::Headless).unwrap();
        let p = got.permissions.unwrap();
        assert_eq!((p.mode.as_deref(), p.allow, p.deny), (Some("acceptEdits"), vec!["Edit".to_string()], vec!["Bash(rm:*)".to_string(), "WebFetch".into()]), "WebFetch is in both and once");
        assert_eq!(within(&l, &start(|_| {}), "claude", RunMode::Headless).unwrap().permissions.unwrap().deny, ["WebFetch"]);
        // everything else of the request is as it was
        let r = start(|r| {
            r.cwd = Some("/x".into());
            r.agent = Some("rev".into());
            r.effort = Some("high".into());
        });
        let got = within(&l, &r, "claude", RunMode::Headless).unwrap();
        assert_eq!((got.task.as_str(), got.cwd.as_deref(), got.agent.as_deref(), got.effort.as_deref()), ("tk-1", Some("/x"), Some("rev"), Some("high")));
        // a ceiling with no budget leaves the request's limits (or none) as they are
        let none = AgentLimits { budget: AgentBudget::default(), ..limits() };
        assert_eq!(within(&none, &start(|_| {}), "claude", RunMode::Headless).unwrap().limits, None);
        let mine = LimitsArg { max_turns: Some(99), ..Default::default() };
        assert_eq!(within(&none, &start(|r| r.limits = Some(mine.clone())), "claude", RunMode::Headless).unwrap().limits, Some(mine));
    }

    #[test]
    fn an_empty_list_allows_nothing_and_auto_and_bypass_are_never_allowed_even_when_listed() {
        let empty = AgentLimits { ceiling: AgentCeiling::default(), runtime: "claude".into(), ..Default::default() };
        assert_eq!(within(&empty, &start(|_| {}), "claude", RunMode::Headless).unwrap_err().path, "ceiling.modes");
        let l = AgentLimits { ceiling: AgentCeiling { modes: vec![RunMode::Headless], permission_modes: vec!["default".into()], ..Default::default() }, runtime: "claude".into(), ..Default::default() };
        assert!(within(&l, &start(|_| {}), "claude", RunMode::Headless).is_ok(), "no tool asked, none allowed: a run with no tool");
        assert_eq!(outside(&l, &start(|r| r.permissions = perms(None, &["Edit"], &[]))), ("ceiling.allow", Some("Edit".into()), Some(1)));
        let listed = AgentLimits { ceiling: AgentCeiling { permission_modes: vec!["auto".into(), "bypassPermissions".into(), "default".into()], ..l.ceiling.clone() }, ..l };
        for m in ["auto", "bypassPermissions"] {
            assert_eq!(outside(&listed, &start(|r| r.permissions = perms(Some(m), &[], &[]))).0, "ceiling.permissionModes", "{m}");
        }
    }

    /// The word is the owner's, and never in a report: `Debug` of a `Word` and of everything that holds one says nothing of it.
    #[test]
    fn a_word_cannot_be_printed_by_accident() {
        let o = within(&limits(), &start(|r| r.permissions = perms(None, &["Bash(CANARY-SECRET:*)"], &[])), "claude", RunMode::Headless).unwrap_err();
        assert_eq!(o.word.as_ref().map(|w| w.as_str()), Some("Bash(CANARY-SECRET:*)"));
        let shown = format!("{o:?} {:?}", o.word);
        assert!(!shown.contains("CANARY") && shown.contains("Word(..)"), "{shown}");
        assert!(within(&limits(), &start(|r| r.model = Some("CANARY-MODEL".into())), "claude", RunMode::Headless).unwrap_err().word.is_none(), "a model is a path, not a word");
    }

    /// 14.1 decision 4: the Grant's fill is cut; what the request named and the Grant kept stays.
    #[test]
    fn the_grants_fill_is_cut_after_the_grant_and_what_the_request_named_stays() {
        let eff = |allow: &[&str]| Effective { permissions: PermissionsArg { mode: None, allow: allow.iter().map(|s| s.to_string()).collect(), deny: vec![] }, limits: LimitsArg::default(), model: None, cwd: String::new() };
        let mut e = eff(&["Read", "Grep", "Glob"]);
        after_grant(&start(|_| {}), &mut e);
        assert!(e.permissions.allow.is_empty(), "a request with no tool gets none, whatever the Grant filled in");
        let mut e = eff(&["Edit"]);
        after_grant(&start(|r| r.permissions = perms(None, &["Edit", "Bash(ls:*)"], &[])), &mut e);
        assert_eq!(e.permissions.allow, ["Edit"], "the Grant cut Bash; Edit stays");
        let mut e = eff(&["Edit", "Bash(ls:*)"]);
        after_grant(&start(|r| r.permissions = perms(None, &["Bash(ls:*)", "Edit"], &[])), &mut e);
        assert_eq!(e.permissions.allow, ["Edit", "Bash(ls:*)"], "the order is the Grant's");
    }

    /// AC47: nine bound paths, three cases each (the request does not name it, is inside, is outside): 27 rows, each accepted or refused naming its path.
    #[test]
    fn the_27_cases_of_the_nine_bound_paths_are_accepted_or_refused_by_their_path() {
        // (path, case, ceiling, run's runtime, run mode, request, the path it is refused by)
        type Row = (&'static str, &'static str, AgentLimits, &'static str, RunMode, ExecutionStart, Option<&'static str>);
        let base = limits();
        let h = RunMode::Headless;
        let nothing = || start(|_| {});
        let ceil = |f: &dyn Fn(&mut AgentCeiling)| {
            let mut l = limits();
            f(&mut l.ceiling);
            l
        };
        let lim = |t: Option<u32>, usd: Option<f64>, secs: Option<u64>| start(|r| r.limits = Some(LimitsArg { max_turns: t, max_budget_usd: usd, max_seconds: secs }));
        let both_modes = ceil(&|c| c.modes = vec![RunMode::Headless, RunMode::Interactive]);
        let webfetch = ceil(&|c| c.allow = vec!["Edit".into(), "WebFetch".into()]);
        let rows: Vec<Row> = vec![
            ("runtime", "absent", base.clone(), "claude", h, nothing(), None),
            ("runtime", "inside", base.clone(), "claude", h, start(|r| r.runtime = Some("claude".into())), None),
            ("runtime", "outside", base.clone(), "fake", h, nothing(), Some("runtime")),
            ("ceiling.modes", "absent", base.clone(), "claude", h, nothing(), None),
            ("ceiling.modes", "inside", both_modes, "claude", RunMode::Interactive, nothing(), None),
            ("ceiling.modes", "outside", base.clone(), "claude", RunMode::Terminal, nothing(), Some("ceiling.modes")),
            ("ceiling.model", "absent", base.clone(), "claude", h, nothing(), None),
            ("ceiling.model", "inside", base.clone(), "claude", h, start(|r| r.model = Some("claude-haiku-5-5".into())), None),
            ("ceiling.model", "outside", base.clone(), "claude", h, start(|r| r.model = Some("claude-opus-5-5".into())), Some("ceiling.model")),
            ("ceiling.permissionModes", "absent", base.clone(), "claude", h, nothing(), None),
            ("ceiling.permissionModes", "inside", base.clone(), "claude", h, start(|r| r.permissions = perms(Some("acceptEdits"), &[], &[])), None),
            ("ceiling.permissionModes", "outside", base.clone(), "claude", h, start(|r| r.permissions = perms(Some("plan"), &[], &[])), Some("ceiling.permissionModes")),
            ("ceiling.allow", "absent", base.clone(), "claude", h, nothing(), None),
            ("ceiling.allow", "inside", base.clone(), "claude", h, start(|r| r.permissions = perms(None, &["Edit"], &[])), None),
            ("ceiling.allow", "outside", base.clone(), "claude", h, start(|r| r.permissions = perms(None, &["Bash(rm:*)"], &[])), Some("ceiling.allow")),
            ("ceiling.deny", "absent", webfetch.clone(), "claude", h, nothing(), None),
            ("ceiling.deny", "inside", webfetch.clone(), "claude", h, start(|r| r.permissions = perms(None, &["Edit"], &["Bash(rm:*)"])), None),
            ("ceiling.deny", "outside", ceil(&|c| c.deny = vec!["Edit".into()]), "claude", h, start(|r| r.permissions = perms(None, &["Edit"], &[])), Some("ceiling.deny")),
            ("budget.maxTurns", "absent", base.clone(), "claude", h, nothing(), None),
            ("budget.maxTurns", "inside", base.clone(), "claude", h, lim(Some(10), None, None), None),
            ("budget.maxTurns", "outside", base.clone(), "claude", h, lim(Some(11), None, None), Some("budget.maxTurns")),
            ("budget.maxBudgetUsd", "absent", base.clone(), "claude", h, nothing(), None),
            ("budget.maxBudgetUsd", "inside", base.clone(), "claude", h, lim(None, Some(2.0), None), None),
            ("budget.maxBudgetUsd", "outside", base.clone(), "claude", h, lim(None, Some(2.01), None), Some("budget.maxBudgetUsd")),
            ("budget.maxSeconds", "absent", base.clone(), "claude", h, nothing(), None),
            ("budget.maxSeconds", "inside", base.clone(), "claude", h, lim(None, None, Some(600)), None),
            ("budget.maxSeconds", "outside", base, "claude", h, lim(None, None, Some(601)), Some("budget.maxSeconds")),
        ];
        assert_eq!(rows.len(), 27);
        let mut bound: Vec<&str> = rows.iter().map(|r| r.0).collect();
        bound.dedup();
        let mut listed: Vec<&str> = crate::host_proto::AGENT_BOUND.to_vec();
        bound.sort();
        listed.sort();
        assert_eq!(bound, listed, "every bound path, three rows each");
        for (path, case, l, runtime, mode, req, refused) in rows {
            let got = within(&l, &req, runtime, mode).map(|_| ()).map_err(|o| o.path);
            assert_eq!(got, refused.map_or(Ok(()), Err), "{path} {case}");
        }
    }

    /// AC48: over seeded ceilings, Grants and requests (no new crate), what the three layers let through is the narrowest of them. The ceiling is
    /// applied first (`within`), then the Grant (`grant::compose`) on what `within` returned, then `after_grant`: every tool, mode, model and limit of
    /// the result is inside each layer, the never-allowed list holds every layer's, and no tool, mode or limit comes that the request did not ask for
    /// (the Grant's own limit is a cap, not a gift: it only lowers).
    #[test]
    fn a_seeded_sweep_finds_the_narrowest_of_the_ceiling_the_grant_and_the_request_and_nothing_added() {
        use crate::host::grant::compose;
        use crate::host_proto::{Grant, Task, TaskDesired, TaskObserved};
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let task = Task { id: "tk-1".into(), title: "t".into(), prompt: String::new(), cwd, repo: None, desired: TaskDesired::Active, observed: TaskObserved::New, created_at: String::new(), updated_at: String::new(), legacy: None, grant: None, plan: None, run: None, run_root: false, decided_by: None, origin: None };
        let mut seed: u64 = 0x5eed_1e57;
        let mut next = move |n: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 33) as usize) % n
        };
        let tools = ["Edit", "Bash(ls:*)", "Bash(rm:*)", "WebFetch", "Write", "mcp__a__b"];
        let modes = ["default", "acceptEdits", "plan", "auto", "bypassPermissions", "dontAsk"];
        let pick = |next: &mut dyn FnMut(usize) -> usize, from: &[&str], one_in: usize| -> Vec<String> { from.iter().filter(|_| next(one_in) == 0).map(|s| s.to_string()).collect() };
        let (mut ok, mut by_ceiling, mut by_grant) = (0, 0, 0);
        for _ in 0..8000 {
            let l = AgentLimits {
                runtime: "claude".into(),
                ceiling: AgentCeiling {
                    modes: if next(5) == 0 { vec![] } else { vec![RunMode::Headless] },
                    model: [None, Some("m1".to_string())][next(2)].clone(),
                    permission_modes: pick(&mut next, &modes, 2),
                    allow: pick(&mut next, &tools, 2),
                    deny: pick(&mut next, &tools, 3),
                },
                budget: AgentBudget { max_turns: [None, Some(5)][next(2)], max_budget_usd: [None, Some(1.0)][next(2)], max_seconds: [None, Some(60)][next(2)] },
            };
            let g = Grant {
                model: [None, Some("m1".to_string()), Some("m3".to_string())][next(3)].clone(),
                permission_modes: pick(&mut next, &modes, 2),
                allow: pick(&mut next, &tools, 3),
                deny: pick(&mut next, &tools, 3),
                limits: LimitsArg { max_turns: [None, Some(4)][next(2)], max_budget_usd: [None, Some(0.8)][next(2)], max_seconds: [None, Some(30)][next(2)] },
                ..Default::default()
            };
            let asked_mode = [None, Some(modes[next(modes.len())])][next(2)];
            let r = start(|r| {
                r.model = [None, Some("m1".to_string()), Some("m2".to_string())][next(3)].clone();
                r.permissions = perms(asked_mode, &pick(&mut next, &tools, 4).iter().map(String::as_str).collect::<Vec<_>>(), &pick(&mut next, &tools, 4).iter().map(String::as_str).collect::<Vec<_>>());
                r.limits = [None, Some(LimitsArg { max_turns: [None, Some(3), Some(9)][next(3)], max_budget_usd: [None, Some(0.5), Some(3.0)][next(3)], max_seconds: [None, Some(20), Some(90)][next(3)] })][next(2)].clone();
            });
            let Ok(inside) = within(&l, &r, "claude", RunMode::Headless) else {
                by_ceiling += 1;
                continue;
            };
            let Ok(mut eff) = compose(&task, &g, &inside, "claude", RunMode::Headless) else {
                by_grant += 1;
                continue;
            };
            after_grant(&r, &mut eff);
            ok += 1;
            let (asked, p) = (r.permissions.clone().unwrap_or_default(), eff.permissions.clone());
            let mode = p.mode.as_deref().unwrap_or("default");
            assert!(p.allow.iter().all(|t| asked.allow.contains(t) && l.ceiling.allow.contains(t) && !l.ceiling.deny.contains(t) && (g.allow.is_empty() || g.allow.contains(t))), "{l:?} {g:?} {r:?} {p:?}");
            assert!(asked.deny.iter().chain(&l.ceiling.deny).chain(&g.deny).all(|t| p.deny.contains(t)), "every layer's never-allowed tool stays: {l:?} {g:?} {r:?} {p:?}");
            assert_eq!(p.mode, asked.mode, "no mode is added");
            assert!(!NEVER_MODES.contains(&mode) && l.ceiling.permission_modes.iter().any(|m| m == mode) && (g.permission_modes.iter().any(|m| m == mode) || (g.permission_modes.is_empty() && mode == "default")));
            assert!(eff.model.is_none() || eff.model == r.model || eff.model == l.ceiling.model || eff.model == g.model);
            assert!([&l.ceiling.model, &g.model, &r.model].iter().all(|m| m.is_none() || **m == eff.model), "a model named by a layer is the model: {l:?} {g:?} {r:?}");
            let a = r.limits.clone().unwrap_or_default();
            for (got, layers) in [
                (eff.limits.max_turns.map(f64::from), [l.budget.max_turns.map(f64::from), g.limits.max_turns.map(f64::from), a.max_turns.map(f64::from)]),
                (eff.limits.max_budget_usd, [l.budget.max_budget_usd, g.limits.max_budget_usd, a.max_budget_usd]),
                (eff.limits.max_seconds.map(|x| x as f64), [l.budget.max_seconds.map(|x| x as f64), g.limits.max_seconds.map(|x| x as f64), a.max_seconds.map(|x| x as f64)]),
            ] {
                assert!(layers.iter().flatten().all(|cap| got.is_some_and(|x| x <= *cap)), "each limit is at most each layer's: {got:?} {layers:?}");
                assert!(got.is_none_or(|x| layers.iter().flatten().any(|v| *v == x)), "no limit comes from nowhere: {got:?} {layers:?}");
            }
        }
        assert!(ok > 20 && by_ceiling > 20 && by_grant > 20, "the sweep reaches every answer: {ok} through, {by_ceiling} refused by the ceiling, {by_grant} by the Grant");
    }
}
