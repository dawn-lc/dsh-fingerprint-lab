# dsh-fingerprint-lab

Rule-driven rewrite of this DSH's outbound request fingerprints, edited from a
Settings page. Every fingerprint is a rule row, not a constant in the source.

[中文说明](README.zh.md)

## What it does

    system-prompt/assemble waterfall   text rules rewrite sections and runtime contexts
    globalThis.fetch wrapper           JSON body (system / messages / tools), User-Agent, attribution headers
    /api/local/dsh-fingerprint-lab/*   authenticated JSON API used by the panel
    /fp command                        status, on, off, rules, reload

A rule is JSON:

    { id, kind: "text" | "ua" | "header" | "request",
      enabled, pattern, flags, replacement, action? }

`action` exists only for the kinds that use one (`header`: strip / replace,
`request`: skip / only). Rules are stored in `<dsh home>/.dsh/fingerprint-lab.json`
and recompiled on save, so an edit applies to the next request.

## Install

Into a profile, from npm:

    dsh plugin --profile <profile> add dsh-fingerprint-lab

or open **Plugins** in the Web sidebar, choose **Add plugin**, and enter
`dsh-fingerprint-lab`. A local checkout can be linked with
`link:<absolute directory>` instead. Then open **Settings › Fingerprint lab**.

Requires DSH `^0.3.0-rc.1 || ^0.4.0-alpha.1` (`engines.dsh`). The provider scope
reads the step's model selection, then the agent's options, then the session's
last committed request context — the same order as DSH 0.4's built-in prompt
variables.

## Settings panel

The bundle registers one `settings.section` page:

    Status            master state, counters, store path, last rewrite
    Master switch     forwards everything untouched when off
    Rewrite scope     prompt and body text (off by default) / User-Agent / attribution headers /
                      user messages / tool results, plus the protected-header list that exempts credentials
    Provider scope    registered routes to limit the prompt rewrite to; none checked = all
    Rules             enabled, kind, pattern, flags, replacement, order; Save / Restore defaults
    Preview           four tabs: text, request body, User-Agent, headers
    Manual            kinds, ordering, scope and storage notes

The switches save immediately; rule rows save with **Save rules**, which refuses
an invalid regular expression. The panel talks to the Host through
`/api/local/dsh-fingerprint-lab/*` on the shared authenticated connection
channel; no loopback-only page is used.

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
- Credentials are protected by the `protectedHeaders` config item (default:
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
- The panel is the editor of record: a value it saves wins over the static
  defaults in the bundle patch, so a toggle survives a restart.
- To restrict processing to model and tool traffic instead, add an `only` rule for
  it followed by a catch-all `skip` rule (e.g. pattern `^`, flags `m`).

## Limits

- The store file defaults to the DSH home: `.dsh/fingerprint-lab.json`; override
  it with the `storePath` config item.
- Editing rules changes what this DSH sends. It does not change providers,
  models, routes, credentials or tool names.

## Development

    npm run check      # syntax of every module, then the full test suite

`test/` covers the rules engine, body/header rewriting, the fetch wrapper, the
assembly waterfall and its provider scope, the path display, the JSON API end to
end, the bundle manifest (patch, engines, client section, exports, locales, icon,
panel registration), and the shipped defaults against **real captured
system-prompt text** (`test/fixtures/system-prompt.txt`): every text rule that
real prompt text exercises must still match it, and no fingerprint token may
survive the default rules. The fixture is captured from this installation's own
sessions with user paths, profile name and port replaced by placeholders.

## License

The original work in this repository is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source.

The fingerprint ridges in `icon.svg` are adapted from the Lucide icon `fingerprint` under the ISC License; those adapted portions remain under ISC and are not relicensed under MITNC-1.0. See [docs/THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md).
