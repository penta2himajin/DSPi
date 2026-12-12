# DSPi

A zero-telemetry, TUI-native **DeepSeek Harness (DSH)** package for the [Pi coding agent](https://pi.dev) (`@earendil-works/pi-coding-agent`).

Installing DSPi automatically equips Pi with DSH-inspired extensions, lifecycle hooks, tools, skills, prompt templates, and a TUI theme — while omitting all DeepSeek telemetry/beacon endpoints, forced API providers, and Web UI overhead.

## What You Get

- **Plan Mode (`/plan`, `exit_plan_mode`, `dspi-plan` skill)**: Enforces read-only exploration (default-denying mutating and unknown tools) until the user approves the proposed plan in a TUI dialog.
- **Sandbox & Guardrails (`/sandbox`)**: `read-only`, `workspace-write` (default), and `full-access` policies with symlink-safe workspace boundary checks, Pi path normalization (`~/`, `@`, `file://`), protected path blocks (`.env*`, `.envrc`, `.git/*`, credential dirs), `.pi/extensions` confirmation outside Creator Mode, and destructive command approval dialogs.
- **Creator Mode (`/creator`, `dspi-creator` skill)**: DSH Creator Mode workflow for building local `.pi/extensions/`, `.pi/skills/`, `.pi/prompts/`, and `.pi/themes/` from chat and hot-reloading via `/reload`.
- **Background Jobs (`/jobs`, `job_start`, `job_status`, `job_stop`)**: Managed background shell jobs with line-buffered ring logs, `SIGTERM` → `SIGKILL` escalation, and reload persistence.
- **Subagent Delegation (`delegate_task`)**: Isolated headless Pi subagents (`pi -p --no-session`) with hard `--tools read,grep,find,ls` enforcement in read-only/plan modes, timeout + process-group cleanup, and zero-telemetry env propagation.
- **Zero Telemetry & Model Neutrality**: Strips `OTEL_EXPORTER_OTLP_*` / `DSH_TELEMETRY_*`, sets `DSH_TELEMETRY_DISABLED=1`, `OTEL_SDK_DISABLED=true`, `DO_NOT_TRACK=1`, and `PI_OFFLINE=1` for child processes, and uses whatever model provider you configure in Pi.
- **TUI Status, Widgets & Theme (`dspi-dark`)**: Live status badge (`DSPi [NORMAL|PLAN|CREATOR] [WS|RO|FULL] [0-tel]`), above-editor mode/plan/job widget, and session-persisted state (`pi.appendEntry`).

## Quick Start

Try without installing:

```bash
pi -e /path/to/DSPi --use-theme dspi-dark
```

Install permanently:

```bash
pi install /path/to/DSPi
# or from GitHub:
pi install git:github.com/<owner>/DSPi
```

## Development & Tests

Zero external runtime dependencies (Node.js `>=22.18.0` runs TypeScript tests natively):

```bash
node --test tests/*.test.ts
```

## License

MIT. See [LICENSE](LICENSE).
