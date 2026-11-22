// headless HTTP 行为通道 spec：直接 POST 插件 host 路由 /dsh-prompt-wit/polish，断言返回。
export default async function ({ h, expect }) {
  const r = await h.post('/dsh-prompt-wit/polish', { text: '把登录页按钮改成蓝色' })
  expect(r.status === 200, `HTTP 200，实际 ${r.status}`)
  expect(r.json && typeof r.json === 'object', '应返回 JSON')
  expect(r.json.ok === true, `ok=true，实际 ${JSON.stringify(r.json).slice(0, 200)}`)
  expect(typeof r.json.text === 'string' && r.json.text.length > 0, '应返回非空 text')
}
