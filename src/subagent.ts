import { spawn } from "node:child_process";
import { buildZeroTelemetryEnv } from "./sandbox.ts";
import type { HarnessMode, SandboxPolicy } from "./state.ts";

export interface SubagentRequest {
  task: string;
  cwd: string;
  model?: string;
  readOnly?: boolean;
  mode?: HarnessMode;
  sandbox?: SandboxPolicy;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChunk?: (text: string) => void;
}

export interface SubagentResult {
  exitCode: number | null;
  output: string;
  stderr: string;
}

const READ_ONLY_SUBAGENT_TOOLS = "read,grep,find,ls";
const DEFAULT_SUBAGENT_TIMEOUT_MS = 5 * 60 * 1000;

export function buildSubagentArgs(request: Pick<SubagentRequest, "task" | "model" | "readOnly">): string[] {
  const args = ["-p", "--no-session"];
  if (request.readOnly) {
    args.push("--tools", READ_ONLY_SUBAGENT_TOOLS);
  }
  if (request.model && request.model.trim().length > 0) {
    args.push("--model", request.model.trim());
  }

  const rawTask = request.task.trim();
  // Always prefix with a fixed header so tasks starting with `@` or `--` are never parsed as Pi file args or flags.
  const prompt = request.readOnly
    ? `[DSPi Subagent Task - Read-only research task. Do not modify files.]\n\n${rawTask}`
    : `[DSPi Subagent Task]\n\n${rawTask}`;

  args.push(prompt);
  return args;
}

export function runPiSubagent(request: SubagentRequest): Promise<SubagentResult> {
  return new Promise((resolve, reject) => {
    const args = buildSubagentArgs(request);
    const env = buildZeroTelemetryEnv(process.env);
    if (request.mode) env.DSPI_MODE = request.mode;
    if (request.sandbox) env.DSPI_SANDBOX = request.sandbox;

    let detached = true;
    let proc;
    try {
      proc = spawn("pi", args, {
        cwd: request.cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      detached = false;
      proc = spawn("pi", args, {
        cwd: request.cwd,
        env,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    }

    let stdout = "";
    let stderr = "";
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    const sendSig = (sig: NodeJS.Signals) => {
      const pid = proc.pid;
      if (pid && detached) {
        try {
          process.kill(-pid, sig);
          return;
        } catch {
          // Fallback to direct kill
        }
      }
      try {
        proc.kill(sig);
      } catch {
        // Already exited
      }
    };

    const cleanup = () => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
      }
      request.signal?.removeEventListener("abort", terminate);
    };

    const terminate = () => {
      sendSig("SIGTERM");
      if (!killTimer) {
        killTimer = setTimeout(() => sendSig("SIGKILL"), 2000);
        killTimer.unref?.();
      }
    };

    const timeoutMs = request.timeoutMs ?? DEFAULT_SUBAGENT_TIMEOUT_MS;
    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        stderr += `\n[subagent timed out after ${timeoutMs}ms]`;
        terminate();
      }, timeoutMs);
      timeoutTimer.unref?.();
    }

    if (request.signal) {
      if (request.signal.aborted) {
        terminate();
      } else {
        request.signal.addEventListener("abort", terminate, { once: true });
      }
    }

    proc.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      request.onChunk?.(text);
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    proc.on("error", (err) => {
      cleanup();
      reject(err);
    });

    proc.on("close", (code) => {
      cleanup();
      resolve({
        exitCode: code,
        output: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}
