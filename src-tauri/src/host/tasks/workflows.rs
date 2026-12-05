//! The roles and workflows the host owns (Phase 4, W1; docs/p4-workflow-spec.md section 4b; Linear IKE-145): saved, listed, exported and
//! imported. The engine that runs them is W2.
//!
//! Every change goes through `library`, one at a time, so a role cannot be deleted while a workflow that uses it is saved. What is sound is
//! `host/workflow.rs`'s to say. The event log gets ids and counts only: a name or an instruction is the user's own words and stays in the
//! database.
use super::*;
use crate::host::store::new_id;
use crate::host::workflow::{self as wf, ROLES_MAX, WORKFLOWS_MAX};

fn bad(message: impl Into<String>) -> ErrorBody {
    err(ErrorCode::InvalidArgs, message)
}

impl Tasks {
    fn lib(&self) -> std::sync::MutexGuard<'_, ()> {
        self.library.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn logged(&self, kind: &str, data: Value) {
        let _ = self.log.append(None, kind, data);
    }

    pub fn role_save(&self, r: &Role) -> Result<Role, ErrorBody> {
        wf::validate_role(r).map_err(bad)?;
        let _one = self.lib();
        let roles = self.store.wf_roles().map_err(from_store)?;
        if roles.len() >= ROLES_MAX && !roles.iter().any(|x| x.id == r.id) {
            return Err(bad(format!("there are at most {ROLES_MAX} roles")));
        }
        self.store.wf_apply(std::slice::from_ref(r), &[]).map_err(from_store)?;
        self.logged("role.saved", json!({ "role": r.id }));
        Ok(r.clone())
    }

    pub fn role_list(&self) -> Result<Vec<Role>, ErrorBody> {
        self.store.wf_roles().map_err(from_store)
    }

    pub fn role_delete(&self, id: &str) -> Result<(), ErrorBody> {
        let _one = self.lib();
        if self.store.wf_role_get(id).map_err(from_store)?.is_none() {
            return Err(err(ErrorCode::NotFound, format!("no role {id}")));
        }
        if let Some(w) = self.store.wf_workflows().map_err(from_store)?.iter().find(|w| wf::roles_used(w).iter().any(|r| r == id)) {
            return Err(bad(format!("workflow {} uses role {id}: change or delete it first", w.id)));
        }
        self.store.wf_role_delete(id).map_err(from_store)?;
        self.logged("role.deleted", json!({ "role": id }));
        Ok(())
    }

    pub fn workflow_save(&self, w: &Workflow) -> Result<Workflow, ErrorBody> {
        let _one = self.lib();
        let roles = self.store.wf_roles().map_err(from_store)?;
        wf::validate_workflow(w, &|id| roles.iter().any(|r| r.id == id)).map_err(bad)?;
        let all = self.store.wf_workflows().map_err(from_store)?;
        let name = w.name.trim();
        if all.iter().any(|x| x.id != w.id && x.name.trim().to_lowercase() == name.to_lowercase()) {
            return Err(err(ErrorCode::Exists, format!("a workflow is named {name} already")));
        }
        if all.len() >= WORKFLOWS_MAX && !all.iter().any(|x| x.id == w.id) {
            return Err(bad(format!("there are at most {WORKFLOWS_MAX} workflows")));
        }
        let kept = Workflow { name: name.to_string(), ..w.clone() };
        self.store.wf_apply(&[], std::slice::from_ref(&kept)).map_err(from_store)?;
        self.logged("workflow.saved", json!({ "workflow": kept.id, "stages": kept.stages.len() }));
        Ok(kept)
    }

    pub fn workflow_get(&self, id: &str) -> Result<Workflow, ErrorBody> {
        self.store.wf_workflow_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no workflow {id}")))
    }

    pub fn workflow_list(&self) -> Result<Vec<WorkflowSummary>, ErrorBody> {
        Ok(self.store.wf_workflows().map_err(from_store)?.iter().map(wf::summary).collect())
    }

    pub fn workflow_delete(&self, id: &str) -> Result<(), ErrorBody> {
        let _one = self.lib();
        if !self.store.wf_workflow_delete(id).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no workflow {id}")));
        }
        self.logged("workflow.deleted", json!({ "workflow": id }));
        Ok(())
    }

    /// A workflow and the roles it uses. Too big for one frame is refused rather than cut.
    pub fn workflow_export(&self, id: &str) -> Result<WorkflowBundle, ErrorBody> {
        let w = self.workflow_get(id)?;
        let roles = self.store.wf_roles().map_err(from_store)?;
        let used = wf::roles_used(&w);
        let bundle = WorkflowBundle { version: SCHEMA_VERSION, roles: roles.into_iter().filter(|r| used.contains(&r.id)).collect(), workflow: w };
        let size = serde_json::to_string(&bundle).map_or(usize::MAX, |s| s.len());
        if size > crate::host_proto::MAX_FRAME - 16 * 1024 {
            return Err(bad("the workflow and its roles are too big to export in one piece"));
        }
        Ok(bundle)
    }

    /// A new workflow from a bundle. Nothing the host has is overwritten: a role of the same id that differs comes in under a new id, and a
    /// name that is taken gets a number.
    pub fn workflow_import(&self, b: &WorkflowBundle) -> Result<Workflow, ErrorBody> {
        if b.version != SCHEMA_VERSION {
            return Err(bad(format!("a workflow of schema version {} is not one this host reads (it reads {SCHEMA_VERSION})", b.version)));
        }
        for r in &b.roles {
            wf::validate_role(r).map_err(bad)?;
        }
        let _one = self.lib();
        let have = self.store.wf_roles().map_err(from_store)?;
        let mut new_roles: Vec<Role> = vec![];
        let mut renamed: Vec<(String, String)> = vec![];
        let plain = |r: &Role| Role { builtin: None, ..r.clone() };
        for r in &b.roles {
            match have.iter().find(|h| h.id == r.id) {
                Some(h) if plain(h) == plain(r) => {}
                Some(_) => {
                    let id = new_id("rl").map_err(from_store)?;
                    renamed.push((r.id.clone(), id.clone()));
                    new_roles.push(Role { id, builtin: None, ..r.clone() });
                }
                None => new_roles.push(plain(r)),
            }
        }
        if have.len() + new_roles.len() > ROLES_MAX {
            return Err(bad(format!("there are at most {ROLES_MAX} roles")));
        }
        let mut w = b.workflow.clone();
        for s in &mut w.stages {
            for p in &mut s.steps {
                if let Some((_, to)) = renamed.iter().find(|(from, _)| *from == p.role) {
                    p.role = to.clone();
                }
            }
            if let Some(f) = &mut s.fix_loop
                && let Some((_, to)) = renamed.iter().find(|(from, _)| *from == f.fixer)
            {
                f.fixer = to.clone();
            }
        }
        w.builtin = None;
        w.id = new_id("wf").map_err(from_store)?;
        let all = self.store.wf_workflows().map_err(from_store)?;
        if all.len() >= WORKFLOWS_MAX {
            return Err(bad(format!("there are at most {WORKFLOWS_MAX} workflows")));
        }
        let taken = |n: &str| all.iter().any(|x| x.name.trim().to_lowercase() == n.to_lowercase());
        let base: String = w.name.trim().chars().take(100).collect();
        let mut name = base.clone();
        let mut n = 1;
        while taken(&name) {
            n += 1;
            if n > 99 {
                return Err(err(ErrorCode::Exists, "too many workflows with that name"));
            }
            name = format!("{base} ({n})");
        }
        w.name = name;
        wf::validate_workflow(&w, &|id| have.iter().chain(new_roles.iter()).any(|r| r.id == id)).map_err(bad)?;
        self.store.wf_apply(&new_roles, std::slice::from_ref(&w)).map_err(from_store)?;
        self.logged("workflow.imported", json!({ "workflow": w.id, "roles": new_roles.len() }));
        Ok(w)
    }

    /// The Desktop's Framework, once. The host's own roles stay as they are; a host that has a workflow refuses it.
    pub fn framework_import(&self, fi: &FrameworkImport) -> Result<ImportedOk, ErrorBody> {
        for r in &fi.roles {
            wf::validate_role(r).map_err(bad)?;
        }
        let _one = self.lib();
        if !self.store.wf_workflows().map_err(from_store)?.is_empty() {
            return Err(err(ErrorCode::Exists, "this host has workflows already: the Framework is imported once"));
        }
        let have = self.store.wf_roles().map_err(from_store)?;
        let (mut ids, mut names) = (HashSet::new(), HashSet::new());
        for r in &fi.roles {
            if !ids.insert(r.id.as_str()) {
                return Err(bad(format!("the role {} is there twice", r.id)));
            }
        }
        let new_roles: Vec<Role> = fi.roles.iter().filter(|r| !have.iter().any(|h| h.id == r.id)).cloned().collect();
        if have.len() + new_roles.len() > ROLES_MAX {
            return Err(bad(format!("there are at most {ROLES_MAX} roles")));
        }
        if fi.workflows.len() > WORKFLOWS_MAX {
            return Err(bad(format!("there are at most {WORKFLOWS_MAX} workflows")));
        }
        let exists = |id: &str| have.iter().chain(new_roles.iter()).any(|r| r.id == id);
        let mut wids = HashSet::new();
        for w in &fi.workflows {
            wf::validate_workflow(w, &exists).map_err(|e| bad(format!("workflow {}: {e}", w.id)))?;
            if !wids.insert(w.id.as_str()) || !names.insert(w.name.trim().to_lowercase()) {
                return Err(bad(format!("the workflow {} has an id or a name that another has", w.id)));
            }
        }
        let flows: Vec<Workflow> = fi.workflows.iter().map(|w| Workflow { name: w.name.trim().to_string(), ..w.clone() }).collect();
        self.store.wf_apply(&new_roles, &flows).map_err(from_store)?;
        self.logged("framework.imported", json!({ "roles": new_roles.len(), "workflows": flows.len() }));
        Ok(ImportedOk { roles: new_roles.len() as u32, workflows: flows.len() as u32 })
    }
}
