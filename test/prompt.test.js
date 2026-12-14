import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  apply,
  buildInstruction,
  buildResultExtras,
  cleanResult,
  fidelityCheck,
  inject,
  looksClearEnough,
  splitSections,
  stripToolCalls,
} from '../packages/dsh-prompt-wit/index.js'

test('one-step injects <situation> before <task>', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'one-step' })
  assert.ok(text.includes('<situation>'))
  assert.ok(text.indexOf('<situation>') < text.indexOf('<task>'))
})

test('one-step <situation> says not to restate existing context', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'one-step' })
  assert.ok(text.includes('不要复述已有上下文'))
})

test('step2 does not inject <situation>', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'step2' })
  assert.ok(!text.includes('<situation>'))
})

test('step2 asks only for gaps and no padding', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'step2' })
  assert.ok(text.includes('不要复述'))
  assert.ok(text.includes('不要为凑齐四项而注水'))
})

test('style carries its own LENGTH policy (clear-as-is lives in the style)', () => {
  assert.ok(buildInstruction('x', 'concise', { mode: 'step2' }).includes('LENGTH: Minimal'))
  assert.ok(buildInstruction('x', 'concise', { mode: 'step2' }).toLowerCase().includes('as-is'))
  assert.ok(buildInstruction('x', 'detailed', { mode: 'step2' }).includes('LENGTH: Structured'))
})

test('looksClearEnough recognises clear vs vague drafts', () => {
  assert.equal(looksClearEnough('把登录页的主按钮背景色改成 #1677ff'), true)
  assert.equal(looksClearEnough('改一下'), false)
  assert.equal(looksClearEnough('随便'), false)
})

test('fidelityCheck passes when tokens are preserved', () => {
  const check = fidelityCheck('版本 v1.2.3', '版本 v1.2.3')
  assert.equal(check.ok, true)
})

test('instruction tells the model not to call tools', () => {
  assert.ok(buildInstruction('x', 'balanced', { mode: 'one-step' }).includes('不要调用任何工具'))
  assert.ok(buildInstruction('x', 'balanced', { mode: 'step2' }).includes('不要调用任何工具'))
})

test('stripToolCalls removes tool-call artifacts', () => {
  assert.equal(stripToolCalls('正常提示词'), '正常提示词')
  assert.ok(!stripToolCalls('好<tool_call>{"name":"x"}</tool_call>的').includes('tool_call'))
  const dsml = 'A<｜｜DSML｜｜ calls>\n内部命令\n</｜｜DSML｜｜ calls>B'
  assert.ok(!stripToolCalls(dsml).includes('DSML'))
})

test('splitSections splits ATX headings and keeps preamble', () => {
  const sections = splitSections('引言\n## 任务\n做A\n### 约束\n别B')
  assert.deepEqual(
    sections.map((s) => s.name),
    ['', '任务', '约束'],
  )
  assert.equal(sections[1].content, '做A')
  assert.equal(sections[2].content, '别B')
})

test('splitSections returns [] for flat text', () => {
  assert.deepEqual(splitSections('就是一句话，没有标题'), [])
})

test('splitSections ignores # inside code fences', () => {
  const sections = splitSections('## 任务\n```bash\n# not a heading\n```\n正文')
  assert.deepEqual(
    sections.map((s) => s.name),
    ['任务'],
  )
  assert.ok(sections[0].content.includes('# not a heading'))
})

test('buildResultExtras enriches ok results only and stays additive', () => {
  assert.deepEqual(buildResultExtras({ ok: false, code: 'x', error: 'e' }), {})
  const extra = buildResultExtras({ ok: true, text: '## A\nx', fidelity: 'skipped' })
  assert.equal(extra.sections[0].name, 'A')
  assert.equal(extra.fidelityDetail.status, 'skipped')
  assert.equal(extra.fidelityDetail.skipped, true)
  assert.deepEqual(extra.warnings, [])
  const corrected = buildResultExtras({ ok: true, text: 'x', fidelity: 'corrected' })
  assert.deepEqual(corrected.warnings, [{ code: 'fidelity_corrected' }])
})

test('splitSections handles indented and closing-# ATX headings', () => {
  assert.deepEqual(
    splitSections('  ## Indented\nx').map((s) => s.name),
    ['Indented'],
  )
  assert.deepEqual(
    splitSections('## Title ##\nx').map((s) => s.name),
    ['Title'],
  )
})

test('splitSections keeps ``` fence open across ~~~ and fake closes', () => {
  const text = [
    '## A',
    '```md',
    '~~~',
    '# code',
    '```not-close',
    'still-code',
    '```',
    '## B',
    'x',
  ].join('\n')
  const sections = splitSections(text)
  assert.deepEqual(
    sections.map((s) => s.name),
    ['A', 'B'],
  )
  assert.ok(sections[0].content.includes('# code'))
  assert.ok(sections[0].content.includes('still-code'))
})

test('splitSections preserves leading indentation inside a section', () => {
  const sections = splitSections('## A\n    const x = 1\n## B\n  cont')
  assert.equal(sections[0].content, '    const x = 1')
  assert.equal(sections[1].content, '  cont')
})

test('buildResultExtras normalizes unknown fidelity to null', () => {
  const extra = buildResultExtras({ ok: true, text: 'x', fidelity: 'unexpected' })
  assert.equal(extra.fidelityDetail.status, null)
  assert.equal(extra.fidelityDetail.skipped, false)
})

test('splitSections recognizes CRLF headings and keeps CRLF content', () => {
  const sections = splitSections('intro\r\n## H\r\nline1\r\nline2\r\n')
  assert.deepEqual(
    sections.map((s) => s.name),
    ['', 'H'],
  )
  assert.equal(sections[1].content, 'line1\r\nline2')
})

function mountFetchRoute(config = {}) {
  let registered
  const ctx = {
    connection: {
      fetch: {
        register(route) {
          registered = route
          return () => {}
        },
      },
    },
    llm: {},
    effect(fn) {
      fn()
    },
  }
  apply(ctx, config)
  return registered
}

function makeJsonRequest(body) {
  return new Request('http://127.0.0.1/api/dsh-prompt-wit/polish', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('cleanResult strips a single outer fence but preserves multiple code blocks', () => {
  assert.equal(cleanResult('```md\n重构登录页\n```'), '重构登录页')
  const multi = [
    '```ts',
    'const a = 1',
    '```',
    '',
    '把上面的 `a` 改成下面的实现：',
    '',
    '```ts',
    'const a = 2',
    '```',
  ].join('\n')
  assert.equal(cleanResult(multi), multi)
})

test('inject requires connection and llm (no direct webServer coupling)', () => {
  assert.deepEqual([...inject].sort(), ['connection', 'llm'])
})

test('apply registers /api/dsh-prompt-wit/polish on connection.fetch and validates requests', async () => {
  const route = mountFetchRoute({ rateLimitPerMinute: 3 })
  assert.equal(route.path, '/api/dsh-prompt-wit/polish')
  assert.deepEqual(route.methods, ['POST'])
  assert.equal(route.requestBody, 'streaming')

  const badJson = await route.fetch(makeJsonRequest('{not-json'))
  assert.equal(badJson.status, 400)
  assert.equal((await badJson.json()).code, 'invalid_request')

  let pulls = 0
  let cancelled = false
  const oversizedStream = new ReadableStream({
    pull(controller) {
      pulls += 1
      controller.enqueue(new Uint8Array(64 * 1024).fill(97))
    },
    cancel() {
      cancelled = true
    },
  })
  const tooBig = await route.fetch(
    new Request('http://127.0.0.1/api/dsh-prompt-wit/polish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: oversizedStream,
      duplex: 'half',
    }),
  )
  assert.equal(tooBig.status, 400)
  assert.equal((await tooBig.json()).code, 'invalid_request')
  assert.equal(cancelled, true)
  assert.ok(pulls <= 6, `should abort streaming early past 256 KiB (got ${pulls} pulls)`)

  const emptyDraft = await route.fetch(makeJsonRequest({ text: '' }))
  assert.equal(emptyDraft.status, 200)
  assert.equal((await emptyDraft.json()).code, 'empty_input')

  const rateLimited = await route.fetch(makeJsonRequest({ text: 'x' }))
  assert.equal(rateLimited.status, 429)
  assert.equal((await rateLimited.json()).code, 'rate_limited')
})

test('apply clamps out-of-range timeoutMs and never leaks inflight lock', async () => {
  for (const timeoutMs of [-1, 0, 9_999_999_999]) {
    const route = mountFetchRoute({ timeoutMs, rateLimitPerMinute: 10 })
    const first = await route.fetch(makeJsonRequest({ sessionId: 's-1', text: '' }))
    assert.equal(first.status, 200)
    assert.equal((await first.json()).code, 'empty_input')
    const second = await route.fetch(makeJsonRequest({ sessionId: 's-1', text: '' }))
    assert.equal(second.status, 200)
    assert.equal((await second.json()).code, 'empty_input')
  }
})
