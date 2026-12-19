# Project instructions

Use only these two skills for project work:

- **Payload CMS:** Start with `.agents/skills/payload/SKILL.md`, then see `.agents/skills/payload/reference/` for details.
- **Ponytail:** Use the existing `ponytail` skill for coding tasks. Make the smallest change that fully solves the task, reuse existing code, and run focused checks.

Use only the `next-devtools` and `context7` MCP servers for this project.

## Searching the codebase

For code navigation and architecture questions, start from the repo root with `PYTHONUTF8=1 ./.venv/Scripts/graphify.exe query "<symbol or question>" --budget 1500` (use `./.venv/bin/graphify` on macOS/Linux). Refresh the local graph with `extract . --code-only` when it is missing or stale. Verify relevant results against the source. Use `rg` or the agent’s file search for exact text, missing results, or when Graphify is unavailable.
