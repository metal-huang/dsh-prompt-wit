# 为 dsh-prompt-wit 做贡献

感谢你愿意花时间贡献。这是一个小型、由维护者主导的项目：欢迎修 bug 和改文档，
产品决定权在维护者。

[English](CONTRIBUTING.md)

## 先看这里

- **修 bug** —— 可以直接提 PR。请附复现步骤；改到行为时请补测试。有对应 issue
  就链接上。
- **新功能、行为变更、改默认值、新增依赖** —— 请先开 issue，等维护者确认方向后
  再动手。确认之前不要写实现 PR。
- **文档、测试、杂务、行为不变的重构** —— 可以直接提 PR。
- **一个 PR 只做一件事。** 无关改动会拖慢评审，也会被回退。

未经批准就改变产品行为的 PR 可能被直接关闭。

## 开发环境

需要 Node.js（当前 LTS）和 npm。仓库根是 npm workspace，一次安装就覆盖仓库工具链
和插件包。

```bash
npm install          # 仓库工具链 + workspace，并装好 husky 钩子
npm run build        # 生成 packages/dsh-prompt-wit/client.js
npm run check        # lint + 重复代码 + 格式 + 测试
```

几个要点：

- `packages/dsh-prompt-wit/src/client.js` 是客户端源码；构建产物是包根目录的
  `packages/dsh-prompt-wit/client.js`，由 `npm run build` 生成、不入库，不要手改。
- 提示词模板在 `packages/dsh-prompt-wit/src/prompts/`，会被指纹校验；重构可以动
  代码结构，但未经说明不得改模板文字。
- `npm run check` 是评审会跑的门禁。报错请修；不要为了让警告消失去调高 `gate/`
  里的基线。
- Web 开发用 web profile，直接链接包目录；桌面版链接 `.release/`，只有跑
  `npm run release` 才会更新。
- 仓库内部结构、门禁基线与发布步骤见 [AGENTS.md](AGENTS.md)。

## 验证要求

PR 是在声称「这个改动有效」。请用证据支撑这个声称：

- **构建并运行它。** 本地必须通过 `npm install`、`npm run build`、`npm run check`；
  然后把插件加载进真实的 DSH web profile，实际操作你改动的行为。纯文档 PR 只需
  `npm run check`。
- **展示行为，而不只是 diff。** UI 改动附前后截图或录屏；修 bug 先复现 bug，再证明
  你的改动挡住了它。
- **欢迎 AI 辅助贡献，但验证责任在你。** 如果代码是工具写的，你仍然必须构建它、
  运行它、核对它。

## Pull Request

- 基于 `main`。
- 标题用 Conventional Commits：`type(scope): summary`
  （`feat`、`fix`、`refactor`、`docs`、`test`、`chore`、`perf`、`ci`、`build`、
  `style`、`revert`），主题不超过 72 字符。
- 按 PR 模板填写。有 issue 就用 `Fixes #123` 链接。
- 不要提交产物（`packages/*/client.js`、`.release/`），也不要夹带无关的格式改动。

## 提交规范

一次提交只表达一件事。body 写「为什么」，不写「改了什么」。只 add 自己的文件
（`git add <路径>`），不要用 `git add -A` 或 `git add .`。

## 评审

- 维护者时间有限，没有固定的评审时限。
- 产品决定（默认值、风格、交互模型）由维护者做，不取决于 PR 的大小。

## 安全

不要把 token、私人路径或客户数据贴进 issue 或 PR。日志请先脱敏。报告安全漏洞
请勿开公开 issue，请使用仓库的私密安全公告。
