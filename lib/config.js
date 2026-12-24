/**
 * dsh-fingerprint-lab — the configuration contract.
 *
 * The settings the panel edits used to live in the plugin's own JSON store.
 * They are now declared here as a normal DSH Config schema: the settings
 * service projects the `.volatile()` fields as a live form, the configuration
 * editor persists edits into the profile patch, and the running plugin reads
 * the new value through `ref.get()` without remounting.
 *
 * `storePath` and `verbose` stay ordinary fields. They are read once in
 * `apply`, so changing them restarts the plugin — which is exactly what they
 * need. Only the rule rows still live in the plugin's own store file.
 */
import Schema from '@deepseek-ai/schemastery'

import { DEFAULT_PROTECTED_HEADERS } from './rules.js'

/** Field names a config patch may carry, in form order. */
export const CONFIG_KEYS = [
  'enabled',
  'providers',
  'sanitizePrompt',
  'sanitizeUserMessages',
  'sanitizeToolResults',
  'sanitizeUserAgent',
  'stripAttributionHeaders',
  'protectedHeaders',
  'storePath',
  'verbose',
]

/** The configuration fields the settings form exposes (all are volatile). */
export const LIVE_CONFIG_KEYS = CONFIG_KEYS.filter((key) => key !== 'storePath' && key !== 'verbose')

export const Config = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('Master switch. Off forwards every request untouched; the rules stay saved.')
    .volatile(),
  providers: Schema.array(Schema.string())
    .default([])
    .description(
      'Provider ids whose prompt may be rewritten. Empty means every provider. Only the assembled prompt is scoped; request bodies, User-Agent and headers are rewritten for every provider.',
    )
    .volatile(),
  sanitizePrompt: Schema.boolean()
    .default(false)
    .description(
      'Off by default. Rewrites the assembled prompt (sections and runtime contexts) and the request body text (system, messages, tool descriptions).',
    )
    .volatile(),
  sanitizeUserMessages: Schema.boolean()
    .default(false)
    .description(
      'Off by default. Rewrites user messages inside the request body when text rewriting is on. Rewriting a user message changes what the model reads.',
    )
    .volatile(),
  sanitizeToolResults: Schema.boolean()
    .default(false)
    .description(
      'Off by default. Rewrites tool results inside the request body when text rewriting is on. The model may then edit text that no longer matches the disk.',
    )
    .volatile(),
  sanitizeUserAgent: Schema.boolean()
    .default(true)
    .description('Replaces the attributed User-Agent when a `ua` rule matches it.')
    .volatile(),
  stripAttributionHeaders: Schema.boolean()
    .default(true)
    .description('Strips `x-*-dsh-*` / `x-*-harness-*` headers when a `header` rule matches.')
    .volatile(),
  protectedHeaders: Schema.array(Schema.string())
    .default([...DEFAULT_PROTECTED_HEADERS])
    .description('Header names that header rules never strip or replace. Credentials live here.')
    .volatile(),
  storePath: Schema.string()
    .default('')
    .description('Rules file. Empty means ~/.dsh/fingerprint-lab.json. Changing it restarts the plugin.'),
  verbose: Schema.boolean().default(false).description('Verbose logging. Changing it restarts the plugin.'),
})

export default Config
