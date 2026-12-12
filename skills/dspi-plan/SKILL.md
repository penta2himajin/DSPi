---
name: dspi-plan
description: Structured read-only exploration and plan approval workflow for DSPi Plan Mode. Use when tackling multi-file changes, refactors, or unfamiliar codebases before editing files.
---

# DSPi Plan Mode Skill

Follow this workflow when operating in DSPi Plan Mode (`/plan`):

1. **Explore without mutating**
   - Use `read` and read-only `bash` commands (`ls`, `rg`, `git status`, `git diff`, `git log`).
   - Identify exact files, interfaces, tests, and edge cases affected by the task.

2. **Formulate a concrete, verifiable plan**
   - Keep steps ordered, small, and actionable (typically 3–8 steps).
   - Explicitly note the verification command(s) that will prove the change works.

3. **Request user approval**
   - Call the `exit_plan_mode` tool with a one-line `summary` and the ordered `steps` array.
   - Wait for the user's decision in the TUI approval dialog:
     - **Approved**: Proceed immediately in Normal mode following the approved steps.
     - **Revisions requested**: Stay in Plan Mode and refine the plan based on feedback.
     - **Rejected**: Stop without modifying files.
