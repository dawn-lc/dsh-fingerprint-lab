import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * Load the shipped client bundle the way the web client does and apply it
 * against a minimal client context. This catches module-scope mistakes and a
 * wrong slot target without a browser.
 */

let bundleLoads = 0

async function loadBundle() {
  let definition = null
  const previous = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: (value) => { definition = value } } }
  try {
    // A fresh query per load defeats the module cache, so every call re-executes
    // the bundle exactly as a new page would.
    bundleLoads += 1
    await import('../lib/client.js?smoke=' + bundleLoads)
  } finally {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  }
  assert.ok(definition !== null, 'the bundle registers a module factory')
  return definition
}

function reactStub() {
  const element = (type, props, children) => ({ type, props, children })
  return {
    createElement: element,
    useState: () => [null, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
  }
}

function clientContext(active) {
  const injected = []
  const registered = []
  const effects = []
  const ctx = {
    locale: {
      getLocale: () => ({ active, locales: [], revision: 0 }),
      subscribe: () => () => {},
    },
    effect(callback, label) {
      effects.push(label)
      return callback()
    },
    slots: {
      inject(key, callback) {
        injected.push(key)
        callback()
        return () => {}
      },
      register(options, component) {
        registered.push({ options, component })
        return () => {}
      },
    },
  }
  return { ctx, injected, registered, effects }
}

test('the client bundle applies and registers the settings section', async () => {
  const definition = await loadBundle()
  assert.equal(definition.id, 'dsh-fingerprint-lab')
  assert.equal(typeof definition.factory, 'function')

  const module = definition.factory(() => reactStub())
  assert.deepEqual(module.inject, ['slots', 'locale'])
  assert.equal(typeof module.apply, 'function')

  const { ctx, injected, registered, effects } = clientContext('en')
  module.apply(ctx)

  assert.deepEqual(injected, ['settings.section'])
  assert.equal(registered.length, 1)
  assert.equal(registered[0].options.name, 'settings.section')
  assert.equal(registered[0].options.id, 'dsh-fingerprint-lab')
  assert.equal(registered[0].options.order, 45)
  assert.equal(typeof registered[0].options.label, 'function')
  assert.equal(registered[0].options.label(), 'Fingerprint lab')
  assert.equal(typeof registered[0].component, 'function')
  assert.ok(effects.includes('dsh-fingerprint-lab:styles'))
})

test('the section label follows the active client locale', async () => {
  const definition = await loadBundle()
  const module = definition.factory(() => reactStub())

  const english = clientContext('en')
  module.apply(english.ctx)
  assert.equal(english.registered[0].options.label(), 'Fingerprint lab')

  const chinese = clientContext('zh-CN')
  module.apply(chinese.ctx)
  assert.equal(chinese.registered[0].options.label(), '特征实验室')
})

test('a missing locale service does not stop the section from registering', async () => {
  const definition = await loadBundle()
  const module = definition.factory(() => reactStub())
  const { ctx, registered } = clientContext('en')
  ctx.locale = undefined
  module.apply(ctx)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].options.label(), 'Fingerprint lab')
})

/* ----------------------------------------------------- native config form */

/** A fake ConfigFormController: accepted value, subscribers and a write log. */
function fakeConfigForm(initialValue) {
  let snapshot = {
    status: 'ready',
    value: { ...initialValue },
    base: { ...initialValue },
    user: undefined,
    revision: 1,
    writable: true,
  }
  const subscribers = new Set()
  const writes = []
  const form = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      subscribers.add(listener)
      return () => subscribers.delete(listener)
    },
    async set(field, value) {
      writes.push([field, value])
      snapshot = {
        ...snapshot,
        value: { ...snapshot.value, [field]: value },
        revision: snapshot.revision + 1,
      }
      for (const listener of Array.from(subscribers)) listener()
      return true
    },
  }
  return {
    form,
    writes,
    subscribers,
    push(next) {
      snapshot = { ...snapshot, ...next }
      for (const listener of Array.from(subscribers)) listener()
    },
  }
}

/**
 * Give a client context the optional `ctx.inject(['configForms'], …)` child.
 * `served` false models a Host that does not serve this namespace.
 */
function withConfigForms(context, fake, served = true) {
  const { ctx } = context
  const whileServed = []
  const forms = {
    get(namespace) {
      assert.equal(namespace, 'dsh-fingerprint-lab')
      return fake.form
    },
    whileServed(namespaces, register) {
      whileServed.push(namespaces.slice())
      if (!served) return () => {}
      return register(new Set(namespaces))
    },
  }
  ctx.inject = (names, callback) => {
    context.injected.push(names[0])
    if (names[0] !== 'configForms') return
    callback({
      configForms: forms,
      effect: ctx.effect,
      slots: ctx.slots,
    })
  }
  return { whileServed }
}

const FORM_DEFAULTS = {
  enabled: true,
  providers: [],
  sanitizePrompt: false,
  sanitizeUserMessages: false,
  sanitizeToolResults: false,
  sanitizeUserAgent: true,
  stripAttributionHeaders: true,
  protectedHeaders: ['authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'x-dsh-auth-token', 'x-deepseek-auth-token'],
}

test('the client attaches the native config form and registers the Plugins-page card', async () => {
  const definition = await loadBundle()
  const module = definition.factory(() => reactStub())
  const context = clientContext('en')
  const fake = fakeConfigForm(FORM_DEFAULTS)
  const { whileServed } = withConfigForms(context, fake)
  module.apply(context.ctx)

  // The settings section stays; the bundle page card is added on top of it.
  const section = context.registered.find((entry) => entry.options.name === 'settings.section')
  assert.ok(section, 'settings.section is still registered')
  assert.equal(section.options.id, 'dsh-fingerprint-lab')
  const card = context.registered.find((entry) => entry.options.name === 'plugins.bundle.config')
  assert.ok(card, 'the Plugins page configuration card is registered')
  assert.equal(card.options.key, 'dsh-fingerprint-lab')
  assert.equal(typeof card.component, 'function')

  assert.deepEqual(context.injected, ['settings.section', 'configForms', 'plugins.bundle.config'])
  assert.deepEqual(whileServed, [['dsh-fingerprint-lab']])
  assert.ok(context.effects.includes('dsh-fingerprint-lab: styles') || context.effects.includes('dsh-fingerprint-lab:styles'))
  assert.ok(context.effects.includes('dsh-fingerprint-lab: config form'))
  assert.ok(context.effects.includes('dsh-fingerprint-lab: plugins-page card'))
  // Attaching subscribed to the shared form snapshot.
  assert.equal(fake.subscribers.size, 1)
})

test('the Plugins-page card is not registered until the Host serves the namespace', async () => {
  const definition = await loadBundle()
  const module = definition.factory(() => reactStub())
  const context = clientContext('en')
  const fake = fakeConfigForm(FORM_DEFAULTS)
  const { whileServed } = withConfigForms(context, fake, false)
  module.apply(context.ctx)

  assert.deepEqual(whileServed, [['dsh-fingerprint-lab']])
  assert.equal(context.registered.some((entry) => entry.options.name === 'plugins.bundle.config'), false)
  assert.ok(context.registered.some((entry) => entry.options.name === 'settings.section'))
  // The form is still attached, so the Settings page can read accepted values.
  assert.equal(fake.subscribers.size, 1)
})

test('a client without configForms still registers the settings section', async () => {
  const definition = await loadBundle()
  const module = definition.factory(() => reactStub())
  const context = clientContext('en')
  let probed = false
  context.ctx.inject = (names, callback) => {
    probed = true
    assert.deepEqual(names, ['configForms'])
    callback({ configForms: undefined, effect: context.ctx.effect, slots: context.ctx.slots })
  }
  module.apply(context.ctx)
  assert.equal(probed, true)
  assert.equal(context.registered.length, 1)
  assert.equal(context.registered[0].options.name, 'settings.section')
})

/**
 * A tiny hook-capable React stub. It renders one component to a plain element
 * tree and runs the effects, which is enough to inspect labels and invoke the
 * handlers the real renderer would wire to inputs.
 */
function hookReact() {
  const states = []
  const effects = []
  let cursor = 0
  let effectCursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
    useRef(value) {
      const index = cursor++
      if (!(index in states)) states[index] = { current: value }
      return states[index]
    },
    useCallback: (fn) => fn,
    useEffect(fn) {
      const index = effectCursor++
      if (effects[index] === undefined) effects[index] = fn
    },
  }
  function render(type, props) {
    cursor = 0
    effectCursor = 0
    const output = type({ ...props, t: T_FOR_TEST })
    return output
  }
  /** Flatten a rendered element tree depth-first. */
  function walk(node, visit) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) walk(child, visit)
      return
    }
    if (typeof node.type === 'function') {
      const nested = node.type({ ...node.props, children: node.children })
      walk(nested, visit)
      return
    }
    visit(node)
    for (const child of node.children ?? []) walk(child, visit)
  }
  return { React, states, effects, render, walk }
}

const T_FOR_TEST = {
  masterTitle: 'Master switch',
  masterHint: 'Off forwards every request untouched; the rules stay saved.',
  scopeTitle: 'Rewrite scope',
  scopePrompt: 'Prompt and body text',
  scopePromptHint: 'prompt hint',
  scopeUserAgent: 'User-Agent',
  scopeUserAgentHint: 'ua hint',
  scopeAttribution: 'Attribution headers',
  scopeAttributionHint: 'attr hint',
  scopeUserMessages: 'User messages',
  scopeUserMessagesHint: 'msg hint',
  scopeToolResults: 'Tool results',
  scopeToolResultsHint: 'tool hint',
  protectedTitle: 'Protected headers',
  protectedHint: 'protected hint',
  providersTitle: 'Provider scope',
  providersHint: 'providers hint',
  providersPlaceholder: 'every provider',
  pluginCard: {
    status: 'Status',
    active: 'Active',
    off: 'Off',
    disabled: 'Off — every request is forwarded untouched; the saved rules stay as they are.',
    saveNow: 'Saved to the profile configuration. No restart is needed.',
    loading: 'Reading the configuration form...',
    unavailable: 'This DSH does not expose the configuration form service.',
    readOnly: 'This browser cannot change the profile configuration; the form is read-only.',
    notActive: 'The configuration form is unavailable for this plugin row.',
    rulesNote: 'Rules are edited in Settings > Fingerprint lab.',
    title: 'Configuration',
    hint: 'Saved into this profile’s plugin configuration and applied immediately.',
  },
  errors: { 'config-unavailable': 'unavailable', 'config-rejected': 'rejected', 'config-failed': 'failed' },
}

test('the Plugins-page card renders the native config controls and writes through the shared form', async () => {
  const definition = await loadBundle()
  const rt = hookReact()
  const module = definition.factory(() => rt.React)
  const context = clientContext('en')
  const fake = fakeConfigForm(FORM_DEFAULTS)
  withConfigForms(context, fake)

  const savedFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, init) => {
    requests.push(String(url))
    return new Response(
      JSON.stringify({
        ok: true,
        config: { ...FORM_DEFAULTS, storePath: '', verbose: false },
        availableProviders: [
          { id: 'scnet', name: 'SCNet' },
          { id: 'deepseek-official', name: 'DeepSeek API' },
        ],
        stats: {},
        rules: [],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  try {
    module.apply(context.ctx)
    const card = context.registered.find((entry) => entry.options.name === 'plugins.bundle.config')
    assert.ok(card, 'card registered')

    const view = () => {
      const nodes = []
      const tree = rt.render(card.component, { view: 'page' })
      rt.walk(tree, (node) => nodes.push(node))
      return nodes
    }
    const textOf = (node) =>
      (node.children ?? [])
        .map((child) => (typeof child === 'string' ? child : child !== null && typeof child === 'object' ? textOf(child) : ''))
        .join('')
    const labels = (nodes) => {
      const out = []
      for (const node of nodes) {
        if (node.type !== 'label') continue
        const input = (node.children ?? []).find((child) => child !== null && typeof child === 'object' && child.type === 'input')
        if (input === undefined || input.props.type !== 'checkbox') continue
        out.push({ text: textOf(node), input })
      }
      return out
    }

    // First render registers the effects; run them, then render with the
    // snapshot and server answer the effects delivered.
    view()
    for (const effect of rt.effects) await effect()
    await new Promise((resolve) => setTimeout(resolve, 0))
    let nodes = view()

    assert.ok(requests.some((url) => url === '/api/local/dsh-fingerprint-lab/state'))
    const allText = nodes.map((node) => textOf(node)).join('\n')
    assert.match(allText, /Configuration/, 'the card has its own title')

    // Every switch carries its translated label (a regression guard for the
    // label keys the first GUI pass got wrong).
    let toggles = labels(nodes)
    const texts = toggles.map((entry) => entry.text)
    for (const label of ['Active', 'Prompt and body text', 'User-Agent', 'Attribution headers', 'User messages', 'Tool results', 'SCNet · scnet', 'DeepSeek API · deepseek-official']) {
      assert.ok(texts.includes(label), 'toggle labelled ' + label + ' (got: ' + texts.join(' | ') + ')')
    }
    // The providers we actually serve from the Host were merged into the card.
    assert.equal(toggles.find((entry) => entry.text === 'SCNet · scnet').input.props.checked, false)
    assert.equal(toggles.find((entry) => entry.text === 'Prompt and body text').input.props.checked, false)
    assert.equal(toggles.find((entry) => entry.text === 'Active').input.props.checked, true)

    // Toggle the prompt switch: a controlled checkbox fires its change handler
    // with the event; the value must go through form.set and nothing else.
    toggles.find((entry) => entry.text === 'Prompt and body text').input.props.onChange({ target: { checked: true } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(fake.writes, [['sanitizePrompt', true]])
    nodes = view()
    toggles = labels(nodes)
    assert.equal(toggles.find((entry) => entry.text === 'Prompt and body text').input.props.checked, true)
    assert.match(nodes.map((node) => textOf(node)).join('\n'), /Saved to the profile configuration/)

    // A provider checkbox writes the whole providers array.
    toggles.find((entry) => entry.text === 'SCNet · scnet').input.props.onChange({ target: { checked: true } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(fake.writes[1], ['providers', ['scnet']])

    // Protected headers: typing is local until blur, then the parsed array is written.
    nodes = view()
    let protectedInput = nodes.find((node) => node.type === 'input' && typeof node.props.placeholder === 'string' && node.props.placeholder.includes('x-dsh-auth-token'))
    assert.ok(protectedInput, 'the protected-headers input exists')
    protectedInput.props.onChange({ target: { value: 'Authorization, cookie, custom-key' } })
    nodes = view()
    protectedInput = nodes.find((node) => node.type === 'input' && typeof node.props.placeholder === 'string' && node.props.placeholder.includes('x-dsh-auth-token'))
    protectedInput.props.onBlur()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(fake.writes[2], ['protectedHeaders', ['authorization', 'cookie', 'custom-key']])

    // No /config fallback was used while the native form is available.
    assert.equal(requests.some((url) => url.endsWith('/config')), false)
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('a read-only form disables the card controls and never writes', async () => {
  const definition = await loadBundle()
  const rt = hookReact()
  const module = definition.factory(() => rt.React)
  const context = clientContext('en')
  const fake = fakeConfigForm(FORM_DEFAULTS)
  fake.push({ writable: false })
  withConfigForms(context, fake)
  const savedFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true, config: { ...FORM_DEFAULTS }, availableProviders: [], stats: {}, rules: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  try {
    module.apply(context.ctx)
    const card = context.registered.find((entry) => entry.options.name === 'plugins.bundle.config')
    const nodes = []
    const tree = rt.render(card.component, { view: 'page' })
    rt.walk(tree, (node) => nodes.push(node))
    for (const effect of rt.effects) await effect()
    await new Promise((resolve) => setTimeout(resolve, 0))
    nodes.length = 0
    rt.walk(rt.render(card.component, { view: 'page' }), (node) => nodes.push(node))
    const checkboxes = nodes.filter((node) => node.type === 'input' && node.props.type === 'checkbox')
    assert.ok(checkboxes.length >= 5)
    assert.ok(checkboxes.every((node) => node.props.disabled === true), 'every control is disabled')
    assert.match(nodes.map((node) => (node.children ?? []).filter((child) => typeof child === 'string').join('')).join('\n') + JSON.stringify(nodes.map((n) => n.props?.className ?? '')), /read-only|readOnly|fpl-warn/)
    assert.deepEqual(fake.writes, [])
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('the Settings section renders the shared config controls beside the rules panel', async () => {
  const definition = await loadBundle()
  const rt = hookReact()
  const module = definition.factory(() => rt.React)
  const context = clientContext('en')
  const fake = fakeConfigForm(FORM_DEFAULTS)
  withConfigForms(context, fake)

  const savedFetch = globalThis.fetch
  const savedSetInterval = globalThis.setInterval
  globalThis.setInterval = () => 0
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify({
        ok: true,
        config: { ...FORM_DEFAULTS, storePath: '', verbose: false },
        stats: { requests: 2, bodies: 1, headers: 1 },
        rules: [],
        store: '~/.dsh/fingerprint-lab.json',
        compileErrors: [],
        availableProviders: [{ id: 'scnet', name: 'SCNet' }],
        lastPayload: null,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  try {
    module.apply(context.ctx)
    const section = context.registered.find((entry) => entry.options.name === 'settings.section')
    assert.ok(section)
    // First render is the loading state; its effect fetches /state.
    rt.render(section.component, {})
    for (const effect of rt.effects) await effect()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const nodes = []
    rt.walk(rt.render(section.component, {}), (node) => nodes.push(node))
    const collect = (node) =>
      typeof node === 'string' ? node : node !== null && typeof node === 'object' && Array.isArray(node.children) ? node.children.map(collect).join('') : ''
    const text = nodes.map((node) => collect(node)).join('\n')
    for (const copy of ['Status', 'Save rules', 'Preview', 'Prompt and body text', 'Attribution headers', 'User-Agent', 'SCNet · scnet', 'Protected headers']) {
      assert.ok(text.includes(copy), 'the Settings page renders ' + copy)
    }
    // The config controls are the same component fed by the shared form: toggling
    // the prompt switch on the Settings page writes through form.set as well.
    const labels = nodes.filter((node) => node.type === 'label')
    let promptToggle
    for (const label of labels) {
      const input = (label.children ?? []).find((child) => child !== null && typeof child === 'object' && child.type === 'input' && child.props.type === 'checkbox')
      if (input !== undefined && collect(label).includes('Prompt and body text')) promptToggle = input
    }
    assert.ok(promptToggle, 'the prompt toggle exists on the Settings page')
    promptToggle.props.onChange({ target: { checked: true } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(fake.writes, [['sanitizePrompt', true]])
  } finally {
    globalThis.fetch = savedFetch
    globalThis.setInterval = savedSetInterval
  }
})
