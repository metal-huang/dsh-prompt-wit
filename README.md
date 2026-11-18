# 妙思 Prompt Wit

给 DeepSeek Harness（DSH）输入框用的**上下文感知提示词润色**插件。

一句话：点一下输入框右侧的「妙思」，它把当前草稿润色成更清晰的提示词并回填，可一键回退——而它复用的是**当前会话的完整上下文**，走**旁路单轮调用**（命中前缀缓存、不进会话日志），所以既精准又不脏主会话。

## 接手从这里看

- **现状与下一步**：[docs/HANDOFF.md](docs/HANDOFF.md)（新会话先读这份）
- 需求说明：[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- 技术方案：[docs/DESIGN.md](docs/DESIGN.md)
- 参考资料（竞品源码 / DSH 源码位置）：[.reference/SOURCES.md](.reference/SOURCES.md)

## 状态

**MVP 已实现（Host 旁路调用 + Client 输入框按钮），纯函数自测通过；尚未安装进 profile、尚未在 0.2.2-rc.3 上实测缓存命中与会话日志不变。**

> 社区/个人项目，与 DeepSeek 官方无关。
