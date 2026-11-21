/* global localStorage, sessionStorage, setTimeout, window, document */
// 切会话保留补全结果 —— 真实双会话 E2E。
//
// 覆盖要点（全部用真实 UI 与真实请求，不注入 store、不手工写 sessionStorage）：
// - 建两个不同 session（A 有历史 → 非空白行；B 由「新会话」按钮新建），对补全请求用两个
//   独立可控闸门，分别产出不同结果。
// - A 中触发并挂起 → 真实切到 B → B 中触发/改草稿/放行 → 切回 A：断言切会话不 abort、
//   A 结果按 sidA 保留、切回自动展开预览、两会话结果严格隔离。
// - 刷新恢复（真实终态）、采用/放弃消费即清、失败不自动重发 + 重试、显式取消只在确认后 abort。
// - P1 回归：生成中把草稿清空成空字符串，完成后也必须判为「已修改」并给覆盖/仅替换/放弃。
const KEY = (sid) => `dsh-prompt-wit.polishResult.${sid}`

async function currentSid(page) {
  return page.evaluate(
    () => JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId,
  )
}

async function readEntry(page, sid) {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key)
    return raw === null ? null : JSON.parse(raw)
  }, KEY(sid))
}

async function waitUntil(fn, message, timeout = 12000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const value = await fn()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`等待超时: ${message}`)
}

async function waitRequest(requests, count, message) {
  await waitUntil(() => requests.length >= count, message)
  return requests[count - 1]
}

const okBody = (text) => ({ ok: true, style: 'balanced', mode: 'two-step', text })

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\u200b/g, '')
    .trim()
}

/** 用 DOM Range 全选 contenteditable 的内部内容（不依赖 Ctrl+A 是否被编辑器吃掉）。 */
async function selectAllEditor(page) {
  await page.evaluate(() => {
    const el = document.querySelector('[contenteditable="true"]')
    el.focus()
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(el)
    selection.removeAllRanges()
    selection.addRange(range)
  })
}

/** 可靠清空 Lexical contenteditable；失败会抛而不是默默留下残留。 */
async function clearEditor(page, expect) {
  const editor = page.locator('[contenteditable="true"]').first()
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await editor.click()
    await selectAllEditor(page)
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(150)
    if (normalizeText(await editor.innerText()) === '') return ''
    await selectAllEditor(page)
    await page.keyboard.press('Delete')
    await page.waitForTimeout(150)
    if (normalizeText(await editor.innerText()) === '') return ''
    await selectAllEditor(page)
    await page.evaluate(() => document.execCommand('delete'))
    await page.waitForTimeout(150)
  }
  const leftover = normalizeText(await editor.innerText())
  expect(leftover === '', `清空编辑器失败，仍残留「${leftover}」`)
  return ''
}

// 稳定地「设置」输入框草稿：先清空并断言为空，再键入目标文本并断言与目标一致。
// Lexical contenteditable 上单纯 Control+A/Backspace 常清不干净（残留上一段草稿），
// 会让「重试使用 original」「清空草稿」这类用例假阳性/不稳定，故统一走这套显式清空+断言。
async function setDraft(page, expect, text) {
  const editor = page.locator('[contenteditable="true"]').first()
  const want = normalizeText(text)
  await clearEditor(page, expect)
  if (want !== '') {
    await editor.click()
    await page.keyboard.type(text)
    await page.waitForTimeout(250)
  }
  const actual = normalizeText(await editor.innerText())
  expect(actual === want, `编辑器内容应被设为「${text}」，实际「${actual}」`)
  return actual
}

export default async function sessionSwitch({ page, h, expect, emit }) {
  const requests = []
  const requestFailures = []
  const fulfillErrors = []
  page.on('requestfailed', (request) => {
    if (request.url().includes('/dsh-prompt-wit/polish')) {
      requestFailures.push({ url: request.url(), error: request.failure()?.errorText })
    }
  })

  await page.route('**/dsh-prompt-wit/polish', async (route) => {
    const body = route.request().postDataJSON()
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const item = {
      body,
      response: undefined,
      release(bodyToSend, status = 200) {
        this.response = { bodyToSend, status }
        release()
      },
    }
    requests.push(item)
    await gate
    try {
      await route.fulfill({
        status: item.response.status,
        contentType: 'application/json',
        body: JSON.stringify(item.response.bodyToSend),
      })
    } catch (error) {
      fulfillErrors.push(String(error))
    }
  })

  await page.locator('[data-dsh-prompt-wit]').first().waitFor({ state: 'visible', timeout: 10000 })

  // 给 A 造一条真实历史，使它有平台会渲染 leading 槽的非空白会话行。
  await h.typeDraft(page, '建立真实切换会话A')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1600)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(2500)
  const sidA = await currentSid(page)
  expect(typeof sidA === 'string' && sidA.length > 0, '应取得真实会话 A id')

  // A 的真实补全请求挂起。
  await setDraft(page, expect, '会话A原始草稿')
  await h.clickAttr(page, 'data-dsh-prompt-wit')
  const reqA = await waitRequest(requests, 1, 'A 请求发出')
  expect(reqA.body.sessionId === sidA, 'A 请求必须携带 sidA')
  expect(reqA.body.text === '会话A原始草稿', 'A 请求草稿应正确')

  // 通过真实「新会话」按钮切到 B；这一步绝不能 abort A。
  await page.getByText('新会话', { exact: true }).first().click()
  await page.waitForFunction(
    (previous) =>
      JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId !== previous,
    sidA,
    { timeout: 10000 },
  )
  const sidB = await currentSid(page)
  expect(sidB && sidB !== sidA, '真实 UI 应切到不同会话 B')
  expect(requestFailures.length === 0, '切会话不能中止 A 请求')

  // B 也发真实请求并挂起，随后改草稿，验证改草稿不取消、不重发。
  await setDraft(page, expect, '会话B原始草稿')
  await h.clickAttr(page, 'data-dsh-prompt-wit')
  const reqB = await waitRequest(requests, 2, 'B 请求发出')
  expect(reqB.body.sessionId === sidB, 'B 请求必须携带 sidB')
  await h.typeDraft(page, '，生成中新增内容')
  expect(requestFailures.length === 0, '生成中改草稿不能中止请求')
  expect(requests.length === 2, '改草稿不能自动重发')

  // 显式取消的「继续」分支：确认框本身不能 abort。
  const loadingB = page.locator('[data-dsh-prompt-wit]').first()
  await loadingB.hover()
  await page.locator('[data-dsh-pw-cancel-hint]').waitFor({ state: 'visible', timeout: 5000 })
  await loadingB.click()
  await page.locator('[data-dsh-pw-cancel-confirm]').waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('[data-dsh-pw-cancel-no]').click()
  await page.waitForTimeout(300)
  expect(requestFailures.length === 0, '点继续不能中止 B')
  expect((await loadingB.getAttribute('data-state')) === 'loading', '点继续后 B 仍在生成')

  // 停在 B 时完成 A；必须由真实响应生成 done 与 sessionStorage。
  reqA.release(okBody('RESULT_A_真实后台完成'))
  await waitUntil(async () => (await readEntry(page, sidA))?.status === 'done', 'A 后台完成落盘')
  const entryA = await readEntry(page, sidA)
  expect(entryA.result === 'RESULT_A_真实后台完成', 'A 结果应按 sidA 保留')
  expect((await readEntry(page, sidB)) === null, 'B pending 不应写入终态或覆盖 A')
  expect(requestFailures.length === 0, '后台完成前 A/B 均不应被中止')

  const markA = page.locator('[data-dsh-pw-mark][data-dsh-pw-status="done"]').first()
  await markA.waitFor({ state: 'visible', timeout: 10000 })
  await markA.hover()
  await page
    .locator('[data-dsh-pw-hover-mark]')
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  const hoverText = await page.locator('[data-dsh-pw-hover-mark]').first().innerText()
  expect(hoverText.includes('已完成'), 'A 空闲行悬浮应显示已完成')
  await h.shot('real-a-done-while-b-active')

  // 从 A 的真实标记点回 A：AC1 的核心路径。
  await markA.click()
  await page.waitForFunction(
    (expected) =>
      JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId === expected,
    sidA,
    { timeout: 10000 },
  )
  const previewA = page.locator('[data-dsh-pw-preview][data-dsh-pw-status="done"]')
  await previewA.waitFor({ state: 'visible', timeout: 10000 })
  expect(
    (await previewA.innerText()).includes('RESULT_A_真实后台完成'),
    '切回 A 应自动展开 A 的预览',
  )
  expect(!(await previewA.innerText()).includes('RESULT_B'), 'A 预览不能混入 B')
  const actionsA = await previewA.locator('.dsh-pw-btn').allInnerTexts()
  expect(
    actionsA.some((x) => x.includes('采用并发送')),
    'A 预览可采用并发送',
  )
  expect(
    actionsA.some((x) => x.includes('仅替换草稿')),
    'A 预览可仅替换',
  )
  expect(
    actionsA.some((x) => x.includes('取消')),
    'A 预览可取消',
  )
  await h.shot('real-back-to-a-preview')

  // 停在 A 时完成 B；两个终态必须并存且内容各自正确。
  reqB.release(okBody('RESULT_B_隔离完成'))
  await waitUntil(async () => (await readEntry(page, sidB))?.status === 'done', 'B 后台完成落盘')
  const entryB = await readEntry(page, sidB)
  expect(entryB.original === '会话B原始草稿', 'B original 不能被 A 覆盖')
  expect(entryB.result === 'RESULT_B_隔离完成', 'B result 应属于 sidB')
  expect((await readEntry(page, sidA)).result === 'RESULT_A_真实后台完成', 'B 完成不能覆盖 A')

  // 真实终态整页刷新恢复，而非手工注入。
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  const restoredA = page.locator('[data-dsh-pw-preview][data-dsh-pw-status="done"]')
  await restoredA.waitFor({ state: 'visible', timeout: 10000 })
  expect((await restoredA.innerText()).includes('RESULT_A_真实后台完成'), '刷新后 A 真实结果应恢复')
  expect(requests.length === 2, '刷新恢复不能重发任何补全请求')
  expect((await readEntry(page, sidB)).result === 'RESULT_B_隔离完成', '刷新不能清掉 B')
  await h.shot('real-refresh-restores-a')

  // 已完成结果遇到草稿变化：三选并消费即清；B 不受影响。
  await h.typeDraft(page, '，A完成后修改')
  await page
    .locator('[data-dsh-pw-preview][data-dsh-pw-status="stale"]')
    .waitFor({ state: 'visible', timeout: 5000 })
  expect(
    (await page.locator('.dsh-pw-preview-warn').innerText()).includes('草稿已修改'),
    '应提示草稿已修改',
  )
  await page.locator('[data-dsh-pw-preview] .dsh-pw-btn').last().click()
  await page.waitForTimeout(300)
  expect((await readEntry(page, sidA)) === null, '放弃后 A 应消费即清')
  expect((await readEntry(page, sidB))?.result === 'RESULT_B_隔离完成', '消费 A 不能清 B')
  expect((await page.locator('[data-dsh-pw-preview]').count()) === 0, '放弃后预览应消失')

  // 独立失败/重试：失败不自动重发，重试用 original；成功后直接回填可回退。
  // 先可靠地设置草稿，并断言编辑器里确实是这段文本（防上一段残留导致「重试正文不对」假阴性）。
  await setDraft(page, expect, '独立失败重试草稿')
  await h.clickAttr(page, 'data-dsh-prompt-wit')
  const reqFail = await waitRequest(requests, 3, '失败用例请求发出')
  reqFail.release({ ok: false, error: '模拟故障' })
  const errorBar = page.locator('[data-dsh-pw-preview][data-dsh-pw-status="error"]')
  await errorBar.waitFor({ state: 'visible', timeout: 5000 })
  expect((await errorBar.innerText()).includes('模拟故障'), '失败应显示明确错误')
  await page.waitForTimeout(800)
  expect(requests.length === 3, '失败不能自动重发')
  await h.shot('real-error-retry')
  await errorBar.locator('.dsh-pw-btn').first().click()
  const reqRetry = await waitRequest(requests, 4, '仅点击重试后才重发')
  expect(reqRetry.body.text === '独立失败重试草稿', '重试应使用失败条目 original')
  reqRetry.release(okBody('RESULT_RETRY_成功可回退'))
  const revertButton = page.locator('[data-dsh-prompt-wit][data-state="revert"]')
  await revertButton.waitFor({ state: 'visible', timeout: 5000 })
  expect((await readEntry(page, sidA)) === null, '当前会话直接采用后不能留终态')
  expect(
    (await page.locator('[contenteditable="true"]').first().innerText()).includes(
      'RESULT_RETRY_成功可回退',
    ),
    '重试成功应回填',
  )
  await revertButton.click()
  await page.waitForTimeout(300)
  expect(
    (await page.locator('[contenteditable="true"]').first().innerText()).includes(
      '独立失败重试草稿',
    ),
    '一键回退应恢复原文',
  )

  // ---- P1 回归：生成中把草稿清空成空字符串，完成后也必须提示「草稿已修改」 ----
  await h.clickAttr(page, 'data-dsh-prompt-wit') // 以「独立失败重试草稿」发起
  const reqClear = await waitRequest(requests, 5, '清空草稿用例请求发出')
  expect(reqClear.body.text === '独立失败重试草稿', '清空草稿用例原始草稿应正确')
  // 生成中把草稿清空，并断言编辑器确实为空（否则本用例可能假阳性）。
  const clearedText = await setDraft(page, expect, '')
  expect(clearedText === '', `清空草稿用例放行前编辑器必须为空，实际「${clearedText}」`)
  reqClear.release(okBody('RESULT_CLEARDRAFT_不该静默覆盖'))
  const staleBar = page.locator('[data-dsh-pw-preview][data-dsh-pw-status="stale"]')
  await staleBar.waitFor({ state: 'visible', timeout: 5000 })
  expect(
    (await page.locator('.dsh-pw-preview-warn').innerText()).includes('草稿已修改'),
    '清空草稿后也应提示已修改',
  )
  const clearActions = await staleBar.locator('.dsh-pw-btn').allInnerTexts()
  expect(
    clearActions.some((x) => x.includes('覆盖并发送')),
    '清空草稿后应给「覆盖并发送」',
  )
  expect(
    clearActions.some((x) => x.includes('仅替换草稿')),
    '清空草稿后应给「仅替换草稿」',
  )
  expect(
    clearActions.some((x) => x.includes('放弃')),
    '清空草稿后应给「放弃」',
  )
  await h.shot('clear-draft-stale')
  await staleBar.locator('.dsh-pw-btn').last().click() // 放弃
  await page.waitForTimeout(300)
  expect((await readEntry(page, sidA)) === null, '清空草稿用放弃后应消费即清')

  // ---- 显式「确认取消」分支：确认后才 abort，迟到响应也不能复活结果 ----
  await setDraft(page, expect, '确认取消用例草稿')
  await h.clickAttr(page, 'data-dsh-prompt-wit')
  await waitRequest(requests, 6, '确认取消用例请求发出')
  await page.locator('[data-dsh-prompt-wit]').first().click()
  await page.locator('[data-dsh-pw-cancel-confirm]').waitFor({ state: 'visible', timeout: 5000 })
  expect(requestFailures.length === 0, '只打开确认框不能 abort')
  await page.locator('[data-dsh-pw-cancel-yes]').click()
  await waitUntil(() => requestFailures.length > 0, '确认取消后请求 abort')
  await page.waitForTimeout(300)
  expect(
    (await page.locator('[data-dsh-prompt-wit]').first().getAttribute('data-state')) !== 'loading',
    '取消后按钮应不再 loading',
  )
  expect((await readEntry(page, sidA)) === null, '确认取消应清 A 条目')
  requests[5].release(okBody('SHOULD_NOT_REAPPEAR'))
  await page.waitForTimeout(500)
  expect((await readEntry(page, sidA)) === null, '取消后的迟到响应不能复活 A')
  expect((await readEntry(page, sidB))?.result === 'RESULT_B_隔离完成', '取消 A 不能影响 B')

  emit('session-switch-observations', 'ok', {
    sidA,
    sidB,
    requestCount: requests.length,
    requestFailures,
    fulfillErrors,
    finalA: await readEntry(page, sidA),
    finalB: await readEntry(page, sidB),
  })
}
