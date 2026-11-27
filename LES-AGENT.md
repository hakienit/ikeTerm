# LES

This repository uses the user-local LES installation at `~/.les-agents`.
Use that installation as the only LES source for this repository.

Read the adapter matching the current AI CLI:
- codex: ~/.les-agents/adapters/codex/AGENTS.md
- claude-code: ~/.les-agents/adapters/claude-code/CLAUDE.md
- gemini-cli: ~/.les-agents/adapters/gemini-cli/GEMINI.md
- antigravity: ~/.les-agents/adapters/antigravity/agent.md

Then read `~/.les-agents/skills/les-bootstrap/SKILL.md` before starting work.
If `.les/ENTRYPOINT.md` exists, read it next: it is this project's entrypoint
and may narrow LES, never weaken it.

<!-- LES-MANAGED
{
  "configuredProviders": [
    "antigravity",
    "claude-code",
    "codex",
    "gemini-cli"
  ],
  "activeProviders": [
    "antigravity",
    "claude-code",
    "codex",
    "gemini-cli"
  ]
}
-->
