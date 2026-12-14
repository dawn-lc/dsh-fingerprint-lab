import test from 'node:test'
import assert from 'node:assert/strict'

import { displayPath } from '../lib/paths.js'

test('the home directory collapses to ~ and separators become /', () => {
  assert.equal(
    displayPath('C:\\Users\\me\\.dsh\\fingerprint-lab.json', 'C:\\Users\\me', true),
    '~/.dsh/fingerprint-lab.json',
  )
  assert.equal(displayPath('/home/me/.dsh/fingerprint-lab.json', '/home/me', false), '~/.dsh/fingerprint-lab.json')
})

test('a trailing separator on the home directory still collapses', () => {
  assert.equal(displayPath('/home/me/x.json', '/home/me/', false), '~/x.json')
  assert.equal(displayPath('C:\\Users\\me\\x.json', 'C:\\Users\\me\\', true), '~/x.json')
})

test('the home directory itself is ~', () => {
  assert.equal(displayPath('/home/me', '/home/me', false), '~')
  assert.equal(displayPath('C:\\Users\\me', 'C:\\Users\\me', true), '~')
})

test('only a path boundary collapses: a sibling directory keeps its name', () => {
  // `me2` is not inside `me`, so this must not become `~2/...`.
  assert.equal(displayPath('/home/me2/x.json', '/home/me', false), '/home/me2/x.json')
  assert.equal(displayPath('C:\\Users\\me2\\x.json', 'C:\\Users\\me', true), 'C:/Users/me2/x.json')
})

test('a path outside the home directory is only normalized', () => {
  assert.equal(displayPath('D:\\work\\store.json', 'C:\\Users\\me', true), 'D:/work/store.json')
  assert.equal(displayPath('/var/tmp/store.json', '/home/me', false), '/var/tmp/store.json')
})

test('the comparison follows the platform: Windows ignores case, POSIX does not', () => {
  assert.equal(displayPath('c:\\users\\ME\\x.json', 'C:\\Users\\me', true), '~/x.json')
  assert.equal(displayPath('/HOME/me/x.json', '/home/me', false), '/HOME/me/x.json')
})

test('an empty or unusable value stays empty', () => {
  assert.equal(displayPath(''), '')
  assert.equal(displayPath(null), '')
  assert.equal(displayPath('x.json', ''), 'x.json')
  assert.equal(displayPath('x.json', '/'), 'x.json')
})
