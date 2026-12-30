-- A store as ikeTerm 0.0.22 (43 steps) left it: its schema, and the rows its own code wrote for a workflow with an approval and a
-- required check, and one run of it that failed: its check was not approved. Made with that release's code in a temporary folder; the folder's path is
-- `/tmp/repo` here, and the rows of the audit table are left out. Never edit it: a later step is tested against what was.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE agent_defs (
    role_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    state TEXT NOT NULL,
    enforced TEXT NOT NULL,
    stored TEXT NOT NULL,
    decided_by TEXT,
    decider_id TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE TABLE api_requests (
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,
    token_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    state TEXT NOT NULL,
    result TEXT,
    reason TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT
, code TEXT);
CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
);
CREATE TABLE audit_log (
    num INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    host_uid TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    decider_id TEXT,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    item_id TEXT,
    task_id TEXT,
    execution_id TEXT,
    from_state TEXT,
    to_state TEXT,
    rev_before INTEGER,
    rev_after INTEGER,
    outcome TEXT,
    keyed INTEGER NOT NULL CHECK (keyed IN (0, 1)),
    key_id TEXT,
    cp_first INTEGER,
    cp_last INTEGER,
    cp_count INTEGER,
    cp_link TEXT,
    prev TEXT NOT NULL,
    link TEXT NOT NULL
 );
CREATE TABLE check_lists (
   id TEXT PRIMARY KEY,
   repo TEXT NOT NULL UNIQUE,
   repo_made TEXT,
   body TEXT NOT NULL,
   can_fence INTEGER NOT NULL CHECK (can_fence IN (0, 1)),
   approved_hash TEXT,
   approved_by TEXT NOT NULL,
   approved_at TEXT NOT NULL,
   fence_void TEXT);
CREATE TABLE check_runs (
   seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
   repo TEXT NOT NULL, folder TEXT NOT NULL, folder_made TEXT,
   name TEXT NOT NULL,
   command TEXT NOT NULL, approval TEXT NOT NULL,
   by TEXT NOT NULL,
   item_id TEXT, execution_id TEXT,
   state TEXT NOT NULL CHECK (state IN ('waiting','running','passed','failed','timeout','stopped','lost','refused')),
   reason TEXT, fenced INTEGER, no_network INTEGER,
   asked_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, exit_code INTEGER,
   stamp TEXT, changed TEXT CHECK (changed IN ('self','run')), flagged TEXT,
   out_hash TEXT, out_bytes INTEGER, out_tail TEXT, pressed INTEGER NOT NULL DEFAULT 0, stop_asked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE column_rule_refusals (item_id TEXT PRIMARY KEY, rule_id TEXT NOT NULL, rev INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE column_rules (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    status TEXT NOT NULL,
    body TEXT NOT NULL,
    rule_hash TEXT,
    rule_content TEXT,
    approved_by TEXT,
    approved_at TEXT,
    fence_void TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE TABLE departments (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    repos TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE TABLE executions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        attempt INTEGER NOT NULL,
        session TEXT NOT NULL,
        desired TEXT NOT NULL,
        observed TEXT NOT NULL,
        claude_session TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        exit_code INTEGER, runtime TEXT NOT NULL DEFAULT 'terminal', mode TEXT NOT NULL DEFAULT 'terminal', runtime_session TEXT, cost_usd REAL, turns INTEGER, result TEXT, denied TEXT NOT NULL DEFAULT '[]', outcome TEXT, failure TEXT, limit_kind TEXT, limit_resets_at TEXT, run_phase TEXT, decided_by TEXT, model TEXT, fenced INTEGER, env_dropped TEXT, agent_id TEXT, agent_version INTEGER, cwd TEXT,
        UNIQUE (task_id, attempt)
    );
INSERT INTO "executions" VALUES('ex-9ac800647b87','tk-085449eed244',1,'run:ex-9ac800647b87','running','exited',NULL,'2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,'fake','headless',NULL,NULL,NULL,'{"findings":[],"summary":"fine","trace":{"branch":"fix/login","commit":"abc1234"}}','[]','succeeded',NULL,NULL,NULL,NULL,'desktop','default',1,NULL,NULL,NULL,'/tmp/repo');
INSERT INTO "executions" VALUES('ex-46eeae806f41','tk-705077aba3ee',1,'run:ex-46eeae806f41','running','exited',NULL,'2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,'fake','headless',NULL,NULL,NULL,'{"findings":[],"summary":"fine","trace":{"branch":"fix/login","commit":"abc1234"}}','[]','succeeded',NULL,NULL,NULL,NULL,'desktop','default',1,NULL,NULL,NULL,'/tmp/repo');
INSERT INTO "executions" VALUES('ex-ed97806a0754','tk-723df036cc31',1,'run:ex-ed97806a0754','running','exited',NULL,'2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,'fake','headless',NULL,NULL,NULL,'{"findings":[],"summary":"fine","trace":{"branch":"fix/login","commit":"abc1234"}}','[]','succeeded',NULL,NULL,NULL,NULL,'desktop','default',1,NULL,NULL,NULL,'/tmp/repo');
CREATE TABLE extensions (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
, module BLOB);
CREATE TABLE gates (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    kind TEXT NOT NULL,
    state TEXT NOT NULL,
    execution_id TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT
 , run_id TEXT, run_stage TEXT, label TEXT, push TEXT);
INSERT INTO "gates" VALUES('gt-old','tk-de1689e56308','stage','approved',NULL,'2026-12-30T09:16:45Z','2026-12-30T09:16:45Z','desktop','wr-old','s1','OK?',NULL);
CREATE TABLE host_guard (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    stopped_at TEXT,
    stopped_by TEXT,
    stopped_ended INTEGER NOT NULL DEFAULT 0,
    stopped_failed INTEGER NOT NULL DEFAULT 0,
    fence TEXT NOT NULL DEFAULT 'none'
 );
INSERT INTO "host_guard" VALUES(1,NULL,NULL,0,0,'none');
CREATE TABLE host_monitors (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    snapshot TEXT,
    last_run TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
, fence_void TEXT);
CREATE TABLE item_costs (
    execution_id TEXT PRIMARY KEY,
    item_id TEXT,
    root TEXT NOT NULL,
    usd REAL NOT NULL,
    costed INTEGER NOT NULL
 );
INSERT INTO "item_costs" VALUES('ex-9ac800647b87',NULL,'tk-de1689e56308',0.0,0);
INSERT INTO "item_costs" VALUES('ex-46eeae806f41',NULL,'tk-de1689e56308',0.0,0);
INSERT INTO "item_costs" VALUES('ex-ed97806a0754',NULL,'tk-de1689e56308',0.0,0);
CREATE TABLE phone_bot (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    last_id TEXT,
    enabled INTEGER NOT NULL
);
CREATE TABLE phone_devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_seen TEXT
);
CREATE TABLE phone_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    body TEXT NOT NULL
);
CREATE TABLE phone_web (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL,
    ts_name TEXT
, lan INTEGER NOT NULL DEFAULT 0, pin_hash TEXT, pin_salt TEXT, pin_wrong INTEGER NOT NULL DEFAULT 0, lan_approve_ip TEXT);
CREATE TABLE plan_steps (
    plan_id TEXT NOT NULL REFERENCES plans(id),
    ord INTEGER NOT NULL,
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    depends_on TEXT NOT NULL,
    gate INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', note TEXT,
    PRIMARY KEY (plan_id, key)
 );
CREATE TABLE plans (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    state TEXT NOT NULL,
    execution_id TEXT,
    created_at TEXT NOT NULL
 , decided_at TEXT, decided_by TEXT);
CREATE TABLE repo_notes (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    text TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE TABLE run_limit (id INTEGER PRIMARY KEY CHECK (id = 1), max INTEGER);
INSERT INTO "run_limit" VALUES(1,NULL);
CREATE TABLE run_requests (
   seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL,
   settings TEXT, asked_at TEXT NOT NULL, removed_at TEXT, reason TEXT,
   CHECK ((removed_at IS NULL) = (settings IS NOT NULL)));
CREATE TABLE store_floor (step INTEGER PRIMARY KEY, floor INTEGER NOT NULL);
INSERT INTO "store_floor" VALUES(28,28);
INSERT INTO "store_floor" VALUES(29,29);
INSERT INTO "store_floor" VALUES(30,30);
INSERT INTO "store_floor" VALUES(31,31);
INSERT INTO "store_floor" VALUES(32,32);
INSERT INTO "store_floor" VALUES(33,33);
INSERT INTO "store_floor" VALUES(34,34);
INSERT INTO "store_floor" VALUES(35,35);
INSERT INTO "store_floor" VALUES(36,36);
INSERT INTO "store_floor" VALUES(37,37);
INSERT INTO "store_floor" VALUES(38,38);
INSERT INTO "store_floor" VALUES(39,39);
INSERT INTO "store_floor" VALUES(40,39);
INSERT INTO "store_floor" VALUES(41,41);
INSERT INTO "store_floor" VALUES(42,42);
INSERT INTO "store_floor" VALUES(43,43);
CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        cwd TEXT NOT NULL,
        repo TEXT,
        desired TEXT NOT NULL,
        observed TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        legacy_kind TEXT,
        legacy_id TEXT
    , grant_json TEXT, plan_id TEXT, step_key TEXT, run_id TEXT, run_stage TEXT, run_step TEXT, run_round INTEGER NOT NULL DEFAULT 0, decided_by TEXT, origin TEXT, work_item_id TEXT, pr_url TEXT, pr_at TEXT);
INSERT INTO "tasks" VALUES('tk-de1689e56308','Release: IKE-9','Ship the login fix','/tmp/repo',NULL,'active','new','2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,'desktop',NULL,NULL,NULL,NULL);
INSERT INTO "tasks" VALUES('tk-085449eed244','Release / Stage s1 / Dev','write code

--- host: the task of this step ---
[{"event":"started"},{"after_ms":0,"event":"finished","outcome":"succeeded","result":"{\"findings\":[],\"summary\":\"fine\",\"trace\":{\"branch\":\"fix/login\",\"commit\":\"abc1234\"}}"}]
--- host: end of the task ---

Return a short summary and every finding with a severity (blocker, high, medium or low). Return no findings when you found none.

When your work made or found any of these, also return them in trace: branch (the git branch), commit (the hash), mr (the merge request number or URL), liveTest (pass or fail, only after a live test you ran), report (where the report is).','/tmp/repo',NULL,'active','succeeded','2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,NULL,NULL,NULL,NULL,'wr-old','s1','a',0,'desktop',NULL,NULL,NULL,NULL);
INSERT INTO "tasks" VALUES('tk-705077aba3ee','Release / Stage s1 / QA','You test.

--- host: the task of this step ---
[{"event":"started"},{"after_ms":0,"event":"finished","outcome":"succeeded","result":"{\"findings\":[],\"summary\":\"fine\",\"trace\":{\"branch\":\"fix/login\",\"commit\":\"abc1234\"}}"}]
--- host: end of the task ---

Return a short summary and every finding with a severity (blocker, high, medium or low). Return no findings when you found none.

When your work made or found any of these, also return them in trace: branch (the git branch), commit (the hash), mr (the merge request number or URL), liveTest (pass or fail, only after a live test you ran), report (where the report is).','/tmp/repo',NULL,'active','succeeded','2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,NULL,NULL,NULL,NULL,'wr-old','s1','b',0,'desktop',NULL,NULL,NULL,NULL);
INSERT INTO "tasks" VALUES('tk-723df036cc31','Release / Stage s2 / QA','You test.

--- host: the task of this step ---
[{"event":"started"},{"after_ms":0,"event":"finished","outcome":"succeeded","result":"{\"findings\":[],\"summary\":\"fine\",\"trace\":{\"branch\":\"fix/login\",\"commit\":\"abc1234\"}}"}]
--- host: end of the task ---

Return a short summary and every finding with a severity (blocker, high, medium or low). Return no findings when you found none.

When your work made or found any of these, also return them in trace: branch (the git branch), commit (the hash), mr (the merge request number or URL), liveTest (pass or fail, only after a live test you ran), report (where the report is).','/tmp/repo',NULL,'active','succeeded','2026-12-30T09:16:45Z','2026-12-30T09:16:45Z',NULL,NULL,NULL,NULL,NULL,'wr-old','s2','c',0,'desktop',NULL,NULL,NULL,NULL);
CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    members TEXT NOT NULL,
    repos TEXT NOT NULL,
    department TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE TABLE token_names (name TEXT PRIMARY KEY);
CREATE TABLE transcript_keep (id INTEGER PRIMARY KEY CHECK (id = 1), keep INTEGER NOT NULL CHECK (keep IN (0, 1)));
INSERT INTO "transcript_keep" VALUES(1,1);
CREATE TABLE transcripts (execution_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('kept', 'off', 'runtime', 'unread', 'failed', 'removed')));
INSERT INTO "transcripts" VALUES('ex-9ac800647b87','kept');
INSERT INTO "transcripts" VALUES('ex-46eeae806f41','kept');
INSERT INTO "transcripts" VALUES('ex-ed97806a0754','kept');
CREATE TABLE wf_roles (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
INSERT INTO "wf_roles" VALUES('dev','{"id":"dev","name":"Dev","summary":"","instruction":"write code","mcp":[],"avoidMcp":[],"inputs":"","outputs":"","done":"","keys":[],"skills":[{"scope":"iketerm","name":"mine"},{"scope":"iketerm","name":"ghost"}]}','2026-12-30T09:16:45Z');
INSERT INTO "wf_roles" VALUES('qa','{"id":"qa","name":"QA","summary":"","instruction":"You test.","mcp":[],"avoidMcp":[],"inputs":"","outputs":"","done":"","keys":[]}','2026-12-30T09:16:45Z');
CREATE TABLE wf_run_stages (
    run_id TEXT NOT NULL REFERENCES wf_runs(id),
    stage TEXT NOT NULL,
    ord INTEGER NOT NULL,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    note TEXT, round INTEGER NOT NULL DEFAULT 0, manual INTEGER NOT NULL DEFAULT 0, checks TEXT,
    PRIMARY KEY (run_id, stage)
 );
INSERT INTO "wf_run_stages" VALUES('wr-old','s1',0,'Stage s1','succeeded',NULL,0,0,NULL);
INSERT INTO "wf_run_stages" VALUES('wr-old','s2',1,'Stage s2','failed','Giai đoạn cần kiểm tra test mà repo chưa duyệt.',0,0,'{"rows":[{"name":"test","state":"never"}],"note":"Giai đoạn cần kiểm tra test mà repo chưa duyệt."}');
CREATE TABLE wf_run_steps (
    run_id TEXT NOT NULL REFERENCES wf_runs(id),
    stage TEXT NOT NULL,
    step TEXT NOT NULL,
    ord INTEGER NOT NULL,
    role TEXT NOT NULL,
    state TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (run_id, stage, step)
 );
INSERT INTO "wf_run_steps" VALUES('wr-old','s1','a',0,'dev','succeeded',NULL);
INSERT INTO "wf_run_steps" VALUES('wr-old','s1','b',1,'qa','succeeded',NULL);
INSERT INTO "wf_run_steps" VALUES('wr-old','s2','c',0,'qa','succeeded',NULL);
CREATE TABLE wf_runs (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    name TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    state TEXT NOT NULL,
    ticket TEXT NOT NULL,
    trace TEXT NOT NULL,
    decided_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    ended_at TEXT
 , settings TEXT, origin TEXT, end_reason TEXT, use_id TEXT, department_id TEXT, team_id TEXT);
INSERT INTO "wf_runs" VALUES('wr-old','wf-old','Release','{"roles":[{"avoidMcp":[],"done":"","id":"dev","inputs":"","instruction":"write code","keys":[],"mcp":[],"name":"Dev","outputs":"","skills":[{"name":"mine","scope":"iketerm"},{"name":"ghost","scope":"iketerm"}],"summary":""},{"avoidMcp":[],"done":"","id":"qa","inputs":"","instruction":"You test.","keys":[],"mcp":[],"name":"QA","outputs":"","summary":""}],"workflow":{"description":"Build, then check","id":"wf-old","name":"Release","stages":[{"arrangement":"sequence","fixLoop":null,"gate":"OK?","id":"s1","mode":"auto","name":"Stage s1","steps":[{"id":"a","role":"dev","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"},{"id":"b","role":"qa","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"}]},{"arrangement":"parallel","checks":["test"],"fixLoop":null,"gate":"","id":"s2","mode":"auto","name":"Stage s2","steps":[{"id":"c","role":"qa","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"}]}]}}','tk-de1689e56308','failed','IKE-9','{"branch":"fix/login","commit":"abc1234"}','desktop','2026-12-30T09:16:45Z','2026-12-30T09:16:45Z','{"runtime":"fake","maxParallel":2}',NULL,NULL,NULL,NULL,NULL);
CREATE TABLE wf_workflows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
INSERT INTO "wf_workflows" VALUES('wf-old','Release','{"id":"wf-old","name":"Release","description":"Build, then check","stages":[{"id":"s1","name":"Stage s1","arrangement":"sequence","mode":"auto","steps":[{"id":"a","role":"dev","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"},{"id":"b","role":"qa","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"}],"fixLoop":null,"gate":"OK?"},{"id":"s2","name":"Stage s2","arrangement":"parallel","mode":"auto","steps":[{"id":"c","role":"qa","task":"[{\"event\":\"started\"},{\"after_ms\":0,\"event\":\"finished\",\"outcome\":\"succeeded\",\"result\":\"{\\\"findings\\\":[],\\\"summary\\\":\\\"fine\\\",\\\"trace\\\":{\\\"branch\\\":\\\"fix/login\\\",\\\"commit\\\":\\\"abc1234\\\"}}\"}]"}],"fixLoop":null,"gate":"","checks":["test"]}]}','2026-12-30T09:16:45Z');
CREATE TABLE work_item_counter (id INTEGER PRIMARY KEY CHECK (id = 1), next INTEGER NOT NULL);
INSERT INTO "work_item_counter" VALUES(1,1);
CREATE TABLE work_items (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    parent_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    criteria TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    rev INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    labels TEXT NOT NULL DEFAULT '[]',
    assignee TEXT,
    source_tracker TEXT, source_key TEXT, source_url TEXT,
    blocked INTEGER NOT NULL DEFAULT 0,
    blocked_reason TEXT,
    repo TEXT,
    decided_by TEXT NOT NULL,
    decider_id TEXT NOT NULL,
    decided_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 , pr_url TEXT, pr_at TEXT, given_rev INTEGER, given_task TEXT, assignee_kind TEXT, assignee_id TEXT);
CREATE TABLE workflow_uses (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    department TEXT NOT NULL,
    team TEXT NOT NULL,
    workflow TEXT NOT NULL,
    folders TEXT NOT NULL,
    repo TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
CREATE INDEX tasks_observed ON tasks(observed);
CREATE UNIQUE INDEX tasks_legacy ON tasks(legacy_kind, legacy_id) WHERE legacy_kind IS NOT NULL;
CREATE INDEX gates_task ON gates(task_id);
CREATE UNIQUE INDEX gates_before_run ON gates(task_id) WHERE kind = 'before_run';
CREATE UNIQUE INDEX gates_after_result ON gates(execution_id) WHERE kind = 'after_result';
CREATE INDEX plans_task ON plans(task_id);
CREATE UNIQUE INDEX tasks_step ON tasks(plan_id, step_key) WHERE plan_id IS NOT NULL;
CREATE INDEX wf_runs_workflow ON wf_runs(workflow_id);
CREATE UNIQUE INDEX tasks_run_step ON tasks(run_id, run_stage, run_step, run_round) WHERE run_id IS NOT NULL;
CREATE UNIQUE INDEX gates_stage ON gates(run_id, run_stage) WHERE kind = 'stage';
CREATE INDEX api_requests_token ON api_requests(token_id, state);
CREATE INDEX repo_notes_repo ON repo_notes(repo, updated_at);
CREATE INDEX work_items_parent ON work_items(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX work_items_status ON work_items(status, updated_at);
CREATE INDEX tasks_work_item ON tasks(work_item_id) WHERE work_item_id IS NOT NULL;
CREATE INDEX audit_log_item ON audit_log(item_id, num) WHERE item_id IS NOT NULL;
CREATE INDEX audit_log_target ON audit_log(target_id, num);
CREATE INDEX item_costs_item ON item_costs(item_id) WHERE item_id IS NOT NULL;
CREATE UNIQUE INDEX column_rules_repo_status ON column_rules (repo, status);
CREATE INDEX teams_department ON teams (department);
CREATE UNIQUE INDEX workflow_uses_one ON workflow_uses (department, workflow, repo, file_name, team);
CREATE UNIQUE INDEX run_requests_waiting ON run_requests (task_id) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX check_runs_open ON check_runs (folder, name) WHERE state IN ('waiting','running');
CREATE INDEX check_runs_of ON check_runs (folder, name, seq);
DELETE FROM "sqlite_sequence";
COMMIT;
PRAGMA user_version = 43;
