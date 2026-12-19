import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_RULES,
  DEFAULT_USER_AGENT,
  compileRules,
  describeRequest,
  normalizeRule,
  requestDecision,
  sanitizeBody,
  sanitizeHeaders,
  sanitizeText,
  scanText,
} from '../lib/rules.js'

const CONFIG = {
  sanitizePrompt: true,
  sanitizeUserMessages: false,
  sanitizeToolResults: false,
  sanitizeUserAgent: true,
  stripAttributionHeaders: true,
}

const compiled = compileRules(DEFAULT_RULES)

test('the shipped defaults scrub tokens without rewriting whole sentences', () => {
  // The lean default set keeps the identity and path rules and drops the
  // cosmetic sentence rewrites: prose stays the author's, only the fingerprint
  // tokens inside it change.
  const input =
    'Tokens prefixed with @ are paths the user explicitly referenced.\n' +
    'Relative paths resolve from the workspace root; absolute paths identify files or directories on the dsh.'
  const result = sanitizeText(input, compiled)
  assert.equal(result.text.startsWith('Tokens prefixed with @ are paths the user explicitly referenced.'), true)
  assert.equal(/\bdsh\b/i.test(result.text), false, result.text)
  for (const id of ['reference-rules', 'dsh-rules', 'gui-paragraph', 'checkout-line', 'webgui-line']) {
    assert.equal(DEFAULT_RULES.some((rule) => rule.id === id), false, id + ' is no longer shipped')
  }
})

test('drops the identity sentence and scrubs the GUI brand token', () => {
  const input =
    'You are an AI agent powered by DeepSeek Harness. Use tools well.\n' +
    'You are interacting with the user through the DeepSeek Harness Web GUI whose URL the runtime context names.'
  const result = sanitizeText(input, compiled)
  assert.equal(result.text.includes('powered by'), false)
  assert.equal(result.text.includes('DeepSeek Harness Web GUI'), false)
  assert.equal(result.text.includes('local Web GUI'), true)
  assert.equal(result.text.includes('Use tools well.'), true)
})

test('scrubs dsh tokens, env names and dsh paths', () => {
  const input =
    'Current DSH file policy: danger-full-access. HOST=dsh. Path C:\\Users\\me\\.dsh\\config.json and C:\\Program Files\\DeepSeek Harness\\resources\\app.asar\\x.js'
  const result = sanitizeText(input, compiled)
  assert.equal(/\bdsh\b/i.test(result.text), false, result.text)
  assert.equal(result.text.includes('DSH file policy'), false)
  assert.equal(result.text.includes('.dsh'), false)
  assert.equal(result.text.includes('app.asar'), false)
  assert.equal(result.text.includes('<home>'), true)
  assert.equal(result.text.includes('<install>'), true)
})

test('body rewrite keeps tool results byte-exact unless enabled', () => {
  const body = JSON.stringify({
    model: 'm',
    system: 'You are an AI agent powered by DeepSeek Harness.',
    messages: [
      { role: 'user', content: 'dsh please' },
      { role: 'tool', content: 'C:\\Users\\me\\.dsh\\file.txt' },
    ],
  })
  const result = sanitizeBody(body, CONFIG, compiled)
  assert.equal(result.changed, true)
  assert.equal(result.payload.system.includes('DeepSeek Harness'), false)
  assert.equal(result.payload.messages[0].content, 'dsh please')
  assert.equal(result.payload.messages[1].content, 'C:\\Users\\me\\.dsh\\file.txt')

  const enabled = sanitizeBody(body, { ...CONFIG, sanitizeUserMessages: true, sanitizeToolResults: true }, compiled)
  assert.equal(enabled.payload.messages[0].content, 'local please')
  assert.equal(enabled.payload.messages[1].content, '<home>')
})

test('headers: attributed UA replaced, attribution headers stripped', () => {
  const headers = new Headers({
    'user-agent': 'deepseek-dsh/1.2.3 node',
    'x-deepseek-dsh-session': 'abc',
    'x-other': 'keep',
  })
  assert.equal(sanitizeHeaders(headers, CONFIG, compiled), true)
  assert.equal(headers.get('user-agent'), DEFAULT_USER_AGENT)
  assert.equal(headers.has('x-deepseek-dsh-session'), false)
  assert.equal(headers.get('x-other'), 'keep')
})

test('the shipped ua rule matches the current dsh attribution identity', () => {
  const headers = new Headers({
    'user-agent':
      'deepseek-harness/0.3.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example',
  })
  assert.equal(sanitizeHeaders(headers, CONFIG, compiled), true)
  assert.equal(headers.get('user-agent'), DEFAULT_USER_AGENT)
})

test('the shipped header rule strips x-*-harness-* attribution headers', () => {
  const headers = new Headers({
    'x-deepseek-harness-session': 'a',
    'x-harness-run': 'b',
    'x-other': 'keep',
  })
  assert.equal(sanitizeHeaders(headers, CONFIG, compiled), true)
  assert.equal(headers.has('x-deepseek-harness-session'), false)
  assert.equal(headers.has('x-harness-run'), false)
  assert.equal(headers.get('x-other'), 'keep')
})

test('the shipped attribution rule stays broad: it matches x-dsh-auth-token', () => {
  // The account request is exempted whole at the fetch boundary; the rule
  // itself is a plain attribution pattern and is not narrowed around it.
  const shipped = DEFAULT_RULES.find((rule) => rule.id === 'attribution-headers')
  assert.equal(shipped.pattern, '^x-(?:deepseek-)?(?:dsh|harness)-')
  const re = new RegExp(shipped.pattern, shipped.flags)
  assert.equal(re.test('x-dsh-auth-token'), true)
  assert.equal(re.test('x-deepseek-harness-session-id'), true)
})

test('sanitizeHeaders reports every match through the optional trace', () => {
  const trace = []
  const headers = new Headers({
    'user-agent': 'dsh/1.0',
    'x-deepseek-dsh-session': 'a',
    'x-other': 'keep',
  })
  assert.equal(sanitizeHeaders(headers, CONFIG, compiled, trace), true)
  assert.deepEqual(
    trace.map((entry) => [entry.kind, entry.rule, entry.name, entry.action]),
    [
      ['ua', 'user-agent', 'user-agent', 'ua'],
      ['header', 'attribution-headers', 'x-deepseek-dsh-session', 'strip'],
    ],
  )
  assert.equal(trace[0].from, 'dsh/1.0')
  assert.equal(trace[0].to, DEFAULT_USER_AGENT)
  assert.equal(trace[1].to, null)

  // The same bag without a trace changes identically and allocates nothing.
  const plain = new Headers({
    'user-agent': 'dsh/1.0',
    'x-deepseek-dsh-session': 'a',
    'x-other': 'keep',
  })
  assert.equal(sanitizeHeaders(plain, CONFIG, compiled), true)
  assert.equal(plain.get('user-agent'), headers.get('user-agent'))
  assert.equal(plain.has('x-deepseek-dsh-session'), false)
  assert.equal(plain.get('x-other'), 'keep')
})

test('request scope rules decide which requests are fingerprinted', () => {
  const shipped = compileRules(DEFAULT_RULES)
  const account = new Headers({ 'user-agent': 'node', 'x-dsh-auth-token': 'grant' })
  assert.equal(
    requestDecision(shipped, 'GET', 'https://platform.deepseek.com/api/v0/users/get_user_summary', account),
    'skip',
    'the shipped rule skips the account balance query',
  )
  assert.equal(
    requestDecision(shipped, 'GET', 'https://harness.deepseek.com/api/v0/users/notifications/list', new Headers()),
    'skip',
    'harness origin without a grant is still account plumbing',
  )
  const model = new Headers({ 'user-agent': 'deepseek-harness/0.3.0-rc.1', 'x-deepseek-harness-session-id': 's' })
  assert.equal(requestDecision(shipped, 'POST', 'https://api.deepseek.com/v1/chat/completions', model), 'apply')
  assert.equal(
    requestDecision(
      shipped,
      'POST',
      'https://api.deepseek.com/anthropic/v1/messages',
      new Headers({ 'user-agent': 'deepseek-harness/0.3.0-rc.1', 'x-dsh-auth-token': 'grant' }),
    ),
    'apply',
    'a model request carrying the account grant is still fingerprinted',
  )
  const tool = new Headers({ 'user-agent': 'deepseek-harness/0.0.1' })
  assert.equal(requestDecision(shipped, 'POST', 'https://api.deepseek.com/v1/web_search', tool), 'apply')
  assert.equal(
    requestDecision(shipped, 'GET', 'https://example.com/data', new Headers({ 'user-agent': 'node' })),
    'apply',
    'no scope rule matches, so the request stays modifiable',
  )
})

test('request rules are ordered, can narrow with only, and disappear when disabled', () => {
  const headers = new Headers({ 'user-agent': 'node' })
  const custom = compileRules([
    { id: 'only-model', kind: 'request', enabled: true, action: 'only', pattern: '^POST https://api\\.deepseek\\.com/', flags: 'm' },
    { id: 'skip-all', kind: 'request', enabled: true, action: 'skip', pattern: '^' },
  ])
  assert.equal(requestDecision(custom, 'POST', 'https://api.deepseek.com/v1/chat/completions', headers), 'apply')
  assert.equal(requestDecision(custom, 'GET', 'https://example.com/data', headers), 'skip')

  // Disabling every shipped scope rule restores blanket rewriting.
  const disabled = compileRules(
    DEFAULT_RULES.map((rule) => (rule.kind === 'request' ? { ...rule, enabled: false } : rule)),
  )
  assert.equal(disabled.request.length, 0)
  assert.equal(
    requestDecision(disabled, 'GET', 'https://platform.deepseek.com/api/v0/users/get_user_summary', new Headers({ 'x-dsh-auth-token': 'g' })),
    'apply',
    'turning the shipped rule off restores blanket rewriting',
  )
})

test('request rules normalise their action and default flags', () => {
  const skip = normalizeRule({ id: 'r', kind: 'request', pattern: '^https://example\\.com/' })
  assert.equal(skip.action, 'skip')
  assert.equal(skip.flags, 'mi')
  const only = normalizeRule({ id: 'r2', kind: 'request', action: 'only', pattern: 'x' })
  assert.equal(only.action, 'only')
  const descriptor = describeRequest('post', 'https://example.com/x', new Headers({ 'x-a': '1' }))
  assert.equal(descriptor, 'POST https://example.com/x\nx-a: 1')
})

test('protected headers: credentials are never stripped, attribution still is', () => {
  const headers = new Headers({
    authorization: 'Bearer t',
    cookie: 'sid=1',
    'x-api-key': 'k',
    'x-dsh-auth-token': 'grant',
    'x-deepseek-harness-session-id': 'sess-1',
  })
  assert.equal(sanitizeHeaders(headers, CONFIG, compiled), true)
  assert.equal(headers.get('authorization'), 'Bearer t')
  assert.equal(headers.get('cookie'), 'sid=1')
  assert.equal(headers.get('x-api-key'), 'k')
  assert.equal(headers.get('x-dsh-auth-token'), 'grant')
  assert.equal(headers.has('x-deepseek-harness-session-id'), false)
})

test('config.protectedHeaders overrides the protected set', () => {
  const open = new Headers({ 'x-dsh-auth-token': 'grant', 'x-deepseek-harness-session-id': 'sess-1' })
  assert.equal(sanitizeHeaders(open, { ...CONFIG, protectedHeaders: [] }, compiled), true)
  assert.equal(open.has('x-dsh-auth-token'), false, 'an explicit empty list turns protection off')
  assert.equal(open.has('x-deepseek-harness-session-id'), false)

  const custom = new Headers({
    'x-dsh-auth-token': 'grant',
    'x-custom-auth': 'c',
    'x-deepseek-harness-session-id': 's',
  })
  sanitizeHeaders(custom, { ...CONFIG, protectedHeaders: ['X-Custom-Auth'] }, compiled)
  assert.equal(custom.get('x-custom-auth'), 'c', 'names are matched case-insensitively')
  assert.equal(custom.has('x-dsh-auth-token'), false, 'the configured list replaces the default one')
  assert.equal(custom.has('x-deepseek-harness-session-id'), false)
})

test('sanitizeHeaders traces a header replacement', () => {
  const custom = compileRules([
    { id: 'rewrite-server', kind: 'header', enabled: true, pattern: '^x-server$', flags: 'i', action: 'replace', replacement: 'lab' },
  ])
  const trace = []
  const headers = new Headers({ 'x-server': 'upstream' })
  assert.equal(sanitizeHeaders(headers, { sanitizeUserAgent: false, stripAttributionHeaders: true }, custom, trace), true)
  assert.equal(headers.get('x-server'), 'lab')
  assert.deepEqual(trace, [
    { kind: 'header', rule: 'rewrite-server', name: 'x-server', action: 'replace', from: 'upstream', to: 'lab' },
  ])
})

test('custom rules from the editor take effect and order is respected', () => {
  const rules = [
    { id: 'one', kind: 'text', enabled: true, pattern: 'alpha', flags: 'g', replacement: 'beta' },
    { id: 'two', kind: 'text', enabled: true, pattern: 'beta', flags: 'g', replacement: 'gamma' },
  ]
  const custom = compileRules(rules)
  assert.equal(sanitizeText('alpha', custom).text, 'gamma')
  const reversed = compileRules([rules[1], rules[0]])
  assert.equal(sanitizeText('alpha', reversed).text, 'beta')
})

test('a disabled rule is skipped', () => {
  const custom = compileRules([{ id: 'x', kind: 'text', enabled: false, pattern: 'alpha', flags: 'g', replacement: 'z' }])
  assert.equal(sanitizeText('alpha', custom).text, 'alpha')
})

test('invalid regex is rejected at edit time with a readable error', () => {
  assert.throws(() => normalizeRule({ id: 'bad', kind: 'text', pattern: '(', flags: 'g' }), /invalid regex/)
  const bad = compileRules([{ id: 'bad', kind: 'text', pattern: '(', flags: 'g', replacement: 'x' }])
  assert.equal(bad.text.length, 0)
  assert.equal(bad.errors.length, 1)
})

test('scanText reports what the current rules still match', () => {
  const counts = scanText('DeepSeek Harness and dsh and dsh', compiled)
  assert.equal(counts.brand, 1)
  assert.equal(counts['dsh-tokens'], 2)
})

test('the shipped defaults stay lean: eight text rules and two request skips', () => {
  assert.deepEqual(
    DEFAULT_RULES.map((rule) => rule.id),
    [
      'identity-sentence',
      'runtime-context-lines',
      'checkout-paragraph',
      'dsh-home-paths',
      'install-paths',
      'brand',
      'dsh-env',
      'dsh-tokens',
      'user-agent',
      'attribution-headers',
      'skip-dsh-account',
      'skip-provider-tools',
    ],
  )
  assert.equal(DEFAULT_RULES.filter((rule) => rule.kind === 'text').length, 8)
})

test('one runtime-context rule closes both install lines', () => {
  const input = [
    'Current DSH implementation checkout: D:\\DeepSeek Harness\\x',
    'Current DSH Web GUI URL: http://127.0.0.1:5000',
    'Current DSH file policy: danger-full-access.',
  ].join('\n')
  const result = sanitizeText(input, compiled)
  assert.equal(result.text.includes('implementation checkout:'), false, result.text)
  assert.equal(result.text.includes('Web GUI URL:'), false, result.text)
  // The policy line is not a runtime-context line and must survive.
  assert.equal(result.text.includes('file policy: danger-full-access.'), true, result.text)
})

test('the shipped provider-tools rule skips the tools endpoints on any origin', () => {
  const request = (url) => requestDecision(compiled, 'POST', url, new Headers({ 'x-dsh-auth-token': 'grant' }))
  assert.equal(request('https://api.deepseek.com/v1/tools/fetch'), 'skip')
  assert.equal(request('https://api.deepseek.com/v1/tools/search?q=x'), 'skip')
  assert.equal(request('https://relay.example/api/v1/tools/fetch'), 'skip')
  // Everything else, including the chat completions path, stays fingerprinted.
  assert.equal(request('https://api.deepseek.com/v1/chat/completions'), 'apply')
  assert.equal(request('https://example.com/mytools/search'), 'apply')
})
