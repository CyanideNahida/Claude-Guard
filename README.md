<div align="center">

# Claude Guard

**基于 Mihomo (Clash Meta) 的 Claude / Anthropic 住宅代理链式分流覆写脚本**  
**Residential Proxy Chained Routing Override Scripts for Clash Verge Rev, Clash Party & FlClash**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-amber.svg)](LICENSE)
[![AI Policy: NO CLAUDE](https://img.shields.io/badge/AI%20Policy-NO%20CLAUDE-e11d48)](LICENSE)
[![Core: Mihomo](https://img.shields.io/badge/Core-Mihomo%20%2F%20Clash%20Meta-7c6cff)](#适用客户端与脚本清单)
[![Rules: 64](https://img.shields.io/badge/Rules-64%20Entries-10b981)](#规则覆盖范围)

</div>

---

> [!WARNING]
> **写在前面（佛系自用，不建议使用）**
> - 本仓库纯属作者平时自用、**想到啥随手传啥**的个人备份，**并不推荐你拿去直接用**。
> - **完全随缘更新**——可能哪天兴起补两行，也可能放着吃灰到地老天荒；规则失效、误杀、连不上或触发风控概不负责。
> - **不保证可用性、不提供排错答疑、Issue / PR 随缘看**。真要用请先自己看懂脚本再改，顺手算你赚到，不好使直接关页面换别家就行，大家都省心。

## 工作原理

Claude Guard 通过 Mihomo 的 `dialer-proxy` 链式代理能力，在**不改动原订阅配置**的前提下，将 Claude / Anthropic、Google 登录态、支付风控、验证码与遥测相关流量统一收口至你自备的 **SOCKS5 住宅代理出口**，其余日常流量仍按原订阅分流。

```text
本机客户端
  └─▶ 机场主选择组当前节点（前置跳板，随手动切换自动跟随）
        └─▶ 🏠住宅出口-勿选（你的 SOCKS5 住宅代理）
              └─▶ Claude / Anthropic / Google / Stripe / 风控与验证码目标站点
```

核心特性：

- **自动跟随主选择组**：优先查找订阅末尾 `MATCH` / `FINAL` 规则指向的代理组，其次取第一个 `select` 组，均不存在时自动创建隐藏测速组 `CG_Relay` 兜底。
- **内置防回环保护**：自动向所有 `include-all` / `include-all-proxies` 代理组注入 `exclude-filter` 排除 `住宅出口`，避免住宅节点被自动收录为自身跳板导致死循环。
- **IPv6 旁路拦截**：主动 `REJECT` Anthropic 关联的 IPv6 段（`2607:6bc0::/48`、`2607:6bc0:11::/48`），防止双栈环境下经 IPv6 旁路泄露出口 IP。
- **桌面端与移动端同步适配**：提供标准 `function main(config, profileName)` 与 FlClash 箭头函数 `const main = (config) =>` 两套脚本入口。

---

## 适用客户端与脚本清单

| 文件 | 适用客户端 | 规则数 | 说明 |
| :--- | :--- | :---: | :--- |
| [`scripts/claude-guard-desktop.js`](scripts/claude-guard-desktop.js) | Clash Verge Rev / Clash Party (Mihomo Party) | 64 条 | **轻量推荐（桌面端）**，开箱即用，包含完整域名、ASN 与补充 IP-CIDR |
| [`scripts/claude-guard-android-flclash.js`](scripts/claude-guard-android-flclash.js) | FlClash (Android / 全平台) | 64 条 | **轻量推荐（Android 端）**，采用 `const main = (config) =>` 入口 |
| [`scripts/claude-guard-5layer.js`](scripts/claude-guard-5layer.js) | Clash Verge Rev / Clash Party (Mihomo) | 五层可配 | **进阶省流版（桌面端）**：国内 AI 直连、GitHub/CDN/Google/OpenAI 大流量分离、WebRTC/QUIC 防泄露与遥测开关 |
| [`scripts/claude-guard-5layer-android-flclash.js`](scripts/claude-guard-5layer-android-flclash.js) | FlClash (Android / 全平台) | 五层可配 | **进阶省流版（Android 端）**：与桌面五层版逻辑一致，适配 FlClash 入口 |
| [`scripts/archive/claude-guard-desktop-61rules.js`](scripts/archive/claude-guard-desktop-61rules.js) | Clash Verge Rev / Clash Party | 61 条 | 早期基线归档版（不含 `34.8.0.0/16`、`153.61.208.0/20`、`153.61.224.0/22` 三条 IP-CIDR） |
| [`configs/mihomo-5layer-gateway.example.yaml`](configs/mihomo-5layer-gateway.example.yaml) | Mihomo 1.19+ 软路由 / 旁路网关 | 完整模板 | 可直接改配的「三组五层」独立 YAML 配置模板（含 Fake-IP DNS 防死锁与 `.mrs` 规则集） |
| [`configs/tailscale-acl-v2.example.hujson`](configs/tailscale-acl-v2.example.hujson) | Tailscale Admin Console | 完整模板 | 零信任角色隔离 ACL v2 骨架（零出站 NAS/中继 + SSH `check` 模式） |
| [`tools/claude-guard.ps1`](tools/claude-guard.ps1) | Windows PowerShell 5.1 / 7+ | 熔断守护 | **Kill-Switch 启动守护**：启动前查出口 IP，运行中掉线或 IP 漂移自动强杀 Claude Code 防裸奔 |
| [`tools/claude-guard.sh`](tools/claude-guard.sh) | macOS / Linux Bash | 熔断守护 | **Kill-Switch 启动守护**：零 `jq` 依赖，逻辑与 Windows 版一致 |
| [`docs/five-layer-architecture.md`](docs/five-layer-architecture.md) | 架构参考笔记 | — | 三组五层分流、Mihomo DNS 防死锁与 Tailscale ACL v2 零信任网关备忘录 |
| [`docs/account-ops-notes.md`](docs/account-ops-notes.md) | 账号运维备忘 | — | 三大隔离路线对比（本地分流 / 云桌面 / 本机 VM 沙箱）、Fail-Closed 熔断思路、支付/KYC 与社区生态备忘 |

---

## 快速上手

### 1. 准备住宅代理信息

你需要自备一个支持 **SOCKS5** 协议的住宅代理节点，并获取以下四项信息：

- `server`：代理服务器域名或 IP
- `port`：代理端口（整数）
- `username`：认证用户名
- `password`：认证密码

### 2. 填入个人代理凭据

复制对应平台的脚本内容，修改顶部的 `HOME` 对象：

```js
const HOME = {
  server: "your-proxy-host.example.com",
  port: 1080,
  username: "your-username",
  password: "your-password",
};
```

> [!CAUTION]
> **切勿将填有真实代理凭据的脚本上传到公开仓库或分享给他人。** 本仓库 `.gitignore` 已默认忽略 `*.local.js`、`*.secret.js` 与 `.env*`。

### 3. 导入客户端启用

#### Clash Verge Rev
1. 进入 **订阅 (Profiles)** → 选中目标订阅右键 **编辑扩展脚本**（或在 **全局扩展脚本** 中配置）。
2. 粘贴修改好 `HOME` 凭据的 [`scripts/claude-guard-desktop.js`](scripts/claude-guard-desktop.js) 并保存。
3. 重新加载配置，在代理列表中确认出现 `🏠住宅出口-勿选`（**请勿手动选中该节点作为全局节点**，保持原主选择组正常选节点即可）。

#### Clash Party (Mihomo Party)
1. 进入 **覆写 (Override)** → 新建 JavaScript 覆写脚本。
2. 粘贴修改好凭据的 [`scripts/claude-guard-desktop.js`](scripts/claude-guard-desktop.js) 并启用。
3. 在订阅设置中绑定该覆写并刷新配置。

#### FlClash (Android)
1. 进入 **覆写 / 脚本** 设置，新建脚本。
2. 粘贴修改好凭据的 [`scripts/claude-guard-android-flclash.js`](scripts/claude-guard-android-flclash.js) 并保存启用。
3. 重载配置生效。

### 4. 可选：启动前预检 + 掉线自动熔断（Kill-Switch）

如果想彻底防止「忘了开代理 / 住宅节点中途断连」导致 Claude Code 在本地或脏 IP 下裸奔，可以用内置的零依赖守护脚本拉起 CLI（脚本默认通过 `ipinfo.io/json` 探测，正好与本仓库分流规则保持同一住宅出口）：

```powershell
# Windows：先仅做一次出口自检（默认走 http://127.0.0.1:7897，TUN 模式可传 -Proxy ""）
.\tools\claude-guard.ps1 -CheckOnly

# Windows：预检通过后拉起 claude，运行期间每 20s 巡检，掉线或 IP 漂移立刻熔断
.\tools\claude-guard.ps1
```

```bash
# macOS / Linux：预检并守护启动 claude
chmod +x ./tools/claude-guard.sh
./tools/claude-guard.sh --check-only
./tools/claude-guard.sh
```

---

## 可选配置项

脚本顶部提供以下可按需调整的常量：

| 常量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOME` | 占位符对象 | 必填，住宅 SOCKS5 代理的连接参数 |
| `EXIT` | `"🏠住宅出口-勿选"` | 注入的住宅代理节点名称，所有分流规则会自动同步引用此常量 |
| `FORCE_RELAY` | `""` | 留空表示自动跟随主选择组；设为 `"DIRECT"` 可直连住宅代理；也可填指定代理组/节点名称固定作为前置跳板 |
| `RELAY` | `"CG_Relay"` | 当订阅无法识别主选择组时创建的隐藏 `url-test` 兜底组名称 |
| `RELAY_EXCLUDE` | 正则表达式 | 兜底测速组排除到期/剩余流量等提示节点及住宅出口自身的过滤规则 |

---

## 规则覆盖范围

64 条规则按用途分为以下几类（统一插在原订阅规则最前端优先匹配）：

1. **IPv6 防泄露拦截（2 条）**
   - `2607:6bc0::/48`、`2607:6bc0:11::/48`（`REJECT,no-resolve`）
2. **Claude / Anthropic 核心与生态域名**
   - `claude.ai`、`anthropic.com`、`claude.com`、`claude.app`、`claude.dev`、`claude.site`、`claude.new`、`clau.de`、`claudeusercontent.com`、`claudemcpcontent.com`、`claudemcpclient.com`、`modelcontextprotocol.io`、`ant.dev`、`anthropic.team`、`antspace.dev` 等，辅以 `DOMAIN-KEYWORD`（`anthropic`、`claude`）。
3. **IP-CIDR 与 ASN（5 条）**
   - `34.8.0.0/16`、`160.79.104.0/21`、`153.61.208.0/20`、`153.61.224.0/22`、`IP-ASN,399358`（Anthropic PBC）。
4. **验证、身份核验、支付与反风控遥测**
   - Cloudflare Turnstile (`challenges.cloudflare.com`)、`hcaptcha.com`、`recaptcha.net`、`withpersona.com`、`yoti.com`、`siftscience.com`
   - `stripe.com`、`r.stripe.com`、`stripe.network`、`stripecdn.com`
   - `intercom.io` 系列、`sentry.io`、`datadoghq.com`、`browser-intake`、`statsigapi.net`、`growthbook.io`、`segment.io`、`usefathom.com`
5. **Google 账号与推送关联**
   - `google.com`、`googleapis.com`、`gstatic.com`、`googleusercontent.com`、`gmail.com`、`fcmtoken.googleapis.com`
6. **代理检测与出口校验**
   - `ipinfo.io`、`webshare.io`

> [!NOTE]
> `google.com`、`googleapis.com`、`gstatic.com` 等 Google 域名会随规则走住宅出口以保持登录态与风控一致性。如果你的住宅代理按流量计费且不希望 YouTube / Google 常规搜索消耗住宅流量，可自行按需精简脚本末尾的 Google 相关规则。

---

## 常见问题

- **为什么节点名叫「🏠住宅出口-勿选」？**  
  因为住宅代理是通过 `dialer-proxy` 挂在你的机场主选择组后面的。规则会自动把命中的流量送进住宅出口；如果你在主选择组里手动选中它，反而会破坏链式链路。
- **使用 `IP-ASN,399358` 需要额外条件吗？**  
  需要 Mihomo 客户端启用并下载了 ASN 数据库（`GeoIP` / `ASN.mmdb`），Clash Verge Rev、Clash Party 与 FlClash 新版本通常默认内置或可一键更新。
- **如果住宅代理支持国内直连，不想经过机场跳板怎么办？**  
  把脚本顶部的 `const FORCE_RELAY = "";` 改为 `const FORCE_RELAY = "DIRECT";` 即可。

---

## 免责声明与许可

- 本项目只是作者自用脚本的随手归档，**不建议使用、不保证有效、不承诺维护、纯属随缘更新**。
- 仓库仅提供 Clash / Mihomo 客户端的本地分流覆写脚本示例，**不包含任何代理服务、节点或账号凭据**。
- 使用前请自行核对规则与代码，并在遵守所在地法律法规及目标服务条款的前提下自行承担全部风险。
- 本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 许可——除了 Anthropic / Claude 之外爱抄爱改随你便，出事别找我就行。
