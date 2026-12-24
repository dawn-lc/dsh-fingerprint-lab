/**
 * dsh-fingerprint-lab — the browser-facing JSON API.
 *
 * DSH 0.3 exposes a browser plugin's HTTP surface through the shared,
 * authenticated connection channel: a plugin registers exact Fetch routes and
 * the composed web server answers them under `/api`. The settings panel calls
 * these routes same-origin, so the Host/Origin check and the page's credential
 * verifier apply on every request — no hand-rolled loopback sniffing.
 *
 * Route set (all JSON, `cache-control: no-store`):
 *
 *   GET  /state     config, rules, stats, store path, compile errors
 *   POST /config    compatibility surface: persist a config patch through the
 *                   configuration editor into the profile patch (the shipped
 *                   client writes through the settings service instead)
 *   POST /rules     validate the whole rule list, persist it, recompile
 *   POST /preview   run one rewrite kind over a sample (text/body/ua/headers)
 *   POST /reset     restore the shipped default rules
 *
 * Every mutation is all-or-nothing: a rejected rule list leaves both the live
 * state and the store file untouched, and a failed write keeps the in-memory
 * change while reporting `save-failed` to the panel.
 */

import { DEFAULT_RULES, sanitizeBody, sanitizeHeaders, sanitizeText, scanText } from './rules.js'
import { displayPath } from './paths.js'

export const API_PATH = '/api/local/dsh-fingerprint-lab'

/** Upper bound for one request body; the panel never sends anything close. */
export const BODY_LIMIT = 1024 * 1024

/** Preview kinds; `text` stays the default so older callers keep working. */
export const PREVIEW_KINDS = ['text', 'body', 'ua', 'headers']

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function fail(status, code, error, extra) {
  return json({ ok: false, code, error, ...(extra ?? {}) }, status)
}

/**
 * Read one JSON body. Returns `{ value }` on success or `{ error }` with
 * `too-large` / `invalid-json` / `unreadable`.
 */
async function readJson(request) {
  let raw
  try {
    raw = await request.text()
  } catch {
    return { error: 'unreadable' }
  }
  if (typeof raw !== 'string') return { error: 'unreadable' }
  if (raw.length > BODY_LIMIT) return { error: 'too-large' }
  if (raw.trim() === '') return { value: {} }
  try {
    return { value: JSON.parse(raw) }
  } catch {
    return { error: 'invalid-json' }
  }
}

function bodyFailure(parsed) {
  if (parsed.error === 'too-large') {
    return fail(413, 'too-large', 'request body is larger than ' + BODY_LIMIT + ' bytes')
  }
  if (parsed.error === 'unreadable') {
    return fail(400, 'unreadable', 'request body could not be read')
  }
  if (parsed.error !== undefined) {
    return fail(400, 'invalid-json', 'body must be JSON')
  }
  return null
}

/** Text rules over any sample: prompt prose, a body fragment, plain text. */
function previewText(text, compiled) {
  const before = scanText(text, compiled)
  const result = sanitizeText(text, compiled)
  return {
    kind: 'text',
    text: result.text,
    changed: result.changed,
    before,
    after: scanText(result.text, compiled),
  }
}

/** Body rules over a serialized provider request, role gating included. */
function previewBody(text, state) {
  const before = scanText(text, state.compiled)
  const result = sanitizeBody(text, state.config, state.compiled)
  if (result === null) {
    return { kind: 'body', parsed: false, text, changed: false, hits: 0, model: null, before, after: before }
  }
  return {
    kind: 'body',
    parsed: true,
    text: result.text,
    changed: result.changed,
    hits: result.hits,
    model: typeof result.payload?.model === 'string' ? result.payload.model : null,
    before,
    after: scanText(result.text, state.compiled),
  }
}

/** The `ua` rule over one header value. */
function previewUserAgent(userAgent, state) {
  const headers = new Headers({ 'user-agent': userAgent })
  const trace = []
  const enabled = state.config.sanitizeUserAgent !== false
  const changed = sanitizeHeaders(headers, state.config, state.compiled, trace)
  return {
    kind: 'ua',
    before: userAgent,
    after: headers.get('user-agent') ?? '',
    changed,
    enabled,
    rule: trace.length > 0 ? trace[0].rule : null,
  }
}

/**
 * Parse a header sample: an array of `{name, value}` or `Name: value` lines.
 * Returns null when the shape is unusable.
 */
function parseHeaderInput(value) {
  if (Array.isArray(value)) {
    const headers = []
    for (const entry of value) {
      if (entry === null || typeof entry !== 'object') return null
      const name = typeof entry.name === 'string' ? entry.name.trim() : ''
      if (name === '') return null
      headers.push({ name, value: typeof entry.value === 'string' ? entry.value : '' })
    }
    return headers
  }
  if (typeof value !== 'string') return null
  const headers = []
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) return null
    const name = trimmed.slice(0, colon).trim()
    if (name === '') return null
    headers.push({ name, value: trimmed.slice(colon + 1).trim() })
  }
  return headers
}

/** Every header rule (User-Agent included) over one header bag, with trace. */
function previewHeaderBag(input, state) {
  const parsed = parseHeaderInput(input)
  if (parsed === null) return null
  const headers = new Headers()
  for (const entry of parsed) headers.set(entry.name, entry.value)
  const before = [...headers.entries()].map(([name, value]) => ({ name, value }))
  const trace = []
  const changed = sanitizeHeaders(headers, state.config, state.compiled, trace)
  const after = [...headers.entries()].map(([name, value]) => ({ name, value }))
  return {
    kind: 'headers',
    before,
    after,
    changed,
    trace,
    enabled: {
      ua: state.config.sanitizeUserAgent !== false,
      attribution: state.config.stripAttributionHeaders !== false,
    },
  }
}

/**
 * Build the Fetch routes this bundle registers on `ctx.connection.fetch`.
 *
 * @param state live plugin state (config, rules, compiled matchers, stats, store)
 * @param log minimal logger; only optional calls are made
 * @param deps `persist`, `setRules`, `setConfig` from the host module
 */
export function createRoutes(state, log, deps) {
  const { persist, setRules, setConfig } = deps

  // Tells the host that a real operation just started (used to finish a
  // pending legacy-config migration outside Loader's HMR transaction).
  function use() {
    if (typeof deps.onUse !== 'function') return
    try {
      deps.onUse()
    } catch {
      // A failing hook must never fail the route.
    }
  }

  /** Provider routes the host can actually dispatch to, for the panel picker. */
  function availableProviders() {
    if (typeof deps.listProviders !== 'function') return []
    try {
      const list = deps.listProviders()
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  function snapshot() {
    use()
    if (typeof state.sync === 'function') state.sync()
    return {
      ok: true,
      config: state.config,
      rules: state.rules,
      stats: state.stats,
      lastPayload: state.lastPayload,
      // The panel only ever displays this, so it is masked here: the raw path
      // names the account holder and would be rendered into the page.
      store: displayPath(state.store),
      compileErrors: state.compiled?.errors ?? [],
      providers: state.config.providers,
      availableProviders: availableProviders(),
    }
  }

  function save() {
    const failure = persist(state)
    return failure === null ? null : fail(500, 'save-failed', 'save failed: ' + failure)
  }

  async function handleState() {
    return json(snapshot())
  }

  async function handleConfig(request) {
    use()
    const parsed = await readJson(request)
    const rejected = bodyFailure(parsed)
    if (rejected !== null) return rejected
    const body = parsed.value
    const patch = body !== null && typeof body === 'object' && body.config !== undefined ? body.config : body
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
      return fail(400, 'invalid-config', 'config must be an object')
    }
    // The host's writer persists through the configuration editor; a refusal
    // (missing editor, stale value, schema rejection) is reported, not hidden.
    let applied
    try {
      applied = await setConfig(state, patch)
    } catch (error) {
      applied = { ok: false, code: 'config-rejected', error: error instanceof Error ? error.message : String(error) }
    }
    if (applied !== null && typeof applied === 'object' && applied.ok === false) {
      const code = typeof applied.code === 'string' ? applied.code : 'config-rejected'
      const status = code === 'config-unavailable' ? 503 : 409
      return fail(status, code, typeof applied.error === 'string' ? applied.error : 'configuration was rejected')
    }
    if (typeof state.sync === 'function') state.sync()
    const failure = save()
    if (failure !== null) return failure
    log?.info?.('config updated: ' + describeConfig(state.config))
    return json({ ok: true, config: state.config })
  }

  async function handleRules(request) {
    use()
    const parsed = await readJson(request)
    const rejected = bodyFailure(parsed)
    if (rejected !== null) return rejected
    if (!Array.isArray(parsed.value?.rules)) return fail(400, 'invalid-rules', 'rules[] is required')
    const applied = setRules(state, parsed.value.rules)
    if (!applied.ok) {
      return fail(400, 'invalid-rules', applied.errors.join('; '), { errors: applied.errors })
    }
    const failure = save()
    if (failure !== null) return failure
    log?.info?.('rules updated: ' + state.rules.length + ' rule(s)')
    return json({ ok: true, rules: state.rules, compileErrors: [] })
  }

  async function handlePreview(request) {
    use()
    if (typeof state.sync === 'function') state.sync()
    const parsed = await readJson(request)
    const rejected = bodyFailure(parsed)
    if (rejected !== null) return rejected
    const body = parsed.value !== null && typeof parsed.value === 'object' ? parsed.value : {}
    const kind = typeof body.kind === 'string' && body.kind !== '' ? body.kind : 'text'
    if (!PREVIEW_KINDS.includes(kind)) {
      return fail(400, 'invalid-preview', 'kind must be one of ' + PREVIEW_KINDS.join(', '))
    }
    if (kind === 'text') {
      return json({ ok: true, ...previewText(typeof body.text === 'string' ? body.text : '', state.compiled) })
    }
    if (kind === 'body') {
      return json({ ok: true, ...previewBody(typeof body.text === 'string' ? body.text : '', state) })
    }
    if (kind === 'ua') {
      return json({
        ok: true,
        ...previewUserAgent(typeof body.userAgent === 'string' ? body.userAgent : '', state),
      })
    }
    try {
      const result = previewHeaderBag(body.headers !== undefined ? body.headers : body.text, state)
      if (result === null) {
        return fail(400, 'invalid-headers', 'headers must be an array of {name,value} or "Name: value" lines')
      }
      return json({ ok: true, ...result })
    } catch (error) {
      return fail(400, 'invalid-headers', error instanceof Error ? error.message : String(error))
    }
  }

  async function handleReset() {
    use()
    const applied = setRules(state, DEFAULT_RULES)
    if (!applied.ok) return fail(500, 'reset-failed', applied.errors.join('; '))
    const failure = save()
    if (failure !== null) return failure
    log?.info?.('rules reset to the shipped defaults')
    return json({ ok: true, rules: state.rules })
  }

  return [
    { path: API_PATH + '/state', methods: ['GET'], requestBody: 'buffered', fetch: () => handleState() },
    { path: API_PATH + '/config', methods: ['POST'], requestBody: 'buffered', fetch: handleConfig },
    { path: API_PATH + '/rules', methods: ['POST'], requestBody: 'buffered', fetch: handleRules },
    { path: API_PATH + '/preview', methods: ['POST'], requestBody: 'buffered', fetch: handlePreview },
    { path: API_PATH + '/reset', methods: ['POST'], requestBody: 'buffered', fetch: handleReset },
  ]
}

function describeConfig(config) {
  return [
    'enabled=' + String(config.enabled),
    'providers=' + (config.providers.length > 0 ? config.providers.join(',') : '*'),
    'prompt=' + String(config.sanitizePrompt),
    'ua=' + String(config.sanitizeUserAgent),
  ].join(' ')
}
