//! Stages drawn as a graph and back, and what a graph must be to be saved (docs/v5-run-canvas-spec.md 12.3, 12.4). Pure
//! code: no store, no command.

use crate::host::workflow::{conditions_ok, retries_ok, validate_stages};
use crate::lang::tr;
use crate::host_proto::*;
use std::collections::{HashMap, HashSet};

const NOT_STAGES: &str = "this host takes a graph in the shape of stages only";

/// The graph of a workflow, in the order the engine runs a stage: its steps, its fix loop, its checks, then one gate. It cannot
/// fail and has no limit. A node id comes from ids alone (`<stage>:<step>`, or `<stage>:.<word>`; no id has `:` or `.`), so two
/// conversions agree, and a stage renamed or moved keeps its nodes. A stage with no steps gives no node.
pub fn graph_of(w: &Workflow) -> Graph {
    let stages = w.stages.iter().map(|s| GraphStage { id: s.id.clone(), name: s.name.clone(), condition: s.condition.clone() }).collect();
    let mut g = Graph { id: w.id.clone(), name: w.name.clone(), description: w.description.clone(), stages, nodes: vec![], edges: vec![] };
    let mut last: Option<String> = None;
    for s in w.stages.iter().filter(|s| !s.steps.is_empty()) {
        let edge = |g: &mut Graph, from: &str, to: &str| g.edges.push(GraphEdge { from: from.into(), to: to.into() });
        // a node after the last one, with the edge between the two
        let then = |g: &mut Graph, last: &mut Option<String>, n: GraphNode| {
            if let Some(from) = last {
                edge(g, from, &n.id);
            }
            *last = Some(n.id.clone());
            g.nodes.push(n);
        };
        let entry = g.nodes.len();
        let agent = |p: &WorkflowStep| GraphNode { role: Some(p.role.clone()), task: Some(p.task.clone()), retry: p.retry, ..node(s, &p.id, NodeKind::Agent) };
        match (s.mode, s.arrangement) {
            // the engine reads neither the arrangement nor the fix loop of a manual stage
            (StageMode::Manual, _) => then(&mut g, &mut last, GraphNode { steps: s.steps.clone(), ..node(s, ".wait", NodeKind::Wait) }),
            (StageMode::Auto, Arrangement::Sequence) => s.steps.iter().for_each(|p| then(&mut g, &mut last, agent(p))),
            (StageMode::Auto, Arrangement::Parallel) => {
                let (fork, join) = (node(s, ".fork", NodeKind::Fork), node(s, ".join", NodeKind::Join));
                then(&mut g, &mut last, fork.clone());
                let steps: Vec<_> = s.steps.iter().map(agent).collect();
                steps.iter().for_each(|n| edge(&mut g, &fork.id, &n.id));
                steps.iter().for_each(|n| edge(&mut g, &n.id, &join.id));
                g.nodes.extend(steps);
                last = Some(join.id.clone());
                g.nodes.push(join);
            }
        }
        for n in tail(s) {
            // a fix loop goes back to where its stage begins
            let back = g.nodes.get(entry).filter(|_| n.kind == NodeKind::Loop).map(|to| (n.id.clone(), to.id.clone()));
            then(&mut g, &mut last, n);
            if let Some((from, to)) = back {
                edge(&mut g, &from, &to);
            }
        }
    }
    g
}

/// A node of stage `s` that holds nothing yet.
fn node(s: &Stage, id: &str, kind: NodeKind) -> GraphNode {
    GraphNode { id: format!("{}:{id}", s.id), kind, stage: s.id.clone(), role: None, task: None, max: None, label: None, checks: vec![], steps: vec![], retry: None }
}

/// What follows the steps of a stage, in order: its fix loop (not in a manual stage), its checks, then a push approval or an
/// approval. The graph is drawn from this list and the engine ends a stage by it. Of the stage alone: a stage with no steps has
/// these too, though `graph_of` draws no node for it.
pub fn tail(s: &Stage) -> Vec<GraphNode> {
    let mut after = vec![];
    if let Some(f) = s.fix_loop.as_ref().filter(|_| s.mode == StageMode::Auto) {
        after.push(GraphNode { role: Some(f.fixer.clone()), max: Some(f.max), ..node(s, ".fix", NodeKind::Loop) });
    }
    if !s.checks.is_empty() {
        after.push(GraphNode { checks: s.checks.clone(), ..node(s, ".checks", NodeKind::Check) });
    }
    let label = Some(s.gate.trim().to_string()).filter(|l| !l.is_empty());
    if s.push {
        after.push(GraphNode { label, ..node(s, ".push", NodeKind::Push) });
    } else if label.is_some() {
        after.push(GraphNode { label, ..node(s, ".gate", NodeKind::Approval) });
    }
    after
}

fn short(s: &str) -> String {
    s.chars().take(40).collect()
}

/// The way back. It never panics on a graph that was not validated; what it cannot say in stages is left out, and the shape rule
/// of `validate_graph` refuses such a graph.
pub fn stages_of(g: &Graph) -> Result<Workflow, String> {
    let mut ids = HashSet::new();
    let mut stages = vec![];
    for stage in &g.stages {
        if !ids.insert(stage.id.as_str()) {
            return Err(format!("a stage id is used once (at {:?})", short(&stage.id)));
        }
        let nodes: Vec<&GraphNode> = g.nodes.iter().filter(|n| n.stage == stage.id).collect();
        if nodes.is_empty() {
            return Err(format!("stage {:?} of the graph has no node", short(&stage.id)));
        }
        let of = |kind| nodes.iter().find(|n| n.kind == kind);
        let prefix = format!("{}:", stage.id);
        let wait = of(NodeKind::Wait);
        let steps = match wait {
            Some(w) => w.steps.clone(),
            None => nodes
                .iter()
                .filter(|n| n.kind == NodeKind::Agent)
                .map(|n| WorkflowStep { id: n.id.strip_prefix(&prefix).unwrap_or(&n.id).into(), role: n.role.clone().unwrap_or_default(), task: n.task.clone().unwrap_or_default(), retry: n.retry })
                .collect(),
        };
        let push = of(NodeKind::Push);
        stages.push(Stage {
            id: stage.id.clone(),
            name: stage.name.clone(),
            arrangement: if of(NodeKind::Fork).is_some() { Arrangement::Parallel } else { Arrangement::Sequence },
            mode: if wait.is_some() { StageMode::Manual } else { StageMode::Auto },
            steps,
            fix_loop: of(NodeKind::Loop).map(|n| FixLoop { fixer: n.role.clone().unwrap_or_default(), max: n.max.unwrap_or_default() }),
            gate: push.or(of(NodeKind::Approval)).and_then(|n| n.label.clone()).unwrap_or_default(),
            push: push.is_some(),
            checks: of(NodeKind::Check).map(|n| n.checks.clone()).unwrap_or_default(),
            condition: stage.condition.clone(),
        });
    }
    Ok(Workflow { id: g.id.clone(), name: g.name.clone(), description: g.description.clone(), stages, builtin: None })
}

/// Whether the edge from node `a` to node `b` is the one back of a fix loop, to an earlier node of its own stage: it is not part of
/// the way through.
fn back_edge(g: &Graph, a: usize, b: usize) -> bool {
    g.nodes[a].kind == NodeKind::Loop && b < a && g.nodes[a].stage == g.nodes[b].stage
}

/// The nodes that may go on: not done themselves, and every edge into them comes from a node that is done. In the order of
/// `g.nodes`. A node counts as done only when `done` says so and every node with an edge into it counts as done. The edge back
/// of a fix loop is left out. No error, no panic, on any graph.
pub fn ready<'a>(g: &'a Graph, done: &dyn Fn(&GraphNode) -> bool) -> Vec<&'a GraphNode> {
    let at: HashMap<&str, usize> = g.nodes.iter().enumerate().map(|(i, n)| (n.id.as_str(), i)).collect();
    // `None` for an edge from a node that is not in the graph
    let mut into: Vec<Vec<Option<usize>>> = vec![vec![]; g.nodes.len()];
    for e in &g.edges {
        let from = at.get(e.from.as_str()).copied();
        if let Some(&b) = at.get(e.to.as_str())
            && !from.is_some_and(|a| back_edge(g, a, b))
        {
            into[b].push(from);
        }
    }
    let mut counts = vec![false; g.nodes.len()];
    let mut may = vec![];
    // one walk in order: an edge from a later node finds it not counted, so a graph in a wrong order waits
    for (b, node) in g.nodes.iter().enumerate() {
        if into[b].iter().all(|a| a.is_some_and(|a| counts[a])) {
            if done(node) {
                counts[b] = true;
            } else {
                may.push(node);
            }
        }
    }
    may
}

/// Whether a graph may be saved: within the limits, every node reached, an end reached, no cycle but a fix loop's, the shape of
/// stages, and then the rules of a workflow.
pub fn validate_graph(g: &Graph, role_exists: &dyn Fn(&str) -> bool) -> Result<(), String> {
    if g.nodes.is_empty() || g.nodes.len() > GRAPH_NODES_MAX {
        return Err(format!("a graph has 1 to {GRAPH_NODES_MAX} nodes, this has {}", g.nodes.len()));
    }
    if g.edges.len() > GRAPH_EDGES_MAX {
        return Err(format!("a graph has at most {GRAPH_EDGES_MAX} edges, this has {}", g.edges.len()));
    }
    let mut at = HashMap::new();
    for (i, n) in g.nodes.iter().enumerate() {
        if at.insert(n.id.as_str(), i).is_some() {
            return Err(format!("a node id is used once (at {:?})", short(&n.id)));
        }
    }
    let mut seen = HashSet::new();
    let mut next = vec![vec![]; g.nodes.len()];
    let mut into = vec![0usize; g.nodes.len()];
    for e in &g.edges {
        let (from, to) = (short(&e.from), short(&e.to));
        if !seen.insert((e.from.as_str(), e.to.as_str())) {
            return Err(format!("an edge is there once (from {from:?} to {to:?})"));
        }
        let (Some(&a), Some(&b)) = (at.get(e.from.as_str()), at.get(e.to.as_str())) else {
            return Err(format!("an edge goes from a node to a node of the graph (from {from:?} to {to:?})"));
        };
        if !back_edge(g, a, b) {
            next[a].push(b);
            into[b] += 1;
        }
    }
    let mut reached = vec![false; g.nodes.len()];
    let mut todo = vec![0];
    while let Some(a) = todo.pop() {
        if !std::mem::replace(&mut reached[a], true) {
            todo.extend(&next[a]);
        }
    }
    if let Some(i) = reached.iter().position(|r| !r) {
        return Err(format!("node {:?} is not reached from the first node", short(&g.nodes[i].id)));
    }
    if next.iter().all(|n| !n.is_empty()) {
        return Err("the graph has no end that is reached".into());
    }
    // takes away the nodes nothing leads to, one after the other: a cycle is what stays
    let mut free: Vec<usize> = (0..g.nodes.len()).filter(|&i| into[i] == 0).collect();
    let mut taken = 0;
    while let Some(a) = free.pop() {
        taken += 1;
        for &b in &next[a] {
            into[b] -= 1;
            if into[b] == 0 {
                free.push(b);
            }
        }
    }
    if taken != g.nodes.len() {
        return Err("the graph has a cycle outside a fix loop".into());
    }
    // before the shape, which would only say that the stage form keeps a policy on an agent's node alone
    if let Some(n) = g.nodes.iter().find(|n| n.retry.is_some() && n.kind != NodeKind::Agent) {
        return Err(match n.kind {
            NodeKind::Check => tr("Kiểm tra không tự thử lại: bấm \"Chạy lại\".", "a check is not tried again by itself: press \"Run again\""),
            _ => tr("chỉ bước agent tự thử lại", "only an agent's step is tried again"),
        });
    }
    let w = stages_of(g)?;
    if graph_of(&w) != *g {
        return Err(NOT_STAGES.into());
    }
    validate_stages(&w, role_exists)?;
    conditions_ok(&w.stages)?;
    retries_ok(&w.stages)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::workflow::validate_workflow;
    use serde_json::{json, Value};

    const ANY: &dyn Fn(&str) -> bool = &|r| r != "ghost";

    fn step(id: &str, role: &str) -> WorkflowStep {
        WorkflowStep { retry: None, id: id.into(), role: role.into(), task: format!("t{id}") }
    }

    fn stage(id: &str, arrangement: Arrangement, steps: &[(&str, &str)]) -> Stage {
        Stage {
            condition: None,
            id: id.into(),
            name: format!("Stage {id}"),
            arrangement,
            mode: StageMode::Auto,
            steps: steps.iter().map(|(i, r)| step(i, r)).collect(),
            fix_loop: None,
            gate: String::new(),
            push: false,
            checks: vec![],
        }
    }

    fn flow(stages: Vec<Stage>) -> Workflow {
        Workflow { id: "wf".into(), name: "Flow".into(), description: "d".into(), stages, builtin: None }
    }

    /// Stage `s` of the steps a and b, with the options named.
    fn with(mode: StageMode, arrangement: Arrangement, options: &[&str]) -> Stage {
        let mut s = Stage { mode, ..stage("s", arrangement, &[("a", "dev"), ("b", "qa")]) };
        for o in options {
            match *o {
                "fix" => s.fix_loop = Some(FixLoop { fixer: "fx".into(), max: 2 }),
                "checks" => s.checks = vec!["test".into(), "lint".into()],
                "gate" => s.gate = " OK? ".into(),
                "push" => s.push = true,
                _ => unreachable!(),
            }
        }
        s
    }

    /// The nodes as `id kind` and what each holds; the edges as `from>to`.
    fn drawn(g: &Graph) -> (Vec<String>, String) {
        let nodes = g.nodes.iter().map(|n| {
            let mut said = vec![n.id.clone(), serde_json::to_value(n.kind).unwrap().as_str().unwrap().to_string()];
            said.extend([&n.role, &n.task].into_iter().flatten().cloned());
            said.extend(n.max.map(|m| m.to_string()));
            said.extend(n.label.clone());
            said.extend(Some(n.checks.join("+")).filter(|c| !c.is_empty()));
            said.extend(Some(n.steps.iter().map(|p| format!("{}/{}/{}", p.id, p.role, p.task)).collect::<Vec<_>>().join(",")).filter(|c| !c.is_empty()));
            said.join(" ")
        });
        (nodes.collect(), g.edges.iter().map(|e| format!("{}>{}", e.from, e.to).replace("s:", "")).collect::<Vec<_>>().join(" "))
    }

    /// Every arrangement and a manual stage, with each option alone and the gate with the push.
    fn table() -> Vec<(Stage, Vec<&'static str>, &'static str)> {
        use Arrangement::{Parallel, Sequence};
        use StageMode::{Auto, Manual};
        const A: &str = "s:a agent dev ta";
        const B: &str = "s:b agent qa tb";
        const F: &str = "s:.fork fork";
        const J: &str = "s:.join join";
        const W: &str = "s:.wait wait a/dev/ta,b/qa/tb";
        const L: &str = "s:.fix loop fx 2";
        const C: &str = "s:.checks check test+lint";
        const G: &str = "s:.gate approval OK?";
        const P: &str = "s:.push push";
        const PL: &str = "s:.push push OK?";
        let seq = |o: &[&str]| with(Auto, Sequence, o);
        let par = |o: &[&str]| with(Auto, Parallel, o);
        let man = |o: &[&str]| with(Manual, Parallel, o);
        const PAR: &str = ".fork>a .fork>b a>.join b>.join";
        vec![
            (seq(&[]), vec![A, B], "a>b"),
            (seq(&["fix"]), vec![A, B, L], "a>b b>.fix .fix>a"),
            (seq(&["checks"]), vec![A, B, C], "a>b b>.checks"),
            (seq(&["gate"]), vec![A, B, G], "a>b b>.gate"),
            (seq(&["push"]), vec![A, B, P], "a>b b>.push"),
            (seq(&["gate", "push"]), vec![A, B, PL], "a>b b>.push"),
            (seq(&["fix", "checks", "gate"]), vec![A, B, L, C, G], "a>b b>.fix .fix>a .fix>.checks .checks>.gate"),
            (par(&[]), vec![F, A, B, J], PAR),
            (par(&["fix"]), vec![F, A, B, J, L], ".fork>a .fork>b a>.join b>.join .join>.fix .fix>.fork"),
            (par(&["checks"]), vec![F, A, B, J, C], ".fork>a .fork>b a>.join b>.join .join>.checks"),
            (par(&["gate"]), vec![F, A, B, J, G], ".fork>a .fork>b a>.join b>.join .join>.gate"),
            (par(&["push"]), vec![F, A, B, J, P], ".fork>a .fork>b a>.join b>.join .join>.push"),
            (par(&["gate", "push"]), vec![F, A, B, J, PL], ".fork>a .fork>b a>.join b>.join .join>.push"),
            (stage("s", Parallel, &[("a", "dev")]), vec![F, A, J], ".fork>a a>.join"),
            (man(&[]), vec![W], ""),
            (man(&["fix"]), vec![W], ""),
            (man(&["checks"]), vec![W, C], ".wait>.checks"),
            (man(&["gate"]), vec![W, G], ".wait>.gate"),
            (man(&["push"]), vec![W, P], ".wait>.push"),
            (man(&["gate", "push"]), vec![W, PL], ".wait>.push"),
        ]
    }

    #[test]
    fn each_stage_and_option_is_drawn_as_the_engine_runs_it_and_read_back_as_it_was() {
        for (s, nodes, edges) in table() {
            let w = flow(vec![s.clone()]);
            let g = graph_of(&w);
            assert_eq!(drawn(&g), (nodes.iter().map(|n| n.to_string()).collect(), edges.to_string()), "{s:?}");
            assert_eq!(serde_json::to_vec(&g).unwrap(), serde_json::to_vec(&graph_of(&w)).unwrap());
            assert_eq!(validate_graph(&g, ANY), Ok(()), "{s:?}");
            // what the way back loses: the blanks around a gate, and what a manual stage does not read
            let mut back = s;
            back.gate = back.gate.trim().into();
            if back.mode == StageMode::Manual {
                (back.arrangement, back.fix_loop) = (Arrangement::Sequence, None);
            }
            assert_eq!(stages_of(&g).unwrap(), flow(vec![back]));
        }
    }

    #[test]
    fn stages_are_joined_and_a_renamed_or_moved_stage_keeps_its_nodes() {
        let (one, two) = (stage("s", Arrangement::Sequence, &[("a", "dev")]), stage("t", Arrangement::Parallel, &[("b", "qa")]));
        let g = graph_of(&flow(vec![one.clone(), two.clone()]));
        assert_eq!(drawn(&g).1, "a>t:.fork t:.fork>t:b t:b>t:.join");
        let ids = |g: &Graph| g.nodes.iter().map(|n| n.id.clone()).collect::<std::collections::BTreeSet<_>>();
        let moved = graph_of(&flow(vec![two, Stage { name: "Other".into(), ..one }]));
        assert_eq!(ids(&moved), ids(&g));
    }

    #[test]
    fn a_stage_with_no_step_gives_no_node_wherever_it_stands() {
        let empty = |id: &str, mode| Stage { condition: None, id: id.into(), name: format!("Stage {id}"), steps: vec![], ..with(mode, Arrangement::Parallel, &["fix", "checks", "gate", "push"]) };
        let (one, two) = (stage("s", Arrangement::Sequence, &[("a", "dev")]), stage("t", Arrangement::Sequence, &[("b", "qa")]));
        for mode in [StageMode::Auto, StageMode::Manual] {
            let g = graph_of(&flow(vec![empty("x", mode), one.clone(), empty("y", mode), two.clone(), empty("z", mode)]));
            assert_eq!(drawn(&g), (vec!["s:a agent dev ta".into(), "t:b agent qa tb".into()], "a>t:b".into()));
            let alone = graph_of(&flow(vec![empty("x", mode)]));
            assert!(alone.nodes.is_empty() && alone.edges.is_empty());
        }
    }

    /// AC39, AC51 and P1.
    #[test]
    fn a_retry_stays_through_the_graph_and_only_an_agents_step_that_is_not_manual_holds_one() {
        let with = |extra, wait| {
            let mut w = conditioned(ran("a"));
            w.stages[0].steps[0].retry = Some(Retry { extra, wait });
            w
        };
        for (extra, wait) in [(1, 0), (3, 600)] {
            let w = with(extra, wait);
            let g = graph_of(&w);
            assert_eq!(validate_graph(&g, ANY), Ok(()));
            assert_eq!(stages_of(&g).unwrap().stages[0].steps[0].retry, Some(Retry { extra, wait }));
        }
        for (extra, wait) in [(0, 0), (4, 0), (1, 601)] {
            let said = validate_graph(&graph_of(&with(extra, wait)), ANY).unwrap_err();
            assert!(said.contains("1 to 3") || said.contains("từ 1 đến 3"), "{extra} {wait}: {said}");
        }
        // a stage chain holds none
        let mut chain_of = with(1, 0);
        chain_of.stages[2].condition = None;
        let said = validate_workflow(&chain_of, ANY).unwrap_err();
        assert!(said.contains("no retry") || said.contains("tự thử lại"), "{said}");
        // nor a step a person does
        let mut hand = conditioned(ran("a"));
        hand.stages[1].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
        let said = validate_graph(&graph_of(&hand), ANY).unwrap_err();
        assert!(said.contains("manual stage") || said.contains("làm tay"), "{said}");
        // nor any node but an agent's
        let mut all = with(1, 0);
        all.stages[0].fix_loop = Some(FixLoop { fixer: "dev".into(), max: 1 });
        all.stages[0].checks = vec!["test".into()];
        let g = graph_of(&all);
        assert_eq!(validate_graph(&g, ANY), Ok(()));
        for (i, n) in g.nodes.iter().enumerate().filter(|(_, n)| n.kind != NodeKind::Agent) {
            let mut bad = g.clone();
            bad.nodes[i].retry = Some(Retry { extra: 1, wait: 0 });
            let said = validate_graph(&bad, ANY).unwrap_err();
            let check = n.kind == NodeKind::Check;
            assert!(if check { said.contains("\"Run again\"") || said.contains("\"Chạy lại\"") } else { said.contains("only an agent's step") || said.contains("chỉ bước agent") }, "{}: {said}", n.id);
        }
        // the limit of a graph's nodes is the limit of what a policy can be in
        let mut most = chain(10, 0);
        most.stages[0].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
        assert_eq!(validate_graph(&graph_of(&most), ANY), Ok(()));
        let mut over = chain(10, 1);
        over.stages[0].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
        assert!(validate_graph(&graph_of(&over), ANY).unwrap_err().contains("this has 201"));
    }

    /// `n` stages of 20 steps one after another, and one of `more` steps.
    fn chain(n: usize, more: usize) -> Workflow {
        let steps: Vec<(String, &str)> = (0..20).map(|i| (format!("p{i}"), "dev")).collect();
        let of = |id: &str, k: usize| stage(id, Arrangement::Sequence, &steps.iter().take(k).map(|(i, r)| (i.as_str(), *r)).collect::<Vec<_>>());
        let mut stages: Vec<Stage> = (0..n).map(|i| of(&format!("s{i}"), 20)).collect();
        if more > 0 {
            stages.push(of("last", more));
        }
        flow(stages)
    }

    #[test]
    fn a_saved_graph_has_a_limit_of_nodes_and_edges_and_a_chain_has_none() {
        assert_eq!(validate_graph(&graph_of(&chain(10, 0)), ANY), Ok(()));
        let over = validate_graph(&graph_of(&chain(10, 1)), ANY).unwrap_err();
        assert_eq!(over, "a graph has 1 to 200 nodes, this has 201");
        let mut g = graph_of(&chain(1, 0));
        g.edges = vec![GraphEdge { from: "s0:p0".into(), to: "s0:p1".into() }; 400];
        assert!(validate_graph(&g, ANY).unwrap_err().starts_with("an edge is there once"));
        g.edges.push(g.edges[0].clone());
        assert_eq!(validate_graph(&g, ANY).unwrap_err(), "a graph has at most 400 edges, this has 401");
        assert_eq!(graph_of(&chain(30, 0)).nodes.len(), 600);
    }

    #[test]
    fn a_graph_that_is_not_sound_or_not_in_the_shape_of_stages_is_refused_with_its_sentence() {
        let base = || graph_of(&flow(vec![stage("s", Arrangement::Sequence, &[("a", "dev"), ("b", "qa"), ("c", "qa")])]));
        let edge = |from: &str, to: &str| GraphEdge { from: from.into(), to: to.into() };
        let refused = |what: &str, change: &dyn Fn(&mut Graph), sentence: &str| {
            let mut g = base();
            change(&mut g);
            let said = validate_graph(&g, ANY).expect_err(what);
            assert!(said.contains(sentence), "{what}: {said}");
        };
        assert_eq!(validate_graph(&base(), ANY), Ok(()));
        refused("no node", &|g| g.nodes.clear(), "a graph has 1 to 200 nodes, this has 0");
        refused("a node twice", &|g| g.nodes.push(g.nodes[0].clone()), "a node id is used once");
        refused("an edge twice", &|g| g.edges.push(g.edges[0].clone()), "an edge is there once");
        refused("no such node", &|g| g.edges.push(edge("s:c", "s:d")), "an edge goes from a node to a node");
        refused("not reached", &|g| drop(g.edges.remove(0)), "is not reached from the first node");
        refused("no end", &|g| g.edges.push(edge("s:c", "s:a")), "no end that is reached");
        refused("a cycle", &|g| g.edges.push(edge("s:b", "s:a")), "a cycle outside a fix loop");
        refused("a way past a node", &|g| g.edges.push(edge("s:a", "s:c")), NOT_STAGES);
        refused("an id of another form", &|g| (g.nodes[0].id, g.edges[0].from) = ("a".into(), "a".into()), NOT_STAGES);
        refused("a role that is not there", &|g| g.nodes[1].role = Some("ghost".into()), "names the role \"ghost\"");
        refused("no name", &|g| g.name.clear(), "the name of a workflow");

        // a second gate after the push
        let mut g = graph_of(&flow(vec![with(StageMode::Auto, Arrangement::Sequence, &["gate", "push"])]));
        let gate = GraphNode { id: "s:.gate".into(), kind: NodeKind::Approval, ..g.nodes[2].clone() };
        g.nodes.push(gate);
        g.edges.push(edge("s:.push", "s:.gate"));
        assert_eq!(validate_graph(&g, ANY), Err(NOT_STAGES.into()));

        // the edge back of a loop goes to its own stage only
        let (before, after) = (stage("r", Arrangement::Sequence, &[("a", "dev")]), stage("u", Arrangement::Sequence, &[("a", "dev")]));
        let mut g = graph_of(&flow(vec![before, with(StageMode::Auto, Arrangement::Sequence, &["fix"]), after]));
        g.edges.iter_mut().find(|e| e.from == "s:.fix" && e.to == "s:a").unwrap().to = "r:a".into();
        assert!(validate_graph(&g, ANY).unwrap_err().contains("a cycle outside a fix loop"));
    }

    #[test]
    fn what_follows_the_steps_is_there_for_a_stage_with_no_step_too() {
        let mut s = with(StageMode::Auto, Arrangement::Sequence, &["checks", "gate"]);
        s.steps.clear();
        let after: Vec<_> = tail(&s).into_iter().map(|n| (n.kind, n.label)).collect();
        assert_eq!(after, [(NodeKind::Check, None), (NodeKind::Approval, Some("OK?".into()))]);
    }

    #[test]
    fn a_node_may_go_on_when_all_that_leads_to_it_is_done() {
        use Arrangement::{Parallel, Sequence};
        let two = |arrangement| graph_of(&flow(vec![stage("s", arrangement, &[("a", "dev"), ("b", "qa"), ("c", "qa")]), stage("t", Sequence, &[("d", "dev")])]));
        let (seq, par) = (two(Sequence), two(Parallel));
        let looped = graph_of(&flow(vec![with(StageMode::Auto, Sequence, &["fix"])]));
        let may = |g: &Graph, done: &str| {
            let done: Vec<&str> = done.split(' ').collect();
            ready(g, &|n| done.contains(&n.id.as_str())).iter().map(|n| n.id.as_str()).collect::<Vec<_>>().join(" ")
        };
        for (g, done, then) in [
            (&seq, "", "s:a"),
            (&seq, "s:a", "s:b"),
            (&seq, "s:a s:b s:c", "t:d"),
            (&seq, "s:a s:b s:c t:d", ""),
            // in a sequence, one that says done behind one that is not does not count
            (&seq, "s:b s:c", "s:a"),
            (&par, "", "s:.fork"),
            (&par, "s:.fork", "s:a s:b s:c"),
            // beside one that is not done, it does
            (&par, "s:.fork s:b s:.join", "s:a s:c"),
            (&par, "s:.fork s:a s:b s:c", "s:.join"),
            (&par, "s:.fork s:a s:b s:c s:.join", "t:d"),
            // the edge back of the loop holds nothing
            (&looped, "", "s:a"),
            (&looped, "s:a s:b", "s:.fix"),
        ] {
            assert_eq!(may(g, done), then, "done: {done:?}");
        }
        // an edge from a later node, or from a node that is not there, is waited for
        for from in ["t:d", "s:none"] {
            let mut g = two(Sequence);
            g.edges.push(GraphEdge { from: from.into(), to: "s:a".into() });
            assert_eq!(may(&g, "s:a s:b s:c t:d"), "", "from {from}");
        }
    }

    #[test]
    fn the_stages_of_a_graph_are_those_of_the_workflow_in_their_order() {
        let stages = vec![stage("v", Arrangement::Sequence, &[("a", "dev")]), with(StageMode::Auto, Arrangement::Parallel, &["fix", "checks", "gate"]), stage("t", Arrangement::Parallel, &[("b", "qa")])];
        let w = flow(stages);
        let g = graph_of(&w);
        let ids: Vec<&str> = w.stages.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(g.stages.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ids);
        let mut reached: Vec<&str> = g.nodes.iter().map(|n| n.stage.as_str()).collect();
        reached.dedup();
        assert_eq!(reached, ids);
    }

    #[test]
    fn the_way_back_refuses_a_stage_with_no_node_and_a_stage_id_used_twice() {
        let mut g = graph_of(&flow(vec![stage("s", Arrangement::Sequence, &[("a", "dev")])]));
        g.stages.push(g.stages[0].clone());
        assert!(stages_of(&g).unwrap_err().starts_with("a stage id is used once"));
        g.stages[1].id = "t".into();
        assert_eq!(stages_of(&g).unwrap_err(), "stage \"t\" of the graph has no node");
    }

    #[test]
    fn a_field_nobody_knows_never_parses_and_a_known_one_on_the_wrong_kind_is_refused() {
        // every kind of node, once
        let mut manual = stage("t", Arrangement::Sequence, &[("c", "dev")]);
        (manual.mode, manual.push) = (StageMode::Manual, true);
        let g = graph_of(&flow(vec![with(StageMode::Auto, Arrangement::Parallel, &["fix", "checks", "gate"]), manual]));
        assert_eq!(validate_graph(&g, ANY), Ok(()));
        let kinds: HashSet<String> = g.nodes.iter().map(|n| format!("{:?}", n.kind)).collect();
        assert_eq!(kinds.len(), 8);
        let whole = serde_json::to_value(&g).unwrap();
        for i in 0..g.nodes.len() {
            let node = &whole["nodes"][i];
            for field in ["command", "url", "condition", "secret"] {
                let mut bad = node.clone();
                bad[field] = json!("x");
                assert!(serde_json::from_value::<GraphNode>(bad).is_err(), "{field} on {node}");
            }
            let mut bad = node.clone();
            bad["kind"] = json!("shell");
            assert!(serde_json::from_value::<GraphNode>(bad).is_err());
            for (field, value, kinds) in [
                ("role", json!("dev"), &["agent", "loop"][..]),
                ("task", json!("do"), &["agent"]),
                ("max", json!(1), &["loop"]),
                ("label", json!("OK?"), &["approval", "push"]),
                ("checks", json!(["test"]), &["check"]),
                ("steps", json!([{ "id": "z", "role": "dev", "task": "do" }]), &["wait"]),
            ] {
                if kinds.contains(&node["kind"].as_str().unwrap()) {
                    continue;
                }
                let mut bad = whole.clone();
                bad["nodes"][i][field] = value;
                let bad: Graph = serde_json::from_value(bad).unwrap();
                assert_eq!(validate_graph(&bad, ANY), Err(NOT_STAGES.into()), "{field} on {node}");
            }
        }
        for at in ["", "/stages/0", "/edges/0", "/nodes/7/steps/0"] {
            let mut bad: Value = whole.clone();
            bad.pointer_mut(at).unwrap()["command"] = json!("x");
            assert!(serde_json::from_value::<Graph>(bad).is_err(), "{at}");
        }
    }

    /// AC5: each fact says what it names and nothing else.
    #[test]
    fn a_fact_of_a_condition_refuses_an_unknown_field_a_command_and_an_unknown_word() {
        let facts = [
            json!({ "fact": "stage", "stage": "a", "is": "ran" }),
            json!({ "fact": "stage", "stage": "a", "is": "passed_over" }),
            json!({ "fact": "findings", "stage": "a", "step": "s", "severity": "low", "is": "less_than", "n": 3 }),
            json!({ "fact": "findings", "stage": "a", "severity": "blocker", "is": "at_least", "n": 1 }),
            json!({ "fact": "check", "check": "test", "is": "passed" }),
            json!({ "fact": "check", "check": "test", "is": "not_passed" }),
        ];
        let parses = |v: Value| serde_json::from_value::<Condition>(v).is_ok();
        for fact in &facts {
            let read: Condition = serde_json::from_value(fact.clone()).unwrap();
            // as written, so a step is left out where there is none
            assert_eq!(&serde_json::to_value(&read).unwrap(), fact);
            for (key, value) in [("more", json!(1)), ("command", json!("true")), ("is", json!("perhaps"))] {
                let mut bad = fact.clone();
                bad[key] = value;
                assert!(!parses(bad), "{key} in {fact}");
            }
        }
        for bad in [json!({ "fact": "pushed", "stage": "a", "is": "ran" }), json!({ "fact": "findings", "stage": "a", "severity": "critical", "is": "at_least", "n": 1 })] {
            assert!(!parses(bad.clone()), "{bad}");
        }
        // a stage with none writes no key, in either form, and a node takes none
        let w = flow(vec![stage("a", Arrangement::Sequence, &[("s", "dev")])]);
        let mut g = serde_json::to_value(graph_of(&w)).unwrap();
        assert!(g["stages"][0].get("condition").is_none() && serde_json::to_value(&w).unwrap()["stages"][0].get("condition").is_none());
        g["nodes"][0]["condition"] = facts[0].clone();
        assert!(serde_json::from_value::<Graph>(g).is_err(), "a node takes a condition");
    }

    /// The stages `a`, the manual `m`, and `b` with the condition.
    fn conditioned(condition: Condition) -> Workflow {
        let hand = Stage { mode: StageMode::Manual, ..stage("m", Arrangement::Sequence, &[("h", "dev")]) };
        let b = Stage { condition: Some(condition), ..stage("b", Arrangement::Sequence, &[("t", "qa")]) };
        flow(vec![stage("a", Arrangement::Sequence, &[("s", "dev")]), hand, b])
    }

    fn findings(stage: &str, step: Option<&str>, n: u32) -> Condition {
        Condition::Findings { stage: stage.into(), step: step.map(String::from), severity: FindingSeverity::High, is: CountIs::AtLeast, n }
    }

    fn ran(stage: &str) -> Condition {
        Condition::Stage { stage: stage.into(), is: StageIs::Ran }
    }

    fn check(name: &str) -> Condition {
        Condition::Check { check: name.into(), is: CheckIs::Passed }
    }

    #[test]
    fn a_condition_stays_through_the_graph_and_a_stage_chain_takes_none() {
        for c in [ran("a"), ran("m"), findings("a", None, 1), findings("a", Some("s"), 99), check("test")] {
            let w = conditioned(c);
            let g = graph_of(&w);
            assert_eq!(validate_graph(&g, ANY), Ok(()), "{:?}", w.stages[2].condition);
            assert_eq!(stages_of(&g).unwrap(), w);
            let said = validate_workflow(&w, ANY).unwrap_err();
            assert!(said.contains("takes no condition") || said.contains("không nhận điều kiện"), "{said}");
        }
    }

    /// AC33 and AC35.
    #[test]
    fn a_stage_that_cannot_have_a_condition_and_a_condition_that_names_the_wrong_thing_are_refused() {
        let refused = |what: &str, w: Workflow| {
            let said = conditions_ok(&w.stages).expect_err(what);
            assert!(said.starts_with("stage b:") || said.starts_with("giai đoạn b:"), "{what}: the stage is named: {said}");
            assert!(validate_graph(&graph_of(&w), ANY).is_err(), "{what}");
        };
        let changed = |f: &dyn Fn(&mut Stage)| {
            let mut w = conditioned(ran("a"));
            f(&mut w.stages[2]);
            w
        };
        refused("an approval", changed(&|s| s.gate = "OK?".into()));
        refused("a push", changed(&|s| s.push = true));
        refused("by hand", changed(&|s| s.mode = StageMode::Manual));
        refused("a required check", changed(&|s| s.checks = vec!["test".into()]));
        for (what, c) in [
            ("itself", ran("b")),
            ("no such stage", ran("z")),
            ("findings of itself", findings("b", None, 1)),
            ("no such step", findings("a", Some("t"), 1)),
            ("findings of a manual stage", findings("m", None, 1)),
            ("none", findings("a", None, 0)),
            ("too many", findings("a", None, 100)),
            ("no name", check("")),
            ("a space before", check(" test")),
            ("a long name", check(&"x".repeat(41))),
            ("two lines", check("a\nb")),
        ] {
            refused(what, conditioned(c));
        }
        let mut later = conditioned(ran("a"));
        later.stages.swap(0, 2);
        refused("a later stage", later);
    }
}
