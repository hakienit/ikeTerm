//! The roles and workflows the host owns (Phase 4, W1; docs/p4-workflow-spec.md section 4b; Linear IKE-145): saved, listed, exported and
//! imported. The engine that runs them is W2.
//!
//! Every change goes through `library`, one at a time, so a role cannot be deleted while a workflow that uses it is saved. What is sound is
//! `host/workflow.rs`'s to say. The event log gets ids and counts only: a name or an instruction is the user's own words and stays in the
//! database.
use super::items::ItemDecider;
use super::*;
use crate::host::audit::{Class, NewRow};
use crate::host::store::new_id;
use crate::host::graph::{graph_of, stages_of, validate_graph};
use crate::host::workflow::{self as wf, name_key, ROLES_MAX, WORKFLOWS_MAX};
use crate::lang::tr;

fn bad(message: impl Into<String>) -> ErrorBody {
    err(ErrorCode::InvalidArgs, message)
}

/// A workflow as its id finds it: a stage chain, or a graph in the stage form (16.5).
pub(super) struct Held {
    pub workflow: Workflow,
    pub graph: bool,
}

#[cfg(test)]
impl Held {
    pub(super) fn chain(w: &Workflow) -> Held {
        Held { workflow: w.clone(), graph: false }
    }
}

/// Whether `w` may use the Role. One of `workflows_held` with no stage is a graph this host cannot read: it may use any.
fn may_use(w: &Workflow, role: &str) -> bool {
    w.stages.is_empty() || wf::roles_used(w).iter().any(|r| r == role)
}

fn unread_graph(id: &str) -> ErrorBody {
    err(ErrorCode::Internal, tr(format!("Không đọc được sơ đồ {id}. Xóa nó rồi tạo lại."), format!("The graph {id} cannot be read. Delete it and make it again.")))
}

fn graph_stages(id: &str, json: &str) -> Result<Workflow, ErrorBody> {
    serde_json::from_str::<Graph>(json).ok().and_then(|g| stages_of(&g).ok()).ok_or_else(|| unread_graph(id))
}

fn changed_on_host() -> ErrorBody {
    err(ErrorCode::Exists, tr("Bản trên host vừa đổi. Xem lại rồi lưu lại.", "The copy on the host just changed. Look at it again, then save."))
}

/// How many required checks of `old` are gone in `new`: stage by stage id; a stage that is gone takes all of its own.
fn checks_gone(old: &Workflow, new: Option<&Workflow>) -> usize {
    let stays = |stage: &str, check: &String| new.is_some_and(|w| w.stages.iter().any(|s| s.id == stage && s.checks.contains(check)));
    old.stages.iter().map(|s| s.checks.iter().filter(|c| !stays(&s.id, c)).count()).sum()
}

/// The row of checks that go away (C10): ids, hashes and a count, no name.
fn checks_row(old: &Workflow, new: Option<&Workflow>, gone: usize, by: Option<&ItemDecider>) -> NewRow {
    let hash = |w: &Workflow| serde_json::to_string(w).ok().map(|json| super::api::sha256_hex(&json));
    NewRow { from_state: hash(old), to_state: new.and_then(hash), outcome: Some(gone.to_string()), ..NewRow::new("workflow.checks_removed", "desktop", by.map(|b| b.id()), "workflow", &old.id) }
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
        if let Some(w) = self.workflows_held()?.iter().find(|w| may_use(w, id)) {
            if w.stages.is_empty() {
                return Err(unread_graph(&w.id));
            }
            return Err(bad(format!("workflow {} uses role {id}: change or delete it first", w.id)));
        }
        if !self.role_delete_def(id, by, signer.as_ref())? {
            self.store.wf_role_delete(id).map_err(from_store)?;
        }
        self.logged("role.deleted", json!({ "role": id }));
        Ok(())
    }

    pub fn workflow_save(&self, w: &Workflow) -> Result<Workflow, ErrorBody> {
        self.workflow_save_by(w, None)
    }

    /// `by`: the proven Desktop, named in the row of a required check that goes away.
    pub fn workflow_save_by(&self, w: &Workflow, by: Option<&ItemDecider>) -> Result<Workflow, ErrorBody> {
        self.workflow_write(w, &[], None, by).map(|done| done.workflow)
    }

    /// "Lưu lên host" (13.6): the Roles the host lacks and the workflow, in one transaction, only over the copy the owner was shown.
    pub fn workflow_put(&self, a: &WorkflowPut, by: Option<&ItemDecider>) -> Result<WorkflowPutOk, ErrorBody> {
        self.workflow_write(&a.workflow, &a.roles, Some(a.seen.as_ref()), by)
    }

    /// The one write of a workflow. `seen`: `Some` for a put.
    fn workflow_write(&self, w: &Workflow, roles: &[Role], seen: Option<Option<&Workflow>>, by: Option<&ItemDecider>) -> Result<WorkflowPutOk, ErrorBody> {
        for r in roles {
            wf::validate_role(r).map_err(bad)?;
        }
        let stored = || self.stored(&w.id);
        // the key's wait (up to 5 s) before the library lock, and only when a required check goes away
        let signer = stored()?.filter(|old| checks_gone(&old.workflow, Some(w)) > 0).map(|_| self.audit_signer(Class::Refused)).transpose()?;
        let _one = self.lib();
        // a key taken away while the key store was waited on writes nothing
        if let Some(d) = by {
            self.item_check(d, false)?;
        }
        self.not_owned(Some(&w.id), None)?;
        let old = stored()?;
        let was_graph = old.as_ref().is_some_and(|o| o.graph);
        // before anything else is compared: a save, or a put that saw nothing, is what an older Desktop sends, and it is told why (12.6)
        if was_graph && !matches!(seen, Some(Some(_))) {
            return Err(err(ErrorCode::Exists, tr("Trên host, quy trình này là một sơ đồ. ikeTerm này không ghi đè được.", "On the host this workflow is a graph. This ikeTerm cannot write over it.")));
        }
        let old = old.map(|o| o.workflow);
        // `workflow.put` alone writes a graph: for a condition or a retry, and over a graph, which stays one (16.4)
        let graph = seen.is_some() && (was_graph || w.stages.iter().any(|s| s.condition.is_some()) || wf::has_retry(&w.stages));
        if seen.is_some_and(|seen| old.as_ref() != seen) {
            return Err(changed_on_host());
        }
        let have = self.store.wf_roles().map_err(from_store)?;
        let used = wf::roles_used(w);
        let mut named = HashSet::new();
        let (mut new_roles, mut kept) = (Vec::new(), Vec::new());
        for r in roles {
            if !used.contains(&r.id) || !named.insert(r.id.as_str()) {
                return Err(bad("the roles sent are the ones the workflow uses, each once"));
            }
            self.refuse_terminated(&r.id)?;
            match have.iter().any(|h| h.id == r.id) {
                true => kept.push(r.id.clone()),
                false => new_roles.push(Role { builtin: None, ..r.clone() }),
            }
        }
        if have.len() + new_roles.len() > ROLES_MAX {
            return Err(bad(format!("there are at most {ROLES_MAX} roles")));
        }
        let exists = |id: &str| have.iter().chain(&new_roles).any(|r| r.id == id);
        if graph {
            // the rules of a condition and a retry on what was sent, so nothing the conversion drops passes unasked
            wf::conditions_ok(&w.stages).and_then(|()| wf::retries_ok(&w.stages)).and_then(|()| validate_graph(&graph_of(w), &exists)).map_err(bad)?;
        } else {
            wf::validate_workflow(w, &exists).map_err(bad)?;
        }
        if wf::has_retry(&w.stages) && !self.retries_offered() {
            return Err(bad(tr(
                "Máy này không xác nhận được chương trình cũ đã dừng nên không tự thử lại được.",
                "This machine cannot confirm that the programs of an attempt have ended, so nothing is tried again.",
            )));
        }
        let all = self.workflows_held()?;
        let name = w.name.trim();
        if all.iter().any(|x| x.id != w.id && name_key(&x.name) == name_key(name)) {
            return Err(err(ErrorCode::Exists, format!("a workflow is named {name} already")));
        }
        if all.len() >= WORKFLOWS_MAX && !all.iter().any(|x| x.id == w.id) {
            return Err(bad(format!("there are at most {WORKFLOWS_MAX} workflows")));
        }
        let mut kept_workflow = Workflow { name: name.to_string(), ..w.clone() };
        // a graph answers with what it keeps, so the next put has seen what `graph.get` gives
        let drawn = graph.then(|| graph_of(&kept_workflow));
        if let Some(g) = &drawn {
            kept_workflow = stages_of(g).map_err(bad)?;
        }
        let gone = old.as_ref().map_or(0, |o| checks_gone(o, Some(&kept_workflow)));
        let row = old.as_ref().filter(|_| gone > 0).map(|o| checks_row(o, Some(&kept_workflow), gone, by));
        let recorded = match (&row, &signer) {
            (Some(row), Some(s)) => Some((row, s)),
            // the check was added meanwhile: the save is asked again, with the key
            (Some(_), None) => return Err(changed_on_host()),
            _ => None,
        };
        match &drawn {
            Some(g) => self.store.graph_put(g, &new_roles, recorded),
            None => self.store.wf_apply_recorded(&new_roles, std::slice::from_ref(&kept_workflow), recorded),
        }
        .map_err(from_store)?;
        if let Some(s) = &signer {
            self.audit_flush(s);
        }
        for r in &new_roles {
            self.logged("role.saved", json!({ "role": r.id }));
        }
        self.logged("workflow.saved", json!({ "workflow": kept_workflow.id, "stages": kept_workflow.stages.len() }));
        Ok(WorkflowPutOk { workflow: kept_workflow, added: new_roles.into_iter().map(|r| r.id).collect(), kept })
    }

    pub fn workflow_get(&self, id: &str) -> Result<Workflow, ErrorBody> {
        self.store.wf_workflow_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no workflow {id}")))
    }

    /// What an id finds, a stage chain first; nothing is asked of it. A graph that cannot be read is an error.
    fn stored(&self, id: &str) -> Result<Option<Held>, ErrorBody> {
        if let Some(workflow) = self.store.wf_workflow_get(id).map_err(from_store)? {
            return Ok(Some(Held { workflow, graph: false }));
        }
        let Some(json) = self.store.graph_json(id).map_err(from_store)? else { return Ok(None) };
        Ok(Some(Held { workflow: graph_stages(id, &json)?, graph: true }))
    }

    /// What a start, a rule and a request run by an id (16.5). A stage chain that holds a condition was changed under the host: refused.
    pub(super) fn workflow_held(&self, id: &str) -> Result<Held, ErrorBody> {
        let held = self.stored(id)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no workflow {id}")))?;
        if !held.graph {
            wf::takes_no_condition(&held.workflow).map_err(bad)?;
        }
        Ok(held)
    }

    /// Every workflow the host holds, of either kind: the stage chains, then the graphs in the stage form (12.6). What a write has to know. A
    /// graph this host cannot read is here by its id and name with no stage: it holds both and counts, and stops no write of another.
    fn workflows_held(&self) -> Result<Vec<Workflow>, ErrorBody> {
        let mut all = self.store.wf_workflows().map_err(from_store)?;
        for (id, name, graph) in self.store.graphs().map_err(from_store)? {
            all.push(graph.and_then(|g| stages_of(&g).ok()).unwrap_or(Workflow { id, name, description: String::new(), stages: vec![], builtin: None }));
        }
        Ok(all)
    }

    /// `graph.list` (12.7). A graph this host cannot read is listed with no stage, so that it is seen and can be deleted.
    pub fn graph_list(&self) -> Result<Vec<WorkflowSummary>, ErrorBody> {
        let graphs = self.store.graphs().map_err(from_store)?;
        Ok(graphs
            .into_iter()
            .map(|(id, name, graph)| wf::summary(&graph.and_then(|g| stages_of(&g).ok()).unwrap_or(Workflow { id, name, description: String::new(), stages: vec![], builtin: None })))
            .collect())
    }

    /// `graph.get` (16.4): the stage form. A stage chain is not a graph.
    pub fn graph_get(&self, id: &str) -> Result<Workflow, ErrorBody> {
        let json = self.store.graph_json(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no workflow {id}")))?;
        graph_stages(id, &json)
    }

    /// What a run can be asked for by id from outside the Desktop (the phone page, the bot, the API): both kinds.
    pub(super) fn workflow_list_held(&self) -> Result<Vec<WorkflowSummary>, ErrorBody> {
        let mut all = self.workflow_list()?;
        all.extend(self.graph_list()?.into_iter().filter(|g| g.stages > 0));
        Ok(all)
    }

    pub fn workflow_list(&self) -> Result<Vec<WorkflowSummary>, ErrorBody> {
        let exts = self.store.extensions().map_err(from_store)?;
        let of = |id: &str| exts.iter().find(|e| e.workflows.iter().any(|w| w == id)).map(|e| e.id.clone());
        Ok(self.store.wf_workflows().map_err(from_store)?.iter().map(|w| WorkflowSummary { extension: of(&w.id), ..wf::summary(w) }).collect())
    }

    pub fn workflow_delete(&self, id: &str) -> Result<(), ErrorBody> {
        self.workflow_delete_by(id, None)
    }

    /// The row of a delete that takes required checks with it. One this host cannot read may have any: its row says `unreadable`. A store
    /// that cannot be read is an error, never "no checks".
    fn delete_row(&self, id: &str, by: Option<&ItemDecider>) -> Result<Option<NewRow>, ErrorBody> {
        let (json, held) = match self.store.wf_workflow_json(id).map_err(from_store)? {
            Some(json) => {
                let held = serde_json::from_str::<Workflow>(&json).ok();
                (json, held)
            }
            None => {
                let Some(json) = self.store.graph_json(id).map_err(from_store)? else { return Ok(None) };
                let held = graph_stages(id, &json).ok();
                (json, held)
            }
        };
        Ok(match held {
            Some(w) => Some(checks_gone(&w, None)).filter(|gone| *gone > 0).map(|gone| checks_row(&w, None, gone, by)),
            None => Some(NewRow { from_state: Some(super::api::sha256_hex(&json)), outcome: Some("unreadable".into()), ..NewRow::new("workflow.checks_removed", "desktop", by.map(|b| b.id()), "workflow", id) }),
        })
    }

    /// A workflow with required checks goes away recorded (C10).
    pub fn workflow_delete_by(&self, id: &str, by: Option<&ItemDecider>) -> Result<(), ErrorBody> {
        let signer = self.delete_row(id, by)?.map(|_| self.audit_signer(Class::Refused)).transpose()?;
        let _one = self.lib();
        if let Some(d) = by {
            self.item_check(d, false)?;
        }
        self.not_owned(Some(id), None)?;
        let row = self.delete_row(id, by)?;
        let recorded = match (&row, &signer) {
            (Some(row), Some(s)) => Some((row, s)),
            (Some(_), None) => return Err(changed_on_host()),
            _ => None,
        };
        if !self.store.wf_workflow_delete_recorded(id, recorded).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no workflow {id}")));
        }
        if let Some(s) = &signer {
            self.audit_flush(s);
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
        let all = self.workflows_held()?;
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
        let mut all: Vec<Workflow> = self.workflows_held()?.into_iter().filter(|w| !drop_w.contains(&w.id)).collect();
        // a role the old version added stays when a workflow of the user's uses it
        let used_elsewhere = |r: &str| all.iter().any(|w| may_use(w, r));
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
        let rest: Vec<Workflow> = self.workflows_held()?.into_iter().filter(|w| !e.workflows.contains(&w.id)).collect();
        let roles: Vec<String> = e.roles.iter().filter(|r| !rest.iter().any(|w| may_use(w, r))).cloned().collect();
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
        if self.workflows_held()?.iter().any(|w| !owned.contains(&w.id)) {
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
        // a stage chain takes no retry (17.8): such a workflow stays out and is named, and the rest is taken
        let (left, taken): (Vec<&Workflow>, Vec<&Workflow>) = fi.workflows.iter().partition(|w| wf::has_retry(&w.stages));
        let mut wids = HashSet::new();
        for w in &taken {
            wf::validate_workflow(w, &exists).map_err(|e| bad(format!("workflow {}: {e}", w.id)))?;
            if !wids.insert(w.id.as_str()) || !names.insert(name_key(&w.name)) {
                return Err(bad(format!("the workflow {} has an id or a name that another has", w.id)));
            }
        }
        let flows: Vec<Workflow> = taken.into_iter().map(|w| Workflow { name: w.name.trim().to_string(), ..w.clone() }).collect();
        self.store.wf_apply(&new_roles, &flows).map_err(from_store)?;
        self.logged("framework.imported", json!({ "roles": new_roles.len(), "workflows": flows.len() }));
        let left = left.into_iter().map(|w| w.id.clone()).collect();
        Ok(ImportedOk { roles: new_roles.len() as u32, workflows: flows.len() as u32, left })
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
    let taken = |n: &str| all.iter().any(|x| name_key(&x.name) == name_key(n));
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


#[cfg(test)]
mod gone_tests {
    use super::*;

    /// A stage renamed or moved keeps its checks; one that is gone takes them all.
    #[test]
    fn a_check_is_gone_by_the_id_of_its_stage() {
        let of = |stages: &[(&str, &str, &[&str])]| -> Workflow {
            let stages: Vec<Value> = stages.iter().map(|(id, name, checks)| json!({ "id": id, "name": name, "arrangement": "sequence", "mode": "auto", "steps": [], "checks": checks })).collect();
            serde_json::from_value(json!({ "id": "w", "name": "w", "stages": stages })).unwrap()
        };
        let old = of(&[("a", "A", &["test", "lint"]), ("b", "B", &["e2e"])]);
        assert_eq!(checks_gone(&old, Some(&of(&[("b", "B", &["e2e"]), ("a", "Renamed", &["lint", "test"])]))), 0);
        assert_eq!(checks_gone(&old, Some(&of(&[("a", "A", &["test", "new"]), ("c", "B", &["e2e"])]))), 2);
        assert_eq!(checks_gone(&old, None), 3);
    }
}
