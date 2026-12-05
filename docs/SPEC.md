# AI Agents Team — Pipeline Spec (v0.1)

A single-user pipeline that turns an idea into a production app:

```
idea ─▶ PLAN ─▶ DEVELOP ─▶ TEST ─▶ FINALIZE ─▶ release
          │         │         │         │
       checkpoint checkpoint checkpoint checkpoint
```

Every stage ends at a **checkpoint**. Every checkpoint can be **bypassed**, and every
stage can take an **on-demand prompt** (extra instructions) before it runs or when it re-runs.

## 1. Roles

| Agent | Skill | Job |
|---|---|---|
| Orchestrator | `pipeline` | Runs the state machine, starts stages, shows checkpoints, takes your commands. Never writes app code. |
| Planner | `planner` | Turns the idea into a brief, an architecture and a task list. |
| Developer | `developer` | Implements the task list on a git branch, one task per commit. |
| Tester | `tester` | Writes and runs tests, reports failures with evidence. |
| Finalizer | `finalizer` | Docs, cleanup, versioning, release notes, deploy checklist. |
| Reviewer | `reviewer` | Runs at every checkpoint. Gives a verdict on the stage's output against its exit criteria. |

## 2. Run state

All state lives in the target repo under `.pipeline/`, so a run can pause and resume anywhere
(CLI, web app, desktop app, or Claude Code all read the same files).

```
.pipeline/
  state.json            # current stage, status, history of decisions
  prompts/<stage>.md    # on-demand prompts you added (appended, timestamped)
  01-brief.md           # planner output
  02-plan.md            # planner output: architecture + task list
  03-dev-log.md         # developer output: what was built, per task
  04-test-report.md     # tester output
  05-release.md         # finalizer output
  reviews/<stage>-<n>.md  # reviewer verdicts, n = attempt number
  logs/                 # large outputs (test runs, builds) saved here; agents read previews
```

`state.json`:
```json
{
  "idea": "one line",
  "stage": "plan | develop | test | finalize | done",
  "status": "running | awaiting_checkpoint | stopped | done",
  "attempt": 1,
  "branch": "pipeline/<slug>",
  "history": [
    {"stage": "plan", "attempt": 1, "verdict": "pass", "decision": "approve", "at": "ISO time"}
  ]
}
```

## 3. Handoffs (what each stage must produce)

| Stage | Reads | Writes | Exit criteria (the reviewer checks these) |
|---|---|---|---|
| Plan | idea, prompts/plan.md | 01-brief.md, 02-plan.md | Brief has users, goals, non-goals, success criteria. Plan has stack, architecture, data model, and tasks that are small, ordered, and each testable. Open questions listed. |
| Develop | 02-plan.md, prompts/develop.md | code on branch, 03-dev-log.md | Every task done or explicitly deferred with reason. Builds. Lint/typecheck clean. No secrets in code. |
| Test | 02-plan.md, 03-dev-log.md, prompts/test.md | tests in repo, 04-test-report.md | Each success criterion and task has a test. All tests pass, or failures are listed with cause. Coverage of critical paths stated. |
| Finalize | everything, prompts/finalize.md | README, CHANGELOG, 05-release.md | Docs let a new person run it. Version bumped. Deploy/rollback steps written. Known issues listed. |

## 4. Checkpoint contract

At the end of each stage:

1. The orchestrator runs the **reviewer** on the stage output. Verdict: `pass`, `pass_with_notes`, or `fail`, with reasons tied to the exit criteria.
2. The orchestrator shows you a short summary + the verdict and waits for one command:

| Command | Effect |
|---|---|
| `approve` | Move to the next stage. |
| `skip` | Bypass: move on without fixing the reviewer's findings (logged as `bypass`). |
| `rerun: <prompt>` | Re-run this stage with your extra instructions (saved to prompts/<stage>.md). |
| `fix` | Re-run this stage with the reviewer's findings as the prompt. |
| `back` | Return to the previous stage (its outputs are kept and revised, not deleted). |
| `stop` | Pause the run; resume later from state.json. |

**Bypass at stage level:** before a stage starts you can also say `skip <stage>` to skip running it
entirely (e.g. you already wrote the plan yourself). The orchestrator records it and moves on.

**On-demand prompt any time:** `prompt <stage>: <text>` adds instructions for a stage that hasn't
run yet, or for its next re-run.

**Autopilot (optional):** `auto <stage|all>` lets a `pass` verdict auto-approve; `pass_with_notes`
and `fail` still stop for you.

## 5. Context rules (borrowed from graff / CodeGraff)

- Large outputs (test runs, build logs) go to `.pipeline/logs/`; agents read a short preview and page in only what they need.
- Search code by symbol or pattern, not by reading whole files.
- Each stage runs as its own agent with a fresh context; only the handoff files pass between stages.
- Keep handoff files short and structured; they are the memory of the run.

## 6. Engine (step 2, not built yet)

Same state files, driven by a local service on the Claude Agent SDK, so the CLI, web app and
desktop app are just different front ends. Developer backend is pluggable (Claude by default;
graff, Codex, etc. later). Until then, the `pipeline` skill runs the whole thing inside Claude Code.
