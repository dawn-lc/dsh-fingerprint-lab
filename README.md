# dsh-fingerprint-lab

Rule-driven rewrite of this DSH's outbound request fingerprints. The rules are
edited from a Settings page; the master switch and rewrite scopes are native DSH
plugin configuration, saved live from the Configuration card on the Plugins page.
Every fingerprint is a rule row, not a constant in the source.

[中文说明](README.zh.md)

## What it does

    system-prompt/assemble waterfall   text rules rewrite sections and runtime contexts
    globalThis.fetch wrapper           JSON body (system / messages / tools), User-Agent, attribution headers
    Config (native DSH configuration)  master switch, rewrite scopes, protected headers, provider scope (volatile fields)
    /api/local/dsh-fingerprint-lab/*   authenticated JSON API used by the rules panel, preview and status
    /fp command                        status, on, off, rules, reload

A rule is JSON:

    { id, kind: "text" | "ua" | "header" | "request",
      enabled, pattern, flags, replacement, action? }

`action` exists only for the kinds that use one (`header`: strip / replace,
`request`: skip / only). Rules are stored in `<dsh home>/.dsh/fingerprint-lab.json`
and recompiled on save, so an edit applies to the next request. Configuration
items are not in that file: DSH keeps them in the profile's `cordis.patch.yml`
(see below).

## Install

Into a profile, from npm:

    dsh plugin --profile <profile> add dsh-fingerprint-lab

or open **Plugins** in the Web sidebar, choose **Add plugin**, and enter
`dsh-fingerprint-lab`. A local checkout can be linked with
`link:<absolute directory>` instead. Then open **Plugins › Fingerprint lab ›
Settings** (the Configuration area of the `dsh-fingerprint-lab` bundle page) for
the switches, or **Settings › Fingerprint lab** for the rules and preview.

Requires DSH `^0.3.0-rc.1 || ^0.4.0-alpha.1` (`engines.dsh`). The provider scope
reads the step's model selection, then the agent's options, then the session's
last committed request context — the same order as DSH 0.4's built-in prompt
variables.

## Configuration items: native DSH Config

The master switch, rewrite scopes, protected-header list and provider scope are
native DSH configuration items in the plugin's `Config` schema (`lib/config.js`),
and every runtime field is declared `.volatile()`. DSH's settings service
projects and validates them, the configuration editor saves each edit into the
active profile's Cordis patch (or the home patch when it overrides the row), and
the change is committed into the running plugin through stable references — no
restart, no page refresh.

The form lives in the **Configuration** area of the **Plugins › Fingerprint lab ›
Settings** page (the `plugins.bundle.config` slot, keyed by the bundle name
`dsh-fingerprint-lab`, driven by the live form of
`ctx.configForms.get('dsh-fingerprint-lab')`), and is mirrored at the top of
**Settings › Fingerprint lab**. Both surfaces read and write the same form, so
their values always agree.

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Master switch; off forwards everything untouched and keeps the rules |
| `providers` | `[]` | Only these providers get the prompt rewrite; empty = all. Does not scope bodies, UA or headers |
| `sanitizePrompt` | `false` | Master switch for prompt and request-body text rewriting (off by default) |
| `sanitizeUserMessages` | `false` | Also rewrite user messages when text rewriting is on |
| `sanitizeToolResults` | `false` | Also rewrite tool results when text rewriting is on |
| `sanitizeUserAgent` | `true` | Replace the User-Agent when a `ua` rule matches |
| `stripAttributionHeaders` | `true` | Strip attribution headers when a `header` rule matches |
| `protectedHeaders` | six credential header names | Header names no header rule ever touches |
| `storePath` | `''` | Rules file; ordinary field, changing it restarts the plugin |
| `verbose` | `false` | Ordinary field, changing it restarts the plugin |

`storePath` and `verbose` are not volatile: changing them restarts the plugin
like any ordinary configuration, and `apply` reads them again. The bundle's
`cordis.patch.yml` no longer declares static `config` defaults — the schema
defaults are the shipped values and the profile stores only fields you changed
explicitly. You can also edit the profile's `cordis.patch.yml` directly (or
write through `dsh-config-editor`) to set these fields.

Upgrading from 0.4 or earlier, the legacy plugin store's `config` block is
migrated once into the profile patch on the plugin's first real use (opening a
panel, `/fp`, or one model request): only fields that differ from the shipped
defaults are written and an explicit profile value is never overridden; the old
`config` block is then dropped and the store keeps the rules only. Until the
migration commits, the legacy values keep applying in memory. The write goes
through the configuration editor, which refuses to be nested inside Loader's HMR
transaction — and `apply` plus everything it schedules runs inside that
transaction — so the migration is kicked off by the first real use instead of
from `apply`.

## Rules panel

The bundle still registers one `settings.section` page, **Settings › Fingerprint
lab**, with the same native configuration controls mirrored at the top plus the
rules part:

    Status        master state, counters, rules store path, last rewrite
    Config        the native configuration controls (same as the Plugins-page card)
    Rules         enabled, kind, pattern, flags, replacement, order; Save / Restore defaults
    Preview       four tabs: text, request body, User-Agent, headers
    Manual        kinds, ordering, scope and storage notes

The configuration controls call the shared form returned by
`ctx.configForms.get('dsh-fingerprint-lab')` (`getSnapshot` / `subscribe` /
`set`); DSH's settings service validates the complete Config and persists it into
the profile patch. The Plugins-page card is registered only while the Host
serves the namespace, via `configForms.whileServed(['dsh-fingerprint-lab'], …)` —
the same pattern `dsh-context` uses. When the service is unavailable (an older
client host), the controls fall back to the `/config` route, which persists
through the same configuration editor and no longer writes the plugin store.
Rule rows save with **Save rules**, which refuses an invalid regular expression;
rules, preview and `/state` still use `/api/local/dsh-fingerprint-lab/*` on the
shared authenticated connection channel, with no loopback-only page.

Both configuration surfaces and the rules panel share one visual language,
matching `dsh-change` and the other locally maintained plugins: 16px/600
section titles, 14px option labels, 12px supporting copy, `--dsw-alias-*` theme
tokens, 36×20 pill switches, 32px inputs, and consistent spacing, radii, focus
rings, and typography across rule editing and preview. The shared rules live
under the plugin's own `.fpl-*` scope; selectors, keyboard behavior, and writes
through ConfigForms are unchanged by the style unification.

## What each boundary can do

| Boundary | Rewrites | Provider scoped |
|---|---|---|
| `system-prompt/assemble` waterfall | prompt sections and runtime contexts | yes |
| `globalThis.fetch` wrapper | request body text, User-Agent, attribution headers | no |

The provider scope applies to the prompt rewrite only, because DSH hands the
request to `llm/stream` deep-frozen: listeners may read it, never rewrite it.
Both shipped adapters resolve the global `fetch` at call time (pi-ai uses
`options.fetch ?? globalThis.fetch`, the DeepSeek Messages transport calls
`fetch` directly), so the wrapper still sees the final wire request — that is
where the serialized body and the headers are rewritten.

The current attribution identity is `deepseek-harness/<version>
(+https://github.com/deepseek-ai/deepseek-harness)` with an optional
` dsh-profile/<name>` suffix, and attribution headers are carried only by
`user-agent`. The shipped `ua` rule matches both `deepseek-harness/` and legacy
`deepseek-dsh/` spellings; a header rule matching `x-*-dsh-*` / `x-*-harness-*`
stays for adapters that add one.

## Preview

The Preview card has one tab per rewrite surface, so every rule kind can be
exercised before a switch or a save is trusted:

| Tab | Runs | Shows |
|---|---|---|
| Text | the `text` rules over any sample | rewritten text, matched and remaining fingerprints |
| Request body | the `text` rules over a serialized provider request | rewritten JSON, the model, and that user messages / tool results stay byte-exact unless enabled |
| User-Agent | the `ua` rule over one header value | labelled Before / After values and the rule that fired |
| Headers | the `ua` and `header` rules over a header bag | one block per header with labelled Before / After and a removed / replaced / unchanged tag |

Previews run against the live configuration, report "no change" when their
switch is off, and never touch the store or a real request.

## Safety

- Authenticated browser API only; no auth tokens of its own, no telemetry, no
  outbound calls of its own.
- **Text rewriting is off by default.** A fresh profile rewrites only the
  User-Agent and the attribution headers; the assembled prompt and the request
  body text change only after you turn on **Prompt and body text** under Rewrite
  scope (one switch covers both).
- A rejected rule edit changes neither memory nor the store file.
- Tool results and user messages stay byte-exact unless you enable them: rewriting
  tool results makes the model edit text that no longer matches the disk.
- The session log keeps the original text; only the outbound request is rewritten.
- Scope is data: `request` rules match a `METHOD URL` first line plus one
  `name: value` per header, and decide `skip` / `only`. The shipped
  `skip-dsh-account` rule skips only the account platform queries on
  `platform.deepseek.com` / `harness.deepseek.com` — not model or tool requests
  that carry the same account grant. The shipped `skip-provider-tools` rule skips
  the provider's own `/tools/search` and `/tools/fetch` control-plane calls on any
  origin, since rewriting their User-Agent or attribution headers buys nothing.
  No rule matching means fingerprint, so every request stays modifiable; an empty
  or disabled list restores that completely.
- Credentials are protected by the native `protectedHeaders` config item (default:
  `authorization`, `proxy-authorization`, `cookie`, `x-api-key`,
  `x-dsh-auth-token`, `x-deepseek-auth-token`): no `header` rule may strip or
  replace those names, and the header preview honours the same list. An explicit
  empty list turns the protection off.
- An invalid regular expression is refused when you save, with the compile error;
  a stored rule that stops compiling is skipped instead of failing a request.
- The store location is shown to the panel and to `/fp status` with the home
  directory collapsed (`~/.dsh/fingerprint-lab.json`), so neither a screenshot
  nor a pasted log carries the account name.
- The shipped `ua` replacement is neutral
  (`Mozilla/5.0 (compatible; local-agent/1.0)`): it names no product and does not
  advertise that fingerprints are rewritten. A rule's own `replacement` wins.
- The shipped rule set stays lean: eight `text` rules cover identity sentences,
  the two runtime-context lines, the `.dsh` and install paths, brand tokens and
  `DSH_` names. A store written by an older version gains a newly shipped default
  rule once (this release adds `skip-provider-tools`); rules you edited or deleted
  are never overwritten or re-added.

## Behaviour worth knowing

- Rules run in list order, so a greedy pattern can swallow neighbouring text. The
  shipped order puts the `.dsh` path rule before the install-path rule for that
  reason.
- A `complete` prompt section is restored from its replacement after the
  waterfall; that replacement is rewritten too, so the identity does not survive
  the restore.
- The native `Config` is the editor of record for configuration: a form change
  is saved into the profile patch and survives a restart, while the plugin's own
  store remains the source of truth for rules. A configuration saved by an older
  version in the plugin store is migrated once; afterwards the store carries no
  `config` block.
- To restrict processing to model and tool traffic instead, add an `only` rule for
  it followed by a catch-all `skip` rule (e.g. pattern `^`, flags `m`).

## Limits

- The rules store file defaults to the DSH home: `.dsh/fingerprint-lab.json`;
  override it with the native `storePath` config item (an ordinary field, so
  changing it restarts the plugin). Configuration itself lives in the profile's
  Cordis patch, not in that file.
- Editing rules changes what this DSH sends. It does not change providers,
  models, routes, credentials or tool names.

## Development

    npm run check      # syntax of every module, then the full test suite

`test/` covers the rules engine, body/header rewriting, the fetch wrapper, the
assembly waterfall and its provider scope, the path display, the JSON API end to
end, the native `Config` schema (volatile marks and defaults), configuration
writes and the legacy-store migration (including the HMR-transaction retry),
the client `configForms` wiring and configuration-card rendering, the bundle
manifest (patch, engines, peerDependencies, client section, exports, locales,
icon, panel registration), and the shipped defaults against **real captured
system-prompt text** (`test/fixtures/system-prompt.txt`): every text rule that
real prompt text exercises must still match it, and no fingerprint token may
survive the default rules. The fixture is captured from this installation's own
sessions with user paths, profile name and port replaced by placeholders.

## License

The original work in this repository is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source.

The white fingerprint glyph in `icon.svg` is Phosphor Icons Fill `fingerprint` (@phosphor-icons/core 2.1.1) under the MIT License, placed on a gradient backplate composed for this plugin. The adapted glyph remains under MIT and is not relicensed under MITNC-1.0; the backplate and composition are original work under MITNC-1.0. Earlier versions through 0.5.0 used a Lucide-derived fingerprint; its ISC notice is kept as history. See [docs/THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md).
