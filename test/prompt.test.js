import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildInstruction,
  fidelityCheck,
  looksClearEnough,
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
