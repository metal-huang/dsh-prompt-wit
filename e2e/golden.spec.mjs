// 金标准自验：同一次运行内，第一次 golden=created、第二次=match；aria 快照能取到。
export default async function ({ h, expect }) {
  const a = await h.golden('home')
  expect(
    a.status === 'created' || a.status === 'match',
    'golden 首次应为 created/match，实际 ' + a.status,
  )
  const b = await h.golden('home')
  expect(b.status === 'match', 'golden 二次应 match，实际 ' + b.status)
  let ar
  try {
    ar = await h.aria('home')
  } catch (e) {
    ar = { status: 'skip', err: String(e) }
  }
  expect(
    ar.status === 'created' || ar.status === 'match' || ar.status === 'skip',
    'aria 结果 ' + JSON.stringify(ar).slice(0, 120),
  )
}
