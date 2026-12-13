import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import {
  apply,
  buildInstruction,
  buildResultExtras,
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

function makeMockReq(method, url, body) {
  const chunks = body !== undefined ? [Buffer.from(JSON.stringify(body), 'utf8')] : []
  const req = Readable.from(chunks)
  req.method = method
  req.url = url
  return req
}

function makeMockRes() {
  const res = new EventEmitter()
  res.destroyed = false
  res.writableEnded = false
  res.status = null
  res.body = null
  res.writeHead = (status) => {
    res.status = status
  }
  res.end = (chunk) => {
    res.writableEnded = true
    res.body = JSON.parse(String(chunk))
  }
  return res
}

function mountRoute(connection) {
  let registered
  const ctx = {
    connection,
    webServer: {
      register(route) {
        registered = route
        return () => {}
      },
    },
    llm: {},
    effect(fn) {
      fn()
    },
  }
  apply(ctx, {})
  return registered
}

test('inject requires connection service alongside webServer and llm', () => {
  assert.ok(inject.includes('connection'))
  assert.ok(inject.includes('webServer'))
  assert.ok(inject.includes('llm'))
})

test('polish route enforces auth across DSH 0.2.2 (requestRejection) and 0.2.3+ (admitted peer)', async () => {
  const route = mountRoute({ requestRejection: () => 401 })
  assert.equal(route.auth, 'required')

  const r401 = makeMockRes()
  await route.handler(makeMockReq('POST', '/dsh-prompt-wit/polish'), r401)
  assert.equal(r401.status, 401)
  assert.equal(r401.body.ok, false)
  assert.equal(r401.body.code, 'unauthorized')

  const forbiddenRoute = mountRoute({ requestRejection: () => 403 })
  const r403 = makeMockRes()
  await forbiddenRoute.handler(makeMockReq('POST', '/dsh-prompt-wit/polish'), r403)
  assert.equal(r403.status, 403)
  assert.equal(r403.body.code, 'forbidden')

  // Neither admitted peer nor requestRejection -> fail-closed 403.
  const failClosedRoute = mountRoute({})
  const rClosed = makeMockRes()
  await failClosedRoute.handler(makeMockReq('POST', '/dsh-prompt-wit/polish'), rClosed)
  assert.equal(rClosed.status, 403)
  assert.equal(rClosed.body.code, 'forbidden')

  // DSH 0.2.2-rc.x: requestRejection returns undefined -> passes auth fence.
  const ok022 = mountRoute({ requestRejection: () => undefined })
  const rOk022 = makeMockRes()
  await ok022.handler(makeMockReq('POST', '/dsh-prompt-wit/polish', { text: '' }), rOk022)
  assert.equal(rOk022.status, 200)
  assert.equal(rOk022.body.code, 'empty_input')

  // DSH 0.2.3+: connection.requestRejection removed; WebServer passes admitted peer as 3rd arg.
  const ok023 = mountRoute({})
  const rOk023 = makeMockRes()
  await ok023.handler(makeMockReq('POST', '/dsh-prompt-wit/polish', { text: '' }), rOk023, {
    id: 'peer-1',
    signal: { aborted: false },
  })
  assert.equal(rOk023.status, 200)
  assert.equal(rOk023.body.code, 'empty_input')

  // DSH 0.2.3+: aborted peer is rejected with 401.
  const rAborted = makeMockRes()
  await ok023.handler(makeMockReq('POST', '/dsh-prompt-wit/polish', { text: '' }), rAborted, {
    id: 'peer-1',
    signal: { aborted: true },
  })
  assert.equal(rAborted.status, 401)
  assert.equal(rAborted.body.code, 'unauthorized')
})
