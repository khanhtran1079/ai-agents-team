# AI Agents Team

An AI dev team that takes an idea → **plan → develop → test → finalize**, with a reviewer
checkpoint after every stage, a bypass at every stage, and on-demand prompts.

- Spec: [docs/SPEC.md](docs/SPEC.md)
- Skills: `.claude/skills/`: `pipeline` (orchestrator in Claude Code), `planner`, `developer`, `tester`, `finalizer`, `reviewer`
- Engine + CLI (`aat`): `src/`, built on the Claude Agent SDK

## Option A: the engine CLI (`aat`)

```bash
npm install
npm run build
npm link                       # makes the `aat` command available

ant auth login                 # or: export ANTHROPIC_API_KEY=...
cd ~/code/my-new-app && git init
aat start "a habit tracker web app with streaks and reminders"
```

The engine copies the skills into the target repo, runs the planner, then the reviewer, and stops:

```
━━ Checkpoint: PLAN (attempt 1) ━━
<summary>
Reviewer verdict: pass_with_notes  →  .pipeline/reviews/plan-1.md
Next: aat approve · skip · fix · rerun "<prompt>" · back · stop
```

| Command | What it does |
|---|---|
| `aat approve` | Accept, run the next stage |
| `aat skip` | Bypass: move on without fixing the reviewer's findings |
| `aat fix` | Re-run the stage with the reviewer's fix prompt |
| `aat rerun "<prompt>"` | Re-run the stage with your instructions |
| `aat back` | Go back one stage |
| `aat stop` / `aat resume` | Pause / continue |
| `aat prompt develop "use Postgres"` | Add instructions for a stage at any time |
| `aat skip-stage test` | Bypass a future stage entirely |
| `aat auto all` / `aat auto off` | `pass` verdicts auto-approve (anything else still stops; hands back after 3 attempts) |
| `aat status` | Stage, attempt, decisions, cost so far |

Options: `--repo <dir>`, `--model <id>` (default `claude-opus-5-5`), `--effort low|medium|high|xhigh|max` (default `high`).

**Permissions:** agents run unattended with Read, Write, Edit, Glob, Grep, Bash, Skill, WebSearch and WebFetch
pre-approved inside the target repo; anything else is denied. Run it on repos you're happy for an agent to edit.
Every run works on a `pipeline/<idea>` branch and never deploys.

## Option B: inside Claude Code (no engine)

Copy `.claude/skills/` into a repo (or `~/.claude/skills/`), then in Claude Code type `start: <idea>`
and answer checkpoints with `approve`, `skip`, `fix`, `rerun: ...`, `back`, `stop`.

Both options use the same `.pipeline/` folder, so you can switch between them mid-run.

## Develop

```bash
npm test          # state machine + engine tests (uses a fake agent, no API calls)
npm run typecheck
```

Code map: `src/machine.ts` (pure state transitions), `src/store.ts` (`.pipeline/` files),
`src/runner.ts` (pluggable agent backend; Claude by default), `src/engine.ts` (runs stage → review → checkpoint),
`src/cli.ts`.

## Roadmap
1. ✅ Spec + skills
2. ✅ Engine + CLI (this)
3. Web app (dashboard, approve/skip/prompt buttons, live logs, diffs); desktop app wraps it
4. Dogfood on a real idea and tune the skills
