# Security Policy

## Scope

`dsh-prompt-wit` (Prompt Wit / 妙思) is a DeepSeek Harness (DSH) composer plugin for context-aware prompt completion and disambiguation.

- Side calls use your existing authenticated DSH provider session; no external proxy or third-party telemetry is added.
- Completed prompts are written only back into the local composer draft box and never auto-sent.
- Main conversation logs are never mutated by completion runs.

## Supported Versions

Only the latest published version on npm receives security fixes.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities (such as unintended auto-submission, prompt-injection escaping into host APIs, or cross-session data leakage).

Report privately via [GitHub Security Advisories](https://github.com/metal-huang/dsh-prompt-wit/security/advisories/new) with affected version, reproduction steps, and expected vs. actual behavior. We aim to respond within 72 hours.
