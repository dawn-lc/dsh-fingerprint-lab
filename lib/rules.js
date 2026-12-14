/**
 * Pure, rule-driven sanitizer engine for dsh-fingerprint-lab.
 *
 * A rule is a plain object so it can round-trip through JSON and be edited in
 * the browser:
 *
 *   { id, kind: 'text' | 'ua' | 'header' | 'request', enabled, pattern, flags,
 *     replacement, action?: 'replace' | 'strip' | 'skip' | 'only' }
 *
 * `action` only applies to a kind that has one: `header` strips or replaces a
 * header, `request` decides whether a request is fingerprinted at all.
 *
 * Rules apply in array order. Nothing here touches the network or the disk.
 */

/**
 * The replacement a matched `ua` rule uses when the rule carries none. It is
 * deliberately neutral: a generic non-browser client, naming no product and no
 * vendor, so the shipped default does not impersonate a real one or advertise
 * that fingerprints are being rewritten. A rule's own `replacement` wins.
 */
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; local-agent/1.0)'

export const DEFAULT_RULES = [
  {
    id: 'reference-rules',
    kind: 'text',
    enabled: true,
    pattern: 'Tokens prefixed with @ are paths the user explicitly referenced\\.',
    flags: 'gi',
    replacement: 'An @ prefix marks a path the user named explicitly.',
  },
  {
    id: 'dsh-rules',
    kind: 'text',
    enabled: true,
    pattern: 'Relative paths resolve from the workspace root; absolute paths identify files or directories on the dsh\\.',
    flags: 'gi',
    replacement:
      'Relative paths are resolved against the workspace root, while absolute paths refer to files or directories on the machine.',
  },
  {
    id: 'identity-sentence',
    kind: 'text',
    enabled: true,
    pattern:
      'You are\\s+(?:an?\\s+|the\\s+)?(?:[\\w.-]+\\s+){0,3}?(?:agent|assistant|model|AI|LLM)?[\\s,]*' +
      '(?:powered by|built on|built by|created by|developed by|made by|trained by)[^\\n]*?(?:\\.(?=\\s|$)|(?=\\n|$))',
    flags: 'gi',
    replacement: '',
  },
  {
    id: 'gui-paragraph',
    kind: 'text',
    enabled: true,
    pattern:
      '(You are interacting with the user through the )DeepSeek[ \\t]+Harness[ \\t]+Web[ \\t]+GUI' +
      ' whose URL the runtime context names\\.',
    flags: 'gi',
    replacement: '$1Web GUI whose URL the runtime context names.',
  },
  {
    id: 'checkout-paragraph',
    kind: 'text',
    enabled: true,
    pattern:
      'The runtime context names the [^\\n]*?implementation checkout\\..*?Use this checkout only to inspect or extend [^\\n]*?\\.',
    flags: 'gs',
    replacement: '',
  },
  {
    id: 'checkout-line',
    kind: 'text',
    enabled: true,
    pattern: '^Current [^\\n]*?implementation checkout:[^\\n]*(?:\\r?\\n+|$)',
    flags: 'gim',
    replacement: '',
  },
  {
    id: 'webgui-line',
    kind: 'text',
    enabled: true,
    pattern: '^Current [^\\n]*?Web GUI URL:[^\\n]*(?:\\r?\\n+|$)',
    flags: 'gim',
    replacement: '',
  },
  {
    // Must run before install-paths: a \.dsh path must not be swallowed by a
    // later app.asar match that starts at the same drive letter.
    id: 'dsh-home-paths',
    kind: 'text',
    enabled: true,
    pattern: '[A-Za-z]:\\\\+(?:[^\\r\\n"\\\\]+\\\\)*\\.dsh(?:\\\\+[^\\r\\n" ]*)?',
    flags: 'gi',
    replacement: '<home>',
  },
  {
    id: 'install-paths',
    kind: 'text',
    enabled: true,
    pattern: '[A-Za-z]:\\\\+[^\\r\\n"]*?(?:Deepseek[ \\t]+Harness|deepseek[-_]dsh|app\\.asar)[^\\r\\n" ]*',
    flags: 'gi',
    replacement: '<install>',
  },
  {
    id: 'brand',
    kind: 'text',
    enabled: true,
    pattern: 'DeepSeek[ \\t]+Harness|DeepSeek[-_]Harness|deepseek[-_]dsh',
    flags: 'gi',
    replacement: 'local',
  },
  {
    id: 'dsh-env',
    kind: 'text',
    enabled: true,
    pattern: '\\bDSH_',
    flags: 'g',
    replacement: 'APP_',
  },
  {
    id: 'dsh-tokens',
    kind: 'text',
    enabled: true,
    pattern: '(?<![\\w@])dsh(?![a-z0-9])',
    flags: 'gi',
    replacement: 'local',
  },
  {
    id: 'user-agent',
    kind: 'ua',
    enabled: true,
    // dsh <= 0.2 sent `deepseek-dsh/<ver>`; dsh >= 0.3 sends
    // `deepseek-harness/<ver> (+https://github.com/deepseek-ai/deepseek-harness)`
    // plus an optional ` dsh-profile/<name>` suffix. Match both spellings.
    pattern: '(?:deepseek[-_])?(?:dsh|harness)/',
    flags: 'i',
    replacement: DEFAULT_USER_AGENT,
  },
  {
    id: 'attribution-headers',
    kind: 'header',
    enabled: true,
    // Attribution is currently carried only by `user-agent`; keep stripping any
    // `x-*-dsh-*` / `x-*-harness-*` attribution header an adapter adds.
    pattern: '^x-(?:deepseek-)?(?:dsh|harness)-',
    flags: 'i',
    action: 'strip',
    replacement: '',
  },
  {
    id: 'skip-dsh-account',
    kind: 'request',
    enabled: true,
    // Scope rules see `METHOD URL` on the first line, then one `name: value`
    // per request header. This default skips only the account platform queries
    // (profile, balance, notifications) — by destination, not by credential:
    // model requests through the account route carry `x-dsh-auth-token` too and
    // must still be fingerprinted. Everything else is processed; a request no
    // scope rule matches is fingerprinted.
    pattern: '^(?:[A-Z]+ )?https?://(?:platform|harness)\\.deepseek\\.com(?:/|$)',
    flags: 'mi',
    action: 'skip',
    replacement: '',
  },
]

export const RULE_KINDS = ['text', 'ua', 'header', 'request']

/**
 * Request headers that carry credentials and are never stripped or replaced by
 * a `header` rule (config `protectedHeaders` overrides this list). Model
 * requests through the account route put their grant in `x-dsh-auth-token`;
 * stripping it would turn every inference call into a 401.
 */
export const DEFAULT_PROTECTED_HEADERS = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
  'x-dsh-auth-token',
  'x-deepseek-auth-token',
]

const MAX_TEXT = 16 * 1024 * 1024

/** Validate one rule; returns a clean copy or throws a readable error. */
export function normalizeRule(input, index = 0) {
  if (input === null || typeof input !== 'object') {
    throw new Error('rule ' + index + ': must be an object')
  }
  const kind = RULE_KINDS.includes(input.kind) ? input.kind : 'text'
  const id = String(input.id ?? kind + '-' + index).trim() || kind + '-' + index
  const pattern = String(input.pattern ?? '')
  if (pattern === '') throw new Error('rule ' + id + ': pattern is required')
  const defaultFlags = kind === 'text' ? 'gi' : kind === 'request' ? 'mi' : 'i'
  const flags = String(input.flags ?? defaultFlags).replace(/[^dgimsuvy]/g, '')
  // Compile once so a bad pattern is rejected at edit time, not mid-request.
  try {
    new RegExp(pattern, flags)
  } catch (error) {
    throw new Error('rule ' + id + ': invalid regex: ' + error.message)
  }
  const rule = {
    id,
    kind,
    enabled: input.enabled !== false,
    pattern,
    flags,
    replacement: String(input.replacement ?? ''),
  }
  if (kind === 'header') rule.action = input.action === 'replace' ? 'replace' : 'strip'
  else if (kind === 'request') rule.action = input.action === 'only' ? 'only' : 'skip'
  return rule
}

/** Compile a rule list into the matchers the hot path uses. */
export function compileRules(rules) {
  const compiled = { text: [], ua: [], header: [], request: [], errors: [] }
  const list = Array.isArray(rules) ? rules : []
  for (let index = 0; index < list.length; index += 1) {
    let rule
    try {
      rule = normalizeRule(list[index], index)
    } catch (error) {
      compiled.errors.push(String(error.message))
      continue
    }
    if (!rule.enabled) continue
    const re = new RegExp(rule.pattern, rule.flags)
    const entry = { id: rule.id, re, replacement: rule.replacement }
    if (rule.kind === 'text') compiled.text.push(entry)
    else if (rule.kind === 'ua') compiled.ua.push(entry)
    else if (rule.kind === 'request') compiled.request.push({ id: rule.id, re, action: rule.action })
    else compiled.header.push({ ...entry, action: rule.action })
  }
  return compiled
}

/**
 * The text a `request` scope rule is matched against: `METHOD URL` on the
 * first line, then one `name: value` pair per request header (names as the
 * Headers bag reports them, lowercased).
 */
export function describeRequest(method, url, headers) {
  const lines = [String(method ?? 'GET').toUpperCase() + ' ' + String(url ?? '')]
  if (headers !== undefined && headers !== null && typeof headers.forEach === 'function') {
    headers.forEach((value, name) => lines.push(name + ': ' + value))
  }
  return lines.join('\n')
}

/**
 * Scope decision for one outbound request. `request` rules are tried in list
 * order; the first match decides — `skip` passes the request through
 * untouched, `only` fingerprints it. No match means fingerprint: every request
 * is modifiable by default, and an empty/disabled rule list restores that.
 */
export function requestDecision(compiled, method, url, headers) {
  const rules = Array.isArray(compiled?.request) ? compiled.request : []
  if (rules.length === 0) return 'apply'
  const text = describeRequest(method, url, headers)
  for (const rule of rules) {
    rule.re.lastIndex = 0
    if (rule.re.test(text)) return rule.action === 'skip' ? 'skip' : 'apply'
  }
  return 'apply'
}

/** Apply the text rules to one string. */
export function sanitizeText(text, compiled) {
  if (typeof text !== 'string' || text === '' || compiled === undefined || compiled === null) {
    return { text: typeof text === 'string' ? text : '', changed: false, hits: 0 }
  }
  let out = text
  let hits = 0
  for (const rule of compiled.text) {
    rule.re.lastIndex = 0
    const next = out.replace(rule.re, rule.replacement)
    if (next !== out) {
      out = next
      hits += 1
    }
  }
  return { text: out, changed: out !== text, hits }
}

/**
 * Rewrite the User-Agent and attribution headers of a Headers bag in place.
 *
 * `trace` is optional: when it is an array, every applied match is pushed as
 * `{ kind, rule, name, action, from, to }` so the panel can show which rule did
 * what. Production callers pass nothing and pay nothing.
 */
export function sanitizeHeaders(headers, config, compiled, trace) {
  const record = Array.isArray(trace) ? (entry) => trace.push(entry) : () => {}
  let changed = false
  if (config.sanitizeUserAgent !== false) {
    const current = headers.get('user-agent')
    for (const rule of compiled.ua) {
      if (typeof current !== 'string') break
      rule.re.lastIndex = 0
      if (rule.re.test(current)) {
        const next = rule.replacement || DEFAULT_USER_AGENT
        headers.set('user-agent', next)
        changed = true
        record({ kind: 'ua', rule: rule.id, name: 'user-agent', action: 'ua', from: current, to: next })
        break
      }
    }
  }
  if (config.stripAttributionHeaders !== false) {
    const protectedNames = new Set(
      (Array.isArray(config.protectedHeaders) ? config.protectedHeaders : DEFAULT_PROTECTED_HEADERS).map((name) =>
        String(name).toLowerCase(),
      ),
    )
    for (const name of [...headers.keys()]) {
      if (protectedNames.has(name)) continue
      for (const rule of compiled.header) {
        rule.re.lastIndex = 0
        if (!rule.re.test(name)) continue
        const from = headers.get(name)
        if (rule.action === 'replace') {
          headers.set(name, rule.replacement)
          record({ kind: 'header', rule: rule.id, name, action: 'replace', from, to: rule.replacement })
        } else {
          headers.delete(name)
          record({ kind: 'header', rule: rule.id, name, action: 'strip', from, to: null })
        }
        changed = true
        break
      }
    }
  }
  return changed
}

function roleAllowed(role, config) {
  if (role === 'system' || role === 'developer' || role === 'assistant') return true
  if (role === 'tool') return config.sanitizeToolResults === true
  if (role === 'user') return config.sanitizeUserMessages === true
  return false
}

function textOfBlock(block) {
  if (block === null || typeof block !== 'object') return null
  if (typeof block.text === 'string') return 'text'
  if (typeof block.arguments === 'string') return 'arguments'
  return null
}

/** Sanitize one chat message; returns the original object when unchanged. */
export function sanitizeMessage(message, config, compiled) {
  if (message === null || typeof message !== 'object') return { message, changed: false, hits: 0 }
  if (!roleAllowed(message.role, config)) return { message, changed: false, hits: 0 }
  let hits = 0
  let changed = false
  const next = { ...message }

  const scrub = (value) => {
    const result = sanitizeText(value, compiled)
    if (!result.changed) return value
    hits += result.hits
    changed = true
    return result.text
  }

  if (typeof next.content === 'string') {
    next.content = scrub(next.content)
  } else if (Array.isArray(next.content)) {
    next.content = next.content.map((block) => {
      const field = textOfBlock(block)
      if (field === null) return block
      return { ...block, [field]: scrub(block[field]) }
    })
  }
  if (typeof next.reasoning_content === 'string') next.reasoning_content = scrub(next.reasoning_content)
  if (Array.isArray(next.tool_calls)) {
    next.tool_calls = next.tool_calls.map((call) => {
      const fn = call?.function
      if (fn === null || typeof fn !== 'object' || typeof fn.arguments !== 'string') return call
      return { ...call, function: { ...fn, arguments: scrub(fn.arguments) } }
    })
  }
  return { message: changed ? next : message, changed, hits }
}

function scrubTool(tool, compiled) {
  if (tool === null || typeof tool !== 'object') return { tool, changed: false, hits: 0 }
  if (typeof tool.description !== 'string') return { tool, changed: false, hits: 0 }
  const result = sanitizeText(tool.description, compiled)
  return result.changed
    ? { tool: { ...tool, description: result.text }, changed: true, hits: result.hits }
    : { tool, changed: false, hits: 0 }
}

/**
 * Rewrite a serialized provider request body (OpenAI Chat Completions or
 * Anthropic Messages). Returns null when the body is not a request we handle.
 */
export function sanitizeBody(text, config, compiled) {
  if (typeof text !== 'string' || text.length < 2 || text.length > MAX_TEXT) return null
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    return null
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const hasMessages = Array.isArray(payload.messages)
  const hasSystem = typeof payload.system === 'string'
  if (!hasMessages && !hasSystem) return null

  let changed = false
  let hits = 0
  if (hasSystem) {
    const result = sanitizeText(payload.system, compiled)
    if (result.changed) {
      payload.system = result.text
      changed = true
      hits += result.hits
    }
  }
  if (hasMessages) {
    const messages = payload.messages.map((message) => {
      const result = sanitizeMessage(message, config, compiled)
      if (result.changed) {
        changed = true
        hits += result.hits
      }
      return result.message
    })
    if (changed) payload.messages = messages
  }
  if (Array.isArray(payload.tools)) {
    const tools = payload.tools.map((tool) => {
      const result = scrubTool(tool, compiled)
      if (result.changed) {
        changed = true
        hits += result.hits
      }
      return result.tool
    })
    if (changed) payload.tools = tools
  }
  return { text: changed ? JSON.stringify(payload) : text, changed, hits, payload }
}

/** Count what the current rules would still match in a text, per rule. */
export function scanText(text, compiled) {
  const counts = {}
  if (typeof text !== 'string' || text === '') return counts
  for (const rule of compiled.text) {
    rule.re.lastIndex = 0
    const matches = text.match(rule.re)
    if (matches !== null && matches.length > 0) counts[rule.id] = matches.length
  }
  return counts
}
