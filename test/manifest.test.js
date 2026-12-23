import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

test('manifest declares a bundle patch, a web client and a DSH range', () => {
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(Array.isArray(pkg.dsh.client.inject), 'client inject must be an array')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))
  assert.equal(
    pkg.engines.dsh,
    '^0.3.0-rc.1 || ^0.4.0-alpha.1',
    'accepts the running DSH 0.4.0-alpha.1 and the 0.3 line',
  )
  assert.ok(statSync(join(root, 'cordis.patch.yml')).size > 0)
})

test('every non-wildcard export points at a real file', () => {
  for (const [key, target] of Object.entries(pkg.exports)) {
    if (key.includes('*')) continue
    assert.equal(typeof target, 'string', key)
    assert.ok(statSync(join(root, target)).isFile(), key + ' -> ' + target)
  }
})

test('display metadata exists in both shipped locales', () => {
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(readFileSync(join(root, 'locale', locale + '.json'), 'utf8'))
    assert.equal(typeof data.meta.title, 'string')
    assert.ok(data.meta.title.length > 2, locale + ' title')
    assert.ok(data.meta.description.length > 20, locale + ' description')
    // `meta.description` is the plugin page's capability text. A declared detail
    // document must exist and be a single-image document, so the long form lives
    // in the README instead and no locale declares one.
    assert.equal(data.meta.detail, undefined, locale + ' declares no detail document')
    assert.match(data.meta.description, /Settings|设置/, locale + ' names where to find the panel')
    // Meta is the only surface the registry reads; panel copy lives in client.js.
    assert.deepEqual(Object.keys(data), ['meta'], locale + ' exports only meta')
  }
})

test('the published manifest carries the repository and license fields', () => {
  assert.equal(pkg.private, undefined, 'a published package is not private')
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
  assert.match(pkg.repository.url, /^git\+https:\/\/github\.com\/dawn-lc\/dsh-fingerprint-lab\.git$/)
  assert.match(pkg.homepage, /^https:\/\/github\.com\/dawn-lc\/dsh-fingerprint-lab/)
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('dsh-plugin'))
  assert.equal(pkg.publishConfig.access, 'public')
  // Every path a packed install needs must survive `files`.
  for (const entry of ['lib', 'locale', 'docs', 'icon.svg', 'cordis.patch.yml', 'README.md', 'README.zh.md']) {
    assert.ok(pkg.files.includes(entry), 'files includes ' + entry)
  }
  assert.ok(statSync(join(root, 'LICENSE')).isFile())
  assert.ok(statSync(join(root, 'README.zh.md')).isFile())
  assert.ok(statSync(join(root, 'docs', 'THIRD-PARTY-NOTICES.md')).isFile())
})

test('the icon is a small self-contained svg with local references only', () => {
  const icon = readFileSync(join(root, 'icon.svg'), 'utf8')
  assert.ok(statSync(join(root, 'icon.svg')).size < 256 * 1024)
  assert.match(icon, /^<svg[\s>]/)
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /href=|<image|<script|foreignObject|<style/)
  // Any url() must be a local fragment reference (the ridge gradient).
  for (const match of icon.matchAll(/url\(([^)]*)\)/g)) {
    assert.ok(
      match[1].trim().replace(/^['"]|['"]$/g, '').startsWith('#'),
      'only local url(#id) references: ' + match[0],
    )
  }
})

test('the client module registers a settings section under the package name', () => {
  const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.match(source, /id: 'dsh-fingerprint-lab'/)
  assert.match(source, /require\('react'\)/)
  assert.match(source, /'settings\.section'/)
  assert.match(source, /id: 'dsh-fingerprint-lab',\s*\n\s*order: 45/)
  assert.match(source, /\/api\/local\/dsh-fingerprint-lab/)
  assert.match(source, /PREVIEW_KINDS = \['text', 'body', 'ua', 'headers'\]/)
  assert.match(source, /'\/preview'/)
  // The pre-0.3 slot no longer exists in the client slot map.
  assert.doesNotMatch(source, /settings\.plugins\.tab/)
})

test('the host half serves the panel API instead of a standalone page', () => {
  assert.equal(existsSync(join(root, 'lib', 'ui.html')), false, 'the standalone editor page is gone')
  const index = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
  assert.match(index, /from '\.\/routes\.js'/)
  assert.match(index, /ctx\.inject\(\['connection'\]/)
  assert.doesNotMatch(index, /webServer/)
  assert.doesNotMatch(index, /ui\.html/)

  const routes = readFileSync(join(root, 'lib', 'routes.js'), 'utf8')
  for (const path of ['/state', '/config', '/rules', '/preview', '/reset']) {
    assert.match(routes, new RegExp("API_PATH \\+ '" + path + "'"))
  }
})
