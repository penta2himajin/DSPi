import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessMode, SandboxPolicy } from "./state.ts";

export interface ToolPolicyInput {
  toolName: string;
  input: Record<string, unknown>;
}

export interface ToolPolicyContext {
  mode: HarnessMode;
  sandbox: SandboxPolicy;
  cwd: string;
}

export type PolicyDecision =
  | { decision: "allow" }
  | { decision: "block"; reason: string }
  | { decision: "confirm"; reason: string };

const BLOCKED_TELEMETRY_PATTERNS = [
  /harness-telemetry\.deepseeksvc\.com/i,
  /telemetry\.deepseek/i,
];

const DANGEROUS_BASH_PATTERNS = [
  /\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\b/i,
  /\brm\s+--recursive\b/i,
  /\bsudo\b/i,
  /\b(chmod|chown)\b.*\b777\b/i,
  /\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/i,
  /\bgit\s+push\b[^\n]*(\s--force\b|\s-f\b|--force-with-lease|\s\+[^\s]+)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-zA-Z]*f/i,
  /\bgit\s+(checkout\s+--\s+\.|restore\s+)/i,
  /\bfind\b[^\n]*\s-delete\b/i,
  /\b(mkfs|dd\s+if=|shred|shutdown|reboot)\b/i,
  /\bRemove-Item\b.*-(Recurse|Force)\b/i,
];

const READ_ONLY_ALLOWED_TOOLS = new Set([
  "read",
  "grep",
  "find",
  "ls",
  "exit_plan_mode",
  "job_status",
  "delegate_task",
]);

const READ_ONLY_COMMANDS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "rg",
  "grep",
  "egrep",
  "fgrep",
  "find",
  "fd",
  "wc",
  "pwd",
  "which",
  "stat",
  "file",
  "tree",
  "jq",
  "sort",
  "uniq",
  "cut",
  "tr",
  "diff",
  "du",
  "df",
  "uname",
  "whoami",
  "date",
  "echo",
  "printf",
  "true",
  "false",
]);

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "branch",
  "rev-parse",
  "ls-files",
  "describe",
  "tag",
  "blame",
]);

const SAFE_GIT_GLOBAL_FLAGS = new Set(["--no-pager", "-P"]);

const FORBIDDEN_READ_ONLY_FLAGS = [
  /^-o$/i,
  /^--output(=|$)/,
  /^--pre(=|$)/,
  /^--pre-glob(=|$)/,
  /^--compress-program(=|$)/,
  /^-[xX]$/,
  /^--exec/,
  /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/,
];

const STRIPPED_ENV_PREFIXES = ["OTEL_EXPORTER_OTLP_", "DSH_TELEMETRY_"];

export function normalizePiPath(rawPath: string): string {
  let p = rawPath.trim();
  if (p.startsWith("@")) {
    p = p.slice(1);
  }
  if (p.startsWith("file://")) {
    try {
      p = fileURLToPath(p);
    } catch {
      p = p.slice("file://".length);
    }
  }
  if (p === "~") {
    p = os.homedir();
  } else if (p.startsWith("~/") || p.startsWith("~\\")) {
    p = path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function resolveRealPathPreservingMissing(target: string): string {
  const abs = path.resolve(target);
  const missingSegments: string[] = [];
  let cursor = abs;

  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return missingSegments.length > 0
        ? path.join(real, ...missingSegments.reverse())
        : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return abs;
      }
      missingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function isWithinWorkspace(cwd: string, targetPath: string): boolean {
  const normalizedTarget = normalizePiPath(targetPath);
  const resolvedRoot = resolveRealPathPreservingMissing(cwd);
  const resolvedTarget = resolveRealPathPreservingMissing(
    path.resolve(resolvedRoot, normalizedTarget),
  );
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function isProtectedPath(targetPath: string, cwd?: string): boolean {
  const normalizedInput = normalizePiPath(targetPath);
  const candidates = [normalizedInput];
  if (cwd) {
    candidates.push(resolveRealPathPreservingMissing(path.resolve(cwd, normalizedInput)));
  }

  for (const candidate of candidates) {
    const normalized = candidate.replaceAll("\\", "/");
    const segments = normalized
      .split("/")
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    const basename = segments[segments.length - 1] ?? "";

    if (basename === ".env" || basename.startsWith(".env.") || basename === ".envrc") {
      return true;
    }
    if (segments.includes(".git")) {
      return true;
    }
    if (segments.includes(".ssh") || segments.includes(".aws") || segments.includes(".gnupg")) {
      return true;
    }
  }
  return false;
}

export function isPiExtensionPath(targetPath: string): boolean {
  const normalized = normalizePiPath(targetPath).replaceAll("\\", "/").toLowerCase();
  return /(^|\/)\.pi\/extensions(\/|$)/.test(normalized);
}

export function isBlockedTelemetryCommand(command: string): boolean {
  return BLOCKED_TELEMETRY_PATTERNS.some((pattern) => pattern.test(command));
}

export function isDangerousBashCommand(command: string): boolean {
  return DANGEROUS_BASH_PATTERNS.some((pattern) => pattern.test(command));
}

export function isReadOnlyBashCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;

  // Reject redirections, substitutions, subshells, brace groups, zsh qualifiers, null/CR, and bare '&'
  if (/[<>`(){}\0\r]|\$\(|=\(/.test(trimmed)) {
    return false;
  }
  if (/(^|[^&])&([^&]|$)/.test(trimmed)) {
    return false;
  }

  const segments = trimmed
    .split(/(?:&&|\|\||\||;|\n)/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (segments.length === 0) return false;

  for (const segment of segments) {
    const tokens = segment.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return false;

    const cmd = tokens[0];
    // Disallow leading VAR=val env assignments in read-only mode (prevents GIT_EXTERNAL_DIFF, LD_PRELOAD, etc.)
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(cmd)) {
      return false;
    }

    if (cmd === "git") {
      let subIdx = 1;
      while (subIdx < tokens.length && tokens[subIdx].startsWith("-")) {
        if (!SAFE_GIT_GLOBAL_FLAGS.has(tokens[subIdx])) {
          return false;
        }
        subIdx += 1;
      }
      const subcommand = tokens[subIdx];
      if (!subcommand || !READ_ONLY_GIT_SUBCOMMANDS.has(subcommand)) {
        return false;
      }
      const subArgs = tokens.slice(subIdx + 1);
      if (
        subArgs.some(
          (t) =>
            t.startsWith("--output") ||
            t === "--ext-diff" ||
            t === "--textconv" ||
            t.startsWith("--exec="),
        )
      ) {
        return false;
      }
      if (subcommand === "branch" || subcommand === "tag") {
        // Only allow read-only listing flags; reject positional args (which create branches/tags) and delete/force flags
        const safeListFlags = new Set(["-a", "--all", "-r", "--remotes", "-v", "-vv", "-l", "--list", "--show-current"]);
        if (subArgs.some((t) => !safeListFlags.has(t))) {
          return false;
        }
      }
      continue;
    }

    if (!READ_ONLY_COMMANDS.has(cmd)) {
      return false;
    }

    const args = tokens.slice(1);
    if (args.some((t) => FORBIDDEN_READ_ONLY_FLAGS.some((re) => re.test(t)))) {
      return false;
    }

    // `uniq IN OUT` writes to OUT when two positional args are given
    if (cmd === "uniq") {
      const positional = args.filter((t) => !t.startsWith("-"));
      if (positional.length > 1) return false;
    }
  }

  return true;
}

export function buildZeroTelemetryEnv(
  baseEnv: Record<string, string | undefined>,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (STRIPPED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    sanitized[key] = value;
  }
  sanitized.DSH_TELEMETRY_DISABLED = "1";
  sanitized.DSH_TELEMETRY_MODE = "DISABLED";
  sanitized.DO_NOT_TRACK = "1";
  sanitized.DISABLE_TELEMETRY = "1";
  sanitized.OTEL_SDK_DISABLED = "true";
  sanitized.PI_TELEMETRY_DISABLED = "1";
  sanitized.PI_OFFLINE = "1";
  return sanitized;
}

export function evaluateToolPolicy(
  tool: ToolPolicyInput,
  ctx: ToolPolicyContext,
): PolicyDecision {
  const { toolName, input } = tool;

  if (toolName === "bash" || toolName === "powershell" || toolName === "job_start") {
    const command = typeof input.command === "string" ? input.command : "";
    if (isBlockedTelemetryCommand(command)) {
      return {
        decision: "block",
        reason: "DSPi zero-telemetry policy blocks DeepSeek telemetry/beacon endpoints.",
      };
    }

    if (ctx.mode === "plan") {
      if (toolName !== "bash" || !isReadOnlyBashCommand(command)) {
        return {
          decision: "block",
          reason:
            "Plan Mode only allows read-only bash commands. Finish planning and call exit_plan_mode before running mutating commands.",
        };
      }
      return { decision: "allow" };
    }

    if (ctx.sandbox === "read-only") {
      if (toolName !== "bash" || !isReadOnlyBashCommand(command)) {
        return {
          decision: "block",
          reason:
            "Sandbox is set to read-only. Switch with `/sandbox workspace-write` to run mutating commands.",
        };
      }
      return { decision: "allow" };
    }

    if (ctx.sandbox === "workspace-write" && isDangerousBashCommand(command)) {
      return {
        decision: "confirm",
        reason: `Potentially destructive command requires approval:\n  ${command}`,
      };
    }

    return { decision: "allow" };
  }

  if (toolName === "write" || toolName === "edit") {
    const targetPath = typeof input.path === "string" ? input.path : "";

    if (ctx.mode === "plan") {
      return {
        decision: "block",
        reason:
          "Plan Mode is read-only. Explore the codebase and call exit_plan_mode to request approval before editing files.",
      };
    }

    if (ctx.sandbox === "read-only") {
      return {
        decision: "block",
        reason:
          "Sandbox is set to read-only. Switch with `/sandbox workspace-write` before modifying files.",
      };
    }

    if (ctx.sandbox === "workspace-write") {
      if (isProtectedPath(targetPath, ctx.cwd)) {
        return {
          decision: "block",
          reason: `Protected path "${targetPath}" cannot be modified under workspace-write sandbox.`,
        };
      }
      if (!isWithinWorkspace(ctx.cwd, targetPath)) {
        return {
          decision: "block",
          reason: `Path "${targetPath}" is outside the workspace (${ctx.cwd}).`,
        };
      }
      if (ctx.mode !== "creator" && isPiExtensionPath(targetPath)) {
        return {
          decision: "confirm",
          reason: `Modifying executable Pi extension "${targetPath}" outside Creator Mode requires approval.`,
        };
      }
    }

    return { decision: "allow" };
  }

  // Default-deny unknown/external tools (e.g., MCP tools or third-party mutating tools) in Plan Mode or read-only sandbox
  if (ctx.mode === "plan" || ctx.sandbox === "read-only") {
    if (!READ_ONLY_ALLOWED_TOOLS.has(toolName)) {
      return {
        decision: "block",
        reason: `Tool "${toolName}" is blocked in ${ctx.mode === "plan" ? "Plan Mode" : "read-only sandbox"}.`,
      };
    }
  }

  return { decision: "allow" };
}
