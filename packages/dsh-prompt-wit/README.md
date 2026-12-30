# dsh-prompt-wit (Prompt Wit / 妙思)

[![npm](https://img.shields.io/npm/v/dsh-prompt-wit)](https://www.npmjs.com/package/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/dsh-prompt-wit)](https://github.com/metal-huang/dsh-prompt-wit/blob/main/LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

English · [中文说明](https://github.com/metal-huang/dsh-prompt-wit/blob/main/docs/README.zh-CN.md)

![Prompt Wit completing a terse draft in place with an editable preview bar](https://raw.githubusercontent.com/metal-huang/dsh-prompt-wit/main/packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

**Context-aware prompt completion and disambiguation — not a static `/prompt` snippet library.** A single button in the DeepSeek Harness (DSH) composer turns a terse follow-up draft into the next clear instruction to send in the same conversation via an authenticated read-only side call by default — reusing the session's cache-warm prefix in the understanding step and one-step mode while keeping the default two-step completion call clean, without dirtying the main session, with a regex heuristic fact-fidelity guard and one-click revert. Part of the [DeepSeek Harness Open-Source Ecosystem](https://metal-huang.github.io/dsh/) and tested with [dsh-plugin-toolchain](https://metal-huang.github.io/dsh/toolchain/).

## Example

- **Conversation context**: just agreed to switch the token-expiry retry logic in `src/auth.ts` to exponential backoff.
- **Terse draft**: `make that change and don't forget unit tests`
- **Completed prompt**: `Update the token-expiry retry logic in src/auth.ts to use exponential backoff, and add unit tests covering it.`

## Requirements

- DeepSeek Harness **`>= 0.2.2-rc.5`** (tested on `0.2.2-rc.x`, `0.2.3-alpha.x`, and `0.3.0-rc.x` / `0.4.0-rc.x`; same build works in both desktop app and `dsh web`).

## Install

- **DeepSeek Harness Desktop**: install and enable `dsh-prompt-wit` from the Desktop app's built-in Plugins Manager (the external `dsh plugin` CLI refuses to modify the Electron-managed `desktop` profile).
- **`dsh web` (`web` profile)**:

```bash
dsh plugin --profile web add dsh-prompt-wit
```

Restart `dsh web` (or reload the web page). The button appears at the right of the composer, before the send button.

## Highlights

- **Two-step (default) & one-step modes** — two-step distills intent from the full session first (reusing the session's cache-warm message prefix), then completes the draft in a clean standalone call so long threads do not pull completion off-track; right-click to switch to one-step mode (which reuses the session prefix directly).
- **Four styles** — `balanced` / `concise` / `detailed` / `code`, persisted across reloads.
- **Regex heuristic fact-fidelity guard** — checks extracted URLs, short quoted/backtick spans (≤ 60 chars), slash path segments, version numbers, standalone numbers, and `camelCase` / `snake_case` identifiers; retries once on mismatch and leaves the original draft untouched if still mismatched (configurable via `fidelityGuard`).
- **Never dirties the main session (by default)** — runs via authenticated read-only side calls with zero appended turns and zero compaction triggered (an optional experimental `useSubagent: true` mode is off by default and is not read-only).
- **Session-switch persistence & optional preview bar** — switch sessions while polishing without losing the result; the editable preview bar is **off by default** (when off, results write back into the draft with one-click revert; toggle it from the right-click menu or **Settings → General**).

## FAQ

- **Is Prompt Wit a static prompt template / snippet plugin?** No — it reads the live conversation context to disambiguate terse follow-up drafts ("it / this / above") without repeating background the AI already sees.
- **Does it add extra messages to my session?** No — default side calls leave the main transcript untouched.
- **Can I revert or cancel?** Yes — click the button again while generating to open a confirmation dialog (confirm Cancel to abort and keep your original draft, or Continue to keep generating), or click the revert arrow after completion to restore your original draft.

## Documentation & Companion Plugins

Full documentation and source: [github.com/metal-huang/dsh-prompt-wit](https://github.com/metal-huang/dsh-prompt-wit).

Companion DSH plugins: [@metal-huang/dsh-workspace-split](https://github.com/metal-huang/dsh-workspace-split) · [dsh-session-recap](https://github.com/metal-huang/dsh-session-recap) · [dsh-plugin-toolchain](https://github.com/metal-huang/dsh-plugin-toolchain).

## License

[MIT](https://github.com/metal-huang/dsh-prompt-wit/blob/main/LICENSE)
