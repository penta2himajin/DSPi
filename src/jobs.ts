import { spawn, type ChildProcess } from "node:child_process";
import { buildZeroTelemetryEnv } from "./sandbox.ts";

export type JobStatus = "running" | "completed" | "failed" | "stopped";

export interface JobSnapshot {
  id: string;
  command: string;
  cwd: string;
  status: JobStatus;
  startedAt: number;
  endedAt?: number;
  exitCode: number | null;
  logs: string[];
}

interface InternalJob extends JobSnapshot {
  proc: ChildProcess;
  detached: boolean;
  exitPromise: Promise<void>;
  stopRequested: boolean;
  killTimer?: ReturnType<typeof setTimeout>;
  stdoutBuf: string;
  stderrBuf: string;
}

const MAX_LOG_LINES = 200;
const MAX_FINISHED_JOBS = 50;
const DEFAULT_KILL_GRACE_MS = 2000;

export class JobManager {
  private jobs = new Map<string, InternalJob>();
  private counter = 0;
  private onChange?: () => void;
  private killGraceMs: number;

  constructor(options?: { onChange?: () => void; killGraceMs?: number }) {
    this.onChange = options?.onChange;
    this.killGraceMs = options?.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  }

  setOnChange(onChange?: () => void): void {
    this.onChange = onChange;
  }

  private spawnShell(
    command: string,
    cwd: string,
    env: Record<string, string>,
  ): { proc: ChildProcess; detached: boolean } {
    const shell = "/bin/bash";
    try {
      const proc = spawn(shell, ["-c", command], {
        cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { proc, detached: true };
    } catch {
      const proc = spawn("/bin/sh", ["-c", command], {
        cwd,
        env,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { proc, detached: false };
    }
  }

  private pushLogLine(job: InternalJob, line: string): void {
    if (line.length === 0) return;
    job.logs.push(line);
    if (job.logs.length > MAX_LOG_LINES) {
      job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
    }
  }

  private pruneFinishedJobs(): void {
    const finished = Array.from(this.jobs.values()).filter((j) => j.status !== "running");
    if (finished.length <= MAX_FINISHED_JOBS) return;
    const toRemove = finished.slice(0, finished.length - MAX_FINISHED_JOBS);
    for (const old of toRemove) {
      this.jobs.delete(old.id);
    }
  }

  private sendSignal(job: InternalJob, signal: NodeJS.Signals): void {
    const pid = job.proc.pid;
    if (pid && job.detached) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fallback to direct process kill
      }
    }
    try {
      job.proc.kill(signal);
    } catch {
      // Process already exited
    }
  }

  start(command: string, cwd: string): JobSnapshot {
    const id = `job-${++this.counter}`;
    const env = buildZeroTelemetryEnv(process.env);
    const { proc, detached } = this.spawnShell(command, cwd, env);

    let resolveExit!: () => void;
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const job: InternalJob = {
      id,
      command,
      cwd,
      status: "running",
      startedAt: Date.now(),
      exitCode: null,
      logs: [],
      proc,
      detached,
      exitPromise,
      stopRequested: false,
      stdoutBuf: "",
      stderrBuf: "",
    };

    const handleStream = (stream: "stdout" | "stderr", chunk: Buffer) => {
      const text = chunk.toString("utf8");
      const combined = (stream === "stdout" ? job.stdoutBuf : job.stderrBuf) + text;
      const lines = combined.split(/\r?\n/);
      const remainder = lines.pop() ?? "";
      if (stream === "stdout") {
        job.stdoutBuf = remainder;
      } else {
        job.stderrBuf = remainder;
      }
      for (const line of lines) {
        this.pushLogLine(job, line);
      }
    };

    const flushBuffers = () => {
      if (job.stdoutBuf.length > 0) {
        this.pushLogLine(job, job.stdoutBuf);
        job.stdoutBuf = "";
      }
      if (job.stderrBuf.length > 0) {
        this.pushLogLine(job, job.stderrBuf);
        job.stderrBuf = "";
      }
    };

    const clearKillTimer = () => {
      if (job.killTimer) {
        clearTimeout(job.killTimer);
        job.killTimer = undefined;
      }
    };

    proc.stdout?.on("data", (chunk: Buffer) => handleStream("stdout", chunk));
    proc.stderr?.on("data", (chunk: Buffer) => handleStream("stderr", chunk));

    proc.on("error", (err) => {
      clearKillTimer();
      flushBuffers();
      this.pushLogLine(job, `[error] ${err.message}`);
      job.status = "failed";
      job.endedAt = Date.now();
      this.pruneFinishedJobs();
      this.onChange?.();
      resolveExit();
    });

    proc.on("close", (code) => {
      clearKillTimer();
      flushBuffers();
      job.exitCode = code;
      job.endedAt = Date.now();
      if (job.stopRequested) {
        job.status = "stopped";
      } else if (code === 0) {
        job.status = "completed";
      } else {
        job.status = "failed";
      }
      this.pruneFinishedJobs();
      this.onChange?.();
      resolveExit();
    });

    this.jobs.set(id, job);
    this.onChange?.();
    return this.toSnapshot(job);
  }

  get(id: string): JobSnapshot | undefined {
    const job = this.jobs.get(id);
    return job ? this.toSnapshot(job) : undefined;
  }

  list(): JobSnapshot[] {
    return Array.from(this.jobs.values()).map((j) => this.toSnapshot(j));
  }

  listRunning(): JobSnapshot[] {
    return this.list().filter((j) => j.status === "running");
  }

  stop(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status !== "running") return false;

    job.stopRequested = true;
    this.sendSignal(job, "SIGTERM");

    if (!job.killTimer) {
      job.killTimer = setTimeout(() => {
        if (job.status === "running") {
          this.sendSignal(job, "SIGKILL");
        }
      }, this.killGraceMs);
      job.killTimer.unref?.();
    }
    return true;
  }

  stopAll(): void {
    for (const job of this.jobs.values()) {
      if (job.status === "running") {
        this.stop(job.id);
      }
    }
  }

  async waitForExit(id: string, timeoutMs = 5000): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        job.exitPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private toSnapshot(job: InternalJob): JobSnapshot {
    return {
      id: job.id,
      command: job.command,
      cwd: job.cwd,
      status: job.status,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      exitCode: job.exitCode,
      logs: [...job.logs],
    };
  }
}
