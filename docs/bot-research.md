# Bot Research: Grok Bot vs Orca Bot vs ikeTerm Bot

## Part 1: Web Research on Reference Bots

### Grok (xAI API & Chatbot)

**Identity:** xAI's Grok, specifically Grok 4.1 Fast with the Agent Tools API (launched November 2025) and Grok 4.20-multi-agent for orchestrated agent work. This describes Grok the chatbot and API, not Grok Bot (a separate product launched August 2026 via Cursor).

**Sources:**
- [xAI Agent Tools announcement (spacexsi.com)](https://spacexsi.com/news/grok-4-1-fast)
- [Grok multi-agent documentation](https://docs.grok.com/developers/model-capabilities/text/multi-agent)
- [Built In: Grok chatbot overview](https://builtin.com/articles/grok)

**Key behavior characteristics:**

1. **Tools & autonomy:** Grok 4.1 runs a server-side reasoning loop that calls tools autonomously until it reaches a final answer. Tools include web search, X search, Python code execution, vector database retrieval, and remote MCP. Developers don't manage sandboxes or rate limits; xAI hosts the backend. Single API call returns the leader's response; sub-agent reasoning is encrypted and opaque to the client.

2. **Multi-step work:** Agents can gather data from multiple sources, cross-check findings, and refine results as intermediate outputs arrive. Tools are called in parallel across multiple turns. No human approval step in the agent loop itself; Grok works until done.

3. **Memory & context:** Grok 4.1 Fast supports a 2M token context window. For multi-turn conversations, the client can pass `previous_response_id` to continue; encrypted reasoning state should be passed back unchanged. The model was trained with long-horizon reinforcement learning for consistent performance across the full context window.

4. **Chat integration:** Grok is a standalone chatbot on X (formerly Twitter) and via the Grok app. When tagged as @grok on X, it answers publicly. The API is programmatic; no native Slack/Discord integration in the base product, though third-party bots may build on it.

5. **On error/timeout:** The API returns a full response or an error. No queue or "busy" state documented. If a tool call times out, Grok's server handles it internally (not visible to the client).

6. **Pricing:** Server-side tools are charged separately: input tokens at $0.20/M, output at $0.5/M, and tool calls starting at $5 per 1,000 successful invocations.

---

### Orca Bot (Stably AI)

**Identity:** Orca Bots, part of the Orca Agent Development Environment (ADE) launched March 17, 2026. It is an open-source (MIT) agent IDE that launches multiple agent CLIs (Claude Code, Codex, Grok, Cursor, etc.) in parallel, with orchestration and Slack/GitHub/Linear integration.

**Sources:**
- [Orca GitHub repository](https://github.com/stablyai/orca)
- [Orca documentation: Bots quickstart](https://orca.dev/docs/bots)
- [Orca documentation: Bot connectors](https://orca.dev/docs/bots/connectors)
- GitHub issues #49916, #56869, #56018, #47989 (long-term memory and context persistence)

**Key behavior characteristics:**

1. **Tools & autonomy:** Orca Bots delegate work to installed agent CLIs (you bring your own subscriptions). Each bot can launch worker agents in separate git worktrees. The bot itself is not an agent; it's an orchestrator that runs real agents (Claude Code, Codex, etc.) in its own terminals or through a structured chat surface. Agents drive Orca through the CLI to create worktrees, read terminals, control the browser, or schedule automations.

2. **Multi-step work:** One coordinator agent can split a large task, spawn worker agents in isolated worktrees, and wait for their reports. Agents can review each other's code, file pull requests, and hand off to the next worker. No human in the loop during agent work, except at "Needs you" decision points.

3. **Memory & context:** Each bot has a persistent SOUL.md and MEMORY.md stored on disk (~/.orca/bots/<name>/). The MEMORY.md is reloaded into every new conversation and can be edited manually. Known issues:
   - Conversation history is replayed in full on every wake-up after idle, which is token-expensive.
   - If an agent is switched (e.g., Claude → Grok), the conversation is lost; only SOUL.md and MEMORY.md survive. This is an open issue (#49916).
   - On restart or agent change, the bot's chat context is not preserved; a new chat starts with an empty conversation.

4. **Chat integration:** Orca Bots work in Slack (by @mentioning the bot), GitHub (via issues/PRs), Linear (via tasks), and local Orca chat. Requests go through Orca Cloud (cloud.orca.dev). Setup requires Slack App Configuration Token. The bot's owner controls who can ask it to work via a "Who can ask" allowlist (default: owner only).

5. **Approvals & permissions:** Requests that need approval or a decision appear under "Needs you" in the bot's Home. Default access is Full (commands run, files are edited without approval). Tighter permission options exist: require approval, allow edits only. GitHub caveat: Orca does not enforce approval rules; the bot is told to request changes only when asked, but it's not enforced.

6. **On error/timeout:** A bot may stop partway through work after a restart or error (e.g., usage limit). Failed Slack/GitHub/Linear turns offer Resume to retry. If a turn fails, the thread shows the failure and can offer a retry option.

---

## Part 1 Addendum: Product Identity Clarification

**Naming note:** This research compares three products:

1. **Grok (xAI API & Chatbot):** The model/chatbot you can use to build bots via API (this doc describes it). NOT "Grok Bot" (xAI's separate always-on agent product launched August 2026 via Cursor, which has no Discord/Slack/in-app support).

2. **Orca Bot:** The bot-building feature within Orca ADE, the open-source IDE. Bots run your own agents (Claude Code, Codex, etc.) in worktrees and integrate with Slack, GitHub, Linear, Google, webhooks, and custom MCP.

3. **ikeTerm Bot:** Your own in-app panel bot + Discord phone bot, both using Claude.

**For in-app/Discord agent-platform use:** Orca Bot is the closest precedent (bot-building platform with integrations). Grok (the API) can power bots but isn't a platform. Grok Bot (the separate product) doesn't support custom in-app/Discord integrations.

---

## Part 2: ikeTerm bot, before and after the IKE-253 rework

Part 1 is from the web and was re-checked against its sources by a research agent; the claim about a separate "Grok Bot" product (August 2026, via Cursor) was not re-verified by hand. The user chose Orca and Grok both as references for behaviour, so the rework used behaviours, not product names.

### How a message reaches Claude (unchanged)

- In-app bot: `src/lib/bot.ts` (`botInput`, `checkProposal`, `botTurn`), `src/lib/useBot.ts` (conversation state), `src-tauri/src/claude.rs` (`bot_ask`, `BOT_SYSTEM`).
- Discord / phone page bot: `src-tauri/src/host/tasks/phone.rs` (`phone_answer`, `SYSTEM`, `claude_once`), `phone_ops.rs` (proposals, approval), `phone_web.rs` (phone page), `host/botread.rs` (read tools).
- Each message is one `claude -p --model claude-haiku-5-5 --json-schema ... --no-session-persistence` call. The input is a snapshot of the host (repos, workflows, 20 runs, 30 tasks, pending gates, the asker's latest proposals) plus the conversation (32 KB, newest kept) plus the new message. The answer is `{reply, actions}` with at most 3 proposals, which the host or the page checks before anyone sees a card.
- Context is **not** reset per message: the history is rebuilt into every call. An earlier draft of this document said otherwise; that was wrong.

### What the four reported symptoms were, and what was done

| Symptom reported | What was found (real haiku calls, 2026-12-09) | Done |
| --- | --- | --- |
| Replies mechanical, template-like | Both system prompts forced the same lines into every reply ("Nothing starts until you approve...", "I only see the snapshot..."). | IKE-257: prompts rewritten (short, direct, answer first, from the snapshot). |
| Does not remember the conversation | History was kept in memory but held only the bot's reply text: cards and their outcome were missing, so "yes, do it" produced the same proposal again; a restart dropped everything. | IKE-255: history carries a `[Proposed ...]` line per card with its outcome; saved (app: localStorage; host: `phone-chat-*.json`); the snapshot lists the asker's proposals with state. |
| Cannot do work itself | `--tools ""`: asked to read a README it could only propose a task. | IKE-258: Read, Grep, Glob on the open repos (permission mode `dontAsk`, secret-name deny list). IKE-259: results of approved work are reported back to the chat. Starting work still needs the user's approval. |
| Hangs / errors a lot | **Not reproduced**: calls took 6-17 s. Nothing recorded failed calls. One hang was seen in the Dev app for a repo under `~/Documents` (0% CPU until the 120 s limit); suspected macOS Documents permission prompt, unverified. | IKE-256: a `phone.asked` event per call, a plain timeout message, one retry for an empty or non-JSON answer, a Retry button in the app. The cause is still unknown. |

### Approvals (unchanged by design)

Each task or run is approved one by one: a card in the app, or a code (or button) on Discord. The model never sees a code. The approval gate is a security boundary because the bot is driven from a phone and reads untrusted text (titles, now repo files).

## Part 3: Comparison with the reference bots

| Behaviour | Grok (API) | Orca Bot | ikeTerm bot now |
| --- | --- | --- | --- |
| Tools by itself | Server-side loop with web search, code execution, remote MCP | Delegates to real agent CLIs in worktrees | Read-only file tools on open repos; work goes through approved tasks and runs |
| Memory | Long context window per request, continue with a response id | Persistent SOUL.md and MEMORY.md on disk | Conversation with proposals and outcomes, kept on disk; no long-term notes file |
| Approvals | None in the loop | "Needs you" queue; default access Full | Every task/run approved once; results reported back |
| Error recovery | Handled by the server | Resume on a failed turn | Plain timeout message, one retry for bad answers, Retry button in the app |
| Where it chats | X, app, API | Slack, GitHub, Linear, local chat | In-app panel, Discord DM, phone page |

## Open items

- A model-written summary of what an approved task did is not built: the host keeps no result text for a task, and agent output is untrusted. The report says only done, failed or cancelled.
- The phone page's own chat is not told when approved work ends (Discord and the in-app panel are).
- No long-term notes file (an Orca-style MEMORY.md) and no personality file: the user chose a short, direct voice instead of a customizable one.
- The cause of "hangs" is unknown until a real failure is recorded: read it with `grep phone.asked ~/.iketerm/events/*.jsonl`.
- A secret in a file whose name is not on the deny list can be read by the bot and shown in a reply.
