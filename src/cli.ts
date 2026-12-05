#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Engine, type EngineEvent } from "./engine.js";
import { ClaudeRunner } from "./runner.js";
import { STAGES, type Command, type PipelineState, type Stage } from "./types.js";

const HELP = `aat — AI agents team

Usage: aat [--repo <dir>] [--model <id>] [--effort <level>] <command>

Start / control
  start "<idea>" [--skip <stage,...>] [--auto <stage,...|all>]
  resume                 continue a stopped run
  status                 show where the run is

At a checkpoint
  approve                accept and move to the next stage
  skip                   bypass: move on without fixing the reviewer's findings
  fix                    re-run the stage with the reviewer's fix prompt
  rerun "<prompt>"       re-run the stage with your extra instructions
  back                   return to the previous stage
  stop                   pause the run

Any time
  prompt <stage> "<text>"   add instructions for a stage (used on its next run)
  skip-stage <stage>        bypass a future stage entirely
  auto <stage,...|all|off>  let a "pass" verdict auto-approve those stages

Stages: ${STAGES.join(", ")}
`;

export function parseStages(v: string | undefined): Stage[] {
  if (!v) return [];
  if (v === "all") return [...STAGES];
  const list = v.split(",").map((x) => x.trim()) as Stage[];
  for (const st of list) if (!STAGES.includes(st)) throw new Error(`Unknown stage "${st}". Stages: ${STAGES.join(", ")}`);
  return list;
}

function takeFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

function printEvent(e: EngineEvent) {
  switch (e.type) {
    case "stage_start":
      console.log(`\n▶ ${e.stage.toUpperCase()} (attempt ${e.attempt}) — ${e.role === "worker" ? "working" : "reviewing"}…`);
      break;
    case "agent":
      if (e.event.type === "tool") console.log(`  · ${e.event.name}${e.event.detail ? " " + e.event.detail : ""}`);
      break;
    case "checkpoint":
      printCheckpoint(e.state);
      break;
    case "done":
      console.log(`\n✔ Pipeline done for "${e.state.idea}". See .pipeline/05-release.md. Total cost ≈ $${e.state.costUsd.toFixed(2)}`);
      break;
  }
}

function printCheckpoint(s: PipelineState) {
  const stage = String(s.stage).toUpperCase();
  console.log(`\n━━ Checkpoint: ${stage} (attempt ${s.attempt}) ━━`);
  if (s.lastSummary) console.log(s.lastSummary.trim().split("\n").slice(0, 10).join("\n"));
  console.log(`\nReviewer verdict: ${s.lastVerdict ?? "unknown"}  →  .pipeline/reviews/${s.stage}-${s.attempt}.md`);
  console.log(`Cost so far ≈ $${s.costUsd.toFixed(2)}`);
  console.log(`\nNext: aat approve · skip · fix · rerun "<prompt>" · back · stop`);
}

function printStatus(s: PipelineState) {
  console.log(`Idea:    ${s.idea}`);
  console.log(`Stage:   ${s.stage} (attempt ${s.attempt}) — ${s.status}`);
  console.log(`Branch:  ${s.branch}`);
  if (s.skipStages.length) console.log(`Bypass:  ${s.skipStages.join(", ")}`);
  if (s.autoStages.length) console.log(`Auto:    ${s.autoStages.join(", ")}`);
  console.log(`Cost:    ≈ $${s.costUsd.toFixed(2)}`);
  if (s.history.length) {
    console.log("History:");
    for (const h of s.history) console.log(`  ${h.at}  ${h.stage}#${h.attempt}  ${h.verdict ?? "-"}  → ${h.decision}`);
  }
}

export async function main(argv: string[]): Promise<number> {
  const args = [...argv];
  const repo = path.resolve(takeFlag(args, "--repo") ?? process.cwd());
  const model = takeFlag(args, "--model");
  const effort = takeFlag(args, "--effort") as "low" | "medium" | "high" | "xhigh" | "max" | undefined;
  const [cmd, ...rest] = args;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return 0;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const skillsDir = path.resolve(here, "..", ".claude", "skills");
  const ac = new AbortController();
  process.on("SIGINT", () => {
    console.log("\nStopping after the current agent step…");
    ac.abort();
  });
  const engine = new Engine({ repo, runner: new ClaudeRunner({ model, effort }), skillsDir, onEvent: printEvent, signal: ac.signal });

  const run = (c: Command | { kind: "fix" }) => engine.command(c);
  switch (cmd) {
    case "start": {
      const skip = parseStages(takeFlag(rest, "--skip"));
      const auto = parseStages(takeFlag(rest, "--auto"));
      const idea = rest.join(" ").trim();
      if (!idea) throw new Error('Give an idea: aat start "a habit tracker web app"');
      await engine.start(idea, { skip, auto });
      return 0;
    }
    case "status":
      printStatus(await engine.store.load());
      return 0;
    case "approve":
    case "skip":
    case "back":
    case "stop":
    case "resume":
      await run({ kind: cmd });
      if (cmd === "stop") console.log("Stopped. Resume with: aat resume");
      return 0;
    case "fix":
      await run({ kind: "fix" });
      return 0;
    case "rerun": {
      const prompt = rest.join(" ").trim();
      if (!prompt) throw new Error('Give instructions: aat rerun "use Postgres instead of SQLite"');
      await run({ kind: "rerun", prompt });
      return 0;
    }
    case "prompt": {
      const [stage, ...text] = rest;
      const [st] = parseStages(stage);
      if (!st || !text.length) throw new Error('Usage: aat prompt <stage> "<text>"');
      await engine.addPrompt(st, text.join(" "));
      console.log(`Added instructions for ${st}.`);
      return 0;
    }
    case "skip-stage": {
      const [st] = parseStages(rest[0]);
      if (!st) throw new Error("Usage: aat skip-stage <stage>");
      await run({ kind: "skip_stage", stage: st });
      console.log(`${st} will be bypassed.`);
      return 0;
    }
    case "auto": {
      const v = rest[0];
      if (!v) throw new Error("Usage: aat auto <stage,...|all|off>");
      await run({ kind: "auto", stages: v === "off" ? "off" : parseStages(v) });
      console.log(v === "off" ? "Autopilot off." : `Autopilot on for: ${v}`);
      return 0;
    }
    default:
      console.error(`Unknown command "${cmd}".\n`);
      console.log(HELP);
      return 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: Error) => {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    },
  );
}
