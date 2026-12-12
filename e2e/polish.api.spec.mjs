/* global fetch */
// headless HTTP 行为通道 spec：先验证未鉴权请求被拒绝（401），再换取会话 Cookie POST /dsh-prompt-wit/polish 断言返回。
export default async function ({ instance, h, expect }) {
  const unauth = await h.post('/dsh-prompt-wit/polish', { text: '把登录页按钮改成蓝色' })
  expect(unauth.status === 401, `未鉴权请求应返回 HTTP 401，实际 ${unauth.status}`)
  expect(
    unauth.json?.ok === false && unauth.json?.code === 'unauthorized',
    '应返回 unauthorized 错误码',
  )

  // 通过 instance.url（带 token）换取宿主 browser-auth 会话 Cookie。
  const authRes = await fetch(instance.url, { redirect: 'manual' })
  const rawCookies =
    typeof authRes.headers.getSetCookie === 'function'
      ? authRes.headers.getSetCookie()
      : [authRes.headers.get('set-cookie')].filter(Boolean)
  const cookie = rawCookies.map((c) => c.split(';')[0]).join('; ')
  expect(cookie.length > 0, '从 instance.url 应能换取到会话 Cookie')

  const r = await h.post(
    '/dsh-prompt-wit/polish',
    { text: '把登录页按钮改成蓝色' },
    { headers: { 'content-type': 'application/json', cookie } },
  )
  expect(r.status === 200, `鉴权后应返回 HTTP 200，实际 ${r.status}`)
  expect(r.json && typeof r.json === 'object', '应返回 JSON')
  expect(r.json.ok === true, `ok=true，实际 ${JSON.stringify(r.json).slice(0, 200)}`)
  expect(typeof r.json.text === 'string' && r.json.text.length > 0, '应返回非空 text')
}
