# dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/@metal-huang/dsh-prompt-wit)](https://www.npmjs.com/package/@metal-huang/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/@metal-huang/dsh-prompt-wit)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

[English](README.md) · 中文说明

![妙思 Prompt Wit：结合上下文补全草稿并展示可编辑预览条](packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

**是「补全」，不是「改写」。** DeepSeek Harness 输入框里的一个按钮，把随手写的
草稿**补成本会话的下一句指令**——接收方 AI 已有整段上下文，所以只补缺口、不复述
背景/事实/决策，输出更短更准；结果回填到草稿原位，一键可回退。

核心价值在消歧：把「它 / 这个 / 上面那个」指代清楚，把草稿隐含的约束和输出形态
补出来，同时把每个具体事实（数字、版本、路径、URL、引号内文字、代码标识符）逐字
保留。

## 它能做什么

- **一个按钮，两条路线。** 左键补全。默认是**两步**：先读完整会话上下文、写下一份
  对你真实意图的「理解」，再用独立调用据理解补全（不被整段对话带偏）。右键可切到
  **一步**（沿用当前对话、全上下文、一次调用——更快，但同主题时更容易被带跑）。
- **四档风格。** 平衡 / 精简 / 详细 / 代码，在同一个右键菜单里选，跨刷新记住。
- **A/B 切换。** 右键菜单里有「补全方式」一组：两步（更准）或一步（更快），默认两步。
- **一键回退。** 结果回填为草稿，按钮变成回退箭头；之后再编辑草稿则备份失效。
- **事实保真。** 数字、版本号、路径、URL、引号内文字、代码标识符必须逐字保留；
  不合格自动纠正重试一次，仍不合格就保持草稿不变。
- **不脏主会话。** 不新增消息、不新增 turn、不触发压实——补全走旁路调用。
- **生成中可取消。** 再点一下取消，草稿恢复原文。

全权限 fork 子代理路线（模式 C）保留但**默认关闭**——它是真正带工具的 agent 循环，
必须做完只读降权之后才安全，目前未落地。

## 环境要求

- DeepSeek Harness（桌面版或 Web 版均可）。同一份构建两边都能用。

## 安装

```bash
# Web profile
dsh plugin --profile web add @metal-huang/dsh-prompt-wit

# 桌面版 profile
dsh plugin --profile desktop add @metal-huang/dsh-prompt-wit
```

装完重启应用（或在网页里刷新）。按钮出现在输入框右侧、发送键之前。

<details>
<summary>从本地检出安装</summary>

```bash
git clone https://github.com/metal-huang/dsh-prompt-wit.git
cd dsh-prompt-wit
npm install          # 仓库工具链 + workspace，并装好 husky 钩子
npm run build        # 生成 packages/dsh-prompt-wit/client.js
dsh plugin --profile web add "$PWD/packages/dsh-prompt-wit"
```

</details>

## 开发

```bash
npm install          # 仓库工具链 + workspace
npm run check        # lint + 重复代码 + 格式 + 测试
npm run build        # 重建客户端产物
npm run release      # 发布桌面 profile 用的快照
```

`packages/dsh-prompt-wit/src/client.js` 是手写的客户端源码；提示词模板在
`packages/dsh-prompt-wit/src/prompts/`。构建产物是
`packages/dsh-prompt-wit/client.js`，由 `npm run build` 生成、不入库，**不要手改**。

仓库规则见 [AGENTS.md](AGENTS.md)，产品与设计文档见 [docs/](docs)。

## 贡献

欢迎修 bug 和改文档。新功能、行为变更、改默认值、新增依赖请先开 issue——完整规则
见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。

## 许可证

[MIT](LICENSE)
