//! What makes a workflow or a role sound (Phase 4, W1; docs/p4-workflow-spec.md section 4b). Everything here is checked at the door, because
//! a workflow is what the engine (W2) will run and a role's words go into a prompt: the sizes are bounded, the names the engine will use to
//! find a file are plain, and a step can only name a role that exists.
use crate::host_proto::*;
use std::collections::HashSet;

pub const ROLES_MAX: usize = 64;
pub const WORKFLOWS_MAX: usize = 200;
const ID_MAX: usize = 64;
const NAME_MAX: usize = 120;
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
    if r.name.trim().is_empty() || r.name.chars().count() > NAME_MAX || !one_line(&r.name) {
        return Err(format!("the name of role {} is 1 to {NAME_MAX} characters on one line", r.id));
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
    if !plain_id(&w.id) {
        return Err(format!("a workflow id is letters, digits, - and _ (1 to {ID_MAX})"));
    }
    if w.name.trim().is_empty() || w.name.chars().count() > NAME_MAX || !one_line(&w.name) {
        return Err(format!("the name of a workflow is 1 to {NAME_MAX} characters on one line"));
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
        if s.name.trim().is_empty() || s.name.chars().count() > NAME_MAX || !one_line(&s.name) {
            return Err(format!("the name of stage {} is 1 to {NAME_MAX} characters on one line", s.id));
        }
        if !stage_names.insert(s.name.trim().to_lowercase()) {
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
        if s.gate.chars().count() > GATE_MAX || !one_line(&s.gate) {
            return Err(format!("the gate of stage {} is at most {GATE_MAX} characters on one line", s.id));
        }
    }
    if serde_json::to_string(w).map_err(|e| e.to_string())?.len() > WORKFLOW_BYTES_MAX {
        return Err(format!("a workflow is at most {WORKFLOW_BYTES_MAX} bytes"));
    }
    Ok(())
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

pub fn summary(w: &Workflow) -> WorkflowSummary {
    WorkflowSummary {
        id: w.id.clone(),
        name: w.name.clone(),
        description: w.description.clone(),
        stages: w.stages.len() as u32,
        steps: w.stages.iter().map(|s| s.steps.len() as u32).sum(),
        builtin: w.builtin.unwrap_or(false),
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
                id: "s1".into(),
                name: "Build".into(),
                arrangement: Arrangement::Sequence,
                mode: StageMode::Auto,
                steps: vec![WorkflowStep { id: "a".into(), role: "dev".into(), task: "Do {{task}}".into() }],
                fix_loop: Some(FixLoop { fixer: "dev".into(), max: 2 }),
                gate: "Review".into(),
            }],
            builtin: None,
        }
    }

    fn here(id: &str) -> bool {
        id == "dev"
    }

    #[test]
    fn a_sound_workflow_passes_and_names_the_roles_it_uses() {
        assert!(validate_workflow(&flow(), &here).is_ok());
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
        let dup_step = |w: &mut Workflow| {
            let p = w.stages[0].steps[0].clone();
            w.stages[0].steps.push(p);
        };
        assert!(bad(&dup_step).contains("used once"));
        let many = |w: &mut Workflow| {
            for i in 0..STEPS_MAX {
                w.stages[0].steps.push(WorkflowStep { id: format!("x{i}"), role: "dev".into(), task: "t".into() });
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
