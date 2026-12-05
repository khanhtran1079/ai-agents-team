export const STAGES = ["plan", "develop", "test", "finalize"] as const;
export type Stage = (typeof STAGES)[number];

export type Status = "idle" | "running" | "awaiting_checkpoint" | "stopped" | "done";
export type Verdict = "pass" | "pass_with_notes" | "fail" | "unknown";
export type Decision =
  | "approve"
  | "bypass"
  | "bypass_stage"
  | "fix"
  | "rerun"
  | "back"
  | "stop"
  | "auto_approve";

export interface HistoryEntry {
  stage: Stage;
  attempt: number;
  verdict?: Verdict;
  decision: Decision;
  note?: string;
  at: string;
}

export interface PipelineState {
  version: 1;
  idea: string;
  stage: Stage | "done";
  status: Status;
  attempt: number;
  branch: string;
  /** Stages the user asked to bypass entirely before they run. */
  skipStages: Stage[];
  /** Stages where a `pass` verdict auto-approves. */
  autoStages: Stage[];
  lastVerdict?: Verdict;
  lastSummary?: string;
  costUsd: number;
  history: HistoryEntry[];
}

export type Command =
  | { kind: "approve" }
  | { kind: "skip" }
  | { kind: "fix"; fixPrompt: string }
  | { kind: "rerun"; prompt: string }
  | { kind: "back" }
  | { kind: "stop" }
  | { kind: "resume" }
  | { kind: "skip_stage"; stage: Stage }
  | { kind: "auto"; stages: Stage[] | "off" };

/** What the engine must do after a command is applied. */
export type Action = { type: "run_stage" } | { type: "none" } | { type: "done" };

export const SKILL_FOR: Record<Stage, string> = {
  plan: "planner",
  develop: "developer",
  test: "tester",
  finalize: "finalizer",
};

export const HANDOFF_FILES: Record<Stage, string[]> = {
  plan: ["01-brief.md", "02-plan.md"],
  develop: ["03-dev-log.md"],
  test: ["04-test-report.md"],
  finalize: ["05-release.md"],
};
