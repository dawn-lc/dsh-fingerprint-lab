/**
 * dsh-fingerprint-lab — client half.
 *
 * A Settings page (`settings.section`) that edits the rule set the host half
 * applies: the master switch, the rewrite scopes, the provider scope, the rule
 * rows, a live preview and the manual.
 *
 * All copy is bilingual. The page follows the client locale service's active
 * language (`getLocale` + `subscribe`) and re-renders on a language switch, so
 * both the navigation label and the page copy follow the app setting rather
 * than the browser's. Styling uses the app's own `--dsw-alias-*` tokens and is
 * installed once per page from `apply`, then removed when the plugin unloads.
 *
 * Rule rows are saved explicitly (the button commits the whole list, and a bad
 * regex is refused there); switches and the provider scope save immediately.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fingerprint-lab',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const API = '/api/local/dsh-fingerprint-lab'
    const CSS_MARK = 'dsh-fingerprint-lab'

    /* ------------------------------------------------------------ strings */

    const EN = {
      section: 'Fingerprint lab',
      loading: 'Loading rules...',
      offline: 'The Host API is unavailable. Is the plugin row enabled?',
      statusTitle: 'Status',
      active: 'Active',
      off: 'Off',
      rulesWord: 'rules',
      requests: 'requests seen',
      bodies: 'bodies rewritten',
      headers: 'headers rewritten',
      storePath: 'Store',
      lastPayload: 'Last rewrite',
      none: 'none yet',
      masterTitle: 'Master switch',
      masterHint: 'Off forwards every request untouched; the rules stay saved. Saved immediately in this profile\'s plugin configuration.',
      scopeTitle: 'Rewrite scope',
      scopePrompt: 'Prompt and body text',
      scopePromptHint: 'Off by default. Rewrites the assembled prompt (sections and runtime contexts) and the request body text (system, messages, tool descriptions). User-Agent and attribution headers are rewritten either way.',
      scopeUserAgent: 'User-Agent',
      scopeUserAgentHint: 'Swaps the attributed User-Agent when a `ua` rule matches it.',
      scopeAttribution: 'Attribution headers',
      scopeAttributionHint: 'Strips `x-*-dsh-*` / `x-*-harness-*` headers when a `header` rule matches.',
      scopeUserMessages: 'User messages',
      scopeUserMessagesHint: 'Off by default: rewriting a user message changes what the model reads.',
      scopeToolResults: 'Tool results',
      scopeToolResultsHint: 'Off by default: rewriting tool results makes the model edit text that no longer matches the disk.',
      protectedTitle: 'Protected headers',
      protectedHint: 'Header names (comma-separated) that header rules never strip or replace — credentials live here. Defaults to authorization, cookie, x-api-key, x-dsh-auth-token and x-deepseek-auth-token.',
      providersTitle: 'Provider scope',
      providersPlaceholder: 'every provider',
      providersHint: 'Check the routes to limit the prompt rewrite to; nothing checked means every provider. The request body, User-Agent and headers are rewritten for every provider either way.',
      providersScope: 'Current scope',
      providersEmpty: 'The Host reported no registered provider routes; enter them by hand below.',
      rulesTitle: 'Rules',
      addRule: 'Add rule',
      rulesIdHint: 'The line above each row is its rule id — a preview names the rule it hit by that id.',
      flagsHint: 'Matching is a JavaScript regular expression; Flags are its modifiers — g replaces every match, i ignores case, m is multiline, s lets . match newlines.',
      requestRuleHint: 'A `request` rule decides whether an outbound request is fingerprinted at all. Its pattern runs against a "METHOD URL" first line followed by one "name: value" per header; the first matching rule wins (skip = pass through, only = fingerprint). A request no rule matches is fingerprinted, so every request stays modifiable.',
      flagsDefault: 'case-sensitive, first match only',
      flagsFirstOnly: 'first match only',
      flags: {
        g: 'every match',
        i: 'ignore case',
        m: 'multiline',
        s: 'dot matches newline',
        u: 'unicode',
        v: 'unicode sets',
        y: 'sticky',
        d: 'indices',
      },
      saveRules: 'Save rules',
      saving: 'Saving...',
      saved: 'Saved.',
      unsaved: 'Unsaved changes.',
      resetRules: 'Restore defaults',
      resetNotice: 'Default rules restored.',
      resetConfirm: 'Click again to confirm',
      staleRules: 'The stored rules changed in another panel. Reload to replace your draft; saving is paused so it cannot overwrite them.',
      reload: 'Reload rules',
      previewTitle: 'Preview',
      preview: 'Run',
      output: 'Result',
      changed: 'rewritten',
      unchanged: 'unchanged',
      previewTabs: { text: 'Text', body: 'Request body', ua: 'User-Agent', headers: 'Headers' },
      previewHints: {
        text: 'Runs the text rules over any sample: prompt text, a body fragment or plain prose.',
        body: 'Paste a provider request body as JSON. User messages and tool results are rewritten only when those switches are on.',
        ua: 'Runs the User-Agent rule over the sample header value.',
        headers: 'One "Name: value" per line. The header bag lowercases names and the last duplicate wins.',
      },
      previewNotProvider: 'Not a provider request: no messages[] and no system string, so nothing is rewritten.',
      previewOff: 'The matching switch is off, so this preview changes nothing.',
      previewNoMatch: 'No rule matched this sample, so it stays as it is.',
      previewLead: 'Previews run the saved rules over one sample. Nothing is sent and nothing is saved.',
      diffBefore: 'Before',
      diffAfter: 'After',
      pluginCard: {
        status: 'Status',
        active: 'Active',
        off: 'Off',
        disabled: 'Off — every request is forwarded untouched; the saved rules stay as they are.',
        saveNow: 'Saved to the profile configuration. No restart is needed.',
        loading: 'Reading the configuration form...',
        unavailable:
          'This DSH does not expose the configuration form service; the values below come from the plugin API and are saved in the plugin store.',
        readOnly: 'This browser cannot change the profile configuration; the form is read-only.',
        notActive: 'The configuration form is unavailable for this plugin row. Is the bundle active in this profile?',
        rulesNote: 'Rules are edited in Settings > Fingerprint lab.',
        title: 'Configuration',
        hint: 'Saved into this profile’s plugin configuration and applied immediately — no restart. Rules stay under Settings > Fingerprint lab.',
      },
      previewUaExplain: 'The `ua` rule replaces the whole User-Agent string when its pattern matches.',
      previewHeadersExplain: 'Each header after the `ua` and `header` rules. The preview applies them to this sample bag directly; whether a real request is processed at all is decided first by the `request` rules (the shipped one skips dsh account requests).',
      previewRule: 'rule',
      previewParsed: 'provider request',
      previewModel: 'model',
      previewHits: 'hits',
      tagRemoved: 'removed',
      tagReplaced: 'replaced',
      tagKept: 'unchanged',
      manualTitle: 'Manual',
      manual: [
        {
          title: '1. What it rewrites',
          lines: [
            'The plugin rewrites two boundaries: the assembled system prompt (before the request is built), and the serialized outbound request (body text, User-Agent, attribution headers) through a fetch wrapper.',
            'Text rewriting — the assembled prompt and the request body text — is off by default and lives on one switch; User-Agent and attribution header rewriting are on by default and have their own switches.',
            'It never changes providers, models, routes, credentials or tool names, and it does not touch the session log: the log keeps the original text.',
            'Scope is a rule too: `request` rules match "METHOD URL" plus the request headers and decide whether a request is fingerprinted at all (skip / only). The shipped `skip-dsh-account` rule lets dsh\'s account requests through, and `skip-provider-tools` lets the provider\'s own tools/search and tools/fetch calls through; a request no rule matches is fingerprinted, so every request stays modifiable.',
          ],
        },
        {
          title: '2. Rule kinds',
          lines: [
            'text — a regular expression applied to prompt text, request body text and tool descriptions.',
            'ua — when the current User-Agent matches, it is replaced as a whole.',
            'header — a request header whose name matches is stripped, or set to the replacement when its action is replace.',
            'Credential headers listed under Rewrite scope → Protected headers (authorization, cookie, x-api-key, x-dsh-auth-token, …) are never stripped or replaced.',
          ],
        },
        {
          title: '3. Order and scope',
          lines: [
            'Rules run top to bottom; a greedy rule can swallow text a later rule needed. The shipped order puts the `.dsh` path rule before the install-path rule for that reason.',
            'Provider scope applies to the prompt rewrite only. The wire-level rewrite cannot be scoped by provider: dsh freezes the request handed to `llm/stream`, so listeners may read it but not rewrite it.',
          ],
        },
        {
          title: '4. Byte-exact by default',
          lines: [
            'User messages and tool results are not rewritten unless you switch them on. Tool results are the dangerous case: the model would edit text that no longer matches the disk.',
            'The prompt and body text switch is off in a fresh profile, so a new install changes only the User-Agent and attribution headers until you turn text rewriting on.',
          ],
        },
        {
          title: '5. Storage and commands',
          lines: [
            'Configuration — the master switch, the rewrite scopes, protected headers and the provider scope — is native DSH plugin configuration. The form is on the Plugins page under dsh-fingerprint-lab › Configuration and is mirrored at the top of this page. A change is validated against the plugin schema, saved into this profile\'s Cordis patch (or the home patch when it overrides the row) and applied immediately; the plugin does not restart.',
            'Rule rows are the only thing left in the plugin store file shown above, written by atomic replacement. `/fp on|off` writes the master switch into the native configuration, `/fp reload` re-reads the rules, and `/fp status|rules` only reports. A store written by an older version gains a newly shipped default rule once; rules you edited or deleted are never overwritten or re-added.',
            'A configuration saved by an older version in the plugin store is migrated once into the profile patch: the values you changed are kept, then the old config block is dropped from the store.',
          ],
        },
        {
          title: '6. Preview',
          lines: [
            'One tab per rewrite surface: text, request body, User-Agent and headers. Each tab runs the current saved rules, reports "no change" when its switch is off, and never writes the store.',
          ],
        },
      ],
      errors: {
        'invalid-rules': 'A rule could not be compiled.',
        'invalid-json': 'The request body was not valid JSON.',
        'invalid-config': 'The configuration patch was not an object.',
        'config-unavailable': 'Configuration can only be saved in an active profile next to DSH; it cannot be saved here.',
        'config-failed': 'The settings service could not save this value.',
        'config-rejected':
          'This value was refused: another settings change raced it, or it does not fit the configuration schema.',
        'too-large': 'The request body is too large.',
        'save-failed': 'The store file could not be written.',
        unreadable: 'The request body could not be read.',
        'reset-failed': 'The default rules could not be applied.',
        offline: 'The Host API is unavailable.',
      },
      kinds: { text: 'text', ua: 'ua', header: 'header', request: 'request' },
      row: {
        enabled: 'Enabled',
        id: 'Rule id',
        kind: 'Kind',
        pattern: 'Pattern',
        flags: 'Flags',
        replacement: 'Replacement',
        action: 'Action',
        requestPattern: 'e.g. ^POST https://host/path  or  ^x-custom-header:',
        up: 'Move up',
        down: 'Move down',
        remove: 'Remove rule',
        stripHeader: 'Delete this header (uncheck to write the replacement instead)',
        replacementUnused: 'not used while this header is deleted',
      },
      actions: {
        skip: 'skip — pass through untouched',
        only: 'only — fingerprint this request',
      },
      sampleDefault:
        'You are an AI agent powered by DeepSeek Harness.\n' +
        'Current DSH file policy: danger-full-access.\n' +
        'Path C:\\Users\\me\\.dsh\\config.json',
    }

    const ZH = {
      section: '特征实验室',
      loading: '正在加载规则...',
      offline: '宿主接口不可用，请确认插件行已启用。',
      statusTitle: '状态',
      active: '已启用',
      off: '已停用',
      rulesWord: '条规则',
      requests: '已见请求',
      bodies: '已改写正文',
      headers: '已改写请求头',
      storePath: '存储文件',
      lastPayload: '最近改写',
      none: '暂无',
      masterTitle: '总开关',
      masterHint: '关闭后所有请求原样转发，规则仍然保存。立即写入当前 profile 的插件配置。',
      scopeTitle: '改写范围',
      scopePrompt: '提示词与正文文本',
      scopePromptHint: '默认关闭。开启后改写装配好的提示词（章节与运行时上下文）与请求正文文本（system、messages、工具描述）；User-Agent 与归属请求头不受此开关影响。',
      scopeUserAgent: 'User-Agent',
      scopeUserAgentHint: '当 `ua` 规则命中时整体替换带归属的 User-Agent。',
      scopeAttribution: '归属请求头',
      scopeAttributionHint: '当 `header` 规则命中时删除 `x-*-dsh-*` / `x-*-harness-*` 请求头。',
      scopeUserMessages: '用户消息',
      scopeUserMessagesHint: '默认关闭：改写用户消息会改变模型读到的内容。',
      scopeToolResults: '工具结果',
      scopeToolResultsHint: '默认关闭：改写工具结果会让模型修改与磁盘不一致的文本。',
      protectedTitle: '受保护的请求头',
      protectedHint: '这些请求头永不被 header 规则删除或替换（逗号分隔）——凭据就在这里。默认包含 authorization、cookie、x-api-key、x-dsh-auth-token、x-deepseek-auth-token。',
      providersTitle: 'Provider 范围',
      providersPlaceholder: '全部 provider',
      providersHint: '勾选要限制的路由；一个都不勾表示全部。该范围只约束提示词改写；请求正文、User-Agent 与请求头对所有 provider 生效。',
      providersScope: '当前范围',
      providersEmpty: '宿主没有报告已注册的路由，可在下面手动输入。',
      rulesTitle: '规则',
      addRule: '新增规则',
      rulesIdHint: '每行上方是该规则的 ID；预览里「命中规则」用的就是它。',
      flagsHint: '「匹配」是 JavaScript 正则表达式，「标志」是它的修饰符：g 全部匹配、i 忽略大小写、m 多行、s 让点号匹配换行。',
      requestRuleHint: '`request` 规则决定一条出站请求是否做特征改写：匹配对象第一行是「METHOD URL」，后面每个请求头一行「name: value」；自上而下第一条命中的规则生效（跳过 = 原样放过，仅处理 = 做改写）。没有任何规则命中时默认做改写，所以所有请求都保留可修改能力。',
      flagsDefault: '区分大小写，仅替换第一处',
      flagsFirstOnly: '仅替换第一处',
      flags: {
        g: '全部匹配',
        i: '忽略大小写',
        m: '多行',
        s: '点号匹配换行',
        u: 'Unicode',
        v: 'Unicode 集合',
        y: '粘性',
        d: '索引',
      },
      saveRules: '保存规则',
      saving: '保存中...',
      saved: '已保存。',
      unsaved: '有未保存的改动。',
      resetRules: '恢复默认规则',
      resetNotice: '已恢复默认规则。',
      resetConfirm: '再点一次确认恢复',
      staleRules: '存储中的规则已在其他面板被修改；为避免覆盖，已暂停保存。请重新载入。',
      reload: '重新载入规则',
      previewTitle: '预览',
      preview: '运行',
      output: '结果',
      changed: '已改写',
      unchanged: '未改动',
      previewTabs: { text: '文本', body: '请求正文', ua: 'User-Agent', headers: '请求头' },
      previewHints: {
        text: '用当前文本规则跑任意样例：提示词文本、正文片段或普通文本。',
        body: '粘贴 provider 请求正文（JSON）。用户消息与工具结果只有在对应开关打开时才会被改写。',
        ua: '用当前 User-Agent 规则跑这段样例值。',
        headers: '每行一个 "Name: value"。请求头名会被统一小写，同名以最后一次为准。',
      },
      previewNotProvider: '这不是 provider 请求（缺少 messages[] 或 system 字符串），因此不会改写。',
      previewOff: '对应开关已关闭，此预览不会产生改动。',
      previewNoMatch: '当前规则没有匹配到这段样例，所以保持原样。',
      previewLead: '预览用已保存的规则跑一段样例：不发送请求，也不写入存储。',
      diffBefore: '改写前',
      diffAfter: '改写后',
      pluginCard: {
        status: '状态',
        active: '运行中',
        off: '已关闭',
        disabled: '已关闭 —— 所有请求原样转发，已保存的规则保持不变。',
        saveNow: '已写入 profile 配置，不需要重启。',
        loading: '正在读取配置表单...',
        unavailable: '当前 DSH 不提供配置表单服务；下面的值来自插件接口，会保存到插件自己的存储文件。',
        readOnly: '此浏览器不能修改 profile 配置；表单只读。',
        notActive: '这个插件行没有可用的配置表单。bundle 在当前 profile 中是否处于活动状态？',
        rulesNote: '规则在「设置 › 特征实验室」中编辑。',
        title: '配置',
        hint: '保存在当前 profile 的插件配置里并立即生效，无需重启。规则仍在「设置 › 特征实验室」中编辑。',
      },
      previewUaExplain: '`ua` 规则命中一段 User-Agent 时，会把整条字符串替换成设定值。',
      previewHeadersExplain: '这是 `ua` 与 `header` 规则处理后的请求头。预览把规则直接套在这组样例头上；真实请求是否被处理，先由 `request` 规则决定（默认规则会跳过 dsh 的账户请求）。',
      previewRule: '命中规则',
      previewParsed: 'provider 请求',
      previewModel: '模型',
      previewHits: '命中',
      tagRemoved: '已移除',
      tagReplaced: '已替换',
      tagKept: '未变',
      manualTitle: '说明书',
      manual: [
        {
          title: '一、改写边界',
          lines: [
            '插件改写两处：装配好的系统提示词（在请求构建之前），以及通过 fetch 包装器改写的出站请求（正文文本、User-Agent、归属请求头）。',
            '文本改写——装配好的提示词与请求正文文本——默认关闭，由同一个开关控制；User-Agent 与归属请求头的改写默认开启，各有独立开关。',
            '它不会改动 provider、模型、路由、凭据或工具名，也不改写会话日志：日志保留原文。',
            '影响范围也是规则：`request` 规则匹配「METHOD URL」加请求头，决定一条请求是否做特征改写（跳过 / 仅处理）。默认的 `skip-dsh-account` 规则放过 dsh 的账户请求，`skip-provider-tools` 放过 provider 自己的 tools/search 与 tools/fetch 调用；没有规则命中的请求默认做改写，所以所有请求都保留可修改能力。',
          ],
        },
        {
          title: '二、规则类型',
          lines: [
            'text — 正则表达式，作用于提示词文本、请求正文文本与工具描述。',
            'ua — 当前 User-Agent 命中时整体替换。',
            'header — 名称匹配的请求头被删除（action 为 replace 时改为写入替换值）。',
            '改写范围 → 受保护的请求头（authorization、cookie、x-api-key、x-dsh-auth-token 等）永不被删除或替换。',
          ],
        },
        {
          title: '三、顺序与范围',
          lines: [
            '规则自上而下执行，贪婪规则可能吞掉后续规则要用的文本；默认顺序把 `.dsh` 路径规则放在安装路径规则之前就是这个原因。',
            'Provider 范围只约束提示词改写。线路级改写无法按 provider 区分：dsh 交给 `llm/stream` 的请求是冻结的，监听器只能读取、不能改写。',
          ],
        },
        {
          title: '四、默认逐字节保留',
          lines: [
            '除非显式开启，用户消息与工具结果不会被改写。工具结果是危险的一种：模型会去修改与磁盘不再一致的文本。',
            '新 profile 里「提示词与正文文本」是关闭的：全新安装只改 User-Agent 与归属请求头，除非你手动打开文本改写。',
          ],
        },
        {
          title: '五、存储与命令',
          lines: [
            '配置——总开关、改写范围、受保护请求头与 Provider 范围——是 DSH 原生插件配置。表单位于 Plugins 页的 dsh-fingerprint-lab › Configuration，也镜像在本页顶部。改动会按插件 schema 校验，写入当前 profile 的 Cordis patch（被 home patch 覆盖时写入 home patch）并立即生效，不重启插件。',
            '存储文件里只剩规则行，仍用原子替换写入。`/fp on|off` 把总开关写入原生配置，`/fp reload` 重新读取规则，`/fp status|rules` 只做报告。旧版本写下的存储会一次性补上新增的默认规则，你编辑或删除过的规则不会被覆盖或重新加回。',
            '旧版本保存在插件存储里的配置只会迁移一次到 profile patch：你改过的值会保留，随后存储里的旧 config 块被丢弃。',
          ],
        },
        {
          title: '六、预览',
          lines: [
            '四个页签分别试跑一类改写：文本、请求正文、User-Agent、请求头。每个页签都用当前已保存的规则运行；对应开关关闭时显示「未改动」，且预览不会写入存储。',
          ],
        },
      ],
      errors: {
        'invalid-rules': '有规则无法编译。',
        'invalid-json': '请求体不是合法 JSON。',
        'invalid-config': '配置补丁不是对象。',
        'config-unavailable': '只有在处于活动 profile 中才能保存配置，此处无法保存。',
        'config-failed': '设置服务保存这个值失败。',
        'config-rejected': '这个值被拒绝了：另一处设置改动抢先一步，或它不符合配置 schema。',
        'too-large': '请求体过大。',
        'save-failed': '存储文件写入失败。',
        unreadable: '请求体无法读取。',
        'reset-failed': '默认规则应用失败。',
        offline: '宿主接口不可用。',
      },
      kinds: { text: 'text', ua: 'ua', header: 'header', request: 'request' },
      row: {
        enabled: '启用',
        id: '规则 ID',
        kind: '类型',
        pattern: '匹配',
        flags: '标志',
        replacement: '替换',
        action: '动作',
        requestPattern: '例如 ^POST https://host/path  或  ^x-custom-header:',
        up: '上移',
        down: '下移',
        remove: '删除规则',
        stripHeader: '删除这个请求头（取消勾选则改为写入替换值）',
        replacementUnused: '删除该请求头时此值不生效',
      },
      actions: {
        skip: '跳过 —— 原样放过',
        only: '仅处理 —— 做特征改写',
      },
      sampleDefault:
        '你是一个由 DeepSeek Harness 驱动的 AI agent。\n' +
        'Current DSH file policy: danger-full-access.\n' +
        '路径 C:\\Users\\me\\.dsh\\config.json',
    }

    /* ------------------------------------------------------- preview samples */

    // A plausible but fictional profile name: the sample must not echo the name
    // of the profile this bundle happens to be installed in.
    const SAMPLE_UA =
      'deepseek-harness/0.4.0-alpha.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/example'

    const SAMPLE_HEADERS = [
      'user-agent: ' + SAMPLE_UA,
      'content-type: application/json',
      'x-deepseek-harness-session: 6f1c9a',
    ].join('\n')

    const SAMPLE_BODY = JSON.stringify(
      {
        model: 'deepseek-v4-flash',
        system: 'You are an AI agent powered by DeepSeek Harness.',
        messages: [
          { role: 'user', content: 'An @ prefix marks a path C:/Users/me/.dsh/config.json' },
          { role: 'tool', content: 'file: C:/Users/me/.dsh/config.json' },
        ],
        tools: [{ name: 'read', description: 'Read a file under the dsh installation.' }],
      },
      null,
      2,
    )

    const PREVIEW_KINDS = ['text', 'body', 'ua', 'headers']

    /**
     * The locale service instance captured by `apply`. The page reads the active
     * language from it and subscribes for re-render, so a language switch updates
     * both this page and its navigation label.
     */
    const localeFace = {
      active: () => 'en',
      subscribe: () => () => {},
    }

    function copyFor(localeId) {
      return String(localeId ?? 'en').toLowerCase().startsWith('zh') ? ZH : EN
    }

    function copy() {
      let id = 'en'
      try {
        id = localeFace.active()
      } catch {
        // An unreadable locale snapshot falls back to English.
      }
      return copyFor(id)
    }

    /* --------------------------------------------------------- config face */

    // The plugin's profile entry id is also its settings namespace.
    const CONFIG_NS = 'dsh-fingerprint-lab'

    const CONFIG_UNAVAILABLE = {
      status: 'unavailable',
      value: undefined,
      base: undefined,
      user: undefined,
      revision: undefined,
      writable: false,
    }

    /**
     * The browser half of the native configuration.
     *
     * `attach(form)` hooks up the `ConfigFormController` that
     * `ctx.configForms.get(CONFIG_NS)` returns: the same form the Plugins page
     * and the settings service share. The controller owns the accepted values
     * (resolved `value`, inherited `base`, revision and writability);
     * `set(field, value)` goes through the Host settings service, which
     * validates the complete Config, writes it into the profile patch through
     * the configuration editor and commits the volatile references in place.
     * Without the service (an older DSH) the form stays unavailable and the
     * panel falls back to the plugin's own `/config` route.
     */
    const configFace = {
      form: null,
      subscribers: new Set(),
      getSnapshot() {
        const form = this.form
        if (form === null || typeof form.getSnapshot !== 'function') return CONFIG_UNAVAILABLE
        try {
          const snapshot = form.getSnapshot()
          return snapshot !== null && typeof snapshot === 'object' ? snapshot : CONFIG_UNAVAILABLE
        } catch {
          return CONFIG_UNAVAILABLE
        }
      },
      subscribe(listener) {
        this.subscribers.add(listener)
        return () => {
          this.subscribers.delete(listener)
        }
      },
      notify() {
        for (const listener of Array.from(this.subscribers)) {
          try {
            listener()
          } catch {
            // One broken subscriber must not stop the others.
          }
        }
      },
      attach(form) {
        this.form = form
        let detach = () => {}
        if (form !== null && form !== undefined && typeof form.subscribe === 'function') {
          detach = form.subscribe(() => this.notify())
        }
        this.notify()
        return () => {
          try {
            detach()
          } catch {
            // The controller may already be disposed.
          }
          if (this.form === form) this.form = null
          this.notify()
        }
      },
      /**
       * Submit one patch, one field at a time. Resolves `{ ok }` or
       * `{ ok: false, code }` where `code` is a copy key in `t.errors`.
       */
      async set(patch) {
        const form = this.form
        if (form === null || typeof form.set !== 'function') return { ok: false, code: 'config-unavailable' }
        for (const [field, value] of Object.entries(patch ?? {})) {
          let accepted
          try {
            // The form queues concurrent writers and recovers its mirror after
            // a refusal (stale revision, schema rejection, rejected write).
            accepted = await form.set(field, value)
          } catch (cause) {
            return { ok: false, code: 'config-failed', cause }
          }
          if (accepted === false) {
            return { ok: false, code: 'config-rejected', field }
          }
        }
        return { ok: true }
      },
    }

    /** Subscribe a component to the shared form snapshot. */
    function useConfigSnapshot() {
      const [snapshot, setSnapshot] = useState(() => configFace.getSnapshot())
      useEffect(() => {
        setSnapshot(configFace.getSnapshot())
        return configFace.subscribe(() => setSnapshot(configFace.getSnapshot()))
      }, [])
      return snapshot
    }

    /**
     * Accepted live values over the Host's last `/state` answer. The form
     * snapshot is authoritative for the volatile fields; `/state` still
     * supplies the ordinary ones and the fallback when no form exists.
     */
    function mergeConfig(serverConfig, formSnapshot) {
      const base = serverConfig !== null && typeof serverConfig === 'object' ? serverConfig : {}
      if (
        formSnapshot === null ||
        formSnapshot === undefined ||
        formSnapshot.status !== 'ready' ||
        formSnapshot.value === null ||
        typeof formSnapshot.value !== 'object'
      ) {
        return base
      }
      return { ...base, ...formSnapshot.value }
    }

    /* ---------------------------------------------------------------- css */

    const CSS = [
      '.fpl{display:flex;flex-direction:column;gap:12px;max-width:760px;width:100%;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.fpl-card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}',
      '.fpl-head{display:flex;align-items:center;gap:8px;min-height:20px;flex-wrap:wrap}',
      '.fpl-title{font-size:13px;font-weight:500}',
      '.fpl-grow{flex:1 1 auto}',
      '.fpl-badge{padding:0 8px;border-radius:6px;font-size:11px;line-height:18px;background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-secondary)}',
      '.fpl-badge.is-on{color:var(--dsw-alias-state-success-primary)}',
      '.fpl-badge.is-off{color:var(--dsw-alias-label-tertiary)}',
      '.fpl-muted{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-warn{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warning-primary,#b8860b)}',
      '.fpl-err{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}',
      '.fpl-ok{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary)}',
      '.fpl-path{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);word-break:break-all;user-select:text}',
      '.fpl-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px}',
      '.fpl-group{display:flex;flex-direction:column;gap:12px}',
      '.fpl-scope{display:flex;flex-direction:column;gap:2px;padding:6px 0;border-top:1px solid var(--dsw-alias-border-l3)}',
      '.fpl-toggle{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}',
      '.fpl-toggle input[type=checkbox]{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-state-business-primary);cursor:pointer}',
      '.fpl-inp{box-sizing:border-box;width:100%;min-height:28px;padding:3px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none;user-select:text}',
      '.fpl-inp:focus{border-color:var(--dsw-alias-state-business-primary)}',
      '.fpl-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
      '.fpl-area{box-sizing:border-box;width:100%;min-height:60px;padding:5px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;resize:vertical;outline:none;user-select:text}',
      '.fpl-area:focus{border-color:var(--dsw-alias-state-business-primary)}',
      '.fpl-rule{display:flex;flex-direction:column;gap:6px;padding:9px 0;border-top:1px solid var(--dsw-alias-border-l3)}',
      '.fpl-rule-id{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);word-break:break-all;user-select:text}',
      '.fpl-rule-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.fpl-rule-fields{display:flex;flex-direction:column;gap:6px}',
      '.fpl-field{display:grid;grid-template-columns:44px minmax(0,1fr);gap:6px;align-items:center}',
      '.fpl-rule-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.fpl-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-inp-narrow{width:auto;min-width:104px}',
      '.fpl-inp-flags{width:64px;min-width:64px}',
      '.fpl-inp:disabled{opacity:.55}',
      '.fpl-ops{display:flex;gap:4px;margin-left:auto}',
      '.fpl-btn{font:inherit;font-size:12px;line-height:20px;padding:3px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}',
      '.fpl-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.fpl-btn:disabled{opacity:.5;cursor:default}',
      '.fpl-btn.is-primary{border-color:var(--dsw-alias-button-info-fill);background:var(--dsw-alias-button-info-fill);color:#fff}',
      '.fpl-btn.is-primary:hover:not(:disabled){border-color:var(--dsw-alias-button-info-hover);background:var(--dsw-alias-button-info-hover)}',
      '.fpl-btn.is-ghost{border-style:dashed;color:var(--dsw-alias-label-secondary)}',
      '.fpl-btn.is-armed{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
      '.fpl-btn.is-icon{padding:1px 7px;line-height:18px}',
      '.fpl-tabs{display:flex;gap:4px;flex-wrap:wrap}',
      '.fpl-tab{font:inherit;font-size:11px;line-height:18px;padding:1px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}',
      '.fpl-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.fpl-tab.is-active{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}',
      '.fpl-diff{display:flex;flex-direction:column;gap:6px}',
      '.fpl-block{display:flex;flex-direction:column;gap:4px}',
      '.fpl-block-label{display:flex;align-items:center;gap:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-pre{margin:0;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-all;user-select:text}',
      '.fpl-entry{display:flex;flex-direction:column;gap:3px;padding:6px 0;border-top:1px solid var(--dsw-alias-border-l3)}',
      '.fpl-entry-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.fpl-entry-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:16px;color:var(--dsw-alias-label-primary);user-select:text}',
      '.fpl-entry-line{display:flex;gap:8px;font-size:11px;line-height:16px}',
      '.fpl-entry-key{flex:0 0 48px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-entry-val{min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;color:var(--dsw-alias-label-secondary);user-select:text}',
      '.fpl-tag{font-size:11px;line-height:16px}',
      '.fpl-tag.is-removed{color:var(--dsw-alias-state-error-primary)}',
      '.fpl-tag.is-replaced{color:var(--dsw-alias-state-warning-primary,#b8860b)}',
      '.fpl-tag.is-kept{color:var(--dsw-alias-label-tertiary)}',
      '.fpl-manual{font-size:12px;color:var(--dsw-alias-label-tertiary);user-select:text}',
      '.fpl-manual summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary);user-select:none}',
      '.fpl-manual-body{margin-top:8px;display:flex;flex-direction:column;gap:10px}',
      '.fpl-manual-head{font-weight:500;color:var(--dsw-alias-label-secondary);margin-bottom:2px}',
      '.fpl-manual-p{margin:0;line-height:18px}',
      '@media (max-width:720px){.fpl-grid{grid-template-columns:1fr}}',
      // Unified settings surface shared with dsh-change: 16px group
      // headings, 14px row labels, 12px supporting copy, 36x20 pill switches,
      // 32px controls and restrained separators using DSH theme tokens.
      '.fpl{display:flex;flex-direction:column;gap:0;max-width:960px;width:100%;padding:4px 0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}',
      '.fpl-card{display:flex;flex-direction:column;gap:10px;padding:18px 0;border:0;border-top:1px solid var(--dsw-alias-border-l2);border-radius:0}',
      '.fpl > .fpl-card:first-of-type{padding-top:4px;border-top:0}',
      '.fpl-head{display:flex;align-items:center;gap:8px;min-height:24px;flex-wrap:wrap}',
      '.fpl-title{font-size:16px;font-weight:600;line-height:24px;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}',
      '.fpl-grow{flex:1 1 auto}',
      '.fpl-badge{padding:0 7px;border-radius:var(--dsw-radius-sm,8px);font-size:11px;line-height:20px;background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-secondary)}',
      '.fpl-badge.is-on{color:var(--dsw-alias-state-success-primary)}',
      '.fpl-badge.is-off{color:var(--dsw-alias-label-tertiary)}',
      '.fpl-muted{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-warn{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warning-primary,#b8860b)}',
      '.fpl-err{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}',
      '.fpl-ok{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.fpl-path{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);word-break:break-all;user-select:text}',
      '.fpl-card > .fpl-err,.fpl-card > .fpl-ok{margin-top:4px;order:20}',
      '.fpl-card .fpl-block{gap:6px}',
      '.fpl-block + .fpl-block{margin-top:8px;padding-top:18px;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.fpl-card .fpl-block > .fpl-label,.fpl-card .fpl-block .fpl-head .fpl-label,.fpl-card .fpl-block > .fpl-head .fpl-title{font-size:16px;font-weight:600;line-height:24px;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}',
      '.fpl-card .fpl-block > .fpl-grid{display:flex;flex-direction:column;gap:0}',
      '.fpl-card .fpl-block .fpl-scope{gap:2px;padding:0;border:0}',
      '.fpl-toggle{display:inline-flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}',
      '.fpl-toggle input[type=checkbox]{box-sizing:border-box;position:relative;flex:none;width:36px;height:20px;margin:0;padding:0;border:none;border-radius:10px;background:var(--dsw-alias-border-l2,var(--color-neutral-400));appearance:none;-webkit-appearance:none;cursor:pointer;transition:background-color 140ms ease}',
      '.fpl-toggle input[type=checkbox]::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform 140ms ease}',
      '.fpl-toggle input[type=checkbox]:checked{background:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}',
      '.fpl-toggle input[type=checkbox]:checked::after{transform:translateX(16px)}',
      '.fpl-toggle input[type=checkbox]:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px}',
      '.fpl-toggle input[type=checkbox]:disabled{opacity:.45;cursor:default}',
      '.fpl-toggle:has(input:disabled){cursor:default}',
      '.fpl-card .fpl-block .fpl-toggle{display:flex;flex-direction:row-reverse;justify-content:space-between;align-items:center;gap:24px;width:100%;padding:10px 0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}',
      '.fpl-card .fpl-block .fpl-config-providers{display:flex;flex-direction:column;align-items:stretch;gap:0;margin-top:2px}',
      '.fpl-card .fpl-block > .fpl-inp{margin-top:2px}',
      '.fpl-inp{box-sizing:border-box;width:100%;min-height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:30px;outline:none;user-select:text}',
      '.fpl-inp:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.fpl-inp:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.fpl-inp:disabled{opacity:.5;cursor:default}',
      '.fpl-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}',
      '.fpl-area{box-sizing:border-box;width:100%;min-height:88px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;resize:vertical;outline:none;user-select:text}',
      '.fpl-area:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.fpl-area:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.fpl-area.fpl-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px}',
      '.fpl-inp-narrow{width:auto;min-width:112px}',
      '.fpl-inp-flags{width:72px;min-width:72px}',
      '.fpl-rule{display:flex;flex-direction:column;gap:8px;padding:14px 0;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.fpl-rule-id{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);word-break:break-all;user-select:text}',
      '.fpl-rule-line{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}',
      '.fpl-rule-fields{display:flex;flex-direction:column;gap:8px}',
      '.fpl-field{display:grid;grid-template-columns:52px minmax(0,1fr);gap:8px 12px;align-items:center}',
      '.fpl-rule-foot{display:flex;align-items:center;gap:12px;flex-wrap:wrap}',
      '.fpl-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-ops{display:flex;gap:8px;margin-left:auto}',
      '.fpl-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,10px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:30px;cursor:pointer;white-space:nowrap}',
      '.fpl-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.fpl-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.fpl-btn:disabled{opacity:.5;cursor:default}',
      '.fpl-btn.is-primary{border-color:var(--dsw-alias-button-info-fill);background:var(--dsw-alias-button-info-fill);color:#fff}',
      '.fpl-btn.is-primary:hover:not(:disabled){border-color:var(--dsw-alias-button-info-hover);background:var(--dsw-alias-button-info-hover)}',
      '.fpl-btn.is-ghost{border-style:dashed;color:var(--dsw-alias-label-secondary)}',
      '.fpl-btn.is-armed{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
      '.fpl-btn.is-icon{height:28px;padding:0 8px;line-height:26px}',
      '.fpl-tabs{display:flex;gap:8px;flex-wrap:wrap}',
      '.fpl-tab{box-sizing:border-box;display:inline-flex;align-items:center;height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,10px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:30px;cursor:pointer;white-space:nowrap}',
      '.fpl-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.fpl-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.fpl-tab.is-active{border-color:var(--dsw-alias-button-info-fill);background:var(--dsw-alias-button-info-fill);color:#fff}',
      '.fpl-diff{display:flex;flex-direction:column;gap:8px}',
      '.fpl-block-label{display:flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-pre{margin:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px;white-space:pre-wrap;word-break:break-all;user-select:text}',
      '.fpl-entry{display:flex;flex-direction:column;gap:6px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.fpl-entry-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);user-select:text}',
      '.fpl-entry-line{display:flex;gap:8px;font-size:12px;line-height:18px}',
      '.fpl-entry-key{flex:0 0 52px;color:var(--dsw-alias-label-tertiary)}',
      '.fpl-tag{font-size:12px;line-height:18px}',
      '.fpl-manual{font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);user-select:text}',
      '.fpl-manual summary{cursor:pointer;font-size:13px;color:var(--dsw-alias-label-secondary);user-select:none}',
      '.fpl-manual-body{margin-top:12px;display:flex;flex-direction:column;gap:12px}',
      '.fpl-manual-head{font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:4px;font-size:14px;line-height:22px}',
      '.fpl-manual-p{margin:0;line-height:20px}',
      '@media (max-width:720px){.fpl-field{grid-template-columns:1fr;gap:4px}}',
      '@media (prefers-reduced-motion:reduce){.fpl-toggle input[type=checkbox],.fpl-toggle input[type=checkbox]::after{transition:none}}',
    ].join('\n')

    function installStyles(doc) {
      if (typeof doc === 'undefined' || doc === null || typeof doc.createElement !== 'function') return () => {}
      if (doc.querySelector('style[data-plugin-css="' + CSS_MARK + '"]') !== null) return () => {}
      const tag = doc.createElement('style')
      tag.dataset.pluginCss = CSS_MARK
      tag.textContent = CSS
      doc.head.appendChild(tag)
      return () => {
        try {
          tag.remove()
        } catch {
          // A detached document is already gone.
        }
      }
    }

    /* ---------------------------------------------------------------- api */

    async function call(path, options) {
      const init = {
        credentials: 'same-origin',
        ...(options ?? {}),
        headers: { 'content-type': 'application/json', ...((options && options.headers) ?? {}) },
      }
      let response
      try {
        response = await fetch(API + path, init)
      } catch {
        throw Object.assign(new Error('offline'), { code: 'offline' })
      }
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body === null || typeof body !== 'object' || body.ok === false) {
        const code = body !== null && typeof body === 'object' && typeof body.code === 'string' ? body.code : ''
        const text = body !== null && typeof body === 'object' && typeof body.error === 'string' ? body.error : 'HTTP ' + response.status
        throw Object.assign(new Error(text), { code })
      }
      return body
    }

    function localize(t, cause) {
      const code = cause !== null && typeof cause === 'object' && typeof cause.code === 'string' ? cause.code : ''
      const copyText = code !== '' && t.errors !== undefined ? t.errors[code] : undefined
      if (typeof copyText === 'string') return copyText
      return cause instanceof Error ? cause.message : String(cause)
    }

    /* ----------------------------------------------------------- controls */

    function Toggle(props) {
      return h(
        'label',
        { className: 'fpl-toggle', title: props.hint },
        h('input', {
          type: 'checkbox',
          checked: props.checked === true,
          disabled: props.disabled === true,
          onChange: (event) => props.onChange(event.target.checked),
        }),
        h('span', null, props.label),
      )
    }

    function Scope(props) {
      return h(
        'div',
        { className: 'fpl-scope' },
        h(Toggle, { label: props.label, checked: props.checked, disabled: props.disabled === true, onChange: props.onChange }),
        h('p', { className: props.warn === true ? 'fpl-warn' : 'fpl-muted' }, props.hint),
      )
    }

    /* ------------------------------------------------------ config editor */

    /**
     * The configuration block shown both at the top of the Settings page and
     * on the Plugins page (the plugins.bundle.config card).
     *
     * `values` is the effective configuration (`/state` for ordinary fields,
     * the shared configForms snapshot for the volatile ones). `save(patch)`
     * persists through the form when DSH serves one and falls back to the
     * plugin's own `/config` route otherwise. It resolves `{ ok, notice }` or
     * `{ ok: false, code }` — never throws — so both surfaces share it.
     */
    function ConfigEditor(props) {
      const t = props.t
      const p = t.pluginCard
      const config = props.config
      const formState = props.formState
      const providersJoined = (Array.isArray(config.providers) ? config.providers : []).join(', ')
      const protectedJoined = (Array.isArray(config.protectedHeaders) ? config.protectedHeaders : []).join(', ')
      const [providers, setProviders] = useState(providersJoined)
      const [protectedText, setProtectedText] = useState(protectedJoined)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [prevJoined, setPrevJoined] = useState(providersJoined + '\n' + protectedJoined)

      // Adopt the accepted values when they changed underneath (a save, another
      // editor, a reset) without clobbering what is being typed locally.
      const joined = providersJoined + '\n' + protectedJoined
      if (joined !== prevJoined) {
        setPrevJoined(joined)
        setProviders(providersJoined)
        setProtectedText(protectedJoined)
      }

      const status = formState !== null && formState !== undefined ? formState.status : 'unavailable'
      const writable = status === 'ready' && formState.writable === true
      const usable = typeof props.save === 'function' && (props.mode !== 'native' || writable)

      const submit = async (patch) => {
        setError('')
        setNotice('')
        if (typeof props.save !== 'function') {
          setError(t.errors['config-unavailable'])
          return
        }
        const result = await props.save(patch)
        if (result !== null && result !== undefined && result.ok === true) {
          setNotice(p.saveNow)
        } else {
          const code = result !== null && result !== undefined && typeof result.code === 'string' ? result.code : ''
          const location =
            formState !== null && formState !== undefined && formState.status === 'unavailable' ? p.notActive : ''
          setError(location !== '' ? location : t.errors[code] ?? String(result?.cause ?? code))
        }
      }

      const commitProviders = () => {
        const next = providers
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        const current = providersJoined
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        if (next.join(',') === current.join(',')) return
        void submit({ providers: next })
      }

      const commitProtected = () => {
        const next = protectedText
          .split(',')
          .map((entry) => entry.trim().toLowerCase())
          .filter(Boolean)
        const current = protectedJoined
          .split(',')
          .map((entry) => entry.trim().toLowerCase())
          .filter(Boolean)
        if (next.join(',') === current.join(',')) return
        void submit({ protectedHeaders: next })
      }

      const toggleProvider = (id, checked) => {
        const current = Array.isArray(config.providers) ? config.providers : []
        const next = checked ? Array.from(new Set([...current, id])) : current.filter((entry) => entry !== id)
        void submit({ providers: next })
      }

      const readOnly = props.readOnly === true || !usable

      return h(
        'div',
        { className: 'fpl-card' + (props.mode === 'native' ? ' is-native' : '') },
        error !== '' ? h('p', { className: 'fpl-err', role: 'alert' }, error) : null,
        notice !== '' ? h('p', { className: 'fpl-ok', role: 'status' }, notice) : null,
        props.showStatus === true
          ? h(
              'div',
              { className: 'fpl-head' },
              h('span', { className: 'fpl-title' }, p.status),
              h(
                'span',
                { className: 'fpl-badge ' + (config.enabled === false ? 'is-off' : 'is-on') },
                config.enabled === false ? p.off : p.active,
              ),
              h('span', { className: 'fpl-grow' }),
              h('span', { className: 'fpl-muted' }, props.headMeta ?? ''),
            )
          : null,
        props.showStatus === true && config.enabled === false ? h('p', { className: 'fpl-muted' }, p.disabled) : null,
        status === 'loading'
          ? h('p', { className: 'fpl-muted' }, p.loading)
          : status === 'unavailable' && props.mode !== 'native'
            ? h('p', { className: 'fpl-muted' }, p.unavailable)
            : null,
        status === 'ready' && formState.writable !== true && props.mode === 'native'
          ? h('p', { className: 'fpl-warn' }, p.readOnly)
          : null,

        props.mode === 'native'
          ? h(
              'div',
              { className: 'fpl-block' },
              h('span', { className: 'fpl-label' }, t.masterTitle),
              h(Toggle, {
                label: config.enabled === false ? p.off : p.active,
                checked: config.enabled !== false,
                disabled: readOnly,
                onChange: (value) => void submit({ enabled: value }),
              }),
              h('p', { className: 'fpl-muted' }, t.masterHint),
            )
          : h(
              'div',
              { className: 'fpl-block' },
              h(
                'div',
                { className: 'fpl-head' },
                h('span', { className: 'fpl-title' }, t.statusTitle),
                h(
                  'span',
                  { className: 'fpl-badge ' + (config.enabled === false ? 'is-off' : 'is-on') },
                  config.enabled === false ? t.off : t.active,
                ),
              ),
              h(Toggle, {
                label: t.masterTitle,
                checked: config.enabled !== false,
                onChange: (value) => void submit({ enabled: value }),
              }),
              h('p', { className: 'fpl-muted' }, t.masterHint),
            ),

        h(
          'div',
          { className: 'fpl-block' },
          h('span', { className: 'fpl-label' }, t.scopeTitle),
          h(
            'div',
            { className: 'fpl-grid' },
            h(Scope, {
              disabled: readOnly,
              label: t.scopePrompt,
              hint: t.scopePromptHint,
              checked: config.sanitizePrompt === true,
              onChange: (value) => void submit({ sanitizePrompt: value }),
            }),
            h(Scope, {
              disabled: readOnly,
              label: t.scopeUserAgent,
              hint: t.scopeUserAgentHint,
              checked: config.sanitizeUserAgent !== false,
              onChange: (value) => void submit({ sanitizeUserAgent: value }),
            }),
            h(Scope, {
              disabled: readOnly,
              label: t.scopeAttribution,
              hint: t.scopeAttributionHint,
              checked: config.stripAttributionHeaders !== false,
              onChange: (value) => void submit({ stripAttributionHeaders: value }),
            }),
            h(Scope, {
              disabled: readOnly,
              label: t.scopeUserMessages,
              hint: t.scopeUserMessagesHint,
              warn: config.sanitizeUserMessages === true,
              checked: config.sanitizeUserMessages === true,
              onChange: (value) => void submit({ sanitizeUserMessages: value }),
            }),
            h(Scope, {
              disabled: readOnly,
              label: t.scopeToolResults,
              hint: t.scopeToolResultsHint,
              warn: config.sanitizeToolResults === true,
              checked: config.sanitizeToolResults === true,
              onChange: (value) => void submit({ sanitizeToolResults: value }),
            }),
          ),
        ),

        h(
          'div',
          { className: 'fpl-block' },
          h('span', { className: 'fpl-label' }, t.protectedTitle),
          h('input', {
            className: 'fpl-inp fpl-mono',
            value: protectedText,
            spellCheck: false,
            disabled: readOnly,
            placeholder: 'authorization, cookie, x-api-key, x-dsh-auth-token',
            'aria-label': t.protectedTitle,
            onChange: (event) => setProtectedText(event.target.value),
            onBlur: commitProtected,
            onKeyDown: (event) => {
              if (event.key === 'Enter') commitProtected()
            },
          }),
          h('p', { className: 'fpl-muted' }, t.protectedHint),
        ),

        h(
          'div',
          { className: 'fpl-block' },
          h('div', { className: 'fpl-head' }, h('span', { className: 'fpl-label' }, t.providersTitle)),
          (Array.isArray(props.availableProviders) ? props.availableProviders : []).length > 0
            ? h(
                'div',
                { className: 'fpl-rule-line fpl-config-providers' },
                props.availableProviders.map((entry) =>
                  h(
                    'label',
                    { key: entry.id, className: 'fpl-toggle', title: entry.id },
                    h('input', {
                      type: 'checkbox',
                      disabled: readOnly,
                      checked: (Array.isArray(config.providers) ? config.providers : []).includes(entry.id),
                      onChange: (event) => toggleProvider(entry.id, event.target.checked),
                    }),
                    h('span', null, entry.name === entry.id ? entry.id : entry.name + ' · ' + entry.id),
                  ),
                ),
              )
            : h('input', {
                className: 'fpl-inp fpl-mono',
                value: providers,
                spellCheck: false,
                disabled: readOnly,
                placeholder: t.providersPlaceholder,
                'aria-label': t.providersTitle,
                onChange: (event) => setProviders(event.target.value),
                onBlur: commitProviders,
                onKeyDown: (event) => {
                  if (event.key === 'Enter') commitProviders()
                },
              }),
          h('p', { className: 'fpl-muted' }, t.providersHint),
        ),
      )
    }

    /**
     * The Plugins page card for `plugins.bundle.config`, keyed by the bundle
     * name. It renders the shared form state; it is only shown while the Host
     * serves this namespace (see `whileServed` in `apply`).
     */
    function BundleConfigCard() {
      const formState = useConfigSnapshot()
      const [server, setServer] = useState(null)
      const [, setRevision] = useState(0)
      useEffect(() => {
        let live = true
        const pull = () =>
          call('/state')
            .then((body) => {
              if (live) setServer(body)
            })
            .catch(() => {})
        pull()
        return () => {
          live = false
        }
      }, [formState.revision])
      useEffect(() => localeFace.subscribe(() => setRevision((value) => value + 1)), [])
      const t = copy()
      const config = mergeConfig(server !== null && typeof server === 'object' ? server.config : null, formState)
      const availableProviders = Array.isArray(server?.availableProviders) ? server.availableProviders : []
      return h(
        'div',
        { className: 'fpl' },
        h('div', { className: 'fpl-head' }, h('span', { className: 'fpl-title' }, t.pluginCard.title)),
        h('p', { className: 'fpl-muted' }, t.pluginCard.hint),
        h(ConfigEditor, {
          t,
          mode: 'native',
          config,
          formState,
          availableProviders,
          save: (patch) => configFace.set(patch),
        }),
      )
    }

    /* --------------------------------------------------------------- panel */

    function Panel() {
      const [snapshot, setSnapshot] = useState(null)
      const [draft, setDraft] = useState([])
      const [dirty, setDirty] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [previewKind, setPreviewKind] = useState('text')
      const [samples, setSamples] = useState({ text: '', body: SAMPLE_BODY, ua: SAMPLE_UA, headers: SAMPLE_HEADERS })
      const [results, setResults] = useState({ text: null, body: null, ua: null, headers: null })
      const [, setRevision] = useState(0)
      // The shared native config form (volatile fields, live). Absent on an
      // older DSH, where the plugin's own /config route is the fallback.
      const formState = useConfigSnapshot()
      const [stale, setStale] = useState(false)
      const [confirmReset, setConfirmReset] = useState(false)

      const dirtyRef = useRef(false)
      const bootRef = useRef(false)
      const baselineRef = useRef('')

      // Re-render when the app language changes.
      useEffect(() => localeFace.subscribe(() => setRevision((value) => value + 1)), [])

      useEffect(() => {
        if (bootRef.current) return
        bootRef.current = true
        setSamples((previous) => ({ ...previous, text: copy().sampleDefault }))
      }, [])

      const seed = useCallback((body) => {
        setSnapshot(body)
        const incoming = Array.isArray(body.rules) ? body.rules : []
        const serialized = JSON.stringify(incoming)
        if (!dirtyRef.current) {
          setDraft(incoming.map((rule) => ({ ...rule })))
          baselineRef.current = serialized
          setStale(false)
        } else if (serialized !== baselineRef.current) {
          // Another panel (Settings and the Plugins page can both host this
          // section) changed the stored rules; saving now would clobber it.
          setStale(true)
        }
      }, [])

      useEffect(() => {
        let live = true
        const t = copy()
        call('/state')
          .then((body) => {
            if (live) seed(body)
          })
          .catch((cause) => {
            if (live) setError(localize(t, cause))
          })
        const timer = setInterval(() => {
          call('/state')
            .then((body) => {
              if (live) seed(body)
            })
            .catch(() => {})
        }, 2500)
        return () => {
          live = false
          clearInterval(timer)
        }
      }, [seed])

      const t = copy()

      if (snapshot === null) {
        return h('p', { className: 'fpl-muted' }, error !== '' ? error : t.loading)
      }

      // Accepted volatile values win over the last /state answer; ordinary
      // fields (storePath, verbose) still come from /state.
      const config = mergeConfig(snapshot.config, formState)
      const stats = snapshot.stats ?? {}
      const rules = Array.isArray(snapshot.rules) ? snapshot.rules : []
      const activeRules = rules.filter((rule) => rule.enabled !== false).length
      const compileErrors = Array.isArray(snapshot.compileErrors) ? snapshot.compileErrors : []
      const availableProviders = Array.isArray(snapshot.availableProviders) ? snapshot.availableProviders : []

      const saveConfig = async (patch) => {
        setError('')
        setNotice('')
        const form = configFace.form
        if (
          form !== null &&
          typeof configFace.set === 'function' &&
          formState !== null &&
          formState !== undefined &&
          formState.status === 'ready' &&
          formState.writable === true
        ) {
          // Native path: settings service -> configuration editor -> profile
          // patch -> volatile reference committed in place.
          return configFace.set(patch)
        }
        try {
          const body = await call('/config', { method: 'POST', body: JSON.stringify({ config: patch }) })
          setSnapshot((previous) => (previous === null ? previous : { ...previous, config: body.config }))
          return { ok: true }
        } catch (cause) {
          return { ok: false, code: cause !== null && typeof cause === 'object' && typeof cause.code === 'string' ? cause.code : 'config-failed', cause }
        }
      }

      const markDirty = () => {
        dirtyRef.current = true
        setDirty(true)
        setNotice('')
        setConfirmReset(false)
      }

      const editRule = (index, patch) => {
        setDraft((previous) => {
          const next = previous.slice()
          next[index] = { ...next[index], ...patch }
          return next
        })
        markDirty()
      }

      const moveRule = (index, delta) => {
        setDraft((previous) => {
          const target = index + delta
          if (target < 0 || target >= previous.length) return previous
          const next = previous.slice()
          const swap = next[index]
          next[index] = next[target]
          next[target] = swap
          return next
        })
        markDirty()
      }

      const removeRule = (index) => {
        setDraft((previous) => previous.filter((_, position) => position !== index))
        markDirty()
      }

      const addRule = () => {
        setDraft((previous) => [
          ...previous,
          {
            id: 'rule-' + Date.now().toString(36),
            kind: 'text',
            enabled: true,
            pattern: '',
            flags: 'gi',
            replacement: '',
          },
        ])
        markDirty()
      }

      const saveRules = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const fresh = await call('/state')
          if (JSON.stringify(fresh.rules) !== baselineRef.current) {
            setSnapshot(fresh)
            setStale(true)
            setError(t.staleRules)
            return
          }
          const body = await call('/rules', { method: 'POST', body: JSON.stringify({ rules: draft }) })
          setDraft(Array.isArray(body.rules) ? body.rules.map((rule) => ({ ...rule })) : draft)
          baselineRef.current = JSON.stringify(body.rules ?? [])
          dirtyRef.current = false
          setDirty(false)
          setStale(false)
          setNotice(t.saved)
          setSnapshot((previous) => (previous === null ? previous : { ...previous, rules: body.rules, compileErrors: [] }))
        } catch (cause) {
          setError(localize(t, cause))
        } finally {
          setBusy(false)
        }
      }

      const resetRules = async () => {
        if (!confirmReset) {
          setConfirmReset(true)
          setError('')
          setNotice('')
          return
        }
        setConfirmReset(false)
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const body = await call('/reset', { method: 'POST' })
          setDraft(Array.isArray(body.rules) ? body.rules.map((rule) => ({ ...rule })) : [])
          baselineRef.current = JSON.stringify(body.rules ?? [])
          dirtyRef.current = false
          setDirty(false)
          setStale(false)
          setNotice(t.resetNotice)
          setSnapshot((previous) => (previous === null ? previous : { ...previous, rules: body.rules, compileErrors: [] }))
        } catch (cause) {
          setError(localize(t, cause))
        } finally {
          setBusy(false)
        }
      }

      const reloadRules = async () => {
        setError('')
        setNotice('')
        try {
          const body = await call('/state')
          setSnapshot(body)
          setDraft(Array.isArray(body.rules) ? body.rules.map((rule) => ({ ...rule })) : [])
          baselineRef.current = JSON.stringify(body.rules ?? [])
          dirtyRef.current = false
          setDirty(false)
          setStale(false)
        } catch (cause) {
          setError(localize(t, cause))
        }
      }

      const editSample = (kind, value) => setSamples((previous) => ({ ...previous, [kind]: value }))

      const runPreview = async (kind) => {
        setError('')
        const payload =
          kind === 'ua'
            ? { kind, userAgent: samples.ua }
            : kind === 'headers'
              ? { kind, headers: samples.headers }
              : { kind, text: samples[kind] }
        try {
          const body = await call('/preview', { method: 'POST', body: JSON.stringify(payload) })
          setResults((previous) => ({ ...previous, [kind]: body }))
        } catch (cause) {
          setError(localize(t, cause))
        }
      }

      const kindOptions = ['text', 'ua', 'header', 'request'].map((kind) =>
        h('option', { key: kind, value: kind }, t.kinds[kind] ?? kind),
      )

      // Plain-language reading of a rule's regular-expression flags, so `i`
      // does not stay a bare letter.
      const describeFlags = (rule) => {
        const flags = String(rule.flags ?? '')
        if (flags.trim() === '') return t.flagsDefault
        const parts = []
        for (const [flag, name] of Object.entries(t.flags)) {
          if (flags.includes(flag)) parts.push(name)
        }
        if (rule.kind === 'text' && !flags.includes('g')) parts.push(t.flagsFirstOnly)
        return parts.length > 0 ? parts.join(' · ') : t.flagsDefault
      }

      const ruleRows = draft.map((rule, index) =>
        h(
          'div',
          { key: (rule.id ?? 'rule') + '-' + index, className: 'fpl-rule' },
          h('p', { className: 'fpl-rule-id', title: t.row.id }, t.row.id + ': ' + String(rule.id ?? '—')),
          h(
            'div',
            { className: 'fpl-rule-line' },
            h(
              'label',
              { className: 'fpl-toggle' },
              h('input', {
                type: 'checkbox',
                checked: rule.enabled !== false,
                onChange: (event) => editRule(index, { enabled: event.target.checked }),
              }),
              h('span', null, t.row.enabled),
            ),
            h('span', { className: 'fpl-label' }, t.row.kind),
            h(
              'select',
              {
                className: 'fpl-inp fpl-inp-narrow',
                value: rule.kind ?? 'text',
                'aria-label': t.row.kind,
                onChange: (event) => editRule(index, { kind: event.target.value }),
              },
              kindOptions,
            ),
            h('span', { className: 'fpl-label' }, t.row.flags),
            h('input', {
              className: 'fpl-inp fpl-inp-flags fpl-mono',
              value: rule.flags ?? '',
              spellCheck: false,
              title: t.flagsHint,
              'aria-label': t.row.flags,
              onChange: (event) => editRule(index, { flags: event.target.value }),
            }),
            h('span', { className: 'fpl-label' }, describeFlags(rule)),
          ),
          h(
            'div',
            { className: 'fpl-rule-fields' },
            h(
              'div',
              { className: 'fpl-field' },
              h('span', { className: 'fpl-label' }, t.row.pattern),
              h('input', {
                className: 'fpl-inp fpl-mono',
                value: rule.pattern ?? '',
                spellCheck: false,
                placeholder: rule.kind === 'request' ? t.row.requestPattern : '',
                'aria-label': t.row.pattern,
                onChange: (event) => editRule(index, { pattern: event.target.value }),
              }),
            ),
            rule.kind === 'request'
              ? h(
                  'div',
                  { className: 'fpl-field' },
                  h('span', { className: 'fpl-label' }, t.row.action),
                  h(
                    'select',
                    {
                      className: 'fpl-inp fpl-inp-narrow',
                      value: rule.action === 'only' ? 'only' : 'skip',
                      'aria-label': t.row.action,
                      onChange: (event) => editRule(index, { action: event.target.value }),
                    },
                    h('option', { key: 'skip', value: 'skip' }, t.actions.skip),
                    h('option', { key: 'only', value: 'only' }, t.actions.only),
                  ),
                )
              : h(
                  'div',
                  { className: 'fpl-field' },
                  h('span', { className: 'fpl-label' }, t.row.replacement),
                  h('input', {
                    className: 'fpl-inp fpl-mono',
                    value: rule.replacement ?? '',
                    spellCheck: false,
                    disabled: rule.kind === 'header' && rule.action !== 'replace',
                    placeholder: rule.kind === 'header' && rule.action !== 'replace' ? t.replacementUnused : '',
                    'aria-label': t.row.replacement,
                    onChange: (event) => editRule(index, { replacement: event.target.value }),
                  }),
                ),
          ),
          h(
            'div',
            { className: 'fpl-rule-foot' },
            rule.kind === 'header'
              ? h(
                  'label',
                  { className: 'fpl-toggle', title: t.row.stripHeader },
                  h('input', {
                    type: 'checkbox',
                    checked: rule.action !== 'replace',
                    onChange: (event) => editRule(index, { action: event.target.checked ? 'strip' : 'replace' }),
                  }),
                  h('span', null, t.row.stripHeader),
                )
              : null,
            h(
              'div',
              { className: 'fpl-ops' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'fpl-btn is-icon',
                  title: t.row.up,
                  'aria-label': t.row.up,
                  disabled: index === 0,
                  onClick: () => moveRule(index, -1),
                },
                '\u2191',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'fpl-btn is-icon',
                  title: t.row.down,
                  'aria-label': t.row.down,
                  disabled: index === draft.length - 1,
                  onClick: () => moveRule(index, 1),
                },
                '\u2193',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'fpl-btn is-icon',
                  title: t.row.remove,
                  'aria-label': t.row.remove,
                  onClick: () => removeRule(index),
                },
                '\u00d7',
              ),
            ),
          ),
        ),
      )

      const lastPayload = snapshot.lastPayload
      const lastFingerprints =
        lastPayload !== null && typeof lastPayload === 'object' && lastPayload.fingerprints !== undefined
          ? JSON.stringify(lastPayload.fingerprints)
          : t.none

      const previewBadge = (value) =>
        value === null || value === undefined
          ? null
          : h(
              'span',
              { className: 'fpl-badge' + (value.changed ? ' is-on' : '') },
              value.changed ? t.changed : t.unchanged,
            )

      const previewTextArea = (value) =>
        h('textarea', {
          className: 'fpl-area',
          rows: 4,
          readOnly: true,
          value: value === null || value === undefined ? '' : String(value.text ?? ''),
          'aria-label': t.output,
        })

      const previewBodyMeta = (value) => {
        if (value === null || value === undefined) return null
        if (value.parsed === false) return h('p', { className: 'fpl-muted' }, t.previewNotProvider)
        const parts = [t.previewParsed]
        if (typeof value.model === 'string' && value.model !== '') parts.push(t.previewModel + ': ' + value.model)
        parts.push(t.previewHits + ': ' + String(value.hits ?? 0))
        return h('p', { className: 'fpl-muted' }, parts.join(' · '))
      }

      const previewUa = (value) => {
        if (value === null || value === undefined) return null
        return h(
          'div',
          { className: 'fpl-block' },
          h('p', { className: 'fpl-muted' }, t.previewUaExplain),
          h('div', { className: 'fpl-block-label' }, t.diffBefore),
          h('pre', { className: 'fpl-pre' }, String(value.before ?? '')),
          h(
            'div',
            { className: 'fpl-block-label' },
            t.diffAfter,
            h(
              'span',
              { className: 'fpl-tag ' + (value.changed ? 'is-replaced' : 'is-kept') },
              value.changed ? t.tagReplaced : t.tagKept,
            ),
            value.rule === null || value.rule === undefined
              ? null
              : h('span', null, t.previewRule + ': ' + String(value.rule)),
          ),
          h('pre', { className: 'fpl-pre' }, String(value.after ?? '')),
          value.enabled !== false && value.changed !== true
            ? h('p', { className: 'fpl-muted' }, t.previewNoMatch)
            : null,
          value.enabled === false ? h('p', { className: 'fpl-warn' }, t.previewOff) : null,
        )
      }

      const previewHeaders = (value) => {
        if (value === null || value === undefined) return null
        const trace = Array.isArray(value.trace) ? value.trace : []
        const byName = new Map(trace.map((entry) => [entry.name, entry]))
        const entries = (Array.isArray(value.before) ? value.before : []).map((entry) => {
          const hit = byName.get(entry.name)
          const removed = hit !== undefined && hit.action === 'strip'
          const replaced = hit !== undefined && !removed
          const tag = removed ? t.tagRemoved : replaced ? t.tagReplaced : t.tagKept
          const tone = removed ? 'is-removed' : replaced ? 'is-replaced' : 'is-kept'
          const after = removed ? '—' : replaced ? String(hit.to) : String(entry.value)
          return h(
            'div',
            { className: 'fpl-entry', key: entry.name },
            h(
              'div',
              { className: 'fpl-entry-head' },
              h('span', { className: 'fpl-entry-name' }, entry.name),
              h('span', { className: 'fpl-tag ' + tone }, tag),
              hit === undefined
                ? null
                : h('span', { className: 'fpl-muted' }, t.previewRule + ': ' + hit.rule),
            ),
            h(
              'div',
              { className: 'fpl-entry-line' },
              h('span', { className: 'fpl-entry-key' }, t.diffBefore),
              h('span', { className: 'fpl-entry-val' }, String(entry.value)),
            ),
            removed
              ? null
              : h(
                  'div',
                  { className: 'fpl-entry-line' },
                  h('span', { className: 'fpl-entry-key' }, t.diffAfter),
                  h('span', { className: 'fpl-entry-val' }, after),
                ),
          )
        })
        const enabled = value.enabled
        const off =
          enabled !== null &&
          typeof enabled === 'object' &&
          (enabled.ua === false || enabled.attribution === false)
        return h(
          'div',
          { className: 'fpl-diff' },
          h('p', { className: 'fpl-muted' }, t.previewHeadersExplain),
          entries.length > 0 ? entries : h('p', { className: 'fpl-muted' }, t.none),
          value.changed !== true && !off ? h('p', { className: 'fpl-muted' }, t.previewNoMatch) : null,
          off ? h('p', { className: 'fpl-warn' }, t.previewOff) : null,
        )
      }

      return h(
        'div',
        { className: 'fpl' },
        error !== '' ? h('p', { className: 'fpl-err' }, error) : null,
        notice !== '' ? h('p', { className: 'fpl-ok' }, notice) : null,

        h(
          'div',
          { className: 'fpl-card' },
          h(
            'div',
            { className: 'fpl-head' },
            h('span', { className: 'fpl-title' }, t.statusTitle),
            h(
              'span',
              { className: 'fpl-badge ' + (config.enabled === false ? 'is-off' : 'is-on') },
              config.enabled === false ? t.off : t.active,
            ),
            h('span', { className: 'fpl-grow' }),
            h(
              'span',
              { className: 'fpl-muted' },
              activeRules + '/' + rules.length + ' ' + t.rulesWord + ' · ' +
                String(stats.requests ?? 0) + ' ' + t.requests + ' · ' +
                String(stats.bodies ?? 0) + ' ' + t.bodies + ' · ' +
                String(stats.headers ?? 0) + ' ' + t.headers,
            ),
          ),
          h('p', { className: 'fpl-muted' }, t.lastPayload + ': ' + lastFingerprints),
          h('p', { className: 'fpl-path' }, t.storePath + ': ' + String(snapshot.store ?? '')),
          compileErrors.length > 0 ? h('p', { className: 'fpl-err' }, compileErrors.join('; ')) : null,
        ),

        h(ConfigEditor, {
          t,
          mode: 'settings',
          config,
          formState,
          availableProviders,
          save: saveConfig,
        }),

        h(
          'div',
          { className: 'fpl-card' },
          h(
            'div',
            { className: 'fpl-head' },
            h('span', { className: 'fpl-title' }, t.rulesTitle),
            h('span', { className: 'fpl-badge' }, String(draft.length)),
            h('span', { className: 'fpl-grow' }),
            h('button', { type: 'button', className: 'fpl-btn is-ghost', onClick: addRule }, t.addRule),
            h(
              'button',
              { type: 'button', className: 'fpl-btn is-primary', onClick: saveRules, disabled: busy || !dirty || stale },
              busy ? t.saving : t.saveRules,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'fpl-btn' + (confirmReset ? ' is-armed' : ''),
                onClick: resetRules,
                disabled: busy,
                title: t.resetRules,
              },
              confirmReset ? t.resetConfirm : t.resetRules,
            ),
          ),
          stale
            ? h(
                'div',
                { className: 'fpl-head' },
                h('p', { className: 'fpl-warn fpl-grow' }, t.staleRules),
                h('button', { type: 'button', className: 'fpl-btn', onClick: reloadRules }, t.reload),
              )
            : null,
          h('p', { className: 'fpl-muted' }, t.rulesIdHint),
          h('p', { className: 'fpl-muted' }, t.flagsHint),
          draft.some((rule) => rule.kind === 'request')
            ? h('p', { className: 'fpl-muted' }, t.requestRuleHint)
            : null,
          dirty ? h('p', { className: 'fpl-warn' }, t.unsaved) : null,
          ruleRows.length > 0 ? h('div', null, ruleRows) : h('p', { className: 'fpl-muted' }, t.none),
        ),

        h(
          'div',
          { className: 'fpl-card' },
          h(
            'div',
            { className: 'fpl-head' },
            h('span', { className: 'fpl-title' }, t.previewTitle),
            h('span', { className: 'fpl-grow' }),
            h(
              'div',
              { className: 'fpl-tabs' },
              PREVIEW_KINDS.map((kind) =>
                h(
                  'button',
                  {
                    key: kind,
                    type: 'button',
                    className: 'fpl-tab' + (previewKind === kind ? ' is-active' : ''),
                    onClick: () => setPreviewKind(kind),
                  },
                  t.previewTabs[kind],
                ),
              ),
            ),
            previewBadge(results[previewKind]),
            h(
              'button',
              { type: 'button', className: 'fpl-btn', onClick: () => runPreview(previewKind) },
              t.preview,
            ),
          ),
          h('p', { className: 'fpl-muted' }, t.previewLead),
          h('p', { className: 'fpl-muted' }, t.previewHints[previewKind]),
          previewKind === 'text' || previewKind === 'body'
            ? h('textarea', {
                className: 'fpl-area' + (previewKind === 'body' ? ' fpl-mono' : ''),
                rows: previewKind === 'body' ? 7 : 3,
                value: samples[previewKind],
                spellCheck: false,
                'aria-label': t.previewTabs[previewKind],
                onChange: (event) => editSample(previewKind, event.target.value),
              })
            : previewKind === 'ua'
              ? h('input', {
                  className: 'fpl-inp fpl-mono',
                  value: samples.ua,
                  spellCheck: false,
                  'aria-label': t.previewTabs.ua,
                  onChange: (event) => editSample('ua', event.target.value),
                })
              : h('textarea', {
                  className: 'fpl-area fpl-mono',
                  rows: 4,
                  value: samples.headers,
                  spellCheck: false,
                  'aria-label': t.previewTabs.headers,
                  onChange: (event) => editSample('headers', event.target.value),
                }),
          previewKind === 'text' || previewKind === 'body'
            ? h('p', { className: 'fpl-muted' }, t.output)
            : null,
          previewKind === 'text'
            ? previewTextArea(results.text)
            : previewKind === 'body'
              ? h('div', { className: 'fpl-diff' }, previewTextArea(results.body), previewBodyMeta(results.body))
              : previewKind === 'ua'
                ? previewUa(results.ua)
                : previewHeaders(results.headers),
        ),

        h(
          'div',
          { className: 'fpl-card' },
          h(
            'details',
            { className: 'fpl-manual' },
            h('summary', null, t.manualTitle),
            h(
              'div',
              { className: 'fpl-manual-body' },
              t.manual.map((section, index) =>
                h(
                  'div',
                  { key: index },
                  h('div', { className: 'fpl-manual-head' }, section.title),
                  section.lines.map((line, lineIndex) => h('p', { key: lineIndex, className: 'fpl-manual-p' }, line)),
                ),
              ),
            ),
          ),
        ),
      )
    }

    function apply(ctx) {
      if (ctx.locale !== undefined && ctx.locale !== null) {
        try {
          localeFace.active = () => ctx.locale.getLocale().active
          if (typeof ctx.locale.subscribe === 'function') {
            localeFace.subscribe = (listener) => ctx.locale.subscribe(listener)
          }
        } catch (error) {
          console.error('[dsh-fingerprint-lab] locale service unavailable', error)
        }
      }

      try {
        ctx.effect(() => installStyles(typeof document === 'undefined' ? undefined : document), 'dsh-fingerprint-lab:styles')
      } catch (error) {
        console.error('[dsh-fingerprint-lab] styles not installed', error)
      }

      try {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'dsh-fingerprint-lab',
              order: 45,
              label: () => copy().section,
            },
            Panel,
          ),
        )
      } catch (error) {
        console.error('[dsh-fingerprint-lab] settings section not registered', error)
      }

      // Native configuration, the way dsh-context does it: attach the shared
      // form for this profile entry (accepted values + write queue), then
      // register the bundle's Plugins-page configuration card only while the
      // Host serves this namespace (`whileServed`). Everything is optional so a
      // client without the settings service still gets the rules editor above.
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject(['configForms'], (scoped) => {
            const forms = scoped.configForms
            if (
              forms === undefined ||
              forms === null ||
              typeof forms.get !== 'function' ||
              typeof forms.whileServed !== 'function'
            ) {
              return
            }
            try {
              scoped.effect(
                () => configFace.attach(forms.get(CONFIG_NS)),
                'dsh-fingerprint-lab: config form',
              )
            } catch (error) {
              console.error('[dsh-fingerprint-lab] config form not attached', error)
            }
            try {
              scoped.effect(
                () =>
                  forms.whileServed([CONFIG_NS], () =>
                    scoped.slots.inject('plugins.bundle.config', () =>
                      scoped.slots.register({ name: 'plugins.bundle.config', key: CONFIG_NS }, BundleConfigCard),
                    ),
                  ),
                'dsh-fingerprint-lab: plugins-page card',
              )
            } catch (error) {
              console.error('[dsh-fingerprint-lab] plugins-page config card not registered', error)
            }
          })
        } catch (error) {
          console.error('[dsh-fingerprint-lab] configForms unavailable', error)
        }
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply,
    }
  },
})
