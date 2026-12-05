import { describe, expect, it } from "vitest";
import { advance, afterReview, applyCommand, initialState, parseVerdict, skipBypassedAtCurrent } from "../src/machine.js";
import type { PipelineState } from "../src/types.js";

const atCheckpoint = (over: Partial<PipelineState> = {}): PipelineState => ({
  ...initialState("A habit tracker"),
  status: "awaiting_checkpoint",
  lastVerdict: "pass",
  ...over,
});

describe("machine", () => {
  it("starts at plan with a slugged branch", () => {
    const s = initialState("A Habit Tracker!");
    expect(s.stage).toBe("plan");
    expect(s.branch).toBe("pipeline/a-habit-tracker");
  });

  it("approve moves to the next stage and logs the decision", () => {
    const r = applyCommand(atCheckpoint(), { kind: "approve" });
    expect(r.state.stage).toBe("develop");
    expect(r.state.attempt).toBe(1);
    expect(r.action.type).toBe("run_stage");
    expect(r.state.history.at(-1)).toMatchObject({ stage: "plan", decision: "approve", verdict: "pass" });
  });

  it("approve after finalize finishes the run", () => {
    const r = applyCommand(atCheckpoint({ stage: "finalize" }), { kind: "approve" });
    expect(r.state.stage).toBe("done");
    expect(r.state.status).toBe("done");
    expect(r.action.type).toBe("done");
  });

  it("skip at a checkpoint is logged as a bypass", () => {
    const r = applyCommand(atCheckpoint({ lastVerdict: "fail" }), { kind: "skip" });
    expect(r.state.stage).toBe("develop");
    expect(r.state.history.at(-1)?.decision).toBe("bypass");
  });

  it("rerun and fix keep the stage and bump the attempt", () => {
    for (const cmd of [{ kind: "rerun", prompt: "x" }, { kind: "fix", fixPrompt: "y" }] as const) {
      const r = applyCommand(atCheckpoint({ stage: "develop", attempt: 2 }), cmd);
      expect(r.state.stage).toBe("develop");
      expect(r.state.attempt).toBe(3);
      expect(r.action.type).toBe("run_stage");
    }
  });

  it("back returns to the previous stage with a new attempt number", () => {
    const s = atCheckpoint({
      stage: "test",
      history: [{ stage: "develop", attempt: 2, decision: "approve", at: "t" }],
    });
    const r = applyCommand(s, { kind: "back" });
    expect(r.state.stage).toBe("develop");
    expect(r.state.attempt).toBe(3);
  });

  it("back at plan is refused", () => {
    expect(applyCommand(atCheckpoint(), { kind: "back" }).error).toBeTruthy();
  });

  it("checkpoint commands are refused when not at a checkpoint", () => {
    const r = applyCommand(initialState("x"), { kind: "approve" });
    expect(r.error).toMatch(/checkpoint/);
  });

  it("skip-stage bypasses that stage when we reach it", () => {
    let s = applyCommand(atCheckpoint(), { kind: "skip_stage", stage: "develop" }).state;
    s = applyCommand(s, { kind: "approve" }).state;
    expect(s.stage).toBe("test");
    expect(s.history.map((h) => h.decision)).toEqual(["approve", "bypass_stage"]);
  });

  it("skipping the plan stage up front starts at develop", () => {
    const s = skipBypassedAtCurrent({ ...initialState("x"), skipStages: ["plan"] });
    expect(s.stage).toBe("develop");
  });

  it("skipping every remaining stage finishes the run", () => {
    const s = advance({ ...atCheckpoint({ stage: "develop" }), skipStages: ["test", "finalize"] });
    expect(s.stage).toBe("done");
  });

  it("autopilot approves a pass, but not notes or a fail", () => {
    const base = { ...initialState("x"), status: "running" as const, autoStages: ["plan" as const] };
    expect(afterReview(base, "pass", "ok").state.stage).toBe("develop");
    expect(afterReview(base, "pass_with_notes", "ok").state.status).toBe("awaiting_checkpoint");
    expect(afterReview(base, "fail", "ok").state.status).toBe("awaiting_checkpoint");
  });

  it("autopilot hands back to the user after 3 attempts", () => {
    const base = { ...initialState("x"), status: "running" as const, autoStages: ["plan" as const], attempt: 3 };
    expect(afterReview(base, "pass", "ok").state.status).toBe("awaiting_checkpoint");
  });

  it("stop and resume", () => {
    const stopped = applyCommand({ ...initialState("x"), status: "running" }, { kind: "stop" }).state;
    expect(stopped.status).toBe("stopped");
    const resumed = applyCommand(stopped, { kind: "resume" });
    expect(resumed.action.type).toBe("run_stage");
  });

  it("parses verdicts", () => {
    expect(parseVerdict("# Review\nVerdict: pass_with_notes\n")).toBe("pass_with_notes");
    expect(parseVerdict("**Verdict:** FAIL")).toBe("fail");
    expect(parseVerdict("Verdict: pass")).toBe("pass");
    expect(parseVerdict("no verdict here")).toBe("unknown");
  });
});
