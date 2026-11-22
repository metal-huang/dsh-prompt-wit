# AGENTS.md

Rules for AI coding agents working in this repository. Humans are welcome to read
it too: nothing here is agent-specific except the tone.

产品与设计文档的阅读顺序见 [CLAUDE.md](CLAUDE.md)，用户文档见
[README](README.md) / [README 中文](README.zh-CN.md)。

## 仓库长什么样

```text
packages/dsh-prompt-wit/
├── index.js             # Host 半侧（手写）：回环 HTTP 路由、拼请求、保真校验
├── src/
│   ├── client.js        # 客户端源码（手写）：输入框「妙思」按钮、右键菜单
│   └── prompts/
│       ├── system.js        # 风格档位 + 独立调用用的 system prompt
│       ├── instruction.js   # 补全主提示词模板 + 极小 render
│       └── understanding.js # 理解步模板
├── client.js            # 客户端产物（GENERATED，不入库；npm run build 生成）
├── build.mjs            # 构建脚本：给 src/client.js 加 GENERATED 头，无打包
└── cordis.patch.yml     # 插件行
gate/                    # 门禁脚本与基线（lint / 格式 / 重复代码 / husky 钩子）
test/                    # node:test 单测
docs/                    # 七类文档：prd design tech impl test spec backlog archive
.release/                # 本地发布快照（不入库）
```

客户端没有打包步骤：浏览器侧只 `require('react')`，由 loader 提供；`build.mjs`
把可读源 `src/client.js` 复制到包根 `client.js` 并加一行 GENERATED 头。

## 三条不能破的

**1. 不手改产物，产物也不入库。** `packages/dsh-prompt-wit/client.js` 由
`npm run build` 从 `src/client.js` 生成，`.gitignore` 已挡住它。改完 `src/`
在包目录跑一次构建（或在仓库根 `npm run build`）就能在 web profile 里看到变化。

**2. 只 add 自己的文件。** 用 `git add <路径>`，不用 `git add -A`、不用 `git add .`。
提交前 `git diff --cached --stat` 逐条对一遍：暂存区里每个路径，都得是自己这轮改的。
发现陌路径就 `git reset HEAD <路径>` 摘掉。

**3. 提交前跑 `npm run check`。** 钩子只检查暂存区，全局数字要自己看。

## 门禁

```bash
npm run check        # 全档：lint + 重复代码 + 格式 + 测试
npm run check:fast   # 跳过测试
npm run build        # 重建产物
npm run release      # 构建 + 复制到 .release/（桌面 profile 用的快照）
```

判定依据是**基线文件**，不是任何文档里的数字（数字会随收紧变化）：

| 基线 | 文件 |
|---|---|
| lint 警告数 | `gate/lint_baseline.json` |
| 重复代码 | `gate/dup_baseline.json` |
| 格式豁免清单 | `gate/format_baseline.json` |

`npm run ratchet:tighten` **只向下写**：测出来比基线高只报警、不落盘。
基线只在确有必要时用 `--seed` 上调（首次落地就是这种情形），并在提交信息里写明理由。

三条硬线：

- ESLint **error 必须为 0**（钩子会拦）
- 警告数、重复块数**不得超过基线**
- 新增文件**零警告**，格式必须 Prettier-clean

## 跨系统（Windows/WSL）纪律

- **不要在 WSL 里对 `/mnt/c`、`/mnt/d` 下的 Windows 仓库跑 `npm`/`pnpm` 安装**：`node_modules` 是同一块盘、被两个系统共用，而 npm 会按"当前运行平台"替换 `optionalDependencies` 里的原生包（如 `jscpd-windows-*` ↔ `jscpd-linux-*`），谁最后装谁覆盖，导致另一个系统上跑门禁/工具时报"无法解析输出"之类的迷之错误。
- 要在 Linux 上测同一项目：在 **Linux 文件系统里的独立副本**（`/tmp`、`~`）里安装，或直接用容器/CI；源码用 git 同步，**不共享 `node_modules`**。
- 出现"平台原生包不匹配/缺失"时：在**当前系统**跑 `npm ci` 重装即可（不改 `package.json` / `package-lock`）。`gate/preflight.mjs` 会在 `dup_check` 前自检并给出提示。

## 提交信息

Conventional Commits，由 `gate/commit_msg.mjs` 校验：

```
type(scope): description
```

- type：`feat` `fix` `refactor` `docs` `test` `chore` `perf` `ci` `build` `style` `revert`
- 主题 ≤ 72 字符，结尾不加句号
- body 可选，用 `- ` 列条目；**写「为什么」**，不写「改了什么」

一次提交只表达一件事。

## 改代码时

- **先读再改。** 文件可能被别的会话改过，读到的版本才是真的。
- **注释写「为什么」，不写「是什么」。** 踩过的坑要写清：原来怎么写 → 什么现象
  → 现在为什么这样。
- **声称要有证据。** 「修好了」要能附命令输出；没跑过就不要写「实测」。
- 修完自己做一次反证：把修复前的现象复现一遍，确认新代码真的挡住了它。
- 提示词模板文字（`src/prompts/*.js`）是被指纹校验的资产，重构可以，改字要单独说明。

## 发布

```bash
npm run release      # 构建 + 复制到 .release/，桌面 profile 用的快照
```

发布是「先暂存再换名」：整包复制到 `.release/.staging`，校验通过后才切换，
失败或中断不会留下残缺快照；上一版留在 `.release/.previous` 可回滚。

`.release/` 不入库。发布脚本按 `package.json` 的 `files` 取文件，并要求该包
没有运行时依赖（`dependencies` / `peerDependencies` / `optionalDependencies`
都查）——运行时依赖必须打进 bundle。

## 文档

七类型词表（PRD / DESIGN / TECH / IMPL / CR / SPEC / BACKLOG），目录即大类，
快照类文件名前置日期，活文档不带日期。详见
[docs/spec/SPEC_文档规范.md](docs/spec/SPEC_文档规范.md)。
