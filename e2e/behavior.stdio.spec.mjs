// stdio 行为通道 spec：发一轮 prompt，断言「事件流 turn/end」+「磁盘会话日志(zstd) turn/end/assistant」
// + 「助手内容确实包含自带 mock 的成功文案」（从流程断言提升到内容断言）。
export default async function ({ h, expect, successText }) {
  const r = await h.prompt('你好')
  expect(r.turnEnd, '事件流应出现 turn/end')
  expect(r.mockRequests > 0, '模型应被自带 mock 调用（mockRequests>0）')
  const log = await h.readLog(r.sessionId)
  expect(log.hasTurnEnd, `磁盘会话日志应含 turn/end（files=${log.files?.join(',')}）`)
  expect(log.hasAssistant, '磁盘会话日志应含 assistant/message')
  if (successText) {
    const blob = JSON.stringify(r.events)
    expect(
      blob.includes(successText) || log.text.includes(successText),
      `助手内容应包含 mock 文案：${successText}`,
    )
  }
}
