import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildInstruction, fidelityCheck } from '../packages/dsh-prompt-wit/index.js'

test('one-step injects <situation> before <task>', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'one-step' })
  assert.ok(text.includes('<situation>'))
  assert.ok(text.indexOf('<situation>') < text.indexOf('<task>'))
})

test('step2 does not inject <situation>', () => {
  const text = buildInstruction('x', 'balanced', { mode: 'step2' })
  assert.ok(!text.includes('<situation>'))
})

test('fidelityCheck passes when tokens are preserved', () => {
  const check = fidelityCheck('版本 v1.2.3', '版本 v1.2.3')
  assert.equal(check.ok, true)
})
