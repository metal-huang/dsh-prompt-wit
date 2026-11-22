// dsh-prompt-wit 的 E2E 配置（只加这份 config + 一个 spec；引擎在 dsh-plugin-e2e）。
// 本机跑：把 DSH_E2E_HOME 指向一个预热好的隔离 home（profile 已生成、启动快）；
// 不给则每次新建临时 home（首次较慢）。规范见 dsh-plugin-e2e 文档。
export default {
  plugin: 'packages/dsh-prompt-wit',
  spec: 'e2e/preview-dock.spec.mjs',
  out: '.tmp/e2e',
  channel: 'msedge',
}
