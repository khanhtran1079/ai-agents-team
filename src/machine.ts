// Pure state transitions. No I/O here, so it is easy to test and reuse from the CLI, web app or desktop app.
import { STAGES, type Action, type Command, type Decision, type PipelineState, type Stage, type Verdict } from "./types.js";

export const MAX_ATTEMPTS_BEFORE_ASK = 3;

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "app"
  );
}

export function initialState(idea: string, now = new Date()): PipelineState {
  return {
    version: 1,
    idea,
    stage: "plan",
    status: "idle",
    attempt: 1,
    branch: `pipeline/${slugify(idea)}`,
    skipStages: [],
    autoStages: [],
    costUsd: 0,
    history: [],
  };
}

export function nextStage(stage: Stage): Stage | "done" {
  const i = STAGES.indexOf(stage);
  return i === STAGES.length - 1 ? "done" : STAGES[i + 1]!;
}

export function prevStage(stage: Stage): Stage {
  const i = STAGES.indexOf(stage);
  return i <= 0 ? stage : STAGES[i - 1]!;
}

function log(s: PipelineState, decision: Decision, now: Date, note?: string): PipelineState {
  if (s.stage === "done") return s;
  return {
    ...s,
    history: [
      ...s.history,
      { stage: s.stage, attempt: s.attempt, verdict: s.lastVerdict, decision, note, at: now.toISOString() },
    ],
  };
}

/** Move forward to the next stage that is not marked to be bypassed, logging each bypass. */
export function advance(s: PipelineState, now = new Date()): PipelineState {
  let cur: PipelineState = s;
  let next = cur.stage === "done" ? "done" : nextStage(cur.stage);
  cur = { ...cur, stage: next, attempt: 1, lastVerdict: undefined, lastSummary: undefined };
  while (cur.stage !== "done" && cur.skipStages.includes(cur.stage)) {
    const skipped: Stage = cur.stage;
    cur = log(cur, "bypass_stage", now);
    next = nextStage(skipped);
    cur = { ...cur, stage: next, attempt: 1 };
  }
  return cur.stage === "done" ? { ...cur, status: "done" } : { ...cur, status: "idle" };
}

/** Called before the very first stage runs, in case the user bypassed the plan stage. */
export function skipBypassedAtCurrent(s: PipelineState, now = new Date()): PipelineState {
  if (s.stage !== "done" && s.skipStages.includes(s.stage) && s.status === "idle") {
    return advance(log(s, "bypass_stage", now), now);
  }
  return s;
}

export function applyCommand(
  s: PipelineState,
  cmd: Command,
  now = new Date(),
): { state: PipelineState; action: Action; error?: string } {
  const atCheckpoint = s.status === "awaiting_checkpoint";
  const needCheckpoint = (name: string) => ({
    state: s,
    action: { type: "none" } as Action,
    error: `"${name}" only works at a checkpoint (current status: ${s.status}).`,
  });

  switch (cmd.kind) {
    case "approve": {
      if (!atCheckpoint) return needCheckpoint("approve");
      const st = advance(log(s, "approve", now), now);
      return { state: st, action: st.stage === "done" ? { type: "done" } : { type: "run_stage" } };
    }
    case "skip": {
      if (!atCheckpoint) return needCheckpoint("skip");
      const st = advance(log(s, "bypass", now, "moved on without fixing reviewer findings"), now);
      return { state: st, action: st.stage === "done" ? { type: "done" } : { type: "run_stage" } };
    }
    case "fix":
    case "rerun": {
      if (!atCheckpoint) return needCheckpoint(cmd.kind);
      const st = log(s, cmd.kind, now);
      return { state: { ...st, attempt: s.attempt + 1, status: "idle" }, action: { type: "run_stage" } };
    }
    case "back": {
      if (!atCheckpoint) return needCheckpoint("back");
      if (s.stage === "done" || s.stage === "plan") {
        return { state: s, action: { type: "none" }, error: "Already at the first stage." };
      }
      const st = log(s, "back", now);
      const prev = prevStage(s.stage);
      const prevAttempts = s.history.filter((h) => h.stage === prev).map((h) => h.attempt);
      const attempt = (prevAttempts.length ? Math.max(...prevAttempts) : 0) + 1;
      return {
        state: { ...st, stage: prev, attempt, status: "idle", lastVerdict: undefined },
        action: { type: "run_stage" },
      };
    }
    case "stop": {
      if (s.status === "done") return { state: s, action: { type: "none" } };
      return { state: { ...log(s, "stop", now), status: "stopped" }, action: { type: "none" } };
    }
    case "resume": {
      if (s.status === "done") return { state: s, action: { type: "done" } };
      if (s.status === "awaiting_checkpoint") return { state: s, action: { type: "none" } };
      return { state: { ...s, status: "idle" }, action: { type: "run_stage" } };
    }
    case "skip_stage": {
      const skipStages = s.skipStages.includes(cmd.stage) ? s.skipStages : [...s.skipStages, cmd.stage];
      return { state: { ...s, skipStages }, action: { type: "none" } };
    }
    case "auto": {
      return { state: { ...s, autoStages: cmd.stages === "off" ? [] : cmd.stages }, action: { type: "none" } };
    }
  }
}

/** After a stage and its review finish: decide whether autopilot approves or we stop at the checkpoint. */
export function afterReview(
  s: PipelineState,
  verdict: Verdict,
  summary: string,
  now = new Date(),
): { state: PipelineState; action: Action } {
  if (s.stage === "done") return { state: s, action: { type: "done" } };
  const reviewed: PipelineState = { ...s, lastVerdict: verdict, lastSummary: summary, status: "awaiting_checkpoint" };
  const tooManyTries = s.attempt >= MAX_ATTEMPTS_BEFORE_ASK;
  if (verdict === "pass" && s.autoStages.includes(s.stage) && !tooManyTries) {
    const st = advance(log(reviewed, "auto_approve", now), now);
    return { state: st, action: st.stage === "done" ? { type: "done" } : { type: "run_stage" } };
  }
  return { state: reviewed, action: { type: "none" } };
}

export function parseVerdict(text: string): Verdict {
  const m = /verdict\s*[:=]\s*\**\s*(pass_with_notes|pass with notes|pass|fail)/i.exec(text);
  if (!m) return "unknown";
  const v = m[1]!.toLowerCase().replace(/ /g, "_");
  return v as Verdict;
}
