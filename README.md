# dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/@metal-huang/dsh-prompt-wit)](https://www.npmjs.com/package/@metal-huang/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/@metal-huang/dsh-prompt-wit)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

English · [中文说明](README.zh-CN.md)

![Prompt Wit completing a terse draft in place with an editable preview bar](packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

**Completion, not rewriting.** A single button in the DeepSeek Harness composer
completes a terse draft into **the next instruction you send to the AI in this
same conversation**. The recipient already has the full preceding context, so it
only fills the gaps and never restates background, facts, or decisions — giving
you a shorter, sharper instruction, filled back in place and revertible in one
click.

The value is disambiguation: resolve "it / this / the thing above", infer the
constraints and output shape the draft leaves implicit, and keep every concrete
fact (numbers, versions, paths, URLs, quoted text, code identifiers) verbatim.

## What it does

- **One button, two routes.** Left-click completes the draft. The default is
  **two-step**: first read the full session context and write down an
  *understanding* of what you really want, then complete the prompt in a clean
  seat that is not dragged by the whole conversation. Right-click switches to
  **one-step** (main seat, full context, single call — faster, but easier to be
  pulled off-track on the same topic).
- **Four styles.** Balanced / concise / detailed / code, picked from the same
  right-click menu and remembered across reloads.
- **A/B switch.** The right-click menu has a *Completion mode* group: two-step
  (better) or one-step (faster). Default is two-step.
- **Revert in one click.** The result is written back as a draft; the button
  turns into a revert arrow. Editing the draft afterwards drops the backup.
- **Fidelity guard.** Numbers, versions, paths, URLs, quoted text, and code
  identifiers must survive verbatim; a failed check triggers one correction
  retry, and still failing leaves the draft untouched.
- **Never dirties the main session.** No appended messages, no new turn, no
  compaction — the completion runs as a side call.
- **Cancel while generating.** Click again to cancel; the draft is restored.

The full-access fork-subagent route (mode C) exists but ships **off by
default** — it is a genuine agent loop with tools, and only safe after a
read-only downgrade that has not landed.

## Requirements

- DeepSeek Harness (desktop or web profile). The same build works in both.

## Install

```bash
# Web profile
dsh plugin --profile web add @metal-huang/dsh-prompt-wit

# Desktop profile
dsh plugin --profile desktop add @metal-huang/dsh-prompt-wit
```

Restart the app (or reload the web page). The button appears at the right of the
composer, before the send button.

<details>
<summary>Installing from a local checkout</summary>

```bash
git clone https://github.com/metal-huang/dsh-prompt-wit.git
cd dsh-prompt-wit
npm install          # repo tooling + workspace, installs husky hooks
npm run build        # produces packages/dsh-prompt-wit/client.js
dsh plugin --profile web add "$PWD/packages/dsh-prompt-wit"
```

</details>

## Development

```bash
npm install          # repo tooling + workspace
npm run check        # lint + duplication + format + tests
npm run build        # rebuild the client artifact
npm run release      # publish a snapshot for the desktop profile
```

`packages/dsh-prompt-wit/src/client.js` is the hand-written client source; the
prompt templates live in `packages/dsh-prompt-wit/src/prompts/`. The build writes
`packages/dsh-prompt-wit/client.js`, which is generated and not tracked by git.
Never edit it by hand.

See [AGENTS.md](AGENTS.md) for the repository rules and [docs/](docs) for the
product and design notes.

## Contributing

Bug fixes and documentation are welcome. Features, behaviour changes, new
defaults, and new dependencies need an issue first — the full rules are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
