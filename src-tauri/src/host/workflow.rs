//! What makes a workflow or a role sound (Phase 4, W1; docs/p4-workflow-spec.md section 4b). Everything here is checked at the door, because
//! a workflow is what the engine (W2) will run and a role's words go into a prompt: the sizes are bounded, the names the engine will use to
//! find a file are plain, and a step can only name a role that exists.
use crate::host::tasks::hidden;
use crate::host_proto::*;
use std::collections::HashSet;

/// The step id of a stage's fixer Task: the one for the findings, and the one for checks that are not met. No step of a workflow can have
/// either id.
pub const FIXER: &str = ".fix";
pub const CHECK_FIXER: &str = ".checkfix";

/// Whether a Task of this step is a fixer's: it runs as the fixer of the stage's fix loop.
pub fn is_fixer_step(step: &str) -> bool {
    step == FIXER || step == CHECK_FIXER
}

pub const ROLES_MAX: usize = 64;
pub const WORKFLOWS_MAX: usize = 200;
const ID_MAX: usize = 64;
const NAME_MAX: usize = 120;
const STAGE_CHECKS_MAX: usize = 10;
const CHECK_NAME_MAX: usize = 40;
const SUMMARY_MAX: usize = 300;
const INSTRUCTION_MAX: usize = 8 * 1024;
const ROLE_FIELD_MAX: usize = 2 * 1024;
/// A role as JSON: so that every role the host holds can be listed in one frame (64 of them are under 1 MiB).
const ROLE_BYTES_MAX: usize = 12 * 1024;
const LIST_MAX: usize = 32;
const LIST_ITEM_MAX: usize = 100;
const SKILLS_MAX: usize = 16;
const STAGES_MAX: usize = 30;
const STEPS_MAX: usize = 20;
const TASK_MAX: usize = 8 * 1024;
const DESCRIPTION_MAX: usize = 2000;
const GATE_MAX: usize = 200;
const WORKFLOW_BYTES_MAX: usize = 256 * 1024;
pub const MAX_FIX_ROUNDS: u32 = 5;

fn one_line(s: &str) -> bool {
    !s.chars().any(|c| c.is_control() || crate::host::steprun::is_format(c))
}

/// A workflow's, stage's, role's or gate's name: nothing `hidden` refuses, but for what makes an emoji. U+FE0E and U+FE0F stay after a pictograph
/// (or a keycap's base, before U+20E3), U+200D between two pictographs. U+3164 and the rest that looks like nothing stay refused.
fn clear_name(s: &str) -> bool {
    let pictograph = |c: char| {
        matches!(c, '\u{a9}' | '\u{ae}' | '\u{203c}' | '\u{2049}' | '\u{2122}' | '\u{2139}' | '\u{2194}'..='\u{21aa}' | '\u{231a}'..='\u{23ff}' | '\u{24c2}'
            | '\u{25aa}'..='\u{27bf}' | '\u{2934}' | '\u{2935}' | '\u{2b05}'..='\u{2b55}' | '\u{3030}' | '\u{303d}' | '\u{3297}' | '\u{3299}' | '\u{1f000}'..='\u{1faff}')
    };
    let mut chars = s.chars().peekable();
    let mut prev = ' ';
    while let Some(c) = chars.next() {
        let next = chars.peek().copied().unwrap_or(' ');
        let of_emoji = match c {
            '\u{fe0e}' | '\u{fe0f}' => pictograph(prev) || (matches!(prev, '0'..='9' | '#' | '*') && next == '\u{20e3}'),
            '\u{200d}' => (pictograph(prev) || prev == '\u{fe0f}') && pictograph(next),
            _ => false,
        };
        if !of_emoji && hidden(c.encode_utf8(&mut [0; 4])) {
            return false;
        }
        prev = c;
    }
    true
}

/// What two names of workflows, or of the stages of one, are compared by: not case, and not the joiner and selectors of emoji, which
/// leave two names looking the same.
pub(crate) fn name_key(name: &str) -> String {
    name.trim().chars().filter(|c| !matches!(c, '\u{200d}' | '\u{fe0e}' | '\u{fe0f}')).collect::<String>().to_lowercase()
}

/// An id: letters, digits, `-` and `_`.
pub fn plain_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= ID_MAX && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A word that is safe to put in a command line or a path: one line, no leading `-` or `.`, no separator.
pub fn plain_word(s: &str) -> bool {
    !s.is_empty() && s.len() <= LIST_ITEM_MAX && !s.starts_with(['-', '.']) && one_line(s) && !s.contains(['/', '\\', ':'])
}

fn list(what: &str, items: &[String], word: fn(&str) -> bool) -> Result<(), String> {
    if items.len() > LIST_MAX {
        return Err(format!("{what} has at most {LIST_MAX} entries"));
    }
    if let Some(bad) = items.iter().find(|i| !word(i)) {
        return Err(format!("{what} has an entry that is not plain: {:?}", bad.chars().take(40).collect::<String>()));
    }
    Ok(())
}

pub fn validate_role(r: &Role) -> Result<(), String> {
    if !plain_id(&r.id) {
        return Err(format!("a role id is letters, digits, - and _ (1 to {ID_MAX})"));
    }
    if r.name.trim().is_empty() || r.name.chars().count() > NAME_MAX || !clear_name(&r.name) {
        return Err(format!("the name of role {} is 1 to {NAME_MAX} characters on one line, with no hidden character", r.id));
    }
    if r.summary.chars().count() > SUMMARY_MAX || !one_line(&r.summary) {
        return Err(format!("the summary of role {} is at most {SUMMARY_MAX} characters on one line", r.id));
    }
    if r.instruction.len() > INSTRUCTION_MAX {
        return Err(format!("the instruction of role {} is at most {INSTRUCTION_MAX} bytes", r.id));
    }
    for (what, text) in [("inputs", &r.inputs), ("outputs", &r.outputs), ("done", &r.done)] {
        if text.len() > ROLE_FIELD_MAX {
            return Err(format!("{what} of role {} is at most {ROLE_FIELD_MAX} bytes", r.id));
        }
    }
    // model and effort reach `claude --model` and `--effort`: a word, never a flag
    for (what, v) in [("model", &r.model), ("effort", &r.effort)] {
        let word = |v: &str| !v.is_empty() && v.len() <= 64 && !v.starts_with('-') && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '[' | ']'));
        if v.as_deref().is_some_and(|v| !word(v)) {
            return Err(format!("the {what} of role {} is not a plain word", r.id));
        }
    }
    let hint = |s: &str| !s.trim().is_empty() && s.len() <= LIST_ITEM_MAX && one_line(s) && !s.starts_with('-');
    list("mcp", &r.mcp, hint).map_err(|e| format!("role {}: {e}", r.id))?;
    list("avoidMcp", &r.avoid_mcp, hint).map_err(|e| format!("role {}: {e}", r.id))?;
    list("keys", &r.keys, hint).map_err(|e| format!("role {}: {e}", r.id))?;
    if let Some(skills) = &r.skills {
        if skills.len() > SKILLS_MAX {
            return Err(format!("role {} has at most {SKILLS_MAX} skills", r.id));
        }
        for s in skills {
            if s.scope != "iketerm" && s.scope != "global" {
                return Err(format!("a skill of role {} is of the scope iketerm or global", r.id));
            }
            // the engine finds the skill's file by this name: no path in it
            if !plain_word(&s.name) {
                return Err(format!("a skill of role {} has a name that is not plain", r.id));
            }
        }
    }
    if serde_json::to_string(r).map_err(|e| e.to_string())?.len() > ROLE_BYTES_MAX {
        return Err(format!("role {} is more than {ROLE_BYTES_MAX} bytes", r.id));
    }
    Ok(())
}

/// A workflow is sound when its parts are within bounds and every role it names (a step's, a fixer) is one of `roles`.
pub fn validate_workflow(w: &Workflow, role_exists: &dyn Fn(&str) -> bool) -> Result<(), String> {
    validate_stages(w, role_exists)?;
    takes_no_condition(w)
}

/// A condition and a retry are a graph's alone (16.2, 17.1): a stage chain that is sent with one, or holds one because it was changed under
/// the host, is refused.
pub fn takes_no_condition(w: &Workflow) -> Result<(), String> {
    if w.stages.iter().any(|s| s.condition.is_some()) || has_retry(&w.stages) {
        return Err(crate::lang::tr("chuỗi giai đoạn không nhận điều kiện hay tự thử lại", "a stage chain takes no condition and no retry"));
    }
    Ok(())
}

/// Whether a step of `stages` has a retry policy.
pub fn has_retry(stages: &[Stage]) -> bool {
    stages.iter().any(|s| s.steps.iter().any(|p| p.retry.is_some()))
}

/// What a retry policy has to be (17.1). Asked when a graph is saved, and again at every start and "Chạy tiếp", as `conditions_ok` is.
pub fn retries_ok(stages: &[Stage]) -> Result<(), String> {
    for s in stages {
        for (p, retry) in s.steps.iter().filter_map(|p| p.retry.map(|r| (p, r))) {
            let refuse = |vi: &str, en: &str| Err(crate::lang::tr(format!("giai đoạn {}, bước {}: {vi}", s.id, p.id), format!("stage {}, step {}: {en}", s.id, p.id)));
            if s.mode == StageMode::Manual {
                return refuse("giai đoạn làm tay không tự thử lại", "a manual stage tries nothing again");
            }
            if !retry_fits(&retry) {
                return refuse("tự thử lại thêm từ 1 đến 3 lần, chờ từ 0 đến 600 giây", "a step is tried again 1 to 3 times more, after 0 to 600 seconds");
            }
        }
    }
    Ok(())
}

/// Whether a policy is inside its bounds. One read from what is kept of a run is asked this again: outside them it is no policy.
pub(in crate::host) fn retry_fits(retry: &Retry) -> bool {
    (1..=RETRY_EXTRA_MAX).contains(&retry.extra) && retry.wait <= RETRY_WAIT_MAX
}

const RETRY_EXTRA_MAX: u32 = 3;
pub(in crate::host) const RETRY_WAIT_MAX: u32 = 600;

/// A check of a check list by its name, as a stage names it (11.3).
fn check_name_ok(n: &str) -> bool {
    !n.is_empty() && n == n.trim() && n.chars().count() <= CHECK_NAME_MAX && !hidden(n)
}

/// What a stage with a condition has to be (16.2). Asked when a graph is saved, and again at every start and "Chạy tiếp": the record or the
/// snapshot may have been changed under the host.
pub fn conditions_ok(stages: &[Stage]) -> Result<(), String> {
    for (i, s) in stages.iter().enumerate() {
        let Some(condition) = &s.condition else { continue };
        // by its id, as every sentence here: a refused start is written down, and a name is the owner's own text
        let refuse = |vi: &str, en: &str| Err(crate::lang::tr(format!("giai đoạn {}: {vi}", s.id), format!("stage {}: {en}", s.id)));
        if !s.gate.is_empty() || s.push || s.mode == StageMode::Manual || !s.checks.is_empty() {
            return refuse("đã có điều kiện thì không được có nút duyệt, push, kiểm tra bắt buộc hay làm tay", "a stage with a condition has no approval, no push and no required check, and is not manual");
        }
        let earlier = |id: &str| stages[..i].iter().find(|x| x.id == id);
        let ok = match condition {
            Condition::Stage { stage, .. } => earlier(stage).is_some(),
            Condition::Findings { stage, step, n, .. } => {
                let Some(named) = earlier(stage).filter(|x| step.as_ref().is_none_or(|p| x.steps.iter().any(|q| q.id == *p))) else {
                    return refuse("điều kiện phải nói về một giai đoạn đứng trước, và một bước của giai đoạn đó", "the condition names an earlier stage, and a step of that stage");
                };
                if named.mode == StageMode::Manual || !(1..=99).contains(n) {
                    return refuse("điều kiện đếm lỗi của một giai đoạn không làm tay, từ 1 đến 99", "the condition counts the findings of a stage that is not manual, from 1 to 99");
                }
                true
            }
            Condition::Check { check, .. } => {
                if !check_name_ok(check) {
                    return refuse("tên kiểm tra trong điều kiện không hợp lệ", "the condition does not name a check");
                }
                true
            }
        };
        if !ok {
            return refuse("điều kiện phải nói về một giai đoạn đứng trước", "the condition names an earlier stage");
        }
    }
    Ok(())
}

/// The rules of the stages themselves, of a stage chain and of a graph in the stage form alike.
pub fn validate_stages(w: &Workflow, role_exists: &dyn Fn(&str) -> bool) -> Result<(), String> {
    if !plain_id(&w.id) {
        return Err(format!("a workflow id is letters, digits, - and _ (1 to {ID_MAX})"));
    }
    if w.name.trim().is_empty() || w.name.chars().count() > NAME_MAX || !clear_name(&w.name) {
        return Err(format!("the name of a workflow is 1 to {NAME_MAX} characters on one line, with no hidden character"));
    }
    if w.description.chars().count() > DESCRIPTION_MAX {
        return Err(format!("the description of a workflow is at most {DESCRIPTION_MAX} characters"));
    }
    if w.stages.is_empty() || w.stages.len() > STAGES_MAX {
        return Err(format!("a workflow has 1 to {STAGES_MAX} stages, this has {}", w.stages.len()));
    }
    let (mut stage_ids, mut stage_names) = (HashSet::new(), HashSet::new());
    for s in &w.stages {
        if !plain_id(&s.id) || !stage_ids.insert(s.id.as_str()) {
            return Err(format!("a stage id is letters, digits, - and _, and used once (at {:?})", s.id.chars().take(40).collect::<String>()));
        }
        if s.name.trim().is_empty() || s.name.chars().count() > NAME_MAX || !clear_name(&s.name) {
            return Err(format!("the name of stage {} is 1 to {NAME_MAX} characters on one line, with no hidden character", s.id));
        }
        if !stage_names.insert(name_key(&s.name)) {
            return Err(format!("two stages are named {}", s.name.trim()));
        }
        if s.steps.is_empty() || s.steps.len() > STEPS_MAX {
            return Err(format!("stage {} has 1 to {STEPS_MAX} steps, this has {}", s.id, s.steps.len()));
        }
        let mut step_ids = HashSet::new();
        for p in &s.steps {
            if !plain_id(&p.id) || !step_ids.insert(p.id.as_str()) {
                return Err(format!("a step id of stage {} is letters, digits, - and _, and used once", s.id));
            }
            if !role_exists(&p.role) {
                return Err(format!("step {} of stage {} names the role {:?}, which is not there", p.id, s.id, p.role.chars().take(40).collect::<String>()));
            }
            if p.task.trim().is_empty() || p.task.len() > TASK_MAX {
                return Err(format!("the task of step {} of stage {} is 1 to {TASK_MAX} bytes", p.id, s.id));
            }
        }
        if let Some(f) = &s.fix_loop {
            if !role_exists(&f.fixer) {
                return Err(format!("the fixer of stage {} names a role that is not there", s.id));
            }
            if f.max == 0 || f.max > MAX_FIX_ROUNDS {
                return Err(format!("the fix loop of stage {} runs 1 to {MAX_FIX_ROUNDS} times", s.id));
            }
        }
        // names of a check list (11.3), kept exactly as they were sent
        let mut names = HashSet::new();
        if s.checks.len() > STAGE_CHECKS_MAX || !s.checks.iter().all(|n| check_name_ok(n) && names.insert(n.trim().to_lowercase())) {
            return Err(format!("stage {}: at most {STAGE_CHECKS_MAX} checks, each named once, 1 to {CHECK_NAME_MAX} characters on one line", s.id));
        }
        if s.gate.chars().count() > GATE_MAX || !clear_name(&s.gate) {
            return Err(format!("the gate of stage {} is at most {GATE_MAX} characters on one line, with no hidden character", s.id));
        }
    }
    if serde_json::to_string(w).map_err(|e| e.to_string())?.len() > WORKFLOW_BYTES_MAX {
        return Err(format!("a workflow is at most {WORKFLOW_BYTES_MAX} bytes"));
    }
    Ok(())
}

/// On a host that runs no checks (a system or a processor it cannot fence them on) a stage must never read as checked: a workflow with
/// stage checks is not started there, not gone on with, and no stage of it ends.
pub fn checks_not_run(w: &Workflow) -> Result<(), String> {
    let Some(s) = w.stages.iter().find(|s| !s.checks.is_empty()) else { return Ok(()) };
    Err(crate::lang::tr(format!("giai đoạn {}: host này chưa chạy được kiểm tra của giai đoạn", s.id), format!("stage {}: this host does not run a stage's checks yet", s.id)))
}

/// The ids of the roles a workflow uses: its steps' and its fixers'.
pub fn roles_used(w: &Workflow) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for s in &w.stages {
        for id in s.steps.iter().map(|p| &p.role).chain(s.fix_loop.iter().map(|f| &f.fixer)) {
            if !out.contains(id) {
                out.push(id.clone());
            }
        }
    }
    out
}

/// A command pattern an extension may ask for: `Bash(...)` with something in it that is not every command, one line, at most 200 bytes.
fn command_pattern(c: &str) -> bool {
    let inner = c.strip_prefix("Bash(").and_then(|x| x.strip_suffix(')')).map(str::trim);
    c.len() <= 200 && one_line(c) && crate::host::runtime::claude::sandbox::one_rule(c) && inner.is_some_and(|i| !i.is_empty() && i != "*" && i != ":*")
}

/// Where an extension came from, as kept on the host and shown: a path or a git URL with no password or token in it. `https://` and
/// `ssh://` URLs with credentials before the host are refused rather than kept (`ssh://git@host` and `git@host:repo` name a user only).
pub fn source_without_secret(s: &str) -> bool {
    let authority = |rest: &str| rest.split('/').next().unwrap_or("").to_string();
    if let Some(rest) = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")) {
        return !authority(rest).contains('@');
    }
    if let Some(rest) = s.strip_prefix("ssh://") {
        return !authority(rest).split('@').next().is_some_and(|user| authority(rest).contains('@') && user.contains(':'));
    }
    true
}

/// What makes `iketerm-extension.json` sound: schema 1, a plain dotted id, short one-line words, permissions the host knows.
pub fn validate_manifest(m: &ExtManifest) -> Result<(), String> {
    if m.schema != 1 {
        return Err(format!("an extension manifest of schema {} is not one this host reads (it reads 1)", m.schema));
    }
    let id_ok = !m.id.is_empty() && m.id.len() <= ID_MAX && m.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-') && !m.id.starts_with(['.', '-']);
    if !id_ok {
        return Err(format!("an extension id is lowercase letters, digits, . and - (1 to {ID_MAX})"));
    }
    if m.name.trim().is_empty() || m.name.len() > NAME_MAX || !one_line(&m.name) {
        return Err(format!("an extension name is one line of 1 to {NAME_MAX} bytes"));
    }
    if m.version.is_empty() || m.version.len() > 40 || !m.version.chars().all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c)) {
        return Err("an extension version is letters, digits, . - and + (1 to 40)".into());
    }
    if m.description.len() > DESCRIPTION_MAX {
        return Err(format!("an extension description is at most {DESCRIPTION_MAX} bytes"));
    }
    if m.contributes.workflows.len() > 20 {
        return Err("an extension adds at most 20 workflows".into());
    }
    let p = &m.permissions;
    if !["read", "edit", "run"].contains(&p.level.as_str()) {
        return Err("the level of an extension is read, edit or run".into());
    }
    if p.level != "run" && !p.commands.is_empty() {
        return Err("commands are asked for at the level run only".into());
    }
    if p.commands.len() > LIST_MAX || p.network.len() > LIST_MAX || p.env.len() > LIST_MAX {
        return Err(format!("an extension asks for at most {LIST_MAX} commands, domains and variables each"));
    }
    if let Some(c) = p.commands.iter().find(|c| !crate::host::runtime::claude::sandbox::one_rule(c)) {
        return Err(crate::host::runtime::claude::sandbox::not_one_rule_text(c));
    }
    if let Some(c) = p.commands.iter().find(|c| !command_pattern(c)) {
        return Err(format!("{} is not a command pattern like Bash(npm test)", c.chars().take(60).collect::<String>()));
    }
    let domain = |d: &str| !d.is_empty() && d.len() <= 253 && d.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) && d.contains('.');
    if let Some(d) = p.network.iter().find(|d| !domain(d)) {
        return Err(format!("{} is not a domain like api.example.com", d.chars().take(60).collect::<String>()));
    }
    let var = |v: &str| !v.is_empty() && v.len() <= 100 && !v.starts_with(|c: char| c.is_ascii_digit()) && v.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    if let Some(v) = p.env.iter().find(|v| !var(v)) {
        return Err(format!("{} is not an environment variable name like API_TOKEN", v.chars().take(60).collect::<String>()));
    }
    if let Some(a) = p.actions.iter().find(|a| !["task", "run"].contains(&a.as_str())) {
        return Err(format!("{} is not an action: an extension asks for task or run", a.chars().take(40).collect::<String>()));
    }
    if let Some(r) = &m.contributes.reactions {
        if !safe_path(&r.module) {
            return Err("the reactions module is a path in the extension's folder".into());
        }
        if r.on.is_empty() || r.on.len() > EVENTS.len() {
            return Err("reactions are run on one event or more".into());
        }
        if let Some(e) = r.on.iter().find(|e| !EVENTS.contains(&e.as_str())) {
            return Err(format!("{} is not an event reactions run on ({})", e.chars().take(40).collect::<String>(), EVENTS.join(", ")));
        }
    } else if !p.actions.is_empty() || !m.contributes.panels.is_empty() {
        return Err("actions and panels come with a module (contributes.reactions)".into());
    }
    if m.contributes.panels.len() > 4 {
        return Err("an extension has at most 4 panels".into());
    }
    let mut ids = HashSet::new();
    for p in &m.contributes.panels {
        if !plain_id(&p.id) || !ids.insert(p.id.as_str()) {
            return Err("a panel id is letters, digits, - and _, once in an extension".into());
        }
        if p.title.trim().is_empty() || p.title.chars().count() > 80 || !one_line(&p.title) {
            return Err("a panel title is one line of 1 to 80 characters".into());
        }
        if p.places.is_empty() || p.places.iter().any(|x| x != "run" && x != "tab") {
            return Err(format!("the panel {} is shown in run, tab or both", p.id));
        }
    }
    check_mcp(m)
}

/// How big a reactions module may be: it goes to the host base64, in one frame of at most 1 MiB.
pub const MODULE_MAX: usize = 512 * 1024;

/// The events of a workflow run an extension's reactions may be run on (G3).
pub const EVENTS: &[&str] = &["wfrun.started", "wfrun.step", "wfrun.done", "wfrun.failed", "wfrun.cancelled", "wfrun.gate"];

/// A relative path with no `..`, no leading `/` or `\\`, and no drive: a file in the extension's folder.
fn safe_path(p: &str) -> bool {
    !p.is_empty() && p.len() <= 200 && one_line(p) && !p.starts_with(['/', '\\']) && !p.contains(':') && p.split(['/', '\\']).all(|c| !c.is_empty() && c != ".." && c != ".")
}

/// The host of an `https://` URL, with no user, password or port.
pub fn https_host(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.contains('@') {
        return None;
    }
    let host = authority.split(':').next()?;
    (!host.is_empty()).then_some(host)
}

/// The `${VAR}` names in a header value, or none when the value holds anything but those and a short plain word (`Bearer `): a literal
/// token is never kept.
fn header_vars(v: &str) -> Option<Vec<String>> {
    let (mut vars, mut rest, mut s) = (vec![], String::new(), v);
    while let Some(i) = s.find("${") {
        rest.push_str(&s[..i]);
        let end = s[i..].find('}')? + i;
        vars.push(s[i + 2..end].to_string());
        s = &s[end + 1..];
    }
    rest.push_str(s);
    (!vars.is_empty() && rest.len() <= 20 && rest.chars().all(|c| c.is_ascii_alphabetic() || c == ' ')).then_some(vars)
}

fn check_mcp(m: &ExtManifest) -> Result<(), String> {
    let p = &m.permissions;
    if m.contributes.mcp.len() > 8 {
        return Err("an extension adds at most 8 MCP servers".into());
    }
    let mut names = HashSet::new();
    for s in &m.contributes.mcp {
        if !plain_id(&s.name) || !names.insert(s.name.as_str()) {
            return Err("an MCP server name is letters, digits, - and _, once in an extension".into());
        }
        if s.kind != "http" && s.kind != "sse" {
            return Err(format!("the MCP server {} is http or sse: an extension runs no program", s.name));
        }
        let host = (s.url.len() <= 500 && one_line(&s.url)).then(|| https_host(&s.url)).flatten();
        let Some(host) = host else { return Err(format!("the MCP server {} has an https:// URL with no user or password in it", s.name)) };
        if !p.network.iter().any(|d| d.eq_ignore_ascii_case(host)) {
            return Err(format!("the MCP server {} reaches {host}, which the extension did not ask for in network", s.name));
        }
        if s.headers.len() > 8 {
            return Err(format!("the MCP server {} has at most 8 headers", s.name));
        }
        for (k, v) in &s.headers {
            if k.is_empty() || k.len() > 100 || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Err(format!("{} is not a header name", k.chars().take(40).collect::<String>()));
            }
            let Some(vars) = header_vars(v) else {
                return Err(format!("the header {k} of {} holds a value: it may only name variables, as Bearer ${{TOKEN}}", s.name));
            };
            if let Some(x) = vars.iter().find(|x| !p.env.contains(x)) {
                return Err(format!("the header {k} of {} names {x}, which the extension did not ask for in env", s.name));
            }
        }
    }
    Ok(())
}

/// The `--mcp-config` of a step of an extension's workflow: the servers of the extension its role names in `mcp`, or none.
pub fn step_mcp_config(servers: &[ExtMcp], role: &Role) -> Option<String> {
    let mut out = serde_json::Map::new();
    for s in servers.iter().filter(|s| role.mcp.contains(&s.name)) {
        let mut v = serde_json::json!({ "type": s.kind, "url": s.url });
        if !s.headers.is_empty() {
            v["headers"] = serde_json::json!(s.headers);
        }
        out.insert(s.name.clone(), v);
    }
    (!out.is_empty()).then(|| serde_json::json!({ "mcpServers": out }).to_string())
}

/// Whether a run of an extension's workflow, started with `p`, stays within what the user approved for the extension. The three levels are
/// the shapes the Run dialog sends. None given, or anything else, is refused.
pub fn within_extension(p: Option<&PermissionsArg>, ok: &ExtPermissions) -> Result<(), String> {
    // the Desktop always sends permissions; none would leave the steps to the user's own Claude settings
    let Some(p) = p else { return Err("an extension's workflow runs with permissions given".into()) };
    let mode = p.mode.as_deref().filter(|m| *m != "default");
    let all = |list: &[String], of: &[&str]| list.iter().all(|x| of.contains(&x.as_str()));
    let has = |list: &[String], of: &[&str]| of.iter().all(|x| list.iter().any(|y| y == x));
    let level = match mode {
        None if all(&p.allow, &["Read", "Grep", "Glob"]) && has(&p.deny, &["Bash", "Edit", "Write", "NotebookEdit"]) => "read",
        None if p.allow.is_empty() && p.deny.is_empty() => "read",
        Some("acceptEdits") if p.allow.is_empty() && has(&p.deny, &["Bash"]) => "edit",
        Some("acceptEdits") if !p.allow.is_empty() && p.allow.iter().all(|c| command_pattern(c)) => "run",
        _ => return Err("an extension's workflow runs at read, edit or run, with commands it asked for".into()),
    };
    let rank = |l: &str| ["read", "edit", "run"].iter().position(|x| *x == l).unwrap_or(0);
    if rank(level) > rank(&ok.level) {
        return Err(format!("the extension may run at {} at most, not {level}", ok.level));
    }
    if let Some(c) = p.allow.iter().find(|c| level == "run" && !ok.commands.contains(c)) {
        return Err(format!("the extension did not ask for {c}"));
    }
    Ok(())
}

pub fn summary(w: &Workflow) -> WorkflowSummary {
    WorkflowSummary {
        id: w.id.clone(),
        name: w.name.clone(),
        description: w.description.clone(),
        stages: w.stages.len() as u32,
        steps: w.stages.iter().map(|s| s.steps.len() as u32).sum(),
        builtin: w.builtin.unwrap_or(false),
        extension: None,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn role(id: &str) -> Role {
        Role { id: id.into(), name: format!("Role {id}"), ..Default::default() }
    }

    pub fn flow() -> Workflow {
        Workflow {
            id: "wf-1".into(),
            name: "Ship".into(),
            description: String::new(),
            stages: vec![Stage {
                condition: None,
                checks: Default::default(),
                id: "s1".into(),
                name: "Build".into(),
                arrangement: Arrangement::Sequence,
                mode: StageMode::Auto,
                steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: "Do {{task}}".into() }],
                fix_loop: Some(FixLoop { fixer: "dev".into(), max: 2 }),
                gate: "Review".into(),
                push: false,
            }],
            builtin: None,
        }
    }

    fn here(id: &str) -> bool {
        id == "dev"
    }

    #[test]
    fn a_name_keeps_its_emoji_and_takes_nothing_that_looks_like_nothing() {
        for good in ["\u{2699}\u{fe0f} Build", "\u{1f468}\u{200d}\u{1f4bb} Dev", "\u{1f469}\u{1f3fd}\u{200d}\u{1f4bb}", "\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}", "1\u{fe0f}\u{20e3} Plan", "\u{a9}\u{fe0f}", "\u{2764}\u{fe0f}\u{200d}\u{1f525}", "\u{1f468}\u{200d}\u{2695}\u{fe0f}", "Ki\u{1ec3}m th\u{1eed}"] {
            assert!(clear_name(good), "{good:?}");
        }
        for bad in ["de\u{200d}v", "d\u{fe0f}ev", "\u{111}\u{200d}", "\u{200d}x", "a \u{fe0f}", "\u{2699}\u{200d}\u{200d}x", "Bui\u{3164}ld", "a\u{200b}", "a\u{200c}b", "a\u{202e}b", "a\u{a0}b", "a\nb", "x\u{e0067}", "\u{2800}", "a\u{2014}\u{200d}b", "\u{4e2d}\u{200d}\u{6587}", "\u{ff21}\u{fe0f}", "\u{2699}\u{200d}", "\u{2699}\u{200d}a", "v1\u{fe0f}", "\u{2699}\u{fe00}"] {
            assert!(!clear_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_sound_workflow_passes_and_names_the_roles_it_uses() {
        assert!(validate_workflow(&flow(), &here).is_ok());
        let mut checked = flow();
        checked.stages[0].checks = vec!["test".into()];
        // kept on every host: one that runs no checks refuses the run of it
        validate_workflow(&checked, &here).unwrap();
        let refused = checks_not_run(&checked).unwrap_err();
        assert!(refused.contains("chưa chạy được") || refused.contains("does not run"), "{refused}");
        let mut many: Vec<String> = (0..11).map(|i| format!("c{i}")).collect();
        for bad in [vec!["a\u{200b}b".into()], vec!["a".into(), "A".into()], vec![String::new()], vec![" a".into()], vec!["a ".into()], vec!["x".repeat(41)], std::mem::take(&mut many)] {
            checked.stages[0].checks = bad.clone();
            assert!(validate_workflow(&checked, &here).unwrap_err().contains("checks, each"), "{bad:?}");
        }
        let mut emoji = flow();
        for good in ["\u{2699}\u{fe0f} Build", "\u{1f468}\u{200d}\u{1f4bb} Build"] {
            emoji.stages[0].name = good.into();
            assert!(validate_workflow(&emoji, &here).is_ok(), "{good:?}");
        }
        for bad in ["Bui\u{3164}ld", "Bui\u{2800}ld", "Bui\u{a0}ld", "Bui\u{2028}ld", "Bui\u{e0067}ld", "Bui\u{200d}ld"] {
            emoji.stages[0].name = bad.into();
            assert!(validate_workflow(&emoji, &here).unwrap_err().contains("hidden"), "{bad:?}");
        }
        for unseen in [|w: &mut Workflow| w.name = "Sh\u{3164}ip".into(), |w: &mut Workflow| w.stages[0].gate = "Rev\u{3164}iew".into()] {
            let mut bad = flow();
            unseen(&mut bad);
            assert!(validate_workflow(&bad, &here).unwrap_err().contains("hidden"));
        }
        assert!(validate_role(&Role { name: "de\u{fe0f}v".into(), ..role("dev") }).unwrap_err().contains("hidden"));
        // no checks is no key, so the hash of what was approved before the field is the same, and an older host reads it
        assert!(serde_json::to_value(flow()).unwrap()["stages"][0].get("checks").is_none());
        assert_eq!(roles_used(&flow()), ["dev"]);
        assert_eq!((summary(&flow()).stages, summary(&flow()).steps), (1, 1));
    }

    #[test]
    fn a_workflow_that_could_not_run_is_refused_with_the_reason() {
        let bad = |f: &dyn Fn(&mut Workflow)| {
            let mut w = flow();
            f(&mut w);
            validate_workflow(&w, &here).unwrap_err()
        };
        assert!(bad(&|w| w.name = " ".into()).contains("name"));
        assert!(bad(&|w| w.id = "a/b".into()).contains("id"));
        assert!(bad(&|w| w.stages.clear()).contains("stages"));
        assert!(bad(&|w| w.stages[0].steps.clear()).contains("steps"));
        assert!(bad(&|w| w.stages[0].steps[0].role = "ghost".into()).contains("not there"));
        assert!(bad(&|w| w.stages[0].steps[0].task = " ".into()).contains("task"));
        assert!(bad(&|w| w.stages[0].steps[0].task = "x".repeat(TASK_MAX + 1)).contains("task"));
        assert!(bad(&|w| w.stages[0].fix_loop = Some(FixLoop { fixer: "ghost".into(), max: 1 })).contains("fixer"));
        assert!(bad(&|w| w.stages[0].fix_loop = Some(FixLoop { fixer: "dev".into(), max: 0 })).contains("fix loop"));
        assert!(bad(&|w| w.stages[0].fix_loop = Some(FixLoop { fixer: "dev".into(), max: 6 })).contains("fix loop"));
        assert!(bad(&|w| w.stages[0].gate = "a\nb".into()).contains("gate"));
        let two = |w: &mut Workflow| {
            let mut s = w.stages[0].clone();
            s.id = "s2".into();
            s.name = " build ".into();
            w.stages.push(s);
        };
        assert!(bad(&two).contains("two stages are named"), "names are the same without case and edge spaces");
        // one emoji with and without its selector
        let looks = |w: &mut Workflow| {
            let mut s = w.stages[0].clone();
            s.id = "s2".into();
            w.stages[0].name = "Ship \u{2699}".into();
            s.name = "Ship \u{2699}\u{fe0f}".into();
            w.stages.push(s);
        };
        assert!(bad(&looks).contains("two stages are named"), "two names that look the same are one");
        let dup_step = |w: &mut Workflow| {
            let p = w.stages[0].steps[0].clone();
            w.stages[0].steps.push(p);
        };
        assert!(bad(&dup_step).contains("used once"));
        let many = |w: &mut Workflow| {
            for i in 0..STEPS_MAX {
                w.stages[0].steps.push(WorkflowStep { retry: None, id: format!("x{i}"), role: "dev".into(), task: "t".into() });
            }
        };
        assert!(bad(&many).contains("steps"));
    }

    #[test]
    fn a_role_is_held_to_what_the_engine_will_do_with_it() {
        assert!(validate_role(&role("dev")).is_ok());
        let bad = |f: &dyn Fn(&mut Role)| {
            let mut r = role("dev");
            f(&mut r);
            validate_role(&r).unwrap_err()
        };
        assert!(bad(&|r| r.id = "../x".into()).contains("id"));
        assert!(bad(&|r| r.name = "".into()).contains("name"));
        assert!(bad(&|r| r.instruction = "x".repeat(INSTRUCTION_MAX + 1)).contains("instruction"));
        assert!(bad(&|r| r.model = Some("--dangerously-skip-permissions".into())).contains("model"));
        assert!(bad(&|r| r.effort = Some("".into())).contains("effort"));
        assert!(bad(&|r| r.mcp = vec!["a".into(); LIST_MAX + 1]).contains("mcp"));
        assert!(bad(&|r| r.keys = vec!["-x".into()]).contains("keys"));
        assert!(bad(&|r| r.skills = Some(vec![SkillRef { scope: "repo".into(), name: "x".into() }])).contains("scope"));
        for name in ["../secret", "a/b", ".hidden", "-x", "a\\b", "c:x", ""] {
            assert!(bad(&|r| r.skills = Some(vec![SkillRef { scope: "global".into(), name: name.into() }])).contains("not plain"), "{name:?}");
        }
        let mut ok = role("dev");
        ok.model = Some("claude-haiku-5-5".into());
        ok.skills = Some(vec![SkillRef { scope: "iketerm".into(), name: "code-review".into() }]);
        assert!(validate_role(&ok).is_ok());
    }
}

#[cfg(test)]
mod extension_tests {
    use super::*;

    fn m(f: impl FnOnce(&mut ExtManifest)) -> Result<(), String> {
        let mut x = ExtManifest {
            schema: 1,
            id: "acme.flow-1".into(),
            name: "Flow".into(),
            version: "1.2.0-beta+3".into(),
            description: String::new(),
            contributes: ExtContributes::default(),
            permissions: ExtPermissions { level: "run".into(), commands: vec!["Bash(npm test)".into()], network: vec!["api.example.com".into()], env: vec!["API_TOKEN".into()], actions: vec![] },
        };
        f(&mut x);
        validate_manifest(&x)
    }

    #[test]
    fn a_manifest_is_checked_at_the_door() {
        assert_eq!(m(|_| {}), Ok(()));
        for (what, bad) in [
            ("schema", m(|x| x.schema = 2)),
            ("uppercase id", m(|x| x.id = "Acme".into())),
            ("id with a slash", m(|x| x.id = "a/b".into())),
            ("two-line name", m(|x| x.name = "a\nb".into())),
            ("level", m(|x| x.permissions.level = "root".into())),
            ("commands below run", m(|x| x.permissions.level = "edit".into())),
            ("every command", m(|x| x.permissions.commands = vec!["Bash(*)".into()])),
            ("not Bash", m(|x| x.permissions.commands = vec!["Edit".into()])),
            ("domain", m(|x| x.permissions.network = vec!["localhost".into()])),
            ("domain with a path", m(|x| x.permissions.network = vec!["a.com/x".into()])),
            ("env name", m(|x| x.permissions.env = vec!["api-token".into()])),
            ("a second pair of parentheses", m(|x| x.permissions.commands = vec!["Bash(a (b))".into()])),
            ("a command that is two rules", m(|x| x.permissions.commands = vec!["Bash(ls),Read(//x/**)".into()])),
        ] {
            assert!(bad.is_err(), "{what} should be refused");
        }
    }

    #[test]
    fn a_run_stays_within_the_approved_level_and_commands() {
        let ok = |level: &str, commands: &[&str]| ExtPermissions { level: level.into(), commands: commands.iter().map(|c| c.to_string()).collect(), network: vec![], env: vec![], actions: vec![] };
        let p = |mode: Option<&str>, allow: &[&str], deny: &[&str]| PermissionsArg { mode: mode.map(Into::into), allow: allow.iter().map(|c| c.to_string()).collect(), deny: deny.iter().map(|c| c.to_string()).collect() };
        let read = p(None, &["Read", "Grep", "Glob"], &["Bash", "Edit", "Write", "NotebookEdit"]);
        let edit = p(Some("acceptEdits"), &[], &["Bash"]);
        let run = p(Some("acceptEdits"), &["Bash(npm test)"], &[]);
        assert!(within_extension(None, &ok("run", &[])).is_err());
        assert!(within_extension(Some(&read), &ok("read", &[])).is_ok());
        assert!(within_extension(Some(&edit), &ok("read", &[])).is_err());
        assert!(within_extension(Some(&edit), &ok("edit", &[])).is_ok());
        assert!(within_extension(Some(&run), &ok("edit", &[])).is_err());
        assert!(within_extension(Some(&run), &ok("run", &["Bash(npm test)"])).is_ok());
        assert!(within_extension(Some(&run), &ok("run", &["Bash(git status)"])).is_err());
        assert!(within_extension(Some(&p(Some("bypassPermissions"), &[], &[])), &ok("run", &[])).is_err());
        assert!(within_extension(Some(&p(None, &["Edit"], &[])), &ok("run", &[])).is_err());
    }

    #[test]
    fn an_mcp_server_is_https_to_a_domain_asked_for_with_headers_that_only_name_variables() {
        let server = |url: &str, headers: &[(&str, &str)]| ExtMcp { name: "tracker".into(), kind: "http".into(), url: url.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect() };
        let with = |s: ExtMcp| m(|x| x.contributes.mcp = vec![s]);
        assert_eq!(with(server("https://api.example.com/mcp", &[("Authorization", "Bearer ${API_TOKEN}")])), Ok(()));
        for (what, bad) in [
            ("http", with(server("http://api.example.com/mcp", &[]))),
            ("another domain", with(server("https://evil.example.org/mcp", &[]))),
            ("a user in the URL", with(server("https://u:p@api.example.com/mcp", &[]))),
            ("a literal token", with(server("https://api.example.com/mcp", &[("Authorization", "Bearer abc123")]))),
            ("a variable not asked for", with(server("https://api.example.com/mcp", &[("Authorization", "Bearer ${OTHER}")]))),
            ("stdio", with(ExtMcp { kind: "stdio".into(), ..server("https://api.example.com/mcp", &[]) })),
        ] {
            assert!(bad.is_err(), "{what} should be refused");
        }
        let role = |mcp: &[&str]| Role { id: "r".into(), name: "R".into(), mcp: mcp.iter().map(|x| x.to_string()).collect(), ..Default::default() };
        let servers = [server("https://api.example.com/mcp", &[("Authorization", "Bearer ${API_TOKEN}")])];
        let cfg: serde_json::Value = serde_json::from_str(&step_mcp_config(&servers, &role(&["tracker"])).unwrap()).unwrap();
        assert_eq!(cfg, serde_json::json!({ "mcpServers": { "tracker": { "type": "http", "url": "https://api.example.com/mcp", "headers": { "Authorization": "Bearer ${API_TOKEN}" } } } }));
        assert_eq!(step_mcp_config(&servers, &role(&["github"])), None);
    }

    #[test]
    fn a_source_with_a_password_or_token_is_refused() {
        for ok in ["/Users/me/ext", "https://github.com/acme/x.git", "git@github.com:acme/x.git", "ssh://git@host/acme/x.git"] {
            assert!(source_without_secret(ok), "{ok}");
        }
        for bad in ["https://user:token@github.com/acme/x.git", "https://token@github.com/x", "ssh://me:pw@host/x.git"] {
            assert!(!source_without_secret(bad), "{bad}");
        }
    }
}
