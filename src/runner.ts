// Pluggable agent backend. Claude (via the Claude Agent SDK) is the default; graff, Codex etc. can implement the same interface later.
import { query } from "@anthropic-ai/claude-agent-sdk";

export interface RunRequest {
  cwd: string;
  /** Skill to dispatch, e.g. "planner". */
  skill: string;
  /** Instructions passed after the skill name. */
  prompt: string;
  onEvent?: (e: RunEvent) => void;
  signal?: AbortSignal;
}

export type RunEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; detail?: string }
  | { type: "info"; text: string };

export interface RunResult {
  ok: boolean;
  summary: string;
  costUsd: number;
  turns: number;
}

export interface AgentRunner {
  run(req: RunRequest): Promise<RunResult>;
}

export interface ClaudeRunnerOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTurns?: number;
  /** Tools that run without asking. Edits are accepted automatically; anything else is denied. */
  allowedTools?: string[];
}

export const DEFAULT_ALLOWED_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "Skill", "TodoWrite", "WebSearch", "WebFetch"];

export class ClaudeRunner implements AgentRunner {
  constructor(private readonly opts: ClaudeRunnerOptions = {}) {}

  async run(req: RunRequest): Promise<RunResult> {
    const abortController = new AbortController();
    req.signal?.addEventListener("abort", () => abortController.abort());
    let summary = "";
    let ok = false;
    let costUsd = 0;
    let turns = 0;
    try {
      for await (const msg of query({
        prompt: `/${req.skill} ${req.prompt}`,
        options: {
          cwd: req.cwd,
          settingSources: ["user", "project"],
          skills: "all",
          allowedTools: this.opts.allowedTools ?? DEFAULT_ALLOWED_TOOLS,
          permissionMode: "dontAsk",
          model: this.opts.model ?? "claude-opus-5-5",
          effort: this.opts.effort ?? "high",
          maxTurns: this.opts.maxTurns ?? 200,
          abortController,
        },
      })) {
        if (msg.type === "assistant") {
          for (const block of msg.message.content) {
            if (block.type === "text" && block.text.trim()) req.onEvent?.({ type: "text", text: block.text });
            if (block.type === "tool_use") req.onEvent?.({ type: "tool", name: block.name, detail: describeTool(block.input) });
          }
        } else if (msg.type === "result") {
          costUsd = msg.total_cost_usd;
          turns = msg.num_turns;
          if (msg.subtype === "success") {
            ok = !msg.is_error;
            summary = msg.result;
          } else {
            summary = `Agent stopped: ${msg.subtype}`;
          }
        }
      }
    } catch (err) {
      if (!summary) summary = `Agent error: ${(err as Error).message}`;
      ok = false;
    }
    return { ok, summary, costUsd, turns };
  }
}

function describeTool(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const i = input as Record<string, unknown>;
  const v = i.command ?? i.file_path ?? i.pattern ?? i.skill ?? i.url;
  return typeof v === "string" ? v.slice(0, 120) : undefined;
}
