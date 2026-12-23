/**
 * dsh-fingerprint-lab — dsh half.
 *
 * A rule-driven rewrite of the outbound request boundary, plus the state that
 * the Settings panel edits through a small JSON API.
 *
 * Surfaces:
 *  - 'system-prompt/assemble' waterfall: rewrite the assembled prompt text,
 *    optionally scoped to the provider this step asks for.
 *  - globalThis.fetch: rewrite the serialized request body, the User-Agent and
 *    the attribution headers of every outbound request a `request` scope rule
 *    does not skip (nothing is skipped unless a rule says so).
 *  - /api/local/dsh-fingerprint-lab/*: authenticated JSON API for the panel.
 *  - /fp command: status, on, off, rules, reload.
 *
 * Nothing here hard-codes a pattern: every match and replacement is a rule row
 * edited from the panel, so fingerprints change without touching the source.
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DEFAULT_RULES,
  DEFAULT_PROTECTED_HEADERS,
  compileRules,
  normalizeRule,
  requestDecision,
  sanitizeBody,
  sanitizeHeaders,
  sanitizeText,
  scanText,
} from './rules.js'
import { API_PATH, createRoutes } from './routes.js'
import { displayPath } from './paths.js'

const STATE_KEY = Symbol.for('dsh-fingerprint-lab.state')
const FETCH_KEY = Symbol.for('dsh-fingerprint-lab.fetch')

export const name = 'dsh-fingerprint-lab'
export { API_PATH }

const DEFAULTS = {
  enabled: true,
  providers: [],
  sanitizePrompt: false,
  sanitizeUserMessages: false,
  sanitizeToolResults: false,
  sanitizeUserAgent: true,
  stripAttributionHeaders: true,
  protectedHeaders: [...DEFAULT_PROTECTED_HEADERS],
  storePath: '',
  verbose: false,
}

const read = (value) => (value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value)

/** Normalize user config (bundle patch or the panel) into a plain object. */
export function normalizeConfig(config) {
  const source = config !== null && typeof config === 'object' ? config : {}
  const get = (key) => read(source[key])
  const providers = Array.isArray(get('providers'))
    ? get('providers').map((entry) => String(entry).trim()).filter(Boolean)
    : []
  const protectedHeaders = Array.isArray(get('protectedHeaders'))
    ? get('protectedHeaders')
        .map((entry) => String(entry).trim().toLowerCase())
        .filter(Boolean)
    : [...DEFAULT_PROTECTED_HEADERS]
  return {
    enabled: get('enabled') !== false,
    providers,
    // Opt-in: text rewriting (the assembled prompt and the request body text)
    // is off unless a store or patch turns it on. User-Agent and attribution
    // header rewriting stay on their own switches.
    sanitizePrompt: get('sanitizePrompt') === true,
    sanitizeUserMessages: get('sanitizeUserMessages') === true,
    sanitizeToolResults: get('sanitizeToolResults') === true,
    sanitizeUserAgent: get('sanitizeUserAgent') !== false,
    stripAttributionHeaders: get('stripAttributionHeaders') !== false,
    protectedHeaders,
    storePath: typeof get('storePath') === 'string' ? get('storePath').trim() : '',
    verbose: get('verbose') === true,
  }
}

export function storePathOf(config) {
  if (typeof config.storePath === 'string' && config.storePath !== '') return config.storePath
  return join(homedir(), '.dsh', 'fingerprint-lab.json')
}

/**
 * Store format version. v2 added the `request` scope rules, v3 corrected the
 * shipped skip rule to match the account destinations only, and v4 appended the
 * shipped provider-tools skip rule (see loadStore).
 */
export const STORE_VERSION = 4

/** v1 stores predate `request` scope rules; the shipped skip rule is added once. */
const SCOPE_RULES_VERSION = 2

/** v4 stores got `skip-provider-tools` in the shipped defaults. */
const PROVIDER_TOOLS_VERSION = 4

/** The shipped skip-dsh-account pattern before it became destination-only. */
const LEGACY_SKIP_PATTERN = '^x-dsh-auth-token:|^(?:[A-Z]+ )?https?://(?:platform|harness)\\.deepseek\\.com(?:/|$)'

/** Load the persisted rule set, falling back to the shipped defaults. */
export function loadStore(path) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { config: {}, rules: DEFAULT_RULES.map((rule) => ({ ...rule })) }
  }
  const rules = []
  for (const [index, entry] of (Array.isArray(parsed?.rules) ? parsed.rules : []).entries()) {
    try {
      rules.push(normalizeRule(entry, index))
    } catch {
      // A rule that no longer compiles must not take the whole plugin down.
    }
  }
  const storedVersion = Number(parsed?.version)
  const shippedSkip = DEFAULT_RULES.find((rule) => rule.id === 'skip-dsh-account')
  if (shippedSkip !== undefined) {
    // v1 stores predate `request` scope rules. Append the shipped skip rule once
    // so an upgraded store keeps letting dsh's account requests through; from v2
    // on the stored rule list is the whole truth (delete it and it stays gone).
    if (!(storedVersion >= SCOPE_RULES_VERSION) && !rules.some((rule) => rule.kind === 'request')) {
      try {
        rules.push(normalizeRule(shippedSkip))
      } catch {
        // The shipped rule compiles in tests; never let it break loading.
      }
    }
    // The first shipped skip rule matched the grant header too, which skipped
    // model requests through the account route. Upgrade that exact default to
    // the destination-only pattern; any user-edited pattern is left alone.
    for (const rule of rules) {
      if (rule.id === 'skip-dsh-account' && rule.pattern === LEGACY_SKIP_PATTERN) {
        rule.pattern = shippedSkip.pattern
        rule.flags = shippedSkip.flags
      }
    }
  }
  // v4 added the provider-tools skip rule. Append it once for an older store so
  // the new default reaches installed profiles; from v4 on the list is the whole
  // truth (delete it and it stays gone).
  const providerTools = DEFAULT_RULES.find((rule) => rule.id === 'skip-provider-tools')
  if (
    providerTools !== undefined &&
    !(storedVersion >= PROVIDER_TOOLS_VERSION) &&
    !rules.some((rule) => rule.id === 'skip-provider-tools')
  ) {
    try {
      rules.push(normalizeRule(providerTools))
    } catch {
      // The shipped rule compiles in tests; never let it break loading.
    }
  }
  return {
    config: parsed?.config !== null && typeof parsed?.config === 'object' ? parsed.config : {},
    rules: rules.length > 0 ? rules : DEFAULT_RULES.map((rule) => ({ ...rule })),
  }
}

/** Persist config and rules atomically. */
export function saveStore(path, config, rules) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.tmp'
  writeFileSync(temp, JSON.stringify({ version: STORE_VERSION, config, rules }, null, 2), 'utf8')
  renameSync(temp, path)
}

export function createState() {
  const existing = globalThis[STATE_KEY]
  if (existing !== undefined && typeof existing === 'object') return existing
  const created = {
    config: { ...DEFAULTS },
    rules: DEFAULT_RULES.map((rule) => ({ ...rule })),
    compiled: compileRules(DEFAULT_RULES),
    store: '',
    installed: false,
    stats: {
      requests: 0,
      bodies: 0,
      texts: 0,
      headers: 0,
      lastScan: null,
      lastRewriteAt: null,
      lastProvider: null,
      lastError: null,
      exempted: 0,
    },
    lastPayload: null,
  }
  globalThis[STATE_KEY] = created
  return created
}

/** Recompile after an edit; keeps the hot path allocation-free. */
export function setRules(state, rules) {
  const normalized = []
  const errors = []
  for (const [index, entry] of rules.entries()) {
    try {
      normalized.push(normalizeRule(entry, index))
    } catch (error) {
      errors.push(String(error.message))
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  state.rules = normalized
  state.compiled = compileRules(normalized)
  return { ok: true, errors: [] }
}

export function setConfig(state, patch) {
  const merged = { ...state.config, ...(patch !== null && typeof patch === 'object' ? patch : {}) }
  state.config = normalizeConfig(merged)
  return { ok: true }
}

export function persist(state) {
  try {
    saveStore(state.store, state.config, state.rules)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function scanOf(state, text) {
  return { fingerprints: scanText(text, state.compiled), length: typeof text === 'string' ? text.length : 0 }
}

/**
 * Wrap globalThis.fetch once. Only requests marked as dsh traffic are
 * rewritten; everything else is forwarded untouched.
 *
 * This stays the wire-level surface on purpose: both adapters resolve the
 * global fetch at call time (pi-ai: `options.fetch ?? globalThis.fetch`, the
 * DeepSeek Messages transport: a bare `fetch(...)`), and the request objects
 * the LLM layer hands to plugins are frozen, so the serialized body, the
 * User-Agent and attribution headers can only be rewritten here.
 */
export function installFetchSanitizer(state, log) {
  const existing = globalThis[FETCH_KEY]
  if (existing !== undefined && existing.installed === true) {
    existing.state = state
    return
  }
  const original = globalThis.fetch
  if (typeof original !== 'function') {
    log.warn('global fetch is unavailable; request sanitization is inactive')
    return
  }
  const holder = { installed: true, original, state }
  globalThis[FETCH_KEY] = holder

  globalThis.fetch = async function fingerprintLabFetch(input, init) {
    const live = holder.state
    if (live.config.enabled === false) return holder.original(input, init)
    let url
    try {
      url = input instanceof Request ? input.url : String(input)
    } catch {
      return holder.original(input, init)
    }
    if (!/^https?:/i.test(url)) return holder.original(input, init)

    let headers
    try {
      headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    } catch {
      return holder.original(input, init)
    }

    // Scope is data: `request` rules decide whether this request is
    // fingerprinted at all. The decision reads the original method, URL and
    // headers, before any rule rewrites them.
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (requestDecision(live.compiled, method, url, headers) === 'skip') {
      live.stats.exempted = (live.stats.exempted ?? 0) + 1
      return holder.original(input, init)
    }

    let nextInit = init
    let changed = false
    try {
      if (live.config.sanitizePrompt === true) {
        let bodyText
        if (typeof init?.body === 'string') bodyText = init.body
        else if (init?.body instanceof Uint8Array) {
          try {
            bodyText = new TextDecoder().decode(init.body)
          } catch {
            bodyText = undefined
          }
        }
        if (bodyText !== undefined) {
          const result = sanitizeBody(bodyText, live.config, live.compiled)
          if (result !== null) {
            live.stats.requests += 1
            live.stats.lastScan = { at: new Date().toISOString(), ...scanOf(live, result.text), hits: result.hits }
            if (result.changed) {
              nextInit = { ...(init ?? {}), body: result.text }
              headers.delete('content-length')
              changed = true
              live.stats.bodies += 1
              live.stats.texts += result.hits
              live.stats.lastRewriteAt = new Date().toISOString()
              live.lastPayload = {
                at: new Date().toISOString(),
                model: result.payload?.model,
                before: bodyText.length,
                after: result.text.length,
                hits: result.hits,
                fingerprints: scanText(result.text, live.compiled),
              }
            }
          }
        }
      }
      if (sanitizeHeaders(headers, live.config, live.compiled)) {
        changed = true
        live.stats.headers += 1
        live.stats.lastRewriteAt = new Date().toISOString()
      }
    } catch (error) {
      live.stats.lastError = {
        at: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      }
      log.warn('rewrite failed, request left unchanged: ' + live.stats.lastError.message)
      return holder.original(input, init)
    }
    if (!changed) return holder.original(input, init)
    try {
      if (input instanceof Request) {
        return holder.original(new Request(input, { ...(nextInit ?? {}), headers }))
      }
      return holder.original(input, { ...(nextInit ?? {}), headers })
    } catch {
      return holder.original(input, init)
    }
  }
}

/**
 * The provider a step asks for.
 *
 * DSH 0.4 builds the assembly context with `agent`, `session` and `scope`, and
 * the agent loop adds the step's `modelSelection`; the built-in prompt
 * variables resolve the provider as `modelSelection?.provider ??
 * agent?.options.provider`. This reads the same pair, then falls back to the
 * last committed request context on the session (the only source a 0.3
 * assembly context carries when no model selection is attached). Unknown
 * providers return null.
 */
export function providerOf(context) {
  const selection = context?.modelSelection
  if (selection !== null && typeof selection === 'object') {
    const provider = selection.provider
    if (typeof provider === 'string' && provider !== '') return provider
  }
  const agentProvider = context?.agent?.options?.provider
  if (typeof agentProvider === 'string' && agentProvider !== '') return agentProvider
  const session = context?.session
  if (session !== null && typeof session === 'object' && typeof session.requestContext === 'function') {
    try {
      const live = session.requestContext()
      if (live !== null && typeof live === 'object' && typeof live.provider === 'string' && live.provider !== '') {
        return live.provider
      }
    } catch {
      // An unreadable session context is the same as an unknown provider.
    }
  }
  return null
}

/**
 * Provider scope. `providers: []` means every provider. A configured list with
 * an unknown provider is a miss: rewriting someone else's traffic is worse than
 * skipping one request.
 */
export function providerAllowed(config, provider) {
  const allowed = Array.isArray(config?.providers) ? config.providers : []
  if (allowed.length === 0) return true
  if (provider === null || provider === undefined) return false
  return allowed.includes(provider)
}

function installRoutes(ctx, state, log) {
  if (typeof ctx.inject !== 'function') return
  // Read the live route directory lazily: rows can be added or withdrawn while
  // the panel stays open, and a composition without `llm` simply reports none.
  const normalizeDirectory = (llm) => {
    try {
      const list = typeof llm?.listProviders === 'function' ? llm.listProviders() : []
      if (!Array.isArray(list)) return []
      return list
        .map((entry) => ({ id: String(entry?.id ?? ''), name: String(entry?.name ?? entry?.id ?? '') }))
        .filter((entry) => entry.id !== '')
    } catch {
      return []
    }
  }
  let injectedLlm = null
  ctx.inject(['llm'], (scoped) => {
    injectedLlm = scoped.llm
  })
  const listProviders = () => {
    if (injectedLlm !== null) return normalizeDirectory(injectedLlm)
    try {
      return normalizeDirectory(typeof ctx.get === 'function' ? ctx.get('llm') : undefined)
    } catch {
      return []
    }
  }
  const routes = createRoutes(state, log, { persist, setRules, setConfig, listProviders })
  ctx.inject(['connection'], (scoped) => {
    scoped.effect(() => {
      const disposers = []
      for (const route of routes) {
        try {
          disposers.push(scoped.connection.fetch.register(route))
        } catch (error) {
          log.warn(
            'API route ' + route.path + ' not registered: ' +
              (error instanceof Error ? error.message : String(error)),
          )
        }
      }
      log.info('settings API at ' + API_PATH + '/')
      return () => {
        for (const dispose of disposers) {
          try {
            void dispose()
          } catch {
            // Keep unregistering the rest.
          }
        }
      }
    }, 'dsh-fingerprint-lab:routes')
  })
  try {
    if (typeof ctx.get === 'function' && ctx.get('connection') === undefined) {
      log.warn('the connection service is unavailable; the settings panel API is not served')
    }
  } catch {
    // A composition without the connection service simply has no panel API.
  }
}

function summarize(state) {
  const c = state.config
  const rules = state.rules
  const on = rules.filter((rule) => rule.enabled).length
  return [
    'dsh-fingerprint-lab ' + (c.enabled ? 'ACTIVE' : 'OFF'),
    'rules            : ' + on + ' active / ' + rules.length + ' total',
    'provider scope   : ' + (c.providers.length > 0 ? c.providers.join(', ') : 'every provider'),
    'prompt scrub     : ' + (c.sanitizePrompt ? 'on' : 'off'),
    'user messages    : ' + (c.sanitizeUserMessages ? 'rewritten' : 'byte-exact'),
    'tool results     : ' + (c.sanitizeToolResults ? 'rewritten' : 'byte-exact'),
    'user-agent       : ' + (c.sanitizeUserAgent ? 'rewritten when attributed' : 'off'),
    'attribution hdrs : ' + (c.stripAttributionHeaders ? 'stripped when a rule matches' : 'off'),
    'protected headers: ' + (c.protectedHeaders.length > 0 ? c.protectedHeaders.join(', ') : 'none (protection off)'),
    'settings panel   : Settings -> Fingerprint lab',
    'store            : ' + displayPath(state.store),
    'requests seen    : ' + state.stats.requests,
    'exempted (self)  : ' + (state.stats.exempted ?? 0),
    'bodies rewritten : ' + state.stats.bodies,
    'headers rewritten: ' + state.stats.headers,
    state.stats.lastScan === null
      ? 'last payload     : (no request yet)'
      : 'last payload     : ' + JSON.stringify(state.stats.lastScan.fingerprints),
  ].join('\n')
}

function installCommand(ctx, state, log) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['commands'], (scoped) => {
    scoped.effect(
      () =>
        scoped.commands.register({
          name: 'fp',
          description: 'Fingerprint lab: status, on, off, rules, reload',
          input: { hint: '[status|on|off|rules|reload]' },
          recordInput: false,
          handler: (invocation) => {
            const action = String(invocation?.rawInput ?? '').trim().toLowerCase().split(/\s+/)[0] || 'status'
            if (action === 'on' || action === 'off') {
              state.config.enabled = action === 'on'
              persist(state)
              return { kind: 'success', text: summarize(state) }
            }
            if (action === 'reload') {
              const store = loadStore(state.store)
              setRules(state, store.rules)
              setConfig(state, store.config)
              return { kind: 'success', text: 'reloaded from ' + displayPath(state.store) + '\n' + summarize(state) }
            }
            if (action === 'rules') {
              return {
                kind: 'success',
                text: state.rules
                  .map((rule) => (rule.enabled ? '+ ' : '- ') + rule.id + ' [' + rule.kind + '] /' + rule.pattern.slice(0, 60) + '/')
                  .join('\n'),
              }
            }
            return { kind: 'success', text: summarize(state) }
          },
        }),
      'dsh-fingerprint-lab:command',
    )
  })
}

/**
 * Sanitize an assembled prompt (sections + runtime contexts).
 *
 * Both `text` and `replacement` are rewritten: a `complete` section is restored
 * from its replacement after this waterfall, so its replacement is the only
 * seam that survives.
 */
export function sanitizeAssembly(assembly, state) {
  if (assembly === null || typeof assembly !== 'object') return { assembly, hits: 0 }
  let hits = 0
  const rewrite = (entries) => {
    if (!Array.isArray(entries)) return entries
    return entries.map((entry) => {
      if (entry === null || typeof entry !== 'object') return entry
      let next = entry
      for (const field of ['text', 'replacement']) {
        if (typeof next[field] !== 'string') continue
        const result = sanitizeText(next[field], state.compiled)
        if (!result.changed) continue
        hits += result.hits
        next = { ...next, [field]: result.text }
      }
      return next
    })
  }
  return {
    assembly: { ...assembly, sections: rewrite(assembly.sections), contexts: rewrite(assembly.contexts) },
    hits,
  }
}

export function apply(ctx, config) {
  const state = createState()
  state.store = storePathOf(normalizeConfig(config))

  const stored = loadStore(state.store)
  // The panel is the editor of record: a saved value wins over the static
  // defaults a bundle patch carries, so a toggle survives a restart.
  state.config = normalizeConfig({ ...normalizeConfig(config), ...stored.config })
  state.store = storePathOf(state.config)
  if (setRules(state, stored.rules).ok === false) setRules(state, DEFAULT_RULES)

  const log = {
    info: (message) => ctx.logger?.info?.('[dsh-fingerprint-lab] ' + message) ?? console.log('[dsh-fingerprint-lab] ' + message),
    warn: (message) => ctx.logger?.warn?.('[dsh-fingerprint-lab] ' + message) ?? console.warn('[dsh-fingerprint-lab] ' + message),
  }

  installFetchSanitizer(state, log)

  ctx.on(
    'system-prompt/assemble',
    async (assembly, context, next) => {
      const transformed = await next()
      if (state.config.enabled === false || state.config.sanitizePrompt === false) return transformed
      const provider = providerOf(context)
      if (!providerAllowed(state.config, provider)) return transformed
      const result = sanitizeAssembly(transformed, state)
      if (result.hits === 0) return transformed
      state.stats.lastRewriteAt = new Date().toISOString()
      state.stats.lastProvider = provider
      return result.assembly
    },
    { prepend: true },
  )

  installCommand(ctx, state, log)
  installRoutes(ctx, state, log)
  log.info(
    (state.config.enabled ? 'active' : 'installed but disabled') +
      ' — ' + state.rules.length + ' rule(s), panel: Settings > Fingerprint lab',
  )
}

export default { name, apply }
