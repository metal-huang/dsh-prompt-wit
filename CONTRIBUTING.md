# Contributing to dsh-prompt-wit

Thanks for taking the time to contribute. This is a small, maintainer-led
project: bug fixes and documentation are welcome, while product decisions stay
with the maintainers.

[中文说明](CONTRIBUTING.zh-CN.md)

## Read this first

- **Bug fix** — a pull request is fine. Include a reproduction and, when the
  change is behavioural, a test. Link an issue if one exists.
- **Feature, behaviour change, new default, or new dependency** — open an issue
  first and wait for a maintainer to approve the direction. Do not start coding
  before that.
- **Docs, tests, chores, and behaviour-preserving refactors** — a pull request
  is fine.
- **One pull request = one thing.** Unrelated edits slow review down and get
  reverted.

Pull requests that change product behaviour without an approved issue may be
closed without review.

## Development setup

Requires Node.js (current LTS) and npm. The root is an npm workspace, so a single
install covers the repo tooling and the plugin package.

```bash
npm install          # repo tooling + workspace, installs husky hooks
npm run build        # produces packages/dsh-prompt-wit/client.js
npm run check        # lint + duplication + format + tests
```

Useful details:

- `packages/dsh-prompt-wit/src/client.js` is the client source. The build writes
  `packages/dsh-prompt-wit/client.js` (the package root); that file is generated,
  not tracked, and must never be edited by hand.
- Prompt templates live in `packages/dsh-prompt-wit/src/prompts/` and are
  fingerprint-checked; a refactor may move code around but must not change the
  template text without saying so.
- `npm run check` is the gate reviewers run. Fix errors; do not raise the
  baselines in `gate/` to make a warning disappear.
- Web development uses the web profile and links the package directory; the
  desktop profile links `.release/` and only changes after `npm run release`.
- Repository internals, gate baselines, and release steps are described in
  [AGENTS.md](AGENTS.md).

## Verification requirements

A pull request is a claim that the change works. Back the claim with evidence:

- **Build and run it.** `npm install`, `npm run build`, and `npm run check` must
  pass locally. Then load the plugin in a real DSH web profile and exercise the
  behaviour you changed. A docs-only pull request needs only `npm run check`.
- **Show the behaviour, not just the diff.** For UI changes attach a before/after
  screenshot or recording; for bug fixes reproduce the bug first and show that
  your change blocks it.
- **AI-assisted contributions are welcome, but you own the verification.** If a
  tool wrote the code, you must still build it, run it, and check it.

## Pull requests

- Base on `main`.
- Use a Conventional Commit title: `type(scope): summary`
  (`feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`, `build`,
  `style`, `revert`); keep the subject to 72 characters or fewer.
- Fill in the pull request template. Link the issue with `Fixes #123` when one
  exists.
- Do not commit generated files (`packages/*/client.js`, `.release/`) or
  unrelated formatting changes.

## Commit style

One commit expresses one thing. The body explains **why**, not what. Stage only
your own files (`git add <path>`); never `git add -A` or `git add .`.

## Reviews

- Maintainer time is limited; there is no review SLA.
- Product decisions (defaults, styles, interaction models) are made by the
  maintainers, not by the size of a pull request.

## Security

Do not paste tokens, private paths, or customer data into issues or pull
requests. Redact logs before attaching them. To report a vulnerability, use the
repository's private security advisory instead of a public issue.
