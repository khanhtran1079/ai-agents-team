import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Engine } from "../src/engine.js";
import type { AgentRunner, RunRequest, RunResult } from "../src/runner.js";

/** Fake agent: workers write their handoff file, the reviewer writes a review with a scripted verdict. */
class FakeRunner implements AgentRunner {
  calls: RunRequest[] = [];
  constructor(private verdicts: string[]) {}
  async run(req: RunRequest): Promise<RunResult> {
    this.calls.push(req);
    const pipeline = path.join(req.cwd, ".pipeline");
    if (req.skill === "reviewer") {
      const [, stage, attempt] = /Review stage: (\w+)\. Attempt: (\d+)/.exec(req.prompt)!;
      const v = this.verdicts.shift() ?? "pass";
      await writeFile(
        path.join(pipeline, "reviews", `${stage}-${attempt}.md`),
        `# Review\nVerdict: ${v}\n\n## Findings\n1. [major] thing\n\n## Fix prompt\nPlease fix the thing.\n`,
      );
    } else {
      await writeFile(path.join(pipeline, `${req.skill}.out`), req.prompt);
    }
    return { ok: true, summary: `${req.skill} done`, costUsd: 0.01, turns: 1 };
  }
}

async function repo() {
  return mkdtemp(path.join(tmpdir(), "aat-"));
}

describe("engine", () => {
  it("runs a stage, reviews it and stops at the checkpoint", async () => {
    const dir = await repo();
    const runner = new FakeRunner(["pass_with_notes"]);
    const e = new Engine({ repo: dir, runner });
    const s = await e.start("todo app");
    expect(s.stage).toBe("plan");
    expect(s.status).toBe("awaiting_checkpoint");
    expect(s.lastVerdict).toBe("pass_with_notes");
    expect(runner.calls.map((c) => c.skill)).toEqual(["planner", "reviewer"]);
    expect(await readFile(path.join(dir, ".gitignore"), "utf8")).toContain(".pipeline/logs/");
  });

  it("fix saves the reviewer's fix prompt and re-runs as attempt 2", async () => {
    const dir = await repo();
    const runner = new FakeRunner(["fail", "pass"]);
    const e = new Engine({ repo: dir, runner });
    await e.start("todo app");
    const s = await e.command({ kind: "fix" });
    expect(s.attempt).toBe(2);
    expect(s.lastVerdict).toBe("pass");
    const prompts = await readFile(path.join(dir, ".pipeline", "prompts", "plan.md"), "utf8");
    expect(prompts).toContain("Please fix the thing.");
    expect(runner.calls[2]!.prompt).toContain("This is a re-run");
  });

  it("rerun appends the user's prompt", async () => {
    const dir = await repo();
    const e = new Engine({ repo: dir, runner: new FakeRunner([]) });
    await e.start("todo app");
    await e.command({ kind: "rerun", prompt: "Use Postgres" });
    const prompts = await readFile(path.join(dir, ".pipeline", "prompts", "plan.md"), "utf8");
    expect(prompts).toContain("Use Postgres");
  });

  it("autopilot runs the whole pipeline end to end on pass verdicts", async () => {
    const dir = await repo();
    const runner = new FakeRunner([]);
    const e = new Engine({ repo: dir, runner });
    const s = await e.start("todo app", { auto: ["plan", "develop", "test", "finalize"] });
    expect(s.status).toBe("done");
    expect(runner.calls.filter((c) => c.skill !== "reviewer").map((c) => c.skill)).toEqual([
      "planner",
      "developer",
      "tester",
      "finalizer",
    ]);
    expect(s.costUsd).toBeCloseTo(0.08);
  });

  it("bypassed stages never run", async () => {
    const dir = await repo();
    const runner = new FakeRunner([]);
    const e = new Engine({ repo: dir, runner });
    await e.start("todo app", { skip: ["plan", "test"], auto: ["develop", "finalize"] });
    expect(runner.calls.filter((c) => c.skill !== "reviewer").map((c) => c.skill)).toEqual(["developer", "finalizer"]);
  });

  it("refuses to start over an unfinished run", async () => {
    const dir = await repo();
    const e = new Engine({ repo: dir, runner: new FakeRunner([]) });
    await e.start("todo app");
    await expect(e.start("other")).rejects.toThrow(/already in progress/);
  });

  it("installs the team's skills into the target repo", async () => {
    const dir = await repo();
    const e = new Engine({ repo: dir, runner: new FakeRunner([]), skillsDir: path.resolve(".claude/skills") });
    await e.start("todo app");
    const skill = await readFile(path.join(dir, ".claude", "skills", "planner", "SKILL.md"), "utf8");
    expect(skill).toContain("name: planner");
  });
});
