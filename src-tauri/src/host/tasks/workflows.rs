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
    pub(super) fn lib(&self) -> std::sync::MutexGuard<'_, ()> {
        self.library.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn logged(&self, kind: &str, data: Value) {
        let _ = self.log.append(None, kind, data);
    }

    pub fn role_save(&self, r: &Role) -> Result<Role, ErrorBody> {
        self.role_save_by(r, None)
    }

    /// The save of a Role. A Role that has an agent definition (V2-1) also raises the record's version and writes an audit row naming `by` in the
    /// same transaction (the Desktop key that proved the connection; none in tests); the record's ceiling, budget and availability are never touched.
    /// A Role with no record is saved exactly as before.
    pub fn role_save_by(&self, r: &Role, by: Option<&ItemDecider>) -> Result<Role, ErrorBody> {
        wf::validate_role(r).map_err(bad)?;
        // the key's wait (up to 5 s) is before the library lock, and only when a record exists
        let signer = self.def_signer(&r.id)?;
        let _one = self.lib();
        self.not_owned(None, Some(&r.id))?;
        let roles = self.store.wf_roles().map_err(from_store)?;
        let known = roles.iter().any(|x| x.id == r.id);
        if roles.len() >= ROLES_MAX && !known {
            return Err(bad(format!("there are at most {ROLES_MAX} roles")));
        }
        if !self.role_save_def(r, by, signer.as_ref(), known)? {
            self.store.wf_apply(std::slice::from_ref(r), &[]).map_err(from_store)?;
        }
        self.logged("role.saved", json!({ "role": r.id }));
        Ok(r.clone())
    }

    pub fn role_list(&self) -> Result<Vec<Role>, ErrorBody> {
        self.store.wf_roles().map_err(from_store)
    }

    pub fn role_delete(&self, id: &str) -> Result<(), ErrorBody> {
        self.role_delete_by(id, None)
    }

    /// The delete of a Role. A Role that has an agent definition (V2-1) is refused while it is available or paused; a terminated one leaves its
    /// record behind as a tombstone, and every delete of a Role with a record writes an audit row naming `by` (none in tests).
    pub fn role_delete_by(&self, id: &str, by: Option<&ItemDecider>) -> Result<(), ErrorBody> {
        let signer = self.def_signer(id)?;
        let _one = self.lib();
        self.not_owned(None, Some(id))?;
        if self.store.wf_role_get(id).map_err(from_store)?.is_none() {
            return Err(err(ErrorCode::NotFound, format!("no role {id}")));
        }
        if let Some(w) = self.store.wf_workflows().map_err(from_store)?.iter().find(|w| wf::roles_used(w).iter().any(|r| r == id)) {
            return Err(bad(format!("workflow {} uses role {id}: change or delete it first", w.id)));
        }
        if !self.role_delete_def(id, by, signer.as_ref())? {
            self.store.wf_role_delete(id).map_err(from_store)?;
        }
        self.logged("role.deleted", json!({ "role": id }));
        Ok(())
    }

    pub fn workflow_save(&self, w: &Workflow) -> Result<Workflow, ErrorBody> {
        let _one = self.lib();
        self.not_owned(Some(&w.id), None)?;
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
        let exts = self.store.extensions().map_err(from_store)?;
        let of = |id: &str| exts.iter().find(|e| e.workflows.iter().any(|w| w == id)).map(|e| e.id.clone());
        Ok(self.store.wf_workflows().map_err(from_store)?.iter().map(|w| WorkflowSummary { extension: of(&w.id), ..wf::summary(w) }).collect())
    }

    pub fn workflow_delete(&self, id: &str) -> Result<(), ErrorBody> {
        let _one = self.lib();
        self.not_owned(Some(id), None)?;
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
        let _one = self.lib();
        let have = self.store.wf_roles().map_err(from_store)?;
        let all = self.store.wf_workflows().map_err(from_store)?;
        let (w, new_roles) = prepare_import(b, &have, &all)?;
        self.store.wf_apply(&new_roles, std::slice::from_ref(&w)).map_err(from_store)?;
        self.logged("workflow.imported", json!({ "workflow": w.id, "roles": new_roles.len() }));
        Ok(w)
    }

    /// Workflow and role ids that came with an extension: changed only by updating or removing it.
    fn owner(&self, workflow: Option<&str>, role: Option<&str>) -> Result<Option<String>, ErrorBody> {
        Ok(self
            .store
            .extensions()
            .map_err(from_store)?
            .into_iter()
            .find(|e| workflow.is_some_and(|w| e.workflows.iter().any(|x| x == w)) || role.is_some_and(|r| e.roles.iter().any(|x| x == r)))
            .map(|e| e.id))
    }

    pub(super) fn not_owned(&self, workflow: Option<&str>, role: Option<&str>) -> Result<(), ErrorBody> {
        match self.owner(workflow, role)? {
            Some(e) => Err(bad(format!("it came with the extension {e}: update or remove the extension instead"))),
            None => Ok(()),
        }
    }

    /// Installs an extension, or updates the one with the same id: its old workflows and the roles it added go, the new ones come, and
    /// the permissions given are the ones the user approved. All of it or nothing.
    pub fn extension_install(&self, x: &ExtInstall) -> Result<Extension, ErrorBody> {
        let m = &x.manifest;
        wf::validate_manifest(m).map_err(bad)?;
        if x.bundles.len() != m.contributes.workflows.len() {
            return Err(bad(format!("the manifest names {} workflows and {} came", m.contributes.workflows.len(), x.bundles.len())));
        }
        if x.source.trim().is_empty() || x.source.len() > 500 {
            return Err(bad("the source is 1 to 500 characters"));
        }
        if !wf::source_without_secret(x.source.trim()) {
            return Err(bad("the source holds a password or token: give a URL without one"));
        }
        let module = match (&m.contributes.reactions, &x.module) {
            (Some(_), Some(b64)) => {
                let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b64.trim()).map_err(|_| bad("the reactions module is not base64"))?;
                let module = super::reactions::check_module(&bytes).map_err(bad)?;
                if !m.contributes.panels.is_empty() && module.get_export("render").is_none() {
                    return Err(bad("the extension has panels and its module exports no render"));
                }
                Some(bytes)
            }
            (Some(_), None) => return Err(bad("the manifest names a reactions module and none came")),
            (None, Some(_)) => return Err(bad("a module came and the manifest names none")),
            (None, None) => None,
        };
        let _one = self.lib();
        let old = self.store.extensions().map_err(from_store)?.into_iter().find(|e| e.id == m.id);
        let (drop_w, drop_r) = old.as_ref().map(|e| (e.workflows.clone(), e.roles.clone())).unwrap_or_default();
        let mut all: Vec<Workflow> = self.store.wf_workflows().map_err(from_store)?.into_iter().filter(|w| !drop_w.contains(&w.id)).collect();
        // a role the old version added stays when a workflow of the user's uses it
        let used_elsewhere = |r: &str| all.iter().any(|w| wf::roles_used(w).iter().any(|x| x == r));
        let drop_r: Vec<String> = drop_r.into_iter().filter(|r| !used_elsewhere(r)).collect();
        let mut have: Vec<Role> = self.store.wf_roles().map_err(from_store)?.into_iter().filter(|r| !drop_r.contains(&r.id)).collect();
        let (mut flows, mut roles) = (vec![], vec![]);
        for b in &x.bundles {
            let (w, new_roles) = prepare_import(b, &have, &all)?;
            have.extend(new_roles.iter().cloned());
            roles.extend(new_roles);
            all.push(w.clone());
            flows.push(w);
        }
        let ext = Extension {
            id: m.id.clone(),
            name: m.name.trim().to_string(),
            version: m.version.clone(),
            description: m.description.clone(),
            source: x.source.trim().to_string(),
            permissions: m.permissions.clone(),
            workflows: flows.iter().map(|w| w.id.clone()).collect(),
            roles: roles.iter().map(|r| r.id.clone()).collect(),
            mcp: m.contributes.mcp.clone(),
            on: m.contributes.reactions.as_ref().map(|r| r.on.clone()).unwrap_or_default(),
            panels: m.contributes.panels.clone(),
            installed_at: crate::host::time::now_iso(),
        };
        self.store.ext_apply(&m.id, Some((&ext, module.as_deref())), &drop_w, &drop_r, &roles, &flows).map_err(from_store)?;
        self.logged("extension.installed", json!({ "extension": ext.id, "workflows": flows.len(), "roles": roles.len(), "update": old.is_some() }));
        Ok(ext)
    }

    pub fn extension_list(&self) -> Result<Vec<Extension>, ErrorBody> {
        self.store.extensions().map_err(from_store)
    }

    pub fn extension_remove(&self, id: &str) -> Result<(), ErrorBody> {
        let _one = self.lib();
        let Some(e) = self.store.extensions().map_err(from_store)?.into_iter().find(|e| e.id == id) else {
            return Err(err(ErrorCode::NotFound, format!("no extension {id}")));
        };
        let rest: Vec<Workflow> = self.store.wf_workflows().map_err(from_store)?.into_iter().filter(|w| !e.workflows.contains(&w.id)).collect();
        let roles: Vec<String> = e.roles.iter().filter(|r| !rest.iter().any(|w| wf::roles_used(w).iter().any(|x| x == *r))).cloned().collect();
        self.store.ext_apply(id, None, &e.workflows, &roles, &[], &[]).map_err(from_store)?;
        self.logged("extension.removed", json!({ "extension": id }));
        Ok(())
    }

    /// The Desktop's Framework, once. The host's own roles stay as they are; a host that has a workflow refuses it.
    pub fn framework_import(&self, fi: &FrameworkImport) -> Result<ImportedOk, ErrorBody> {
        for r in &fi.roles {
            wf::validate_role(r).map_err(bad)?;
        }
        let _one = self.lib();
        // the workflows an extension added are not the user's own: a host with only those still takes the Framework
        let owned: Vec<String> = self.store.extensions().map_err(from_store)?.into_iter().flat_map(|e| e.workflows).collect();
        if self.store.wf_workflows().map_err(from_store)?.iter().any(|w| !owned.contains(&w.id)) {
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

/// A new workflow from a bundle, made against the roles and workflows given (nothing is kept here). Nothing there is overwritten: a role of
/// the same id that differs comes in under a new id, and a name that is taken gets a number. Gives the workflow and the roles it adds.
fn prepare_import(b: &WorkflowBundle, have: &[Role], all: &[Workflow]) -> Result<(Workflow, Vec<Role>), ErrorBody> {
    if b.version != SCHEMA_VERSION {
        return Err(bad(format!("a workflow of schema version {} is not one this host reads (it reads {SCHEMA_VERSION})", b.version)));
    }
    for r in &b.roles {
        wf::validate_role(r).map_err(bad)?;
    }
    let mut new_roles: Vec<Role> = vec![];
    let mut renamed: Vec<(String, String)> = vec![];
    let plain = |r: &Role| Role { builtin: None, ..r.clone() };
    for r in &b.roles {
        match have.iter().chain(new_roles.iter()).find(|h| h.id == r.id) {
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
    Ok((w, new_roles))
}

