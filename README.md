# 妙思 Prompt Wit

给 DeepSeek Harness（DSH）输入框用的**上下文感知提示词润色**插件。

一句话：点一下输入框右侧的「妙思」，它把当前草稿润色成更清晰的提示词并回填，可一键回退——而它复用的是**当前会话的完整上下文**，走**旁路单轮调用**（命中前缀缓存、不进会话日志），所以既精准又不脏主会话。

## 接手从这里看

- **现状与下一步**：[docs/HANDOFF.md](docs/HANDOFF.md)（新会话先读这份）
- 需求说明：[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- 技术方案：[docs/DESIGN.md](docs/DESIGN.md)
- 参考资料（竞品源码 / DSH 源码位置）：[.reference/SOURCES.md](.reference/SOURCES.md)

## 状态

**MVP 已定稿并装进 desktop profile 真机跑通：采用「fork 子代理」路线**（子会话带父上下文 + 完整工具循环，只回子输出；自动删子会话文件）。主对话不新增消息/turn，只留 1 条 `subagent/catalog` 记账。详见 [docs/LIVE-TEST-FINDINGS.md](docs/LIVE-TEST-FINDINGS.md)。

> 社区/个人项目，与 DeepSeek 官方无关。
