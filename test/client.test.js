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
