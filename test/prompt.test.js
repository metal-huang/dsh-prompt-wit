import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import {
  apply,
  buildInstruction,
  buildPolishRequest,
  buildResultExtras,
  buildUnderstandingInstruction,
  cleanResult,
  correctionNote,
  detectDraftLocale,
  fidelityCheck,
  inject,
  looksClearEnough,
  splitSections,
  stripToolCalls,
  systemPromptFor,
} from '../packages/dsh-prompt-wit/index.js'
import {
  FALLBACK_SYSTEM_PROMPT,
  FALLBACK_SYSTEM_PROMPT_EN,
} from '../packages/dsh-prompt-wit/src/prompts/system.js'

const ZH_DRAFT = '把登录页按钮改成蓝色'
const EN_DRAFT = 'Change the login button to blue'
const HAS_CJK = /[\u3400-\u9fff\uf900-\ufaff]/u

test('one-step injects <situation> before <task>', () => {
  const text = buildInstruction(ZH_DRAFT, 'balanced', { mode: 'one-step' })
  assert.ok(text.includes('<situation>'))
  assert.ok(text.indexOf('<situation>') < text.indexOf('<task>'))
})

test('one-step <situation> says not to restate existing context', () => {
  const text = buildInstruction(ZH_DRAFT, 'balanced', { mode: 'one-step' })
  assert.ok(text.includes('不要复述已有上下文'))
})

test('step2 does not inject <situation>', () => {
  const text = buildInstruction(ZH_DRAFT, 'balanced', { mode: 'step2' })
  assert.ok(!text.includes('<situation>'))
})

test('step2 asks only for gaps and no padding', () => {
  const text = buildInstruction(ZH_DRAFT, 'balanced', { mode: 'step2' })
  assert.ok(text.includes('不要复述'))
  assert.ok(text.includes('不要为凑齐四项而注水'))
})

test('style carries its own LENGTH policy (clear-as-is lives in the style)', () => {
  assert.ok(buildInstruction(ZH_DRAFT, 'concise', { mode: 'step2' }).includes('LENGTH: Minimal'))
  assert.ok(
    buildInstruction(ZH_DRAFT, 'concise', { mode: 'step2' }).toLowerCase().includes('as-is'),
  )
  assert.ok(
    buildInstruction(ZH_DRAFT, 'detailed', { mode: 'step2' }).includes('LENGTH: Structured'),
  )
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
  assert.ok(
    buildInstruction(ZH_DRAFT, 'balanced', { mode: 'one-step' }).includes('不要调用任何工具'),
  )
  assert.ok(buildInstruction(ZH_DRAFT, 'balanced', { mode: 'step2' }).includes('不要调用任何工具'))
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

test('detectDraftLocale identifies CJK vs non-CJK drafts', () => {
  assert.equal(detectDraftLocale(ZH_DRAFT), 'zh')
  assert.equal(detectDraftLocale('把 Button 改成 primary'), 'zh')
  assert.equal(detectDraftLocale(EN_DRAFT), 'en')
  assert.equal(detectDraftLocale(''), 'en')
  assert.equal(detectDraftLocale(undefined), 'en')
})

test('systemPromptFor returns exact ZH prompt and CJK-free EN prompt', () => {
  assert.equal(systemPromptFor('zh'), FALLBACK_SYSTEM_PROMPT)
  assert.ok(systemPromptFor('zh').includes('"待确认"'))
  assert.equal(systemPromptFor('en'), FALLBACK_SYSTEM_PROMPT_EN)
  assert.ok(systemPromptFor('en').includes('"TBD"'))
  assert.equal(HAS_CJK.test(systemPromptFor('en')), false)
})

test('buildUnderstandingInstruction switches templates for EN vs ZH and supports locale override', () => {
  const zh = buildUnderstandingInstruction(ZH_DRAFT)
  assert.ok(zh.includes('只输出一份简短理解'))
  assert.ok(zh.includes('不要调用任何工具'))

  const en = buildUnderstandingInstruction(EN_DRAFT)
  assert.ok(en.includes('<task>'))
  assert.ok(en.includes('<constraints>'))
  assert.ok(en.toLowerCase().includes('do not call any tools'))
  assert.equal(HAS_CJK.test(en), false)

  const forcedZh = buildUnderstandingInstruction(EN_DRAFT, { locale: 'zh' })
  assert.ok(forcedZh.includes('只输出一份简短理解'))
  const forcedEn = buildUnderstandingInstruction(ZH_DRAFT, { locale: 'en' })
  assert.ok(forcedEn.toLowerCase().includes('do not call any tools'))
})

test('buildInstruction generates CJK-free English templates across one-step, step2, and baseline', () => {
  const oneStep = buildInstruction(EN_DRAFT, 'balanced', { mode: 'one-step' })
  assert.ok(oneStep.includes('<situation>'))
  assert.ok(oneStep.indexOf('<situation>') < oneStep.indexOf('<task>'))
  assert.ok(oneStep.includes('do not restate existing context'))
  assert.ok(oneStep.includes('Do not call any tools'))
  assert.ok(oneStep.includes('TBD'))
  assert.equal(HAS_CJK.test(oneStep), false)

  const step2 = buildInstruction(EN_DRAFT, 'concise', {
    mode: 'step2',
    understanding: 'User wants the primary login button styled blue.',
  })
  assert.ok(!step2.includes('<situation>'))
  assert.ok(step2.includes('<understanding>'))
  assert.ok(step2.includes('LENGTH: Minimal'))
  assert.ok(step2.toLowerCase().includes('do not call any tools'))
  assert.ok(step2.includes('TBD'))
  assert.equal(HAS_CJK.test(step2), false)

  const baseline = buildInstruction(EN_DRAFT, 'detailed', { mode: 'baseline' })
  assert.ok(!baseline.includes('<situation>'))
  assert.ok(baseline.includes('LENGTH: Structured'))
  assert.ok(baseline.includes('"TBD"'))
  assert.equal(HAS_CJK.test(baseline), false)
})

test('buildInstruction preserves Chinese templates across one-step, step2, and baseline', () => {
  const step2 = buildInstruction(ZH_DRAFT, 'balanced', {
    mode: 'step2',
    understanding: '用户希望把按钮背景改成蓝色。',
  })
  assert.ok(step2.includes('上一轮得到的、对原始指令意图的理解'))
  assert.ok(step2.includes('待确认'))
  const baseline = buildInstruction(ZH_DRAFT, 'balanced', { mode: 'baseline' })
  assert.ok(baseline.includes('缺口用「待确认」占位'))
})

test('correctionNote and buildPolishRequest match draft locale', () => {
  const enNote = correctionNote({ missing: ['v1.2.3', 'loginBtn'] }, 'en')
  assert.ok(enNote.includes('restore them verbatim'))
  assert.ok(enNote.includes('no tool calls'))
  assert.ok(enNote.includes('«v1.2.3», «loginBtn»'))
  assert.equal(HAS_CJK.test(enNote), false)

  const zhNote = correctionNote({ missing: ['v1.2.3'] }, 'zh')
  assert.ok(zhNote.includes('这些原始 token 丢了'))

  const fakeCtx = { get: () => undefined }
  const reqBody = { provider: 'mock', model: 'm1' }
  const enReq = buildPolishRequest(fakeCtx, undefined, reqBody, EN_DRAFT, 'balanced', undefined)
  assert.equal(enReq.request.system, FALLBACK_SYSTEM_PROMPT_EN)
  assert.equal(HAS_CJK.test(enReq.request.system), false)
  assert.equal(HAS_CJK.test(enReq.request.messages[0].content[0].text), false)

  const zhReq = buildPolishRequest(fakeCtx, undefined, reqBody, ZH_DRAFT, 'balanced', undefined)
  assert.equal(zhReq.request.system, FALLBACK_SYSTEM_PROMPT)
})

test('client locale dictionaries localize all server error codes in both zh and en', () => {
  const source = readFileSync(
    new URL('../packages/dsh-prompt-wit/src/client.js', import.meta.url),
    'utf8',
  )
  let loaded
  const sandbox = {
    window: { __ModuleLoader__: { load: (m) => (loaded = m) } },
    globalThis: {},
  }
  vm.runInNewContext(source, sandbox)
  const fakeReact = {
    createElement: () => null,
    useCallback: (f) => f,
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
    useState: (v) => [v, () => {}],
  }
  const plugin = loaded.factory(() => fakeReact)
  let dicts
  plugin.apply({
    effect: (fn) => fn(),
    locale: {
      register: (_ns, value) => {
        dicts = value
      },
      bind: () => (k) => k,
    },
    slots: { inject: () => {}, register: () => {} },
  })
  // Derive the error-code inventory directly from index.js (single source of truth)
  // so adding a new host error code without updating client i18n fails immediately.
  const hostSource = readFileSync(
    new URL('../packages/dsh-prompt-wit/index.js', import.meta.url),
    'utf8',
  )
  const hostCodes = new Set(
    [...hostSource.matchAll(/ok:\s*false,\s*code:\s*'([a-z0-9_]+)'/g)].map((m) => m[1]),
  )
  // llm_error intentionally surfaces the upstream provider error message.
  hostCodes.delete('llm_error')
  assert.ok(hostCodes.size >= 10, 'should discover host error codes from index.js')
  for (const code of hostCodes) {
    assert.ok(
      source.includes(`'${code}'`),
      `client.js KNOWN_ERROR_CODES is missing host error code '${code}'`,
    )
    assert.equal(typeof dicts.zh[`err.${code}`], 'string', `missing zh err.${code}`)
    assert.ok(dicts.zh[`err.${code}`].length > 0)
    assert.equal(typeof dicts.en[`err.${code}`], 'string', `missing en err.${code}`)
    assert.ok(dicts.en[`err.${code}`].length > 0)
    assert.equal(HAS_CJK.test(dicts.en[`err.${code}`]), false)
  }
})
