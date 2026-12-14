# 开源仓库说明（目录与构建约定）

## 本仓库是什么

一个面向 DSH（DeepSeek Harness）的**提示词补全**插件「妙思 Prompt Wit」：
在输入框右侧放一个按钮，把随手写的草稿结合当前会话上下文，补全成一段完整、
明确、能让另一个 AI 直接照做而不跑偏的提示词，回填输入框、可一键回退。

有两条主路线：默认是「两步」（先理解、再用独立调用补全），可在按钮右键菜单切到
「一步」（沿用当前对话、全上下文、一次调用）；全权限 fork 子代理默认关闭（安全红线）。

仓库协作规则见 [AGENTS.md](AGENTS.md)，安装与功能说明见 [README.md](README.md) / [README.zh-CN.md](README.zh-CN.md)。

## 代码在哪、怎么构建

```text
packages/dsh-prompt-wit/
├── index.js          # Host 半侧，手写
├── src/client.js     # 客户端源码，改这个
├── src/prompts/      # 提示词模板真源（system / instruction / understanding）
├── client.js         # 客户端产物，GENERATED FILE，不入库，`npm run build` 生成
├── build.mjs         # 构建脚本（加 GENERATED 头，无打包）
└── cordis.patch.yml  # 插件行与 Config
```

客户端不需要打包：浏览器侧只 `require('react')`，由 loader 提供。改完源码在仓库根跑：

```bash
npm install     # 首次；同时安装 workspace 与仓库工具链，并装好 husky 钩子
npm run build   # 重建 packages/dsh-prompt-wit/client.js
```

产物不入库（`.gitignore` 挡住）：clone 下来没有 `client.js` 是正常的，构建一次即可。

## 开发版与桌面版隔离

桌面 profile 链接的是 `.release/dsh-prompt-wit`，**不是**开发目录。
在 `packages/` 里怎么重构、怎么重建都不会影响桌面版，只有显式发布才更新：

```bash
npm run release   # 构建 + 复制到 .release/，桌面版刷新窗口即生效
```

- 日常验证走 web profile，它链接 `packages/dsh-prompt-wit`；包的 `exports`
  指向构建产物 `client.js`，所以**改完 `src/client.js` 必须 `npm run build`** 才看得到变化
- 发布是「先暂存再换名」：复制到 `.release/.staging`，整包校验通过后才切换，
  失败或中断都不会留下残缺快照，上一版留在 `.release/.previous` 可回滚
- `.release/` 不入库；发布脚本按 `package.json` 的 `files` 取文件，并要求该包
  无运行时依赖（`dependencies` / `peerDependencies` / `optionalDependencies` 都查）
