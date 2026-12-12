# @metal-huang/dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/@metal-huang/dsh-prompt-wit)](https://www.npmjs.com/package/@metal-huang/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/@metal-huang/dsh-prompt-wit)](https://github.com/metal-huang/dsh-prompt-wit/blob/main/LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

![Prompt Wit completing a terse draft in place with an editable preview bar](https://raw.githubusercontent.com/metal-huang/dsh-prompt-wit/main/packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

**Completion, not rewriting.** A single button in the DeepSeek Harness composer
completes a terse draft into the next instruction you send to the AI in this
same conversation — reusing the session's cache-warm prefix without dirtying the
main session, preserving concrete facts verbatim, and reverting in one click.

## Install

```bash
# Web profile
dsh plugin --profile web add @metal-huang/dsh-prompt-wit

# Desktop profile
dsh plugin --profile desktop add @metal-huang/dsh-prompt-wit
```

Restart the app (or reload the web page). The button appears at the right of the
composer, before the send button.

## Highlights

- **Two-step (default) & one-step modes** — right-click to switch.
- **Four styles** — balanced / concise / detailed / code, persisted across reloads.
- **Fidelity guard** — preserves numbers, versions, paths, URLs, quoted text, and identifiers verbatim.
- **Never dirties the main session** — runs via authenticated side call, no appended turns.
- **Session-switch persistence & editable preview bar** — switch sessions while polishing without losing the result.

Full documentation and source: [github.com/metal-huang/dsh-prompt-wit](https://github.com/metal-huang/dsh-prompt-wit).

## License

[MIT](LICENSE)
