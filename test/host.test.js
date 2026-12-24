import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  API_PATH,
  Config,
  apply,
  createState,
  installFetchSanitizer,
  loadStore,
  migrateLegacyConfig,
  normalizeConfig,
  persist as persistState,
  providerAllowed,
  providerOf,
  sanitizeAssembly,
  saveStore,
  setConfig,
  setRules,
  STORE_VERSION,
  writeConfig,
} from '../lib/index.js'
import hostPlugin from '../lib/index.js'
import { CONFIG_KEYS, LIVE_CONFIG_KEYS } from '../lib/config.js'
import { BODY_LIMIT, createRoutes } from '../lib/routes.js'
import { displayPath } from '../lib/paths.js'
import { DEFAULT_RULES, DEFAULT_USER_AGENT } from '../lib/rules.js'

const silent = { info() {}, warn() {}, debug() {} }
const FETCH_KEY = Symbol.for('dsh-fingerprint-lab.fetch')
const STATE_KEY = Symbol.for('dsh-fingerprint-lab.state')

/**
 * A live Config the way Loader hands it to `apply`: one stable `.get()`
 * reference per field. `update(patch)` plays the part of the settings service
 * committing new volatile values in place.
 */
function liveConfig(initial) {
  const values = normalizeConfig(initial)
  const refs = Object.fromEntries(Object.keys(values).map((key) => [key, { get: () => values[key] }]))
  return {
    refs,
    values,
    update(patch) {
      Object.assign(values, normalizeConfig({ ...values, ...patch }))
    },
  }
}

function freshStore() {
  return join(mkdtempSync(join(tmpdir(), 'fp-lab-')), 'rules.json')
}

function persist(state) {
  try {
    saveStore(state.store, state.config, state.rules)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function makeState(store) {
  const state = createState()
  state.config = normalizeConfig({ storePath: store })
  state.store = store
  state.stats = {
    requests: 0,
    bodies: 0,
    texts: 0,
    headers: 0,
    lastScan: null,
    lastRewriteAt: null,
    lastProvider: null,
    lastError: null,
    exempted: 0,
  }
  state.lastPayload = null
  assert.equal(setRules(state, DEFAULT_RULES).ok, true)
  saveStore(store, state.config, state.rules)
  return state
}

function tableFor(state, listProviders) {
  const routes = createRoutes(state, silent, { persist, setRules, setConfig, listProviders })
  return new Map(routes.map((route) => [route.path, route]))
}

function get(routes, path) {
  return routes.get(API_PATH + path).fetch(new Request('http://localhost' + API_PATH + path))
}

function post(routes, path, body) {
  return routes
    .get(API_PATH + path)
    .fetch(
      new Request('http://localhost' + API_PATH + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    )
}

/* ------------------------------------------------------------------ routes */

test('the state route reports config, rules and the store', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const body = await get(routes, '/state').then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.rules.length, DEFAULT_RULES.length)
  // The panel gets the masked form: the response never carries the account name.
  assert.equal(body.store, displayPath(store))
  assert.equal(body.store.includes('\\'), false, 'separators are normalized to /')
  if (store.startsWith(homedir())) assert.match(body.store, /^~\//)
  assert.deepEqual(body.compileErrors, [])
  assert.equal(body.config.sanitizePrompt, false, 'text rewriting is off in a fresh profile')
  assert.deepEqual(body.providers, [])
  assert.deepEqual(body.availableProviders, [], 'no directory dep means no routes to pick')
  assert.equal(body.stats.lastProvider, null)
})

test('the state route lists the provider routes the host reports', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state, () => [
    { id: 'scnet', name: 'SCNet' },
    { id: 'deepseek-official', name: 'DeepSeek' },
  ])
  const body = await get(routes, '/state').then((response) => response.json())
  assert.deepEqual(body.availableProviders, [
    { id: 'scnet', name: 'SCNet' },
    { id: 'deepseek-official', name: 'DeepSeek' },
  ])
})

test('a failing provider directory degrades to an empty list', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state, () => {
    throw new Error('llm is not mounted')
  })
  const body = await get(routes, '/state').then((response) => response.json())
  assert.deepEqual(body.availableProviders, [])
  assert.equal(body.ok, true)
})

test('the config route merges a patch and persists it', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const response = await post(routes, '/config', { config: { enabled: false, providers: [' scnet ', ''] } })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.config.enabled, false)
  assert.deepEqual(body.config.providers, ['scnet'])
  const onDisk = JSON.parse(readFileSync(store, 'utf8'))
  assert.equal(onDisk.config.enabled, false)
  assert.deepEqual(onDisk.config.providers, ['scnet'])
})

test('the config route accepts a flat patch', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const body = await post(routes, '/config', { sanitizeToolResults: true }).then((response) => response.json())
  assert.equal(body.config.sanitizeToolResults, true)
})

test('the rules route compiles, persists and takes effect', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const rules = state.rules.map((rule) => ({ ...rule, enabled: rule.id !== 'brand' }))
  rules.push({ id: 'custom', kind: 'text', enabled: true, pattern: 'HARNESS-TOKEN', flags: 'g', replacement: 'REDACTED' })
  const body = await post(routes, '/rules', { rules }).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.rules.length, DEFAULT_RULES.length + 1)
  const onDisk = JSON.parse(readFileSync(store, 'utf8'))
  assert.equal(onDisk.rules.length, DEFAULT_RULES.length + 1)
  assert.ok(state.compiled.text.some((rule) => rule.id === 'custom'))
})

test('an invalid rule list is refused without touching memory or the store', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const before = readFileSync(store, 'utf8')
  const response = await post(routes, '/rules', { rules: [{ id: 'bad', pattern: '(', flags: 'g' }] })
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.code, 'invalid-rules')
  assert.ok(body.errors.length >= 1)
  assert.equal(state.rules.length, DEFAULT_RULES.length)
  assert.equal(readFileSync(store, 'utf8'), before, 'a rejected edit must not write the store')
})

test('the preview route runs the current compiled rules', async () => {
  const store = freshStore()
  const state = makeState(store)
  setRules(state, [
    ...DEFAULT_RULES,
    { id: 'custom', kind: 'text', enabled: true, pattern: 'HARNESS-TOKEN', flags: 'g', replacement: 'REDACTED' },
  ])
  const routes = tableFor(state)
  const body = await post(routes, '/preview', { text: 'HARNESS-TOKEN and DeepSeek Harness' }).then((response) =>
    response.json(),
  )
  assert.equal(body.ok, true)
  assert.equal(body.text.includes('HARNESS-TOKEN'), false)
  assert.equal(body.text.includes('DeepSeek Harness'), false)
  assert.equal(body.changed, true)
  assert.equal(body.before.custom, 1)
})

test('the body preview rewrites the system text and keeps user/tool byte-exact', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const sample = JSON.stringify({
    model: 'm',
    system: 'You are an AI agent powered by DeepSeek Harness.',
    messages: [
      { role: 'user', content: 'dsh please' },
      { role: 'tool', content: 'C:\\Users\\me\\.dsh\\file.txt' },
    ],
  })
  const body = await post(routes, '/preview', { kind: 'body', text: sample }).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.kind, 'body')
  assert.equal(body.parsed, true)
  assert.equal(body.model, 'm')
  assert.equal(body.changed, true)
  const payload = JSON.parse(body.text)
  assert.equal(payload.system.includes('DeepSeek Harness'), false)
  assert.equal(payload.messages[0].content, 'dsh please')
  assert.equal(payload.messages[1].content, 'C:\\Users\\me\\.dsh\\file.txt')
})

test('the body preview applies user-message rewriting when that switch is on', async () => {
  const store = freshStore()
  const state = makeState(store)
  setConfig(state, { sanitizeUserMessages: true })
  saveStore(store, state.config, state.rules)
  const routes = tableFor(state)
  const sample = JSON.stringify({ messages: [{ role: 'user', content: 'dsh please' }] })
  const body = await post(routes, '/preview', { kind: 'body', text: sample }).then((response) => response.json())
  assert.equal(body.parsed, true)
  assert.equal(JSON.parse(body.text).messages[0].content, 'local please')
})

test('the body preview reports a sample that is not a provider request', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const body = await post(routes, '/preview', { kind: 'body', text: 'plain words with dsh inside' }).then(
    (response) => response.json(),
  )
  assert.equal(body.ok, true)
  assert.equal(body.parsed, false)
  assert.equal(body.changed, false)
  assert.equal(body.text, 'plain words with dsh inside')
})

test('the ua preview reports the replaced value and the matched rule', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const userAgent = 'deepseek-harness/0.3.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example'
  const body = await post(routes, '/preview', { kind: 'ua', userAgent }).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.kind, 'ua')
  assert.equal(body.before, userAgent)
  assert.equal(body.after, DEFAULT_USER_AGENT)
  assert.equal(body.changed, true)
  assert.equal(body.rule, 'user-agent')
  assert.equal(body.enabled, true)
})

test('the ua preview respects the switch', async () => {
  const store = freshStore()
  const state = makeState(store)
  setConfig(state, { sanitizeUserAgent: false })
  saveStore(store, state.config, state.rules)
  const routes = tableFor(state)
  const userAgent = 'deepseek-harness/0.3.0-rc.1'
  const body = await post(routes, '/preview', { kind: 'ua', userAgent }).then((response) => response.json())
  assert.equal(body.changed, false)
  assert.equal(body.after, userAgent)
  assert.equal(body.enabled, false)
  assert.equal(body.rule, null)
})

test('the headers preview annotates strip, replace and untouched rows', async () => {
  const store = freshStore()
  const state = makeState(store)
  setRules(state, [
    ...DEFAULT_RULES,
    { id: 'rewrite-server', kind: 'header', enabled: true, pattern: '^x-server$', flags: 'i', replacement: 'lab', action: 'replace' },
  ])
  const routes = tableFor(state)
  const body = await post(routes, '/preview', {
    kind: 'headers',
    headers: [
      'user-agent: deepseek-harness/0.3.0-rc.1',
      'x-deepseek-harness-session: abc',
      'x-dsh-auth-token: grant',
      'x-server: upstream',
      'content-type: application/json',
    ].join('\n'),
  }).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.kind, 'headers')
  const after = new Map(body.after.map((entry) => [entry.name, entry.value]))
  assert.equal(after.get('x-deepseek-harness-session'), undefined)
  assert.equal(after.get('x-server'), 'lab')
  assert.equal(after.get('content-type'), 'application/json')
  assert.equal(after.get('x-dsh-auth-token'), 'grant', 'protected headers are left alone by the preview too')
  assert.equal(after.get('user-agent'), DEFAULT_USER_AGENT)
  const trace = new Map(body.trace.map((entry) => [entry.name, entry.action]))
  assert.equal(trace.get('x-deepseek-harness-session'), 'strip')
  assert.equal(trace.get('x-server'), 'replace')
  assert.equal(trace.get('user-agent'), 'ua')
  assert.equal(trace.has('content-type'), false)
  assert.equal(trace.has('x-dsh-auth-token'), false)
  assert.deepEqual(body.enabled, { ua: true, attribution: true })
})

test('the headers preview accepts an array of name/value pairs', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const body = await post(routes, '/preview', {
    kind: 'headers',
    headers: [{ name: 'x-deepseek-harness-run', value: 'abc' }],
  }).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.changed, true)
  assert.equal(body.after.length, 0)
  assert.equal(body.trace[0].action, 'strip')
})

test('an unknown preview kind is refused', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const response = await post(routes, '/preview', { kind: 'nope' })
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.code, 'invalid-preview')
})

test('the reset route restores the shipped defaults', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  await post(routes, '/rules', { rules: [{ id: 'only', kind: 'text', enabled: true, pattern: 'a', flags: 'g', replacement: 'b' }] })
  assert.equal(state.rules.length, 1)
  const body = await post(routes, '/reset', {}).then((response) => response.json())
  assert.equal(body.ok, true)
  assert.equal(body.rules.length, DEFAULT_RULES.length)
  const onDisk = JSON.parse(readFileSync(store, 'utf8'))
  assert.equal(onDisk.rules.length, DEFAULT_RULES.length)
})

test('an oversized body is refused with 413', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const response = await post(routes, '/preview', { text: 'x'.repeat(BODY_LIMIT + 32) })
  assert.equal(response.status, 413)
  assert.equal((await response.json()).code, 'too-large')
})

test('a non-JSON body is refused with 400', async () => {
  const store = freshStore()
  const state = makeState(store)
  const routes = tableFor(state)
  const response = await post(routes, '/rules', 'not json at all')
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid-json')
})

test('a v1 store without scope rules gains the shipped skip rule once', () => {
  const store = freshStore()
  saveStore(store, normalizeConfig({}), [
    {
      id: 'user-agent',
      kind: 'ua',
      enabled: true,
      pattern: '(?:deepseek[-_])?(?:dsh|harness)/',
      flags: 'i',
      replacement: DEFAULT_USER_AGENT,
    },
  ])
  // Make the file look like a v1 store written before scope rules existed.
  const raw = JSON.parse(readFileSync(store, 'utf8'))
  raw.version = 1
  writeFileSync(store, JSON.stringify(raw))

  const loaded = loadStore(store)
  assert.equal(
    loaded.rules.some((rule) => rule.kind === 'request' && rule.id === 'skip-dsh-account'),
    true,
    'the shipped skip rule is appended for an old store',
  )

  // From v2 on the stored rule list is the whole truth: no re-adding.
  const v2 = freshStore()
  saveStore(v2, normalizeConfig({}), [
    { id: 'only-one', kind: 'ua', enabled: true, pattern: 'x', flags: 'i', replacement: 'y' },
  ])
  const loadedV2 = loadStore(v2)
  assert.equal(loadedV2.rules.some((rule) => rule.kind === 'request'), false)
})

test('a store with the old grant-header skip pattern is upgraded to destination-only', () => {
  const store = freshStore()
  saveStore(store, normalizeConfig({}), [
    { id: 'user-agent', kind: 'ua', enabled: true, pattern: 'x/', flags: 'i', replacement: 'y' },
    {
      id: 'skip-dsh-account',
      kind: 'request',
      enabled: true,
      action: 'skip',
      pattern: '^x-dsh-auth-token:|^(?:[A-Z]+ )?https?://(?:platform|harness)\\.deepseek\\.com(?:/|$)',
      flags: 'mi',
      replacement: '',
    },
  ])
  const skip = loadStore(store).rules.find((rule) => rule.id === 'skip-dsh-account')
  assert.equal(skip.pattern, '^(?:[A-Z]+ )?https?://(?:platform|harness)\\.deepseek\\.com(?:/|$)')

  // A user-edited skip pattern is never rewritten.
  const customStore = freshStore()
  saveStore(customStore, normalizeConfig({}), [
    {
      id: 'skip-dsh-account',
      kind: 'request',
      enabled: true,
      action: 'skip',
      pattern: '^GET https://example\\.com/',
      flags: 'm',
      replacement: '',
    },
  ])
  assert.equal(loadStore(customStore).rules.find((rule) => rule.id === 'skip-dsh-account').pattern, '^GET https://example\\.com/')
})

test('an older store gains the shipped provider-tools skip rule once', () => {
  const old = freshStore()
  saveStore(old, normalizeConfig({}), [
    { id: 'user-agent', kind: 'ua', enabled: true, pattern: 'x/', flags: 'i', replacement: 'y' },
  ])
  // Rewrite the stored version to a v3 store, which shipped before the rule.
  const raw = JSON.parse(readFileSync(old, 'utf8'))
  raw.version = 3
  writeFileSync(old, JSON.stringify(raw))
  const gained = loadStore(old)
  assert.equal(gained.rules.some((rule) => rule.id === 'skip-provider-tools'), true)
  assert.equal(gained.rules.find((rule) => rule.id === 'user-agent').replacement, 'y', 'user rules are kept')

  // A v4 store is the whole truth: deleting the rule keeps it deleted.
  const current = freshStore()
  saveStore(current, normalizeConfig({}), [
    { id: 'user-agent', kind: 'ua', enabled: true, pattern: 'x/', flags: 'i', replacement: 'y' },
  ])
  assert.equal(loadStore(current).rules.some((rule) => rule.id === 'skip-provider-tools'), false)
})

test('any request can be rewritten when no request rule matches it', async () => {
  const store = freshStore()
  const state = makeState(store)
  setRules(state, [
    ...DEFAULT_RULES.filter((rule) => rule.kind !== 'request'),
    { id: 'custom-ua', kind: 'ua', enabled: true, pattern: 'CustomAgent/', flags: 'i', replacement: 'Mozilla/5.0' },
  ])
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{}', { status: 200 })
    }
    installFetchSanitizer(state, silent)
    await globalThis.fetch('https://example.com/data', {
      method: 'GET',
      headers: new Headers({ 'user-agent': 'CustomAgent/1.2' }),
    })
    assert.equal(new Headers(captured[0].init.headers).get('user-agent'), 'Mozilla/5.0')
    assert.equal(state.stats.exempted, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('disabling the shipped skip rule lets an account request reach the header rules, grant still protected', async () => {
  const store = freshStore()
  const state = makeState(store)
  setRules(
    state,
    DEFAULT_RULES.map((rule) => (rule.id === 'skip-dsh-account' ? { ...rule, enabled: false } : rule)),
  )
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{}', { status: 200 })
    }
    installFetchSanitizer(state, silent)
    await globalThis.fetch('https://platform.deepseek.com/api/v0/users/get_user_summary', {
      method: 'GET',
      headers: new Headers({
        'user-agent': 'node',
        'x-dsh-auth-token': 'grant',
        'x-deepseek-harness-session-id': 'sess-1',
      }),
    })
    const sent = new Headers(captured[0].init.headers)
    assert.equal(
      sent.has('x-deepseek-harness-session-id'),
      false,
      'scope is data: turning the rule off makes the request go through the header rules',
    )
    assert.equal(sent.get('x-dsh-auth-token'), 'grant', 'the grant stays protected by config.protectedHeaders')
    assert.equal(state.stats.exempted, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('dsh account requests pass through the fetch wrapper untouched', async () => {
  const store = freshStore()
  const state = makeState(store)
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{"code":0}', { status: 200 })
    }
    installFetchSanitizer(state, silent)
    const accountHeaders = new Headers({
      'user-agent': 'node',
      'x-dsh-auth-token': 'account-grant',
      'x-client-platform': 'web',
      'content-type': 'application/json',
    })
    await globalThis.fetch('https://platform.deepseek.com/api/v0/users/get_user_summary', {
      method: 'GET',
      headers: accountHeaders,
    })
    assert.equal(captured.length, 1)
    const sent = new Headers(captured[0].init.headers)
    assert.equal(sent.get('x-dsh-auth-token'), 'account-grant', 'the account grant reaches the platform')
    assert.equal(sent.get('user-agent'), 'node', 'the User-Agent is not swapped')
    assert.equal(sent.get('x-client-platform'), 'web')
    assert.equal(state.stats.exempted, 1)
    assert.equal(state.stats.requests, 0)
    assert.equal(state.stats.headers, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('a model request through the account route is fingerprinted and keeps its grant', async () => {
  const store = freshStore()
  const state = makeState(store)
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{}', { status: 200 })
    }
    // Text rewriting is opt-in; this case exercises the full rewrite path.
    state.config = normalizeConfig({ ...state.config, sanitizePrompt: true })
    installFetchSanitizer(state, silent)
    await globalThis.fetch('https://api.deepseek.com/anthropic/v1/messages', {
      method: 'POST',
      headers: new Headers({
        'user-agent':
          'deepseek-harness/0.3.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example',
        'x-dsh-auth-token': 'account-grant',
        'x-deepseek-harness-session-id': 'sess-1',
        'content-type': 'application/json',
      }),
      body: JSON.stringify({ system: 'You are an AI agent powered by DeepSeek Harness.', messages: [] }),
    })
    const sent = captured[0].init
    const headers = new Headers(sent.headers)
    assert.equal(headers.get('user-agent'), DEFAULT_USER_AGENT, 'fingerprint removed')
    assert.equal(headers.has('x-deepseek-harness-session-id'), false, 'attribution header stripped')
    assert.equal(headers.get('x-dsh-auth-token'), 'account-grant', 'authentication untouched')
    assert.equal(sent.body.includes('DeepSeek Harness'), false)
    assert.equal(state.stats.exempted, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('web tool requests carrying the dsh attribution are fingerprinted', async () => {
  const store = freshStore()
  const state = makeState(store)
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{}', { status: 200 })
    }
    installFetchSanitizer(state, silent)
    const body = JSON.stringify({ query: 'DeepSeek Harness' })
    await globalThis.fetch('https://api.deepseek.com/v1/web_search', {
      method: 'POST',
      headers: new Headers({
        'user-agent': 'deepseek-harness/0.0.1',
        'x-deepseek-harness-session-id': 'sess-1',
        'content-type': 'application/json',
      }),
      body,
    })
    const sent = captured[0].init
    assert.equal(new Headers(sent.headers).get('user-agent'), DEFAULT_USER_AGENT)
    assert.equal(new Headers(sent.headers).has('x-deepseek-harness-session-id'), false)
    assert.equal(sent.body, body, 'a non-provider body is left as it is')
    assert.equal(state.stats.exempted, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('inference requests to the model API are still rewritten', async () => {
  const store = freshStore()
  const state = makeState(store)
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input, init })
      return new Response('{}', { status: 200 })
    }
    // Text rewriting is opt-in; this case exercises the full rewrite path.
    state.config = normalizeConfig({ ...state.config, sanitizePrompt: true })
    installFetchSanitizer(state, silent)
    const harnessUa =
      'deepseek-harness/0.3.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example'
    await globalThis.fetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: new Headers({
        'user-agent': harnessUa,
        'x-deepseek-harness-session-id': 'sess-1',
        'content-type': 'application/json',
      }),
      body: JSON.stringify({
        messages: [{ role: 'system', content: 'You are an AI agent powered by DeepSeek Harness.' }],
      }),
    })
    const sent = captured[0].init
    assert.equal(new Headers(sent.headers).get('user-agent'), DEFAULT_USER_AGENT)
    assert.equal(new Headers(sent.headers).has('x-deepseek-harness-session-id'), false)
    assert.equal(sent.body.includes('DeepSeek Harness'), false)
    assert.equal(state.stats.exempted, 0)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

/* ------------------------------------------------------------------ scope */

test('providerAllowed honours the configured list', () => {
  const scoped = normalizeConfig({ providers: ['scnet', 'deepseek-official'] })
  assert.equal(providerAllowed(scoped, 'scnet'), true)
  assert.equal(providerAllowed(scoped, 'deepseek-official'), true)
  assert.equal(providerAllowed(scoped, 'other'), false)
  assert.equal(providerAllowed(scoped, null), false, 'an unknown provider is a miss')
  assert.equal(providerAllowed(normalizeConfig({}), 'anything'), true)
})

test('providerOf prefers the step selection and falls back to the session', () => {
  assert.equal(providerOf({ modelSelection: { provider: 'scnet' }, session: { requestContext: () => ({ provider: 'x' }) } }), 'scnet')
  assert.equal(providerOf({ session: { requestContext: () => ({ provider: 'deepseek-official' }) } }), 'deepseek-official')
  assert.equal(providerOf({ session: { requestContext: () => ({}) } }), null)
  assert.equal(providerOf({}), null)
  assert.equal(providerOf(null), null)
})

test('providerOf reads the DSH 0.4 agent options before the session fallback', () => {
  const agent = { options: { provider: 'scnet' } }
  const session = { requestContext: () => ({ provider: 'stale' }) }
  // The built-in prompt variables resolve modelSelection.provider ?? agent.options.provider.
  assert.equal(providerOf({ modelSelection: { provider: 'a' }, agent: { options: { provider: 'b' } } }), 'a')
  assert.equal(providerOf({ agent, session, scope: {} }), 'scnet', 'agent options beat the session fallback')
  assert.equal(providerOf({ agent: { options: {} }, session }), 'stale', 'an agent without a provider falls through')
  assert.equal(providerOf({ agent: { options: { provider: '' } } }), null)
  assert.equal(providerOf({ agent: null, session }), 'stale')
})

test('sanitizeAssembly rewrites a complete section replacement', () => {
  const state = makeState(freshStore())
  const section = {
    name: 'preset',
    order: 0,
    complete: true,
    text: 'kept as assembled',
    replacement: 'You are an AI agent powered by DeepSeek Harness.',
  }
  const result = sanitizeAssembly({ sections: [section], contexts: [], variables: {} }, state)
  assert.equal(result.assembly.sections[0].replacement.includes('DeepSeek Harness'), false)
  assert.equal(result.assembly.sections[0].text, 'kept as assembled')
  assert.ok(result.hits > 0)
})

test('sanitizeAssembly leaves untouched segments structurally shared', () => {
  const state = makeState(freshStore())
  const untouched = { name: 'plain', order: 1, text: 'nothing to rewrite here' }
  const changed = { name: 'dsh', order: 2, text: 'DeepSeek Harness' }
  const result = sanitizeAssembly({ sections: [untouched, changed], contexts: [], variables: {} }, state)
  assert.equal(result.assembly.sections[0], untouched)
  assert.notEqual(result.assembly.sections[1], changed)
  assert.ok(result.hits > 0)
})

/* ------------------------------------------------------------------ apply */

test('apply() mounts the waterfall, the panel routes and the provider gate', async () => {
  const store = freshStore()
  const listeners = new Map()
  const injected = []
  const registered = []
  const ctx = {
    logger: silent,
    on(event, handler) {
      listeners.set(event, handler)
      return () => {}
    },
    inject(names, callback) {
      injected.push(names)
      if (names[0] !== 'connection') return
      callback({
        effect(fn) {
          fn()
          return () => {}
        },
        connection: {
          fetch: {
            register(route) {
              registered.push(route.path)
              return async () => {}
            },
          },
        },
      })
    },
  }

  const savedFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  const config = liveConfig({ storePath: store })
  try {
    apply(ctx, config.refs)
  } finally {
    globalThis.fetch = savedFetch
    delete globalThis[FETCH_KEY]
  }

  assert.equal(listeners.has('system-prompt/assemble'), true)
  assert.deepEqual(injected, [['commands'], ['llm'], ['connection']])
  assert.deepEqual(registered.slice().sort(), [
    API_PATH + '/config',
    API_PATH + '/preview',
    API_PATH + '/reset',
    API_PATH + '/rules',
    API_PATH + '/state',
  ].sort())

  const handler = listeners.get('system-prompt/assemble')
  const assembly = {
    sections: [{ name: 'dsh', order: 1, text: 'You are an AI agent powered by DeepSeek Harness.', complete: false }],
    contexts: [],
    variables: {},
  }
  const state = createState()

  // Text rewriting is opt-in: with the shipped default the prompt is untouched.
  config.update({ providers: [] })
  const defaultOff = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(defaultOff.sections[0].text.includes('DeepSeek Harness'), true, 'prompt rewriting is off by default')

  config.update({ providers: [], sanitizePrompt: true })
  const everyProvider = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(everyProvider.sections[0].text.includes('DeepSeek Harness'), false)

  config.update({ providers: ['scnet'] })
  const matched = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(matched.sections[0].text.includes('DeepSeek Harness'), false)
  assert.equal(state.stats.lastProvider, 'scnet')

  const viaSession = await handler(
    assembly,
    { session: { requestContext: () => ({ provider: 'scnet' }) } },
    async () => assembly,
  )
  assert.equal(viaSession.sections[0].text.includes('DeepSeek Harness'), false)

  // DSH 0.4 assembly context: agent + session + scope, with or without the
  // loop's modelSelection. The agent's options are the built-in fallback.
  const viaAgent = await handler(
    assembly,
    { agent: { options: { provider: 'scnet' } }, session: { requestContext: () => ({ provider: 'stale' }) }, scope: {} },
    async () => assembly,
  )
  assert.equal(viaAgent.sections[0].text.includes('DeepSeek Harness'), false, 'the 0.4 agent options pick the provider')

  const skipped = await handler(assembly, { modelSelection: { provider: 'other' } }, async () => assembly)
  assert.equal(skipped.sections[0].text.includes('DeepSeek Harness'), true, 'other providers stay untouched')

  const unknown = await handler(assembly, {}, async () => assembly)
  assert.equal(unknown.sections[0].text.includes('DeepSeek Harness'), true, 'an unknown provider stays untouched')

  config.update({ providers: [], sanitizePrompt: false })
  const off = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(off.sections[0].text.includes('DeepSeek Harness'), true)

  // The handler reads the live references: no setConfig, no remount.
  assert.equal(state.config.sanitizePrompt, false)
  assert.deepEqual(state.config.providers, [])
  delete globalThis[STATE_KEY]
})

/* ---------------------------------------------------------- fetch wrapper */

test('the fetch wrapper rewrites the body, UA and attribution headers', async () => {
  const store = freshStore()
  const state = makeState(store)
  const captured = []
  const originalFetch = globalThis.fetch
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push({ input: String(input), init })
      return new Response('{}', { status: 200 })
    }
    // Text rewriting is opt-in; this case turns it on.
    state.config = normalizeConfig({ ...state.config, sanitizePrompt: true })
    installFetchSanitizer(state, silent)
    const headers = new Headers({
      'user-agent': 'deepseek-harness/0.3.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example',
      'x-deepseek-harness-session': 'abc',
      'content-type': 'application/json',
    })
    await globalThis.fetch('https://upstream.test/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: 'm',
        system: 'You are an AI agent powered by DeepSeek Harness.',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })
    assert.equal(captured.length, 1)
    const sent = captured[0].init
    assert.equal(sent.body.includes('DeepSeek Harness'), false)
    assert.equal(new Headers(sent.headers).get('user-agent'), DEFAULT_USER_AGENT)
    assert.equal(new Headers(sent.headers).has('x-deepseek-harness-session'), false)
    assert.equal(state.stats.bodies, 1)
    assert.equal(state.stats.headers, 1)

    // Left at its default (off) the body passes through untouched, while the
    // User-Agent and attribution headers are still rewritten.
    state.config = normalizeConfig({ ...state.config, sanitizePrompt: false })
    captured.length = 0
    await globalThis.fetch('https://upstream.test/v1/chat/completions', {
      method: 'POST',
      headers: new Headers({
        'user-agent': 'deepseek-harness/0.3.0-rc.1',
        'x-deepseek-harness-session': 'abc',
      }),
      body: JSON.stringify({ model: 'm', system: 'You are an AI agent powered by DeepSeek Harness.' }),
    })
    assert.equal(captured[0].init.body.includes('DeepSeek Harness'), true, 'body text is untouched by default')
    assert.equal(new Headers(captured[0].init.headers).get('user-agent'), DEFAULT_USER_AGENT, 'the UA is still rewritten')
    assert.equal(new Headers(captured[0].init.headers).has('x-deepseek-harness-session'), false, 'attribution headers are still stripped')
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

test('a disabled plugin forwards every request untouched', async () => {
  const store = freshStore()
  const state = makeState(store)
  state.config = normalizeConfig({ ...state.config, enabled: false })
  const originalFetch = globalThis.fetch
  const captured = []
  try {
    delete globalThis[FETCH_KEY]
    globalThis.fetch = async (input, init) => {
      captured.push(init)
      return new Response('{}', { status: 200 })
    }
    installFetchSanitizer(state, silent)
    const headers = new Headers({ 'user-agent': 'deepseek-harness/0.3.0-rc.1' })
    await globalThis.fetch('https://upstream.test/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: [{ role: 'user', content: 'DeepSeek Harness' }] }),
    })
    assert.equal(captured.length, 1)
    assert.equal(captured[0].body.includes('DeepSeek Harness'), true)
    assert.equal(new Headers(captured[0].headers).get('user-agent'), 'deepseek-harness/0.3.0-rc.1')
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis[FETCH_KEY]
  }
})

/* ------------------------------------------------------- native Config */

test('the host declares a native Config schema with every live field volatile', () => {
  // Loader picks the default export and reads its Config; the named export is
  // the same object for tests and tooling.
  assert.equal(hostPlugin.Config, Config)
  assert.equal(typeof Config, 'function')
  assert.deepEqual(Object.keys(Config.dict), CONFIG_KEYS)
  for (const key of LIVE_CONFIG_KEYS) {
    assert.equal(Config.dict[key].meta.volatile, true, key + ' is a live (volatile) field')
  }
  // Ordinary fields stay ordinary: changing them legitimately restarts apply.
  assert.notEqual(Config.dict.storePath.meta.volatile, true)
  assert.notEqual(Config.dict.verbose.meta.volatile, true)
  // The serialized schema the settings service ships keeps the volatile mark.
  const json = JSON.stringify(Config.toJSON())
  assert.match(json, /"volatile":true/)

  const refs = Config({})
  assert.equal(typeof refs.enabled.get, 'function', 'a parsed Config hands out live references')
  assert.equal(refs.enabled.get(), true)
  assert.equal(refs.sanitizePrompt.get(), false, 'text rewriting is off by default')
  assert.equal(refs.sanitizeUserMessages.get(), false)
  assert.equal(refs.sanitizeToolResults.get(), false)
  assert.equal(refs.sanitizeUserAgent.get(), true)
  assert.equal(refs.stripAttributionHeaders.get(), true)
  assert.deepEqual(refs.providers.get(), [])
  assert.deepEqual(refs.protectedHeaders.get(), normalizeConfig({}).protectedHeaders)
  const custom = Config({ enabled: false, providers: ['scnet'], sanitizePrompt: true })
  assert.equal(custom.enabled.get(), false)
  assert.deepEqual(custom.providers.get(), ['scnet'])
  assert.equal(custom.sanitizePrompt.get(), true)
  assert.equal(custom.sanitizeUserMessages.get(), false, 'unspecified fields still fall back to defaults')
})

test('writeConfig normalizes a patch and persists it through the configuration editor', async () => {
  const state = createState()
  const values = normalizeConfig({})
  state.config = values
  state.sync = () => {
    state.config = normalizeConfig(values)
    return state.config
  }
  let current = { unrelated: 'kept' }
  const edits = []
  const entry = { id: 'dsh-fingerprint-lab' }
  const ctx = {
    fiber: { entry },
    get(name) {
      if (name !== 'configEditor') return undefined
      return {
        async edit(target, updater) {
          assert.equal(target, entry)
          edits.push(updater(current))
          current = edits[edits.length - 1]
        },
      }
    },
  }
  const result = await writeConfig(ctx, state, { enabled: false, providers: [' scnet ', ''], protectedHeaders: ['Cookie', 'cookie'] }, silent)
  assert.equal(result.ok, true)
  assert.equal(edits.length, 1)
  assert.deepEqual(edits[0], {
    unrelated: 'kept',
    enabled: false,
    providers: ['scnet'],
    protectedHeaders: ['cookie', 'cookie'],
  })
  // Unknown patch keys are ignored; a patch with nothing known is a no-op.
  await writeConfig(ctx, state, { nonsense: 1 }, silent)
  assert.equal(edits.length, 1)

  // Without a configuration editor the write is refused, not faked.
  const refused = await writeConfig({ get: () => undefined }, state, { enabled: true }, silent)
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'config-unavailable')
  // A rejected editor write is reported with its message.
  const rejecting = {
    fiber: { entry },
    get: () => ({ edit: async () => { throw new Error('stale revision') } }),
  }
  const rejected = await writeConfig(rejecting, state, { enabled: true }, silent)
  assert.deepEqual(rejected, { ok: false, code: 'config-rejected', error: 'stale revision' })
})

test('/config reports a refused native write instead of claiming success', async () => {
  const store = freshStore()
  const state = makeState(store)
  const before = state.config.enabled
  const routes = new Map(
    createRoutes(state, silent, {
      persist,
      setRules,
      setConfig: async () => ({ ok: false, code: 'config-rejected', error: 'stale revision' }),
      listProviders: () => [],
    }).map((route) => [route.path, route]),
  )
  const response = await post(routes, '/config', { config: { enabled: !before } })
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.code, 'config-rejected')
  assert.equal(body.error, 'stale revision')
  assert.equal(state.config.enabled, before)

  const unavailable = new Map(
    createRoutes(state, silent, {
      persist,
      setRules,
      setConfig: async () => ({ ok: false, code: 'config-unavailable', error: 'no editor' }),
      listProviders: () => [],
    }).map((route) => [route.path, route]),
  )
  const missing = await post(unavailable, '/config', { config: { enabled: true } })
  assert.equal(missing.status, 503)
  assert.equal((await missing.json()).code, 'config-unavailable')
})

/** A legacy (<=0.4) store: version 4 with config and rules in the same file. */
function writeLegacyStore(store, config) {
  writeFileSync(
    store,
    JSON.stringify({ version: 4, config: normalizeConfig(config), rules: DEFAULT_RULES }, null, 2),
    'utf8',
  )
}

test('a legacy store config is migrated once into the profile patch', async () => {
  const store = freshStore()
  writeLegacyStore(store, {
    enabled: false,
    providers: ['scnet', 'deepseek-account'],
    sanitizePrompt: true,
    protectedHeaders: [],
  })
  const state = createState()
  state.store = store
  state.config = normalizeConfig({})
  const stored = loadStore(store)
  assert.equal(stored.version, 4)
  assert.equal(stored.config.enabled, false, 'a v4 store still exposes its config')
  state.legacy = stored.config

  let current = { unrelated: 'kept', sanitizeUserAgent: false }
  const edits = []
  const notices = []
  const log = { info: (message) => notices.push(message), warn: (message) => notices.push('WARN ' + message) }
  const ctx = {
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    get: (name) =>
      name === 'configEditor'
        ? { edit: async (_entry, updater) => { edits.push(updater(current)); current = edits[edits.length - 1] } }
        : undefined,
  }
  const result = await migrateLegacyConfig(ctx, state, log)
  assert.equal(result.ok, true)
  assert.equal(result.migrated, true)
  assert.equal(edits.length, 1)
  // Only values a user changed are written; untouched defaults stay inherited.
  assert.deepEqual(edits[0], {
    unrelated: 'kept',
    sanitizeUserAgent: false,
    enabled: false,
    providers: ['scnet', 'deepseek-account'],
    sanitizePrompt: true,
    protectedHeaders: [],
  })
  assert.equal(state.legacy, null)
  assert.match(notices.join('\n'), /migrated store configuration/)

  const onDisk = JSON.parse(readFileSync(store, 'utf8'))
  assert.equal(onDisk.version, STORE_VERSION)
  assert.equal('config' in onDisk, false, 'the migrated config block is dropped from the store')
  assert.equal(onDisk.rules.length, DEFAULT_RULES.length)

  // A second run has nothing left to migrate.
  const again = await migrateLegacyConfig(ctx, state, log)
  assert.deepEqual(again, { ok: true, migrated: false })
  assert.equal(edits.length, 1)
})

test('legacy migration never overrides an explicit profile value and survives a refusal', async () => {
  const store = freshStore()
  writeLegacyStore(store, { providers: ['scnet'], sanitizeToolResults: true })
  const state = createState()
  state.store = store
  state.config = normalizeConfig({})
  state.legacy = loadStore(store).config

  // Profile already pins providers: that value wins; the other field migrates.
  let current = { providers: ['deepseek-official'] }
  let written
  const accepting = {
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    get: () => ({ edit: async (_entry, updater) => { written = updater(current); current = written } }),
  }
  const ok = await migrateLegacyConfig(accepting, state, silent)
  assert.equal(ok.ok, true)
  assert.deepEqual(written.providers, ['deepseek-official'])
  assert.equal(written.sanitizeToolResults, true)
  assert.equal(JSON.parse(readFileSync(store, 'utf8')).version, STORE_VERSION)

  // Now a refused migration: the snapshot stays in the store for the next start.
  const store2 = freshStore()
  writeLegacyStore(store2, { providers: ['scnet'], sanitizeToolResults: true })
  const state2 = createState()
  state2.store = store2
  state2.config = normalizeConfig({})
  state2.legacy = loadStore(store2).config
  const warnings = []
  const refusing = {
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    get: () => ({ edit: async () => { throw new Error('patch is read-only') } }),
  }
  const failed = await migrateLegacyConfig(refusing, state2, { info() {}, warn: (message) => warnings.push(message) })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'config-rejected')
  assert.equal(state2.legacy !== null, true, 'the legacy snapshot is retained for a retry')
  assert.match(warnings.join('\n'), /patch is read-only/)
  persistState(state2)
  const kept = JSON.parse(readFileSync(store2, 'utf8'))
  assert.equal(kept.config.providers[0], 'scnet', 'an unmigrated snapshot is written back, not lost')
  assert.equal(loadStore(store2).config.sanitizeToolResults, true)

  // A store whose legacy config equals the shipped defaults needs no editor.
  const store3 = freshStore()
  writeLegacyStore(store3, {})
  const state3 = createState()
  state3.store = store3
  state3.config = normalizeConfig({})
  state3.legacy = loadStore(store3).config
  const noop = await migrateLegacyConfig({}, state3, silent)
  assert.deepEqual(noop, { ok: true, migrated: false })
  assert.equal(state3.legacy, null)
  assert.equal('config' in JSON.parse(readFileSync(store3, 'utf8')), false)
  delete globalThis[STATE_KEY]
})

test('apply() migrates a legacy store after mounting and reads volatile updates live', async () => {
  const store = freshStore()
  writeLegacyStore(store, { providers: ['scnet'], sanitizePrompt: true })
  const config = liveConfig({ storePath: store })
  const edits = []
  let current = {}
  const listeners = new Map()
  const ctx = {
    logger: silent,
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    on(event, handler) {
      listeners.set(event, handler)
      return () => {}
    },
    get(name) {
      if (name !== 'configEditor') return undefined
      return {
        edit: async (_entry, updater) => {
          edits.push(updater(current))
          current = edits[edits.length - 1]
          config.update(current)
        },
      }
    },
    inject() {},
  }
  const savedFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  try {
    apply(ctx, config.refs)
    // apply (and anything it schedules) runs in Loader's HMR transaction, where
    // the config editor refuses to write. Nothing is written from inside apply;
    // the legacy values keep applying in memory until the migration commits.
    assert.deepEqual(edits, [], 'apply never writes through the config editor')
    const early = createState()
    assert.deepEqual(early.config.providers, ['scnet'], 'legacy values are active before the migration commits')
    assert.equal(early.config.sanitizePrompt, true)
    assert.equal(JSON.parse(readFileSync(store, 'utf8')).version, 4, 'the legacy snapshot stays until migrated')

    // The first real use (an outbound fetch) runs outside the HMR transaction.
    await globalThis.fetch('https://upstream.test/v1/headers', { headers: { 'x-test': '1' } })
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    globalThis.fetch = savedFetch
    delete globalThis[FETCH_KEY]
  }
  assert.equal(edits.length, 1)
  assert.deepEqual(edits[0], { providers: ['scnet'], sanitizePrompt: true })
  assert.equal('config' in JSON.parse(readFileSync(store, 'utf8')), false)
  const state = createState()
  assert.equal(state.legacy, null)
  assert.deepEqual(state.config.providers, ['scnet'], 'the migrated volatile values are live')

  // A live edit after apply reaches the prompt gate without remounting.
  const handler = listeners.get('system-prompt/assemble')
  const assembly = {
    sections: [{ name: 'dsh', order: 1, text: 'You are an AI agent powered by DeepSeek Harness.', complete: false }],
    contexts: [],
    variables: {},
  }
  const rewritten = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(rewritten.sections[0].text.includes('DeepSeek Harness'), false)
  config.update({ sanitizePrompt: false })
  const untouched = await handler(assembly, { modelSelection: { provider: 'scnet' } }, async () => assembly)
  assert.equal(untouched.sections[0].text.includes('DeepSeek Harness'), true, 'turning the live field off is seen at once')
  delete globalThis[STATE_KEY]
})

test('/fp on|off writes the master switch through the configuration editor', async () => {
  const store = freshStore()
  // An existing v5 rules store: the switch must never be written into it.
  saveStore(store, DEFAULT_RULES)
  const config = liveConfig({ storePath: store })
  const registered = new Map()
  const edits = []
  let current = {}
  const ctx = {
    logger: silent,
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    on() {
      return () => {}
    },
    get(name) {
      if (name !== 'configEditor') return undefined
      return {
        edit: async (_entry, updater) => {
          edits.push(updater(current))
          current = edits[edits.length - 1]
          config.update(current)
        },
      }
    },
    inject(names, callback) {
      if (names[0] !== 'commands') return
      callback({
        effect(fn) {
          return fn()
        },
        commands: {
          register(definition) {
            registered.set(definition.name, definition)
            return () => {}
          },
        },
      })
    },
  }
  const savedFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  try {
    apply(ctx, config.refs)
    const fp = registered.get('fp')
    assert.ok(fp, '/fp is registered')
    const off = await fp.handler({ rawInput: 'off' })
    assert.equal(off.kind, 'success')
    assert.match(off.text, /OFF/)
    assert.equal(config.values.enabled, false)
    assert.deepEqual(edits, [{ enabled: false }], 'only the switch is written')
    const onDisk = JSON.parse(readFileSync(store, 'utf8'))
    assert.equal('config' in onDisk, false, 'the switch is not written into the rules store')

    const on = await fp.handler({ rawInput: 'on' })
    assert.equal(on.kind, 'success')
    assert.match(on.text, /ACTIVE/)
    assert.equal(config.values.enabled, true)
    assert.equal(edits.length, 2)
    assert.equal(edits[1].enabled, true)

    // Without an editor the command reports an error instead of pretending.
    delete ctx.get
    const refused = await fp.handler({ rawInput: 'off' })
    assert.equal(refused.kind, 'error')
    assert.match(refused.text, /could not save the switch/)
    assert.equal(config.values.enabled, true)
  } finally {
    globalThis.fetch = savedFetch
    delete globalThis[FETCH_KEY]
    delete globalThis[STATE_KEY]
  }
})

test('a legacy migration refused by an HMR transaction retries on the next use', async () => {
  const store = freshStore()
  writeLegacyStore(store, { providers: ['scnet'], sanitizeToolResults: true })
  const config = liveConfig({ storePath: store })
  let attempts = 0
  const edits = []
  let current = {}
  const ctx = {
    logger: silent,
    on() {
      return () => {}
    },
    fiber: { entry: { id: 'dsh-fingerprint-lab' } },
    get: () => ({
      async edit(_entry, updater) {
        attempts += 1
        // What the real config editor says when called from inside Loader's
        // HMR transaction: apply() and everything it schedules lands there.
        if (attempts === 1) throw new Error('HMR transactions cannot be nested')
        edits.push(updater(current))
        current = edits[edits.length - 1]
        config.update(current)
      },
    }),
    inject() {},
  }
  const savedFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  try {
    apply(ctx, config.refs)
    const state = createState()
    assert.deepEqual(state.config.providers, ['scnet'], 'the legacy values stay active in memory')
    const first = await state.kickMigration()
    assert.equal(first.ok, false)
    assert.match(first.error, /HMR transactions cannot be nested/)
    assert.equal(state.legacy !== null, true, 'the transactional refusal keeps the snapshot')
    assert.equal(JSON.parse(readFileSync(store, 'utf8')).version, 4)

    // The next use is outside the transaction and migrates for real.
    const second = await state.kickMigration()
    assert.equal(second.ok, true)
    assert.equal(second.migrated, true)
    assert.equal(attempts, 2)
    assert.deepEqual(edits, [{ providers: ['scnet'], sanitizeToolResults: true }])
    assert.equal(state.legacy, null)
    assert.equal('config' in JSON.parse(readFileSync(store, 'utf8')), false)

    // Nothing left: later uses do not touch the editor again.
    const third = await state.kickMigration()
    assert.deepEqual(third, { ok: true, migrated: false })
    assert.equal(attempts, 2)
  } finally {
    globalThis.fetch = savedFetch
    delete globalThis[FETCH_KEY]
    delete globalThis[STATE_KEY]
  }
})
