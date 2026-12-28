# dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/dsh-prompt-wit)](https://www.npmjs.com/package/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/dsh-prompt-wit)](../LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

[English](../README.md) · 中文说明

![妙思 Prompt Wit：结合上下文补全草稿并展示可编辑预览条](../packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

DeepSeek Harness 输入框里的上下文提示词补全按钮：把随手写的短草稿**补成本会话的下一句指令**。接收方 AI 已有整段上下文，因此只补缺口、不复述背景与既定结论；结果回填到草稿原位，一键可回退。

核心作用在消歧：把「它 / 这个 / 上面那个」指代清楚，补出隐含的约束与输出形态，同时把数字、版本、路径、URL、引号内文字和代码标识符逐字保留。

## 效果示例

- **当前会话上下文**：刚讨论完 `src/auth.ts` 里的 token 过期重试逻辑，结论是改为指数退避。
- **随手草稿**：`按刚才说的改一下，别忘了补单测`
- **补全结果**：`在 src/auth.ts 中将 token 过期重试逻辑改为指数退避，并补充对应的单元测试。`

## 它能做什么

- **左键补全，右键切档**：默认走**两步模式**——先结合完整会话提炼你的真实意图，再在独立调用里补全草稿，避免被长对话带偏；右键菜单可切至**一步模式**（沿用当前上下文一次完成，响应更快）。
- **四档风格**：平衡 / 精简 / 详细 / 代码，在右键菜单选择并跨刷新记住。
- **一键回退**：补全结果直接写回草稿框，按钮切为回退箭头；后续手动编辑草稿后备份自动失效。
- **事实保真**：数字、版本号、路径、URL、引号内文字和代码标识符必须逐字保留；校验未通过时自动纠正重试一次，仍不合格则保留原草稿不动。
- **不污染主会话**：通过旁路调用生成，不新增消息、不新增 turn、不触发上下文压实。
- **随时取消**：生成过程中再次点击按钮即可取消并恢复原文。

## 环境要求

- DeepSeek Harness（桌面版或 Web 版均可，同一份构建通用）。

## 安装

```bash
# Web profile
dsh plugin --profile web add dsh-prompt-wit

# 桌面版 profile
dsh plugin --profile desktop add dsh-prompt-wit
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

`packages/dsh-prompt-wit/src/client.js` 是手写的客户端源码；提示词模板在 `packages/dsh-prompt-wit/src/prompts/`。构建产物 `packages/dsh-prompt-wit/client.js` 由 `npm run build` 生成、不入库，**不要手改**。仓库规则与开发约定见 [AGENTS.md](../AGENTS.md)。

## 贡献

欢迎修 bug 和改文档。新功能、行为变更、改默认值、新增依赖请先开 issue——完整规则见 [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md)。

## 许可证

[MIT](../LICENSE)
