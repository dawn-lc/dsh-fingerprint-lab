import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DEFAULT_RULES, compileRules, sanitizeText, scanText } from '../lib/rules.js'

/**
 * The shipped default rules are validated against **real** DeepSeek Harness
 * system-prompt text, not only hand-written samples.
 *
 * `fixtures/system-prompt.txt` was captured from this installation's own
 * sessions: the static prompt sections and the runtime-context lines. User
 * paths, the profile name and the local port were replaced with placeholders;
 * nothing else was edited, and no synthetic sentence was added.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixture = readFileSync(join(root, 'test', 'fixtures', 'system-prompt.txt'), 'utf8')
const compiled = compileRules(DEFAULT_RULES)

test('the fixture is the real prompt text, with no local identifiers left', () => {
  assert.ok(fixture.length > 5000, 'the fixture holds the real captured prompt text')
  assert.match(fixture, /^You are an AI agent powered by DeepSeek Harness\./, 'it starts with the real identity sentence')
  assert.match(fixture, /^Current DSH implementation checkout: "/m, 'it carries a runtime-context checkout line')
  assert.match(fixture, /^Current DSH Web GUI URL: "/m, 'it carries a runtime-context GUI line')
  assert.doesNotMatch(fixture, /dawnlc/i, 'no account name')
  assert.doesNotMatch(fixture, /127\.0\.0\.1:(?!5000)\d+/, 'no local port')
})

test('every shipped text rule that real prompt text exercises still matches it', () => {
  const counts = scanText(fixture, compiled)
  for (const [id, expected] of [
    ['identity-sentence', 9],
    ['runtime-context-lines', 2],
    ['checkout-paragraph', 1],
    ['install-paths', 1],
  ]) {
    assert.equal(counts[id], expected, id + ' matches the real prompt text')
  }
  for (const id of ['brand', 'dsh-env', 'dsh-tokens']) {
    assert.ok((counts[id] ?? 0) > 0, id + ' matches the real prompt text')
  }
})

test('the shipped defaults leave no fingerprint in the real prompt', () => {
  const result = sanitizeText(fixture, compiled)
  assert.equal(result.changed, true)
  assert.equal(/\bdsh\b/i.test(result.text), false, 'no standalone dsh token survives')
  assert.equal(/DeepSeek[ \t]+Harness/i.test(result.text), false, 'no DeepSeek Harness survives')
  assert.equal(/\bDSH_/.test(result.text), false, 'no DSH_ env prefix survives')
  assert.equal(/\.dsh\b/.test(result.text), false, 'no .dsh path survives')
  assert.equal(/app\.asar/.test(result.text), false, 'no install path survives')
})

test('both runtime-context lines are closed, the policy line is only scrubbed', () => {
  const result = sanitizeText(fixture, compiled)
  assert.equal(/^Current .*implementation checkout:/m.test(result.text), false, 'the checkout line is gone')
  assert.equal(/^Current .*Web GUI URL:/m.test(result.text), false, 'the GUI URL line is gone')
  // The policy line is not a runtime-context line: it survives with its brand
  // token scrubbed, which is what the shipped defaults intend.
  assert.equal(result.text.includes('Current local file policy: danger-full-access.'), true, result.text.slice(0, 400))
})
