# dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/dsh-prompt-wit)](https://www.npmjs.com/package/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/dsh-prompt-wit)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

English · [中文说明](docs/README.zh-CN.md)

![Prompt Wit completing a terse draft in place with an editable preview bar](packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

A context-aware prompt completion button in the DeepSeek Harness (DSH) composer. It turns a terse draft into **the next instruction to send in this conversation**: because the AI already has the full preceding context, Prompt Wit fills in missing specifics without restating background or prior decisions, writes the result back in place, and lets you revert in one click. Part of the [DeepSeek Harness Open-Source Ecosystem](https://metal-huang.github.io/dsh/) and tested with [dsh-plugin-toolchain](https://metal-huang.github.io/dsh/toolchain/).

Its main job is disambiguation — resolving "it / this / the one above", making implicit constraints and output shapes explicit, and checking key factual tokens (URLs, short quoted/backtick spans ≤ 60 chars, slash path segments, version numbers, numbers, and `camelCase` / `snake_case` identifiers) with a built-in heuristic fidelity guard.

## Example

- **Conversation context**: just agreed to switch the token-expiry retry logic in `src/auth.ts` to exponential backoff.
- **Terse draft**: `make that change and don't forget unit tests`
- **Completed prompt**: `Update the token-expiry retry logic in src/auth.ts to use exponential backoff, and add unit tests covering it.`

## What It Does

- **Left-click to complete, right-click to tune**: defaults to **two-step mode** (distill user intent from the full session first, then complete the draft in a clean call so long threads do not pull it off-track); switch to **one-step mode** from the right-click menu for faster single-call completion.
- **Four styles**: balanced / concise / detailed / code, selectable from the right-click menu and persisted across reloads.
- **One-click revert & optional preview bar**: with the editable preview bar **off by default**, completed text writes directly back into the draft (when still on the active session with an unmodified draft) and the button turns into a revert arrow; manually editing the draft clears the backup. Enable the preview bar from the button's right-click menu or **Settings → General** to review and edit results before applying.
- **Regex heuristic fidelity guard**: extracts URLs, short double-quoted/curly-quoted/backtick spans (≤ 60 characters), slash path segments, version numbers, standalone numbers, and `camelCase` / `snake_case` identifiers and checks they survive; on mismatch it retries once with correction, and if it still fails the original draft stays untouched. Can be disabled via `fidelityGuard: false`.
- **Zero clutter in the main session**: runs by default as a read-only side call — no extra messages, no extra turn, no compaction triggered.
- **Cancel mid-generation**: click the button again while generating to open a confirmation dialog; confirm Cancel to abort and keep the original draft untouched (or choose Continue to keep generating).

## FAQ

- **How is Prompt Wit different from a `/prompt` template or snippet library?**
  Snippet libraries expand static templates. Prompt Wit reads the current conversation context and disambiguates terse follow-up drafts (resolving "it / this / above", surfacing implicit constraints, and checking extracted factual tokens) without repeating background the AI already has.
- **Does completing a draft pollute my main conversation or trigger compaction?**
  No. By default, Prompt Wit runs as an authenticated read-only side call without appending turns or mutating session history. The understanding step (step 1 of two-step mode) and one-step mode reuse the session's cache-warm message prefix, while the default two-step completion step (step 2) runs in a clean standalone context.
- **What happens if the model alters a URL, version number, path segment, or identifier?**
  A built-in regex heuristic fidelity guard checks extracted URLs, short quoted/backtick spans (≤ 60 chars), slash path segments, version numbers, numbers, and `camelCase` / `snake_case` identifiers. On mismatch it retries once with correction; if it still fails, your original draft is left untouched (configurable via `fidelityGuard`).
- **Can I undo a completion or cancel mid-generation?**
  Yes. Clicking the button again while generating opens a confirmation dialog — confirm Cancel to abort while keeping your original draft untouched (or Continue to keep generating). After completion, click the revert arrow to restore your original draft in one click.

## Requirements

- DeepSeek Harness **`>= 0.2.2-rc.5`** (tested on prerelease builds including `0.2.2-rc.x`, `0.2.3-alpha.x`, and `0.3.0-rc.x` / `0.4.0-rc.x`; the same build works in both desktop app and `dsh web`).

## Install

- **DeepSeek Harness Desktop**: install and enable `dsh-prompt-wit` from the Desktop app's built-in Plugins Manager (the external `dsh plugin` CLI refuses to modify the Electron-managed `desktop` profile).
- **`dsh web` (`web` profile)**:

```bash
dsh plugin --profile web add dsh-prompt-wit
```

Restart `dsh web` (or reload the web page). The button appears at the right of the composer, before the send button.

<details>
<summary>Installing from a local checkout (<code>web</code> profile)</summary>

```bash
git clone https://github.com/metal-huang/dsh-prompt-wit.git
cd dsh-prompt-wit
npm install          # repo tooling + workspace, installs husky hooks
npm run build        # produces packages/dsh-prompt-wit/client.js
dsh plugin --profile web add "$PWD/packages/dsh-prompt-wit"
```

</details>

## Configuration

All options live under `cordis.patch.yml` (`id: prompt-wit`, `config`):

| Key | Default | Description |
| --- | --- | --- |
| `maxInputChars` | `20000` | Maximum draft length in characters (not tokens) |
| `timeoutMs` | `120000` | Per-request timeout in milliseconds (covering two-step calls and optional fidelity retry) |
| `fidelityGuard` | `true` | Enable the regex heuristic fact-fidelity guard (set `false` to disable) |
| `rateLimitPerMinute` | `20` | Per-minute request rate limit |
| `useSubagent` | `false` | Experimental: fork/spawn a subagent instead of side calls. **Not read-only** — the subagent runs with a full tool loop; keep disabled unless intentionally testing |
| `retireChildSession` | `true` | Archive (never delete) the child session after an experimental `useSubagent` run |

Runtime limits: HTTP request bodies are capped at **256 KiB**, and each session allows at most **1 in-flight** completion request at a time (concurrent requests return HTTP `429` with `code: "busy"`).

## Development

```bash
npm install          # repo tooling + workspace
npm run check        # lint + duplication + format + tests
npm run build        # rebuild the client artifact
npm run release      # publish a snapshot for the desktop profile
```

`packages/dsh-prompt-wit/src/client.js` is the hand-written client source and `packages/dsh-prompt-wit/src/prompts/` holds the prompt templates. `packages/dsh-prompt-wit/client.js` is generated by `npm run build`, untracked by git, and must not be edited by hand. See [AGENTS.md](AGENTS.md) for repository rules.

## Contributing

Bug fixes and documentation are welcome. Features, behaviour changes, new defaults, and new dependencies require an issue first — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
