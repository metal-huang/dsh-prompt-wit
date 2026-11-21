/* global localStorage, sessionStorage */
// 切会话保留补全结果 —— E2E。
//
// 验证路径说明（如实记录，不谎称跑过没跑的东西）：
// 1) 「生成中 + 显式取消」用真实请求制造：page.route 把补全请求挂起，让按钮停在 loading，
//    再验证「点击取消」引导、确认框、点取消后才收手（AC12）。
// 2) 「后台已完成」在隔离 GUI 里稳定复现的方式：先发一条消息把当前会话变成非空白侧栏行
//    （空白「新会话」行平台不渲染 leading 槽，标记无处可放），再用 Esc 停掉生成使其转空闲，
//    然后往 sessionStorage 注入一条 done 记录并整页刷新——由插件 factory 的水合逻辑恢复，
//    从而可视化「会话行标记 / 悬浮文案 / 进入会话自动展开预览条」（AC2/AC5/AC7/AC8）。
//    这条路径覆盖了刷新恢复与内存态重建，等价于真实后台完成后的落点。
const md = [
  '## 登录页按钮改色',
  '',
  '- 只改主按钮背景色为 **#1677ff**',
  '- 不改尺寸 / 圆角 / 文案',
  '- `hover` 与 `active` 同步改为同色',
  '',
  '```css',
  '.btn-primary { background: #1677ff; }',
  '```',
].join('\n')

const DONE_KEY = (sid) => `dsh-prompt-wit.polishResult.${sid}`

export default async function sessionSwitch({ page, h, expect }) {
  // ---------------- c) 生成中的显式取消交互 ----------------
  let releasePolish
  const gate = new Promise((resolve) => {
    releasePolish = resolve
  })
  await page.route('**/dsh-prompt-wit/polish', async (route) => {
    await gate
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, style: 'balanced', mode: 'two-step', text: md }),
      })
    } catch {
      /* 请求已被前端取消，fulfill 失败属预期 */
    }
  })

  await h.typeDraft(page, '把登录页按钮改成蓝色')
  await h.clickAttr(page, 'data-dsh-prompt-wit')

  const btn = page.locator('[data-dsh-prompt-wit]').first()
  expect((await btn.getAttribute('data-state')) === 'loading', '点妙思后按钮应进入 loading')

  await btn.hover()
  await page.waitForTimeout(300)
  expect(
    (await page.locator('[data-dsh-pw-cancel-hint]').count()) > 0,
    '生成中悬浮按钮应出现「点击取消」引导',
  )
  await h.shot('c-cancel-hint')

  await btn.click() // 再点一下 → 弹确认框，而不是直接取消
  await page.waitForTimeout(300)
  expect(
    (await page.locator('[data-dsh-pw-cancel-confirm]').count()) > 0,
    '再点一下应弹出「是否取消补全？」确认框',
  )
  await h.shot('c-cancel-confirm')

  await page.locator('[data-dsh-pw-cancel-yes]').first().click()
  await page.waitForTimeout(700)
  expect((await btn.getAttribute('data-state')) !== 'loading', '点「取消」后按钮应不再 loading')
  expect((await page.locator('[data-dsh-pw-preview]').count()) === 0, '取消后不应留预览条')

  releasePolish()
  await page.waitForTimeout(200)
  await page.unroute('**/dsh-prompt-wit/polish')

  // ---------------- 造一个非空白会话行 ----------------
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.press('Enter') // 发出草稿，使当前会话变成非空白行
  await page.waitForTimeout(1600)
  await page.keyboard.press('Escape') // 停掉（mock 模型不可达的）生成，让行转为空闲
  await page.keyboard.press('Escape')
  await page.waitForTimeout(2500)

  const sid = await page.evaluate(
    () => JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId,
  )
  expect(typeof sid === 'string' && sid.length > 0, '应能取到当前会话 id')

  // ---------------- 注入「后台已完成」并整页刷新（AC7 水合恢复） ----------------
  await page.evaluate(
    ([key, value]) => sessionStorage.setItem(key, value),
    [
      DONE_KEY(sid),
      JSON.stringify({
        status: 'done',
        original: '把登录页按钮改成蓝色',
        result: md,
        style: 'balanced',
        mode: 'two-step',
        error: null,
        finishedAt: Date.now(),
      }),
    ],
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)

  const persisted = await page.evaluate((key) => sessionStorage.getItem(key), DONE_KEY(sid))
  expect(persisted !== null, '刷新后 sessionStorage 记录应仍在')

  // ---------------- d) 进入会话自动展开可编辑预览条（功能A默认关闭） ----------------
  await page.locator('[data-dsh-pw-preview]').first().waitFor({ state: 'visible', timeout: 8000 })
  expect(
    (await page.locator('[data-dsh-pw-preview][data-dsh-pw-status="done"]').count()) > 0,
    '预览条应在进入会话时自动展开且为 done 态',
  )
  const previewText = await page.locator('[data-dsh-pw-preview]').first().innerText()
  expect(previewText.includes('登录页') || previewText.includes('#1677ff'), '预览条应填入补全结果')
  const previewButtons = await page.locator('[data-dsh-pw-preview] .dsh-pw-btn').allInnerTexts()
  expect(
    previewButtons.some((x) => x.includes('采用并发送')),
    '预览条应有「采用并发送」',
  )
  expect(
    previewButtons.some((x) => x.includes('仅替换草稿')),
    '预览条应有「仅替换草稿」',
  )
  expect(
    previewButtons.some((x) => x.includes('取消')),
    '预览条应有「取消」',
  )
  await h.shot('d-preview-autoshow')

  // ---------------- a) 会话行 leading 妙思标记 ----------------
  const mark = page.locator('[data-dsh-pw-mark]').first()
  await mark.waitFor({ state: 'visible', timeout: 8000 })
  expect((await mark.getAttribute('data-dsh-pw-status')) === 'done', '会话行标记应为 done 态')
  await h.shot('a-session-mark')
  // 放大裁剪该行，便于核对标记样式
  const rowBox = await page.locator('[class*="sessionRow"]').first().boundingBox()
  if (rowBox) {
    await page.screenshot({
      path: '.tmp/e2e-session/a-session-mark-row.png',
      clip: {
        x: Math.max(0, rowBox.x - 4),
        y: Math.max(0, rowBox.y - 4),
        width: Math.min(rowBox.width + 8, 420),
        height: rowBox.height + 8,
      },
    })
  }

  // ---------------- b) 悬浮卡片「补全已完成」 ----------------
  await page.locator('[class*="sessionRow"]').first().hover()
  await page.waitForTimeout(1400)
  const hoverMark = page.locator('[data-dsh-pw-hover-mark]').first()
  await hoverMark.waitFor({ state: 'visible', timeout: 8000 })
  const hoverText = await hoverMark.innerText()
  expect(
    hoverText.includes('已完成') || hoverText.toLowerCase().includes('done'),
    '悬浮卡片应显示「补全已完成」文案',
  )
  await h.shot('b-hover-done')

  // 点击标记对应会话可见结果（当前会话即该会话，点后预览仍在）
  await mark.click()
  await page.waitForTimeout(500)
  expect((await page.locator('[data-dsh-pw-preview]').count()) > 0, '点击该会话后仍应看到预览结果')

  // ---------------- AC5/AC13：改草稿不静默覆盖，标记为过期并给三选 ----------------
  await h.typeDraft(page, '再补充一点')
  await page.waitForTimeout(700)
  expect(
    (await page.locator('[data-dsh-pw-preview][data-dsh-pw-status="stale"]').count()) > 0,
    '改草稿后预览条应转为 stale 态',
  )
  expect(
    (await page.locator('.dsh-pw-preview-warn').count()) > 0,
    'stale 时应显示「草稿已修改」提示',
  )
  const staleButtons = await page.locator('[data-dsh-pw-preview] .dsh-pw-btn').allInnerTexts()
  expect(
    staleButtons.some((x) => x.includes('覆盖并发送')),
    'stale 态应给「覆盖并发送」',
  )
  expect(
    staleButtons.some((x) => x.includes('放弃')),
    'stale 态应给「放弃」',
  )
  await h.shot('e-stale-warning')

  // ---------------- AC8：消费即清（点「放弃」后预览/标记/持久化全清） ----------------
  await page.locator('[data-dsh-pw-preview] .dsh-pw-btn').last().click() // 放弃
  await page.waitForTimeout(700)
  expect((await page.locator('[data-dsh-pw-preview]').count()) === 0, '放弃后预览条应消失')
  expect((await page.locator('[data-dsh-pw-mark]').count()) === 0, '放弃后会话行标记应消失')
  const afterConsume = await page.evaluate((key) => sessionStorage.getItem(key), DONE_KEY(sid))
  expect(afterConsume === null, '放弃后持久化记录应被清除（消费即清）')
}
