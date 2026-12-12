---
description: Build a new Pi extension, skill, or prompt template (DSPi Creator Mode)
argument-hint: "<plugin-idea>"
---
Create a new local Pi capability in this project for:

Idea: ${@:-Ask me what extension, tool, hook, or skill I want to build}

Follow the `dspi-creator` skill:
- Keep it minimal, local-first, and zero-telemetry.
- Place project extensions in `.pi/extensions/` or skills in `.pi/skills/`.
- Add a quick unit test and run it.
- Tell me when to run `/reload`.
