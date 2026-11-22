// headless HTTP 行为通道：不用浏览器，直接打插件 host 路由；模型指向自带 mock server。
export default {
  lane: 'http',
  plugin: 'packages/dsh-prompt-wit',
  spec: 'e2e/polish.api.spec.mjs',
  out: '.tmp/e2e-api',
  // 自带 mock 的成功文案：含草稿关键 token，便于插件保真校验通过。
  mock: { successText: '请把登录页按钮改成蓝色，只调整这一个按钮的背景色，不改尺寸、圆角与文案。' },
}
