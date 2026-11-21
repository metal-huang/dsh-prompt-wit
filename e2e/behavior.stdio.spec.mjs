// stdio 行为腿 spec：发一轮 prompt，断言出现 turn/end 且模型被自带 mock 调用。
export default async function ({ h, expect }) {
  const r = await h.prompt('你好')
  expect(r.turnEnd, '应出现 turn/end')
  expect(r.mockRequests > 0, '模型应被自带 mock 调用（mockRequests>0）')
}
