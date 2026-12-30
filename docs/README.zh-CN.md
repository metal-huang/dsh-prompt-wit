# dsh-prompt-wit / 妙思

[![npm](https://img.shields.io/npm/v/dsh-prompt-wit)](https://www.npmjs.com/package/dsh-prompt-wit)
[![license](https://img.shields.io/npm/l/dsh-prompt-wit)](../LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-web%20%7C%20desktop-blue)](https://github.com/deepseek-ai/deepseek-harness)

[English](../README.md) · 中文说明

![妙思 Prompt Wit：结合上下文补全草稿并展示可编辑预览条](../packages/dsh-prompt-wit/assets/prompt-wit-preview.png)

DeepSeek Harness 输入框里的上下文提示词补全按钮：把随手写的短草稿**补成本会话的下一句指令**。接收方 AI 已有整段上下文，因此只补缺口、不复述背景与既定结论；默认关闭预览条时结果直接回填到草稿原位，一键可回退。属于 [DeepSeek Harness 开源生态](https://metal-huang.github.io/dsh/)，并经由 [dsh-plugin-toolchain](https://metal-huang.github.io/dsh/toolchain/) 验证。

核心作用在消歧：把「它 / 这个 / 上面那个」指代清楚，补出隐含的约束与输出形态，并通过内置正则启发式保真检查保护 URL、≤60 字符短引号/反引号片段、斜杠路径片段、版本号、数字及 `camelCase` / `snake_case` 标识符。

## 效果示例

- **当前会话上下文**：刚讨论完 `src/auth.ts` 里的 token 过期重试逻辑，结论是改为指数退避。
- **随手草稿**：`按刚才说的改一下，别忘了补单测`
- **补全结果**：`在 src/auth.ts 中将 token 过期重试逻辑改为指数退避，并补充对应的单元测试。`

## 它能做什么

- **左键补全，右键切档**：默认走**两步模式**——先结合完整会话提炼你的真实意图，再在独立调用里补全草稿，避免被长对话带偏；右键菜单可切至**一步模式**（沿用当前上下文一次完成，响应更快）。
- **四档风格**：平衡 / 精简 / 详细 / 代码，在右键菜单选择并跨刷新记住。
- **一键回退与可选预览条**：可编辑预览条**默认关闭**——关闭且停留在当前会话、草稿未被手动改动时，补全结果直接写回草稿框并切换为回退箭头（手动编辑草稿后备份失效）；在按钮右键菜单或 **设置 → 通用** 开启预览条后，结果先在预览条中展示，支持编辑后再采用。
- **正则启发式事实保真检查**：抽取草稿中的 URL、≤60 字符双引号/弯引号/反引号片段、斜杠路径片段、版本号、独立数字以及 `camelCase` / `snake_case` 标识符做保留校验；校验未通过时自动纠正重试一次，仍不合格则保留原草稿不动（可通过 `fidelityGuard: false` 关闭）。
- **默认不污染主会话**：默认通过受鉴权的只读旁路调用生成，不新增消息、不新增 turn、不触发上下文压实（理解步与一步模式复用会话消息前缀，默认两步的补全步使用干净独立上下文）。
- **随时取消**：生成中再次点击按钮弹出确认框，点「取消」确认后中止并保留原草稿；点「继续」接着生成。

## 常见问题

- **妙思和静态 `/prompt` 模板或片段库有什么区别？**
  片段库展开的是固定模板。妙思会结合当前会话上下文消歧简短追问（明确「它 / 这个 / 上面那个」、补全隐含约束并校验抽取到的关键事实片段），而不重复 AI 已经掌握的背景。
- **补全草稿会污染主会话或触发上下文压实吗？**
  不会。默认通过受鉴权的只读旁路调用生成，不向主会话追加轮次或修改历史；其中两步模式的理解步与一步模式复用会话 cache-warm 消息前缀，默认两步的补全步使用干净独立上下文。
- **如果模型改坏了 URL、版本号、路径片段或标识符会怎样？**
  内置正则启发式保真检查会核对抽取到的 URL、≤60 字符引号/反引号片段、斜杠路径片段、版本号、数字及 `camelCase` / `snake_case` 标识符；失配时自动纠正重试一次，仍失败则原草稿保持不动（可通过 `fidelityGuard` 关闭）。
- **可以撤销补全或中途取消吗？**
  可以。生成中再点一次按钮弹出确认框，点「取消」确认后中止并保留原草稿（点「继续」接着生成）；补全回填后点击回退箭头可一键恢复原草稿。

## 环境要求

- DeepSeek Harness **`>= 0.2.2-rc.5`**（已在 `0.2.2-rc.x`、`0.2.3-alpha.x` 及 `0.3.0-rc.x` / `0.4.0-rc.x` 预发布版本实测；桌面版与 `dsh web` 共用同一份构建）。

## 安装

- **DeepSeek Harness Desktop（桌面版）**：请在桌面应用内置的插件管理界面中搜索并安装/启用 `dsh-prompt-wit`（外部终端 `dsh plugin` CLI 会拒绝修改由 Electron 独占管理的 `desktop` profile）。
- **`dsh web`（`web` profile）**：

```bash
dsh plugin --profile web add dsh-prompt-wit
```

装完重启 `dsh web`（或在网页里刷新）。按钮出现在输入框右侧、发送键之前。

<details>
<summary>从本地检出安装（<code>web</code> profile）</summary>

```bash
git clone https://github.com/metal-huang/dsh-prompt-wit.git
cd dsh-prompt-wit
npm install          # 仓库工具链 + workspace，并装好 husky 钩子
npm run build        # 生成 packages/dsh-prompt-wit/client.js
dsh plugin --profile web add "$PWD/packages/dsh-prompt-wit"
```

</details>

## 配置项

所有配置位于 `cordis.patch.yml`（`id: prompt-wit` 的 `config` 下）：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `maxInputChars` | `20000` | 草稿最大字符数上限（按字符计数，非 token） |
| `timeoutMs` | `120000` | 单次请求超时毫秒数（涵盖两步调用与可选保真重试） |
| `fidelityGuard` | `true` | 开关正则启发式事实保真检查（设为 `false` 可关闭） |
| `rateLimitPerMinute` | `20` | 每分钟请求频率上限 |
| `useSubagent` | `false` | 实验性开关：启用后改为 fork/spawn 带完整工具循环的子代理，**不再只读**，非刻意测试请保持关闭 |
| `retireChildSession` | `true` | 实验性 `useSubagent` 结束后归档子会话（绝不删除文件） |

运行期限制：HTTP 请求体上限 **256 KiB**；同一会话同时仅允许 **1 个在途**补全请求（并发请求返回 HTTP `429` 与 `code: "busy"`）。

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
