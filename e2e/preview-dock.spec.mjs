// 预览条（A）的 E2E：证明它紧贴输入框卡片上沿、宽度/左缘与卡片一致。
// 不 import 引擎包——spec 由 cli 注入 page/h/expect/expectClose，零额外依赖。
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
  '',
  '详见 [设计规范](https://example.com)。',
].join('\n')

export default async function previewDock({ page, h, expect, expectClose }) {
  await h.enableSetting(page, 'dsh-prompt-wit.previewDock', '1')
  await h.mockPost(page, '**/dsh-prompt-wit/polish', {
    ok: true,
    style: 'balanced',
    mode: 'two-step',
    fidelity: 'ok',
    text: md,
  })
  // 空草稿态：按钮保留可聚焦（aria-disabled 而非 disabled），键盘 Shift+F10 可打开右键菜单。
  const btn = page.locator('[data-dsh-prompt-wit]')
  await btn.waitFor({ state: 'visible', timeout: 15_000 })
  await btn.focus()
  await page.keyboard.press('Shift+F10')
  expect(await page.locator('.dsh-pw-menu').count(), '空草稿时键盘 Shift+F10 应能打开菜单')
  await page.keyboard.press('Escape')
  expect((await page.locator('.dsh-pw-menu').count()) === 0, 'Esc 应关闭右键菜单')

  await h.typeDraft(page, '把登录页按钮改成蓝色')
  await h.clickAttr(page, 'data-dsh-prompt-wit')
  const g = await h.rects(page, '[data-dsh-pw-preview]', '[data-composer-card]')
  expect(g.found, '补全预览应出现')
  expectClose(g.widthDiff, 0, 2, '预览宽度应=输入框卡片宽')
  expectClose(g.leftDiff, 0, 2, '预览左缘应=卡片左缘')
  expectClose(g.gapAboveCard, 8, 4, '预览应紧贴卡片上沿(≈8px)')
  await h.shot('preview-dock')

  // 预览条与右键菜单同开时，按一次 Esc 只关菜单、不丢预览；再按一次 Esc 才关闭预览条。
  await btn.click({ button: 'right' })
  expect((await page.locator('.dsh-pw-menu').count()) === 1, '右键应打开菜单')
  await page.keyboard.press('Escape')
  expect((await page.locator('.dsh-pw-menu').count()) === 0, '第一次 Esc 应关闭菜单')
  expect((await page.locator('[data-dsh-pw-preview]').count()) === 1, '第一次 Esc 不应丢弃预览条')
  await page.keyboard.press('Escape')
  expect((await page.locator('[data-dsh-pw-preview]').count()) === 0, '第二次 Esc 应关闭预览条')
}
