# 开源仓库说明（接线顺序 / 目录约定）

本文件是**指针页**，只说「第一步看哪、第二步看哪」，不复制文档正文。
权威内容在各文档内，本页不重复。

## 本仓库是什么

一个面向 DSH（DeepSeek Harness）的**提示词补全**插件「妙思 Prompt Wit」：
在输入框右侧放一个按钮，把随手写的草稿结合当前会话上下文，补全成一段完整、
明确、能让另一个 AI 直接照做而不跑偏的提示词，回填输入框、可一键回退。

有两条主路线：默认是「两步」（先理解、再用独立调用补全），可在按钮右键菜单切到
「一步」（沿用当前对话、全上下文、一次调用）；全权限 fork 子代理默认关闭（安全红线）。

## 阅读顺序

| 顺序 | 文档 | 说明 |
|---|---|---|
| 1 | [PRD 三模式提示词补全](docs/prd/20261119_PRD_三模式提示词补全.md) | 需求、三种模式边界、决策与验收 |
| 2 | [DESIGN 技术方案](docs/design/20261119_DESIGN_技术方案.md) | 调用方式/上下文/调用次数设计、风险、配置 |
| 3 | [TECH 提示词模板](docs/tech/TECH_提示词模板.md) | 逐字模板与调用方式规则（真源在 `src/prompts/`） |
| 4 | [TECH 竞品对照](docs/tech/TECH_竞品对照.md) | 与 6 个同类插件的交互/管线对照 |
| 5 | [IMPL 对抗审查修复](docs/impl/20261119_IMPL_对抗审查修复.md) | 审查发现与修复记录 |
| 6 | [TEST 真机实测记录](docs/test/20261119_TEST_真机实测记录.md) | 真机证据与阻断性问题 |

## 文档类型词表（本仓库采用）

七类：PRD / DESIGN / TECH / IMPL / CR / SPEC / BACKLOG。

- 快照类（PRD / DESIGN / IMPL / CR）：文件名前置创建日期，`docs/<类型目录>/`
- 活文档（TECH / SPEC）：文件名不带日期，留各自目录的根
- 目录即大类：文档进与自身类型同名的目录

本仓库在
[SPEC_文档规范](docs/spec/SPEC_文档规范.md) 留指针与本项目选择。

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

## 目录结构

```text
docs/
├── prd/       # 需求（快照）
├── design/    # 技术设计（快照）
├── tech/      # 技术现状活文档
├── impl/      # 实现落地记录（快照）
├── spec/      # 规范类活文档
├── test/      # 测试用例与验证状态
├── backlog/   # 点子备忘（含待验证、待补测试、待办、待评估）
└── archive/   # 归档（唯一去向，历史在 git log）
```
