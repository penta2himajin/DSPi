---
name: dspi-creator
description: Build, test, and hot-reload custom Pi extensions, skills, prompt templates, and TUI themes directly from chat (DSH Creator Mode workflow). Use when the user asks to create a plugin, custom tool, slash command, hook, widget, or skill.
---

# DSPi Creator Mode Skill

Use this workflow when extending Pi itself — inspired by DeepSeek Harness Creator Mode, running completely locally with zero telemetry.

## Workflow

1. **Clarify the capability**
   - Decide which Pi primitive fits best:
     - **Extension (`.pi/extensions/<name>.ts`)**: Custom tools (`pi.registerTool`), slash commands (`pi.registerCommand`), lifecycle hooks (`pi.on`), status/widgets (`ctx.ui.setStatus` / `ctx.ui.setWidget`), or session state (`pi.appendEntry`).
     - **Skill (`.pi/skills/<name>/SKILL.md`)**: Reusable instructions, workflows, or scripts loaded on demand.
     - **Prompt template (`.pi/prompts/<name>.md`)**: Quick `/name` prompt expansions with `$1` / `$@` arguments.
     - **Theme (`.pi/themes/<name>.json`)**: Custom TUI color palette.

2. **Keep extensions self-contained and local-first**
   - Import Pi types with `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";`.
   - Avoid adding external telemetry or unnecessary network dependencies.
   - Separate pure logic from the `ExtensionAPI` wiring so it can be verified with `node --test`.

3. **Verify before reloading**
   - Write at least one focused unit test for the core logic and run `node --test`.
   - Check that no secrets or protected files are modified.

4. **Activate live**
   - Tell the user the exact files created and instruct them to run `/reload` in Pi to hot-reload the new extension or skill immediately.
