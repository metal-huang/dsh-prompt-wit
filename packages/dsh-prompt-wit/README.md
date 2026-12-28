# dsh-prompt-wit (Prompt Wit / 妙思)

[![npm](https://img.shields.io/npm/v/dsh-prompt-wit)](https://www.npmjs.com/package/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/dsh-prompt-wit)](https://github.com/metal-huang/dsh-prompt-wit/blob/main/LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

English · [中文说明](https://github.com/metal-huang/dsh-prompt-wit/blob/main/docs/README.zh-CN.md)

![Prompt Wit completing a terse draft in place with an editable preview bar](https://raw.githubusercontent.com/metal-huang/dsh-prompt-wit/main/packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

**Context-aware prompt completion and disambiguation — not a static `/prompt` snippet library.** A single button in the DeepSeek Harness (DSH) composer turns a terse follow-up draft into the next clear instruction to send in the same conversation — reusing the session's cache-warm prefix without dirtying the main session, preserving concrete facts verbatim, and reverting in one click. Part of the [DeepSeek Harness Open-Source Ecosystem](https://metal-huang.github.io/dsh/) and tested with [dsh-plugin-toolchain](https://metal-huang.github.io/dsh/toolchain/).

## Example

- **Conversation context**: just agreed to switch the token-expiry retry logic in `src/auth.ts` to exponential backoff.
- **Terse draft**: `make that change and don't forget unit tests`
- **Completed prompt**: `Update the token-expiry retry logic in src/auth.ts to use exponential backoff, and add unit tests covering it.`

## Install

```bash
# Web profile
dsh plugin --profile web add dsh-prompt-wit

# Desktop profile
dsh plugin --profile desktop add dsh-prompt-wit
```

Restart the app (or reload the web page). The button appears at the right of the composer, before the send button.

## Highlights

- **Two-step (default) & one-step modes** — two-step distills intent from the full session first so long threads do not pull completion off-track; right-click to switch.
- **Four styles** — `balanced` / `concise` / `detailed` / `code`, persisted across reloads.
- **Fact-fidelity guard** — preserves numbers, versions, file paths, URLs, quoted text, and code identifiers verbatim; retries once on violation and leaves the original draft untouched if still violated.
- **Never dirties the main session** — runs via authenticated side call with zero appended turns and zero compaction triggered.
- **Session-switch persistence & editable preview bar** — switch sessions while polishing without losing the result; revert in one click.

## FAQ

- **Is Prompt Wit a static prompt template / snippet plugin?** No — it reads the live conversation context to disambiguate terse follow-up drafts ("it / this / above") without repeating background the AI already sees.
- **Does it add extra messages to my session?** No — side calls leave the main transcript untouched.
- **Can I revert or cancel?** Yes — click again while generating to abort, or click the revert arrow after completion to restore your original draft.

## Documentation & Companion Plugins

Full documentation and source: [github.com/metal-huang/dsh-prompt-wit](https://github.com/metal-huang/dsh-prompt-wit).

Companion DSH plugins: [dsh-workspace-split](https://github.com/metal-huang/dsh-workspace-split) · [dsh-session-recap](https://github.com/metal-huang/dsh-session-recap) · [dsh-plugin-toolchain](https://github.com/metal-huang/dsh-plugin-toolchain).

## License

[MIT](https://github.com/metal-huang/dsh-prompt-wit/blob/main/LICENSE)
