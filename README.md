# 妙思 Prompt Wit

给 DeepSeek Harness（DSH）输入框用的**提示词补全**插件。

一句话：点一下输入框右侧的「妙思」，它结合当前会话上下文，先理解你随手写的**简略草稿**真实想要什么，再把它**补全**成一段完整、明确、不会让模型跑偏的提示词并回填，可一键回退——不写主会话日志、不新增 turn。

## 接手从这里看

- **现状与下一步**：[docs/HANDOFF.md](docs/HANDOFF.md)（新会话先读这份）
- 需求（三模式 + 安全红线）：[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- 提示词模板：[docs/PROMPTS.md](docs/PROMPTS.md)
- 对抗审查与修复：[docs/REVIEW-FIXES.md](docs/REVIEW-FIXES.md)
- 技术方案：[docs/DESIGN.md](docs/DESIGN.md)
- 参考资料：[.reference/SOURCES.md](.reference/SOURCES.md)

## 状态

**⚠️ 目前禁用、待真机实测。** 默认走「两步：理解→补全」（主上下文只做理解、不带工具 → 干净座位据理解补全）；全权限 fork 子代理默认关闭（红线）。此前 fork 方案真机实测曾跑偏，详见 [docs/LIVE-TEST-FINDINGS.md](docs/LIVE-TEST-FINDINGS.md)；审查修复见 [docs/REVIEW-FIXES.md](docs/REVIEW-FIXES.md)。

> 社区/个人项目，与 DeepSeek 官方无关。
