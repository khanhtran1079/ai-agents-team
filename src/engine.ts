// The engine: runs a stage, runs the reviewer, records the verdict, and stops at the checkpoint
// (or keeps going when autopilot applies). Front ends (CLI, web, desktop) call these methods.
import { afterReview, applyCommand, initialState, parseVerdict, skipBypassedAtCurrent } from "./machine.js";
import type { AgentRunner, RunEvent } from "./runner.js";
import { Store, installSkills } from "./store.js";
import { HANDOFF_FILES, SKILL_FOR, type Command, type PipelineState, type Stage } from "./types.js";

export type EngineEvent =
  | { type: "stage_start"; stage: Stage; attempt: number; role: "worker" | "reviewer" }
  | { type: "agent"; stage: Stage; role: "worker" | "reviewer"; event: RunEvent }
  | { type: "checkpoint"; state: PipelineState }
  | { type: "done"; state: PipelineState };

export interface EngineOptions {
  repo: string;
  runner: AgentRunner;
  /** Folder holding the team's skills, copied into the repo on start. */
  skillsDir?: string;
  onEvent?: (e: EngineEvent) => void;
  signal?: AbortSignal;
}

const HEADLESS_NOTE =
  "You are running headless inside the AI agents team engine. The engine owns .pipeline/state.json: do not edit it. " +
  "You cannot ask the user questions mid-run: if you need answers, record them under 'Open questions' in your handoff file, " +
  "make a sensible documented assumption where you can, and finish. End with a summary of at most 10 lines.";

export class Engine {
  readonly store: Store;
  constructor(private readonly o: EngineOptions) {
    this.store = new Store(o.repo);
  }

  private emit(e: EngineEvent) {
    this.o.onEvent?.(e);
  }

  async start(idea: string, opts: { skip?: Stage[]; auto?: Stage[] } = {}): Promise<PipelineState> {
    if (await this.store.exists()) {
      const cur = await this.store.load();
      if (cur.status !== "done") throw new Error(`A pipeline is already in progress here ("${cur.idea}"). Use resume, or stop it first.`);
    }
    await this.store.init();
    if (this.o.skillsDir) await installSkills(this.o.skillsDir, this.o.repo);
    let s = initialState(idea);
    s = { ...s, skipStages: opts.skip ?? [], autoStages: opts.auto ?? [] };
    s = skipBypassedAtCurrent(s);
    await this.store.save(s);
    return this.loop(s);
  }

  async command(cmd: Command | { kind: "fix" }): Promise<PipelineState> {
    let s = await this.store.load();
    let full: Command;
    if (cmd.kind === "fix" && !("fixPrompt" in cmd)) {
      if (s.stage === "done") throw new Error("Pipeline is done.");
      const fp = await this.store.fixPrompt(s.stage, s.attempt);
      full = { kind: "fix", fixPrompt: fp ?? "Address every finding in the latest review for this stage." };
    } else {
      full = cmd as Command;
    }
    if ((full.kind === "fix" || full.kind === "rerun") && s.stage !== "done" && s.status === "awaiting_checkpoint") {
      await this.store.appendPrompt(s.stage, full.kind === "fix" ? full.fixPrompt : full.prompt, full.kind === "fix" ? "reviewer fix prompt" : "user");
    }
    const r = applyCommand(s, full);
    if (r.error) throw new Error(r.error);
    s = r.state;
    await this.store.save(s);
    if (r.action.type === "run_stage") return this.loop(s);
    if (r.action.type === "done") this.emit({ type: "done", state: s });
    return s;
  }

  /** Add instructions for a stage without running anything. */
  async addPrompt(stage: Stage, text: string): Promise<void> {
    await this.store.appendPrompt(stage, text);
  }

  private async loop(s: PipelineState): Promise<PipelineState> {
    while (s.stage !== "done" && s.status === "idle") {
      if (this.o.signal?.aborted) {
        s = { ...s, status: "stopped" };
        break;
      }
      s = { ...s, status: "running" };
      await this.store.save(s);
      const stage = s.stage as Stage;

      // 1. The stage's worker agent.
      this.emit({ type: "stage_start", stage, attempt: s.attempt, role: "worker" });
      const work = await this.o.runner.run({
        cwd: this.o.repo,
        skill: SKILL_FOR[stage],
        prompt: this.workerPrompt(s, stage),
        signal: this.o.signal,
        onEvent: (event) => {
          this.emit({ type: "agent", stage, role: "worker", event });
          void this.store.appendLog(`${stage}-${s.attempt}.log`, fmt(event));
        },
      });
      s = { ...s, costUsd: s.costUsd + work.costUsd };

      // 2. The reviewer, in a fresh context.
      this.emit({ type: "stage_start", stage, attempt: s.attempt, role: "reviewer" });
      const review = await this.o.runner.run({
        cwd: this.o.repo,
        skill: "reviewer",
        prompt: this.reviewerPrompt(s, stage, work.ok, work.summary),
        signal: this.o.signal,
        onEvent: (event) => {
          this.emit({ type: "agent", stage, role: "reviewer", event });
          void this.store.appendLog(`review-${stage}-${s.attempt}.log`, fmt(event));
        },
      });
      s = { ...s, costUsd: s.costUsd + review.costUsd };

      const reviewText = (await this.store.readReview(stage, s.attempt)) ?? review.summary;
      const verdict = work.ok ? parseVerdict(reviewText) : "fail";
      const r = afterReview(s, verdict, work.summary);
      s = r.state;
      await this.store.save(s);
      if (s.status === "awaiting_checkpoint") this.emit({ type: "checkpoint", state: s });
    }
    if (s.stage === "done") this.emit({ type: "done", state: s });
    await this.store.save(s);
    return s;
  }

  private workerPrompt(s: PipelineState, stage: Stage): string {
    const rerun = s.attempt > 1;
    return [
      `Stage: ${stage}. Attempt: ${s.attempt}.`,
      `App idea: ${s.idea}`,
      `Git branch for this run: ${s.branch}`,
      `Read .pipeline/prompts/${stage}.md if it exists; its instructions override your defaults.`,
      rerun
        ? `This is a re-run. Read the latest .pipeline/reviews/${stage}-*.md and the prompts file, and revise your existing outputs rather than starting over.`
        : "",
      `Write your handoff file(s): ${HANDOFF_FILES[stage].map((f) => ".pipeline/" + f).join(", ")}.`,
      HEADLESS_NOTE,
    ]
      .filter(Boolean)
      .join("\n");
  }

  private reviewerPrompt(s: PipelineState, stage: Stage, workerOk: boolean, workerSummary: string): string {
    return [
      `Review stage: ${stage}. Attempt: ${s.attempt}.`,
      `Write your review to .pipeline/reviews/${stage}-${s.attempt}.md, using the exact output format in your skill (including the "Verdict:" line and a "## Fix prompt" section).`,
      workerOk ? "" : "Note: the stage agent did not finish cleanly. Judge what exists.",
      `The stage agent's own summary (a claim to verify, not evidence):\n${workerSummary.slice(0, 2000)}`,
      HEADLESS_NOTE,
    ]
      .filter(Boolean)
      .join("\n");
  }
}

function fmt(e: RunEvent): string {
  const t = new Date().toISOString();
  if (e.type === "tool") return `${t} [tool] ${e.name}${e.detail ? " " + e.detail : ""}`;
  return `${t} [${e.type}] ${e.text}`;
}
