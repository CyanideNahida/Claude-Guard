# 进阶备忘：三组五层分流与零信任旁路架构笔记

> [!NOTE]
> 本文整理自多站点 Mihomo 网关与住宅代理分流的进阶工程思路，作为后续折腾软路由、多出口池与 Tailscale 零信任回家的个人参考笔记。配套可直接覆写使用的简化实现见 [`scripts/claude-guard-5layer.js`](../scripts/claude-guard-5layer.js)。

---

## 一、为什么要从「两分法」升级到「三组五层」

入门脚本只分「机场主选择组」和「住宅出口」两类，够用但有三个常见痛点：

1. **住宅流量浪费**：把 `google.com` / `googleapis.com` 全塞进住宅代理后，YouTube、Gemini、大文件更新、CDN 下载会迅速吃光按 GB 计费的住宅代理额度。
2. **开发流量误杀**：宽泛的 AI 兜底规则或关键词容易把 `api.github.com`、Docker、npm、HuggingFace 拽进高延迟的住宅池。
3. **控制面与泄露边界模糊**：代理全挂时内网管理面或 Tailscale 失联；浏览器 WebRTC STUN 或外网 QUIC (UDP 443) 绕过规则泄露真实公网 IP。

**解法：拆成三个功能出口组 + `DIRECT`，按五层顺序自上而下「首条命中」：**

```mermaid
flowchart TD
    IN["本机 / 旁路网关入站流量"] --> L1["L1 护栏与底层保护<br/>0.0.0.0/32 拦截 · 广告/遥测 · 控制面直连 · WebRTC 三向分治"]
    L1 --> L2["L2 精准直连与高敏锁住宅<br/>国内 AI 前置 DIRECT → 高敏 AI / 金融 / KYC → AI(住宅出口)"]
    L2 --> L3["L3 开发保护与大流量分离<br/>GitHub 置顶 SG → Google / OpenAI / CDN → US(大带宽) → 其余海外 AI 兜底"]
    L3 --> L4["L4 国内常用与 Apple CN<br/>纯域名走国内 DoH → DIRECT"]
    L4 --> L5["L5 IP 补漏 · QUIC 拦截 · 全局兜底<br/>IP 规则强制 no-resolve · 外网 UDP 443 REJECT · MATCH → SG(断则回落 US)"]
```

### 三个出口组的角色分工

| 出口组 | 定位 | 典型承载流量 | 主备策略 |
| :--- | :--- | :--- | :--- |
| **`AI`（住宅出口）** | 极高纯净度，少而精 | Claude / Anthropic、Cursor、美区金融/支付、KYC、Turnstile / hCaptcha | 固定住宅 IP 链式主备，支持应急一键切 `US` |
| **`US`（美西大带宽）** | 大带宽、不占住宅配额 | Google / Gemini / Antigravity / YouTube、OpenAI、X、HuggingFace、npm、Docker、AWS S3 | 美西多线池主备 |
| **`SG`（亚太低延迟）** | 低延迟开发与全局兜底 | GitHub、Telegram、日常未命中海外流量 | 亚太低延迟主备，亚太全断自动回落 `US` |

> 多站点（如家庭旁路网关 vs 移动/办公多 WAN 网关）可**共用完全一致的五层规则**，仅按本地运营商链路微调各组内的节点主备顺序。

---

## 二、五层规则详细拆解（自上而下，首条命中）

### L1 · 护栏、拦截、控制面直连与 WebRTC 三向分治

1. **空路由与遥测策略**
   - `IP-CIDR,0.0.0.0/32,REJECT,no-resolve` 封死异常空路由循环。
   - **遥测策略二选一**（需根据自身风控体感取舍）：
     - **保守派（保指纹一致）**：把 `datadoghq`、`browser-intake`、`sentry`、`statsig` 统一送进住宅出口，避免前端风控脚本因上报失败触发额外校验（对应 [`claude-guard-desktop.js`](../scripts/claude-guard-desktop.js) 默认做法）。
     - **激进派（省流降噪）**：直接 `REJECT` 遥测后缀与正则（如 `datadoghq.*`、`browser-intake-{us3,us5,ap1,ap2}`、`statsig.anthropic.com`、`sentry`、`mixpanel`），并在 DNS 侧优先返回 fake-ip。
2. **广告与威胁情报（`.mrs` 规则集）**
   - 在软路由 / 完整 Mihomo 配置中，可通过 `rule-providers` 挂载二进制 `.mrs` 规则集（如 HaGeZi Multi + TIF Mini），显著降低内存占用；同时在其上方保留一份个人白名单（微信/视频号/常用 App 防误杀）。
3. **控制面与局域网直连（防死锁核心）**
   - 内网网段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`100.64.0.0/10`）、私有管理域名、`+.tailscale.com`、`+.tailscale.io`、`+.ts.net`（走 MagicDNS）直接绑定国内 DoH + `DIRECT`。
   - **目标**：即使所有海外代理全挂，内网面板、NAS 与 Tailnet 依然 100% 可达。
4. **WebRTC 三向分治（防泄露 + 不伤延迟）**
   - Tailscale P2P / DERP / 自建中继端口（如 UDP `41641`、自定义中继端口）→ `DIRECT`
   - 实时语音/会议云媒体段（如 Azure `AS8075` 语音端口）→ 低延迟高速池（`US` / `SG`）
   - 其余浏览器 STUN 探测（如 UDP `19302` / 非白名单 `3478`）→ `AI`（住宅出口），避免浏览器 WebRTC 检测泄露本地公网 IP。

### L2 · 国内 AI 前置直连 & 高敏业务锁住宅

1. **国内 AI 前置直连（必须排在海外 AI 与关键词前）**
   - DeepSeek、Kimi / Moonshot、豆包、智谱 / ChatGLM、MiniMax / 海螺、通义千问 / DashScope 走国内 DoH + real-ip 直连，不绕路也不被后续宽泛规则误伤。
2. **高敏 AI · 美区金融 · KYC（锁 `AI` 住宅 + `#AI` DNS）**
   - 核心高敏 AI：Claude / Anthropic 全家桶、Cursor、Meta AI、xAI 等。
   - 支付与风控验证：Stripe、hCaptcha、Cloudflare Turnstile、Persona (`withpersona.com`)、Yoti、Socure、WorkOS (`workoscdn.com`)、Sift Science。
   - 如有美区金融/券商需求，同样归入此层锁定住宅出口。

### L3 · 开发防误判置顶 & 大流量分离 & 其余 AI 兜底

1. **开发防误判置顶保护（`SG`）**
   - 显式把 `github.com`、`githubusercontent.com` 压在任何宽泛海外 AI 规则集上方，避免 `api.github.com` 被误归进住宅池导致拉代码龟速或烧光流量。
2. **大流量服务分离（`US` + `#US` DNS）**
   - Google / Gemini / Antigravity / YouTube、OpenAI / ChatGPT、X / Twitter、HuggingFace、npm、Docker、Apple 系统更新、AWS S3 统统走大带宽 `US` 池，不碰住宅 IP。
3. **其余海外 AI 自动兜底（`AI`）**
   - 排在本层最后，可挂载 `geosite:category-ai-!cn`（`.mrs` 规则集），让 Perplexity、Midjourney 等未单独列出的海外 AI 自动走住宅出口。

### L4 · 国内常用与苹果国内（`DIRECT`）

- 国内常用 App 与 `apple-cn` 走纯域名直连 + 阿里/腾讯纯 IP DoH，杜绝本地 DNS 泄露同时保证 CDN 就近调度。

### L5 · IP 补漏 · QUIC 拦截 · 全局兜底

- **所有 `IP-CIDR` / `IP-ASN` 规则必须带 `no-resolve`**，避免对域名流量触发无意义的本地 DNS 查询。
- Apple 推送 `17.0.0.0/8` 与 `cn-ip` → `DIRECT`；Telegram IP 段 → `SG`。
- **外网 UDP 443 (`QUIC`) → `REJECT`**：强制 HTTP/3 回退至 TCP/TLS，避免代理链路下 QUIC 丢包断流或绕过基于 SNI 的分流。
- **`MATCH` → `SG`**（亚太全断自动回落 `US`）。

---

## 三、Mihomo DNS 分流与防死锁参考片段

如果要做完整 Mihomo 配置（不止 JS 覆写），建议配合 `nameserver-policy` 让 DNS 解析出口与流量出口保持一致，消除「流量走住宅、DNS 走机房」的分裂风险：

```yaml
dns:
  enable: true
  enhanced-mode: fake-ip
  fake-ip-range: 198.18.0.1/16
  fake-ip-filter:
    - "+.lan"
    - "+.local"
    - "+.ts.net"
    - "+.tailscale.com"
    - "+.tailscale.io"
    - "geosite:cn"
  default-nameserver:
    - 223.5.5.5
    - 119.29.29.29
  # 代理节点域名解析（纯国内 IP DoH，避免先有鸡还是先有蛋）
  proxy-server-nameserver:
    - https://223.5.5.5/dns-query
    - https://1.12.12.12/dns-query
  # 海外默认双组冗余 DoH
  nameserver:
    - https://1.1.1.1/dns-query#US
    - https://8.8.8.8/dns-query#SG
  nameserver-policy:
    # 控制面与国内直连：彻底与代理组解耦，代理全挂不失联
    "+.tailscale.com,+.tailscale.io,geosite:cn":
      - https://223.5.5.5/dns-query#DIRECT
      - https://1.12.12.12/dns-query#DIRECT
    # 高敏 AI / 风控：强制走住宅出口解析 DNS
    "+.claude.ai,+.anthropic.com,+.claude.com,+.stripe.com,+.withpersona.com":
      - https://1.1.1.1/dns-query#AI
    # 大流量美西池
    "+.google.com,+.googleapis.com,+.openai.com,+.chatgpt.com":
      - https://8.8.8.8/dns-query#US
```

---

## 四、远程回家与 Tailscale ACL v2 零信任边界参考

如果后续把这套规则部署到家庭旁路网关（如 NanoPi / OpenWrt / 软路由）并搭配 Tailscale 远程访问内网，可参考以下最小权限隔离模型：

### 三级回家通道（自动择优）
1. **P2P 直连**（UDP 打洞成功时延迟最低）
2. **自建 Peer Relay 中继**（UDP 固定端口直连，避开公共 DERP 拥堵）
3. **官方 DERP 兜底**（极端 NAT 环境下保底连通）

### 角色权限矩阵（核心原则：零横向穿透）

| 角色 / Tag | 代表设备 | 权限边界 |
| :--- | :--- | :--- |
| **无 Tag（个人终端）** | 手机 / 笔记本 / 主力机 | 单向管理全部设备与家庭子网；Tailscale SSH 开启 `check` 定期复验 |
| **`tag:home-gw`** | 家庭旁路网关 | 广播子网路由与出口节点；仅按需放行内网服务与 `tag:nas`，**禁止向个人设备发起 SSH :22** |
| **`tag:office-gw`** | 办公/移动便携网关 | 仅放行规则同步/中继节点所需端口，**严禁触碰家庭 NAS、家庭子网与个人终端** |
| **`tag:nas`** | 家用 NAS | **零出站权限**；仅响应合法 SMB/Web 挂载请求，即使失陷也无法反连内网或个人设备 |
| **`tag:relay`** | 规则编译/中继节点 | **零出站权限**；仅托管内网看板、`.mrs` 规则分发与 Peer Relay，不对任何终端主动建连 |

### 脱敏 ACL v2 结构骨架示例

```jsonc
{
  "tagOwners": {
    "tag:home-gw": ["autogroup:admin"],
    "tag:office-gw": ["autogroup:admin"],
    "tag:nas": ["autogroup:admin"],
    "tag:relay": ["autogroup:admin"]
  },
  "autoApprovers": {
    "routes": {
      "192.168.1.0/24": ["tag:home-gw"]
    },
    "exitNode": ["tag:home-gw"]
  },
  "grants": [
    {
      // 个人管理员终端单向管理所有节点与家庭子网
      "src": ["autogroup:member"],
      "dst": ["*"],
      "ip": ["*"]
    },
    {
      // 家庭网关仅访问中继规则端口与 NAS（禁止 SSH 22 横向渗透）
      "src": ["tag:home-gw"],
      "dst": ["tag:relay"],
      "ip": ["tcp:443", "udp:40000"]
    },
    {
      // 办公网关仅访问中继节点，完全隔离家庭子网与 NAS
      "src": ["tag:office-gw"],
      "dst": ["tag:relay"],
      "ip": ["tcp:443", "udp:40000"]
    }
    // tag:nas 与 tag:relay 不出现在任何 src 中 => 严格零出站权限
  ],
  "ssh": [
    {
      "action": "check",
      "src": ["autogroup:member"],
      "dst": ["tag:home-gw", "tag:relay"],
      "users": ["autogroup:nonroot"]
    }
  ]
}
```
