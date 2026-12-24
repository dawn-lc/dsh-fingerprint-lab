# dsh-fingerprint-lab

本机 DSH 出站请求的特征改写插件：提示词、请求正文、User-Agent 与归属请求头
全部由规则决定，规则在「设置 › 特征实验室」里编辑；总开关与改写范围是 DSH 原生
插件配置，在「插件 › 特征实验室 › 设置」的 Configuration 区域即改即存。源码里不写死任何一个特征。

[English](README.md)

## 它做什么

    system-prompt/assemble 瀑布   text 规则改写提示词章节与运行时上下文
    globalThis.fetch 包装器       请求正文（system / messages / tools）、User-Agent、归属请求头
    Config（DSH 原生配置）             总开关、改写范围、受保护请求头、provider 范围（volatile 字段）
    /api/local/dsh-fingerprint-lab/*   规则、预览与状态使用的同源已认证 JSON 接口
    /fp 命令                      status、on、off、rules、reload

一条规则就是 JSON：

    { id, kind: "text" | "ua" | "header" | "request",
      enabled, pattern, flags, replacement, action? }

`action` 只有需要的类型才有（`header`：strip / replace；`request`：skip / only）。
规则存于 `<dsh home>/.dsh/fingerprint-lab.json`，保存后重新编译，下一次请求即生效。
配置项不存于这个文件：它们由 DSH 保存在 profile 的 `cordis.patch.yml` 里（见下）。

## 安装

从 npm 装进某个 profile：

    dsh plugin --profile <profile> add dsh-fingerprint-lab

或在 Web 侧边栏打开 **插件**，选择 **添加插件**，填入 `dsh-fingerprint-lab`。
本地目录也可以用 `link:<绝对路径>` 链接安装。装好后打开 **插件 › 特征实验室 › 设置**（即
`dsh-fingerprint-lab` 插件包页的 Configuration 区域）调整开关，或在 **设置 › 特征实验室** 里编辑规则与预览。

要求 DSH `^0.3.0-rc.1 || ^0.4.0-alpha.1`（`engines.dsh`）。provider 范围依次读取本步的
模型选择、agent 的 options、会话最后一次提交的请求上下文 —— 与 DSH 0.4 内置提示词
变量的取值顺序一致。

## 配置项：DSH 原生 Config

总开关、改写范围、受保护请求头名单与 Provider 范围都是插件 `Config` schema（`lib/config.js`）
里的原生 DSH 配置项，运行中的字段全部声明为 `.volatile()`。DSH 的 settings 服务呈现并校验它们，
configuration editor 把改动保存进当前 profile 的 Cordis patch（被 home patch 覆盖时存到 home patch）；
改动通过稳定的引用即时提交给运行中的插件，不重启、无需刷新页面。

配置界面在 **插件 › 特征实验室 › 设置** 页的 **配置** 区域（`plugins.bundle.config` 槽位、
key 为包名 `dsh-fingerprint-lab`；卡片由 `ctx.configForms.get('dsh-fingerprint-lab')` 的实时表单
驱动），并在 **设置 › 特征实验室** 顶部镜像同一组控件。两处读写同一个表单，值始终一致。

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关；关闭后所有请求原样转发，规则仍保留 |
| `providers` | `[]` | 只对这些 provider 改写提示词；空 = 全部。不约束请求正文 / UA / 请求头 |
| `sanitizePrompt` | `false` | 提示词与请求正文文本的总开关（默认关） |
| `sanitizeUserMessages` | `false` | 开启文本改写后，是否也改写用户消息 |
| `sanitizeToolResults` | `false` | 开启文本改写后，是否也改写工具结果 |
| `sanitizeUserAgent` | `true` | `ua` 规则命中时替换 User-Agent |
| `stripAttributionHeaders` | `true` | `header` 规则命中时删除归属头 |
| `protectedHeaders` | 六个凭据头名 | 任何 header 规则都不动的请求头 |
| `storePath` | `''` | 规则存储文件；普通字段，改动会重启插件 |
| `verbose` | `false` | 普通字段，改动会重启插件 |

`storePath` 与 `verbose` 不是 volatile 字段：修改它们会像普通插件配置一样重启插件，由 `apply`
重新读取。bundle 的 `cordis.patch.yml` 不再声明静态 `config` 默认值——schema 默认值即出厂值，
profile 里只保存用户显式改过的字段。也可以直接编辑 profile 的 `cordis.patch.yml`（或经
`dsh-config-editor` 写入）来设置这些字段。

从 0.4 及更早版本升级时，旧插件存储里的 `config` 块会在插件第一次被真实使用（打开面板、`/fp`、
一次模型请求）时一次性迁移进 profile patch：只写入与默认值不同的字段、不覆盖 profile 里已经显式
写的值，随后旧 `config` 块从存储中移除，存储只保留规则。迁移完成前旧值仍在内存里生效。迁移要经
configuration editor 写入，而它拒绝在 Loader 的 HMR 事务（`apply` 及其派生任务都处于其中）里嵌套
调用，所以迁移由第一次真实使用触发，而不是在 `apply` 里立即执行。

## 规则面板

包仍注册一个 `settings.section` 页面「设置 › 特征实验室」，顶部是上面那组原生配置控件，其余是
规则相关内容：

    状态        总开关状态、计数、规则存储文件、最近改写
    配置        与插件页 Configuration 卡片相同的原生配置控件
    规则        启用、类型、匹配、标志、替换、顺序；保存 / 恢复默认
    预览        文本、请求正文、User-Agent、请求头四个页签
    说明书      规则类型、顺序、范围与存储说明

配置控件调用 `ctx.configForms.get('dsh-fingerprint-lab')` 拿到的共享表单（`getSnapshot` / `subscribe` /
`set`），由 DSH settings 服务校验完整 Config 并写入 profile patch。卡片只在 Host 服务该命名空间时
通过 `configForms.whileServed(['dsh-fingerprint-lab'], …)` 注册，做法与 `dsh-context` 相同；服务
不可用时（更旧的客户端宿主）配置控件回退到 `/config` 路由，该路由同样经 configuration editor 写入，
不再写插件存储。规则行用 **保存规则** 提交到插件存储文件，非法正则会当场被拒绝；规则、预览与
`/state` 仍通过共享的已认证连接通道访问 `/api/local/dsh-fingerprint-lab/*`，不使用仅回环页面。

两处配置界面与规则面板共享同一套视觉规范（与 `dsh-change` 等自维护插件一致）：分区标题
16px/600、选项标签 14px、辅助说明 12px，使用 `--dsw-alias-*` 主题变量；布尔选项统一为 36×20
胶囊开关，输入控件高 32px，规则编辑和预览沿用相同的间距、圆角、焦点轮廓与字号。样式只定义在插件
自己的 `.fpl-*` 作用域内；定位、键盘操作与写入 ConfigForms 的行为不因样式统一而改变。

## 两个边界的分工

| 边界 | 改写内容 | 是否按 provider 区分 |
|---|---|---|
| `system-prompt/assemble` 瀑布 | 提示词章节与运行时上下文 | 是 |
| `globalThis.fetch` 包装器 | 请求正文文本、User-Agent、归属请求头 | 否 |

Provider 范围只约束提示词改写：DSH 交给 `llm/stream` 的请求是深冻结的，监听器
只能读、不能改。两个官方适配器都在调用时解析全局 `fetch`（pi-ai 用
`options.fetch ?? globalThis.fetch`，DeepSeek Messages 传输直接调用 `fetch`），
所以包装器拿到的就是最终出站请求 —— 正文与请求头在那里改写。

当前归属身份是 `deepseek-harness/<版本>
(+https://github.com/deepseek-ai/deepseek-harness)`，可带
` dsh-profile/<名称>` 后缀；归属头实际只由 `user-agent` 承载。默认 `ua` 规则同时
匹配 `deepseek-harness/` 与旧写法 `deepseek-dsh/`，`x-*-dsh-*` / `x-*-harness-*`
的 header 规则则留给会自行添加归属头的适配器。

## 预览

预览卡片按改写面分成四个页签，任何一类规则都能在相信某个开关或保存之前先试跑：

| 页签 | 跑什么 | 显示什么 |
|---|---|---|
| 文本 | `text` 规则作用于任意样例 | 改写后文本、命中与残留特征 |
| 请求正文 | `text` 规则作用于序列化的 provider 请求 | 改写后 JSON、模型名，以及用户消息 / 工具结果在未开启时保持逐字节不变 |
| User-Agent | `ua` 规则作用于一个请求头值 | 带标签的「改写前 / 改写后」与命中的规则 |
| 请求头 | `ua` 与 `header` 规则作用于一组请求头 | 每个头一块，带「改写前 / 改写后」和已移除 / 已替换 / 未变标签 |

预览用当前生效配置运行：对应开关关闭时会显示「未改动」，且预览从不写存储、
不发真实请求。

## 安全

- 只提供同源已认证的浏览器接口；自身不保存任何鉴权令牌，无遥测，无自己的外发请求。
- 被拒绝的规则改动既不改内存也不改存储文件。
- 用户消息与工具结果默认逐字节保留：改写工具结果会让模型去修改与磁盘不一致的文本。
- 会话日志保留原文，只有出站请求被改写。
- 影响范围也是数据：`request` 规则匹配「METHOD URL」首行加每个请求头一行
  `name: value`，取值 `skip` / `only`。默认的 `skip-dsh-account` 只跳过
  `platform.deepseek.com` / `harness.deepseek.com` 上的账户查询，不会连带跳过带
  同一账户凭据的模型或工具请求。没有规则命中即做改写，所以所有请求默认保留可修改
  能力；清空或全部禁用规则也回到同样的状态。
- 凭据由原生配置项 `protectedHeaders` 保护（默认 `authorization`、
  `proxy-authorization`、`cookie`、`x-api-key`、`x-dsh-auth-token`、
  `x-deepseek-auth-token`）：任何 `header` 规则都不得删除或替换这些名字，请求头
  预览遵守同一名单。显式留空即关闭保护。
- 非法正则在保存时被拒并给出编译错误；存储里已失效的规则会被跳过，不会让请求失败。
- 存储位置在面板与 `/fp status` 中把家目录折叠为 `~`
  （`~/.dsh/fingerprint-lab.json`），截图或粘贴日志都不会带出账户名。
- 默认 `ua` 替换值是中性的 `Mozilla/5.0 (compatible; local-agent/1.0)`：不点名任何
  产品或厂商，也不暗示正在抹除特征。规则自带的 `replacement` 优先。

## 需要知道的细节

- 规则自上而下执行，贪婪规则可能吞掉后面的文本；默认顺序把 `.dsh` 路径规则放在
  安装路径规则之前就是这个原因。
- `complete` 章节在水合后被其 `replacement` 还原，而 replacement 也会被改写，所以
  身份信息不会从还原里存活。
- 配置的权威来源是原生 `Config`：表单改动写入 profile patch 并跨重启保留；规则仍以插件存储
  文件为准。旧版本存在存储里的配置只迁移一次，之后存储里不再出现 `config` 块。
- 若想只处理模型与工具流量，可以加一条针对它们的 `only` 规则，再加一条兜底
  `skip` 规则（例如匹配 `^`、标志 `m`）。

## 限制

- 规则存储文件默认在 DSH 家目录：`.dsh/fingerprint-lab.json`，可用原生配置项 `storePath` 覆盖
  （改动该普通字段会重启插件）。配置项本身保存在 profile 的 Cordis patch 中，不在这个文件里。
- 改规则只改变本机发出的内容，不改变 provider、模型、路由、凭据或工具名。

## 开发

    npm run check      # 先做语法检查，再跑完整测试

`test/` 覆盖规则引擎、正文与请求头改写、fetch 包装器、装配瀑布及其 provider 范围、
路径显示、JSON 接口端到端、原生 `Config` schema（volatile 标记与默认值）、配置写入与旧
store 配置迁移（含 HMR 事务重试）、客户端 `configForms` 接线与配置卡片渲染，以及 bundle
清单（patch、engines、peerDependencies、client 段、exports、locale、图标、面板注册）。

## 许可

本仓库原创内容采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。该许可属于 source-available 自定义许可，不是 OSI 认可的开源许可证。

`icon.svg` 中白色的指纹字形取自 Phosphor Icons Fill `fingerprint`（@phosphor-icons/core 2.1.1），适用 MIT 许可，置入本插件设计的渐变底衬；改编字形继续适用 MIT，不改为 MITNC-1.0，底衬与组合为原创内容。0.5.0 及更早版本使用的是 Lucide 派生指纹，其 ISC 声明作为历史保留。详见 [docs/THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md)。
