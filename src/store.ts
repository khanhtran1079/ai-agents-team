// File I/O for the .pipeline/ folder inside the target repo. Every front end reads the same files.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { PipelineState, Stage } from "./types.js";

export class Store {
  readonly dir: string;
  constructor(readonly repo: string) {
    this.dir = path.join(repo, ".pipeline");
  }

  p(...parts: string[]) {
    return path.join(this.dir, ...parts);
  }

  async init(): Promise<void> {
    for (const d of ["prompts", "reviews", "logs"]) await fs.mkdir(this.p(d), { recursive: true });
    const gi = path.join(this.repo, ".gitignore");
    const cur = await fs.readFile(gi, "utf8").catch(() => "");
    if (!cur.split("\n").includes(".pipeline/logs/")) {
      await fs.writeFile(gi, cur + (cur && !cur.endsWith("\n") ? "\n" : "") + ".pipeline/logs/\n");
    }
  }

  async exists(): Promise<boolean> {
    return fs.access(this.p("state.json")).then(() => true, () => false);
  }

  async load(): Promise<PipelineState> {
    const raw = await fs.readFile(this.p("state.json"), "utf8").catch(() => {
      throw new Error(`No pipeline in ${this.repo}. Run: aat start "<your idea>"`);
    });
    return JSON.parse(raw) as PipelineState;
  }

  async save(s: PipelineState): Promise<void> {
    const tmp = this.p("state.json.tmp");
    await fs.writeFile(tmp, JSON.stringify(s, null, 2) + "\n");
    await fs.rename(tmp, this.p("state.json"));
  }

  async appendPrompt(stage: Stage, text: string, source = "user"): Promise<void> {
    const block = `\n## ${new Date().toISOString()} (${source})\n\n${text.trim()}\n`;
    await fs.appendFile(this.p("prompts", `${stage}.md`), block);
  }

  reviewPath(stage: Stage, attempt: number) {
    return this.p("reviews", `${stage}-${attempt}.md`);
  }

  async readReview(stage: Stage, attempt: number): Promise<string | undefined> {
    return fs.readFile(this.reviewPath(stage, attempt), "utf8").catch(() => undefined);
  }

  /** The "## Fix prompt" section the reviewer writes, used by the `fix` command. */
  async fixPrompt(stage: Stage, attempt: number): Promise<string | undefined> {
    const review = await this.readReview(stage, attempt);
    if (!review) return undefined;
    const m = /##\s*Fix prompt\s*\n([\s\S]*?)(\n##\s|$)/i.exec(review);
    return m?.[1]?.trim() || undefined;
  }

  async appendLog(name: string, line: string): Promise<void> {
    await fs.appendFile(this.p("logs", name), line + "\n");
  }
}

/** Copy the team's skills into the target repo so the agent sessions can find them. Never overwrites. */
export async function installSkills(fromSkillsDir: string, repo: string): Promise<string[]> {
  const dest = path.join(repo, ".claude", "skills");
  await fs.mkdir(dest, { recursive: true });
  const installed: string[] = [];
  for (const name of await fs.readdir(fromSkillsDir)) {
    const target = path.join(dest, name);
    const exists = await fs.access(target).then(() => true, () => false);
    if (exists) continue;
    await fs.cp(path.join(fromSkillsDir, name), target, { recursive: true });
    installed.push(name);
  }
  return installed;
}
