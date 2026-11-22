// stdio 行为通道 spec：发一轮 prompt，断言「事件流有 turn/end」+「磁盘会话日志（zstd 解压）有 turn/end / assistant」。
export default async function ({ h, expect }) {
  const r = await h.prompt('你好')
  expect(r.turnEnd, '事件流应出现 turn/end')
  expect(r.mockRequests > 0, '模型应被自带 mock 调用（mockRequests>0）')
  const log = await h.readLog(r.sessionId)
  expect(log.hasTurnEnd, `磁盘会话日志应含 turn/end（files=${log.files?.join(',')}）`)
  expect(log.hasAssistant, '磁盘会话日志应含 assistant/message')
}
