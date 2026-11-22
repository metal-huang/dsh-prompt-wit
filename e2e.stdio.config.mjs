// stdio 行为通道：用 shipped sdk profile 的 JSON-RPC 驱动一轮；模型走自带 mock。
export default {
  lane: 'stdio',
  plugin: 'packages/dsh-prompt-wit',
  spec: 'e2e/behavior.stdio.spec.mjs',
  out: '.tmp/e2e-stdio',
  mock: { successText: '你好，这是 mock 回复。' },
}
