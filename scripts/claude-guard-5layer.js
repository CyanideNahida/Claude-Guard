// Claude Guard · 进阶五层分流覆写脚本 (Clash Verge Rev / Clash Party / Mihomo)
//
// 设计思路（自上而下，首条命中）：
//   L1 护栏与底层保护：封死 0.0.0.0/32、可选拦截遥测、控制面/Tailscale/局域网直连、WebRTC 防泄露
//   L2 精准直连与高敏锁住宅：国内 AI 前置直连 → 高敏 AI / 支付 / KYC / 风控锁住宅出口
//   L3 开发防误判与大流量分离：GitHub/包管理/镜像置顶保护 → Google/OpenAI/CDN 走大带宽池（不烧住宅流量）
//   L4 国内与常规流量：交由原订阅规则继续处理
//   L5 底层补漏：Anthropic IPv6 拦截 + 可选外网 QUIC(UDP 443) 拦截 + IP-CIDR/ASN(no-resolve)
//
// 适用场景：住宅代理按流量计费，既想保住 Claude/支付/KYC 的住宅 IP 纯净度，又不想让 GitHub、
//           YouTube、Gemini、OpenAI、Docker、HuggingFace 等大流量吃光住宅额度。
//
// 使用前请务必修改下方 HOME 中的 server / port / username / password。

const HOME = {
  server: "<YOUR_PROXY_HOST>", // 替换为你的住宅代理服务器地址
  port: 1080, // 替换为你的住宅代理端口（数字）
  username: "<YOUR_PROXY_USERNAME>", // 替换为你的代理用户名
  password: "<YOUR_PROXY_PASSWORD>", // 替换为你的代理密码
};

// 代理组名称配置（留空项均自动回退到订阅的主选择组）
const EXIT = "🏠住宅出口-勿选"; // 住宅 SOCKS5 节点名称
const RELAY = "CG_Relay"; // 找不到主选择组时的兜底测速组名
const FORCE_RELAY = ""; // 住宅代理前置跳板：留空=跟随主选择组；填 "DIRECT"=直连住宅；或填指定组名/节点名
const US_GROUP = ""; // 大带宽美西池（Google/OpenAI/YouTube/CDN）：留空=跟随主选择组
const SG_GROUP = ""; // 低延迟开发/亚太池（GitHub/开发生态）：留空=跟随主选择组

// 功能开关（按需切换 true / false）
const OPTIONS = {
  blockNullRoute: true, // L1: 封死 0.0.0.0/32 空路由死循环
  blockTelemetry: false, // L1: false=遥测随住宅出口保持风控一致；true=直接 REJECT 常见埋点遥测
  directControlPlane: true, // L1: Tailscale 控制面与内网段直连，避免代理全断时管理面失联
  protectWebRTC: true, // L1: WebRTC 防泄露（Tailscale P2P/DERP 端口直连，浏览器 STUN 走住宅出口）
  directCnAi: true, // L2: 国内 AI（DeepSeek/Kimi/豆包/智谱/MiniMax/千问）前置直连不绕路
  protectDevTraffic: true, // L3: GitHub/npm/Docker/HuggingFace/S3 走常规高速池，防止误入住宅池
  splitBandwidthPool: true, // L3: Google/Gemini/Antigravity/YouTube/OpenAI/X 走 US_GROUP，省住宅流量
  rejectOutboundQuic: true, // L5: 拦截外网 UDP 443 (QUIC)，强制降级 TCP/TLS 防断流与分流旁路
};

const RELAY_EXCLUDE =
  "(?i)住宅出口|到期|过期|剩余|官网|网址|失联|故障|重置|套餐|Expire|Traffic|Reset|^(DIRECT|REJECT|COMPATIBLE|PASS)$";

// 查找订阅主选择组：最后一条 MATCH / FINAL 规则指向的组 → 第一个 select 组
function mainGroup(config) {
  const groups = config["proxy-groups"] || [];
  const names = new Set(groups.map((g) => g.name));
  const rules = config.rules || [];
  for (let i = rules.length - 1; i >= 0; i--) {
    const p = String(rules[i]).split(",").map((x) => x.trim());
    if (/^(MATCH|FINAL)$/i.test(p[0]) && names.has(p[1])) return p[1];
  }
  const sel = groups.find((g) => g.type === "select");
  return sel ? sel.name : "";
}

function main(config, profileName) {
  config.proxies = config.proxies || [];
  config["proxy-groups"] = config["proxy-groups"] || [];
  const groups = config["proxy-groups"];
  const groupNames = new Set(groups.map((g) => g.name));

  // 防回环：把住宅出口从 include-all 自动收录组中排除
  for (const g of groups) {
    if (g["include-all"] || g["include-all-proxies"]) {
      g["exclude-filter"] = g["exclude-filter"] ? g["exclude-filter"] + "|住宅出口" : "住宅出口";
    }
  }

  // 解析跳板与各功能出口组
  const detectedMain = mainGroup(config);
  let relay = FORCE_RELAY || detectedMain;
  if (!relay) {
    groups.push({
      name: RELAY,
      type: "url-test",
      hidden: true,
      url: "https://www.gstatic.com/generate_204",
      interval: 300,
      tolerance: 50,
      lazy: false,
      "include-all": true,
      "exclude-filter": RELAY_EXCLUDE,
    });
    relay = RELAY;
  }

  const fallbackPool = detectedMain || relay;
  const usPool = US_GROUP && groupNames.has(US_GROUP) ? US_GROUP : fallbackPool;
  const sgPool = SG_GROUP && groupNames.has(SG_GROUP) ? SG_GROUP : fallbackPool;
  const telemetryTarget = OPTIONS.blockTelemetry ? "REJECT" : EXIT;

  config.proxies.push({
    name: EXIT,
    type: "socks5",
    ...HOME,
    "dialer-proxy": relay,
  });

  const rules = [];

  // =========================================================================
  // L1 · 护栏、遥测策略、控制面直连与 WebRTC 防泄露
  // =========================================================================
  if (OPTIONS.blockNullRoute) {
    rules.push("IP-CIDR,0.0.0.0/32,REJECT,no-resolve");
  }

  // 拦截 Anthropic IPv6 网段，防止双栈环境绕过 IPv4 住宅代理
  rules.push(
    "IP-CIDR6,2607:6bc0::/48,REJECT,no-resolve",
    "IP-CIDR6,2607:6bc0:11::/48,REJECT,no-resolve"
  );

  // 控制面与内网段直连（与代理组彻底解耦）
  if (OPTIONS.directControlPlane) {
    rules.push(
      "DOMAIN-SUFFIX,tailscale.com,DIRECT",
      "DOMAIN-SUFFIX,tailscale.io,DIRECT",
      "DOMAIN-SUFFIX,ts.net,DIRECT",
      "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
      "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
      "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
      "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve"
    );
  }

  // WebRTC 三向分治（Tailscale 打洞直连，浏览器 STUN 测漏锁住宅出口）
  if (OPTIONS.protectWebRTC) {
    rules.push(
      "AND,((NETWORK,UDP),(DST-PORT,41641)),DIRECT",
      `AND,((NETWORK,UDP),(DST-PORT,19302)),${EXIT}`
    );
  }

  // 遥测与埋点（按 OPTIONS.blockTelemetry 决定 REJECT 或随住宅出口一致）
  rules.push(
    `DOMAIN,statsig.anthropic.com,${telemetryTarget}`,
    `DOMAIN-SUFFIX,statsigapi.net,${telemetryTarget}`,
    `DOMAIN-SUFFIX,datadoghq.com,${telemetryTarget}`,
    `DOMAIN-KEYWORD,browser-intake,${telemetryTarget}`,
    `DOMAIN-SUFFIX,sentry.io,${telemetryTarget}`,
    `DOMAIN-SUFFIX,mixpanel.com,${telemetryTarget}`,
    `DOMAIN-SUFFIX,growthbook.io,${telemetryTarget}`,
    `DOMAIN-SUFFIX,segment.io,${telemetryTarget}`,
    `DOMAIN-SUFFIX,usefathom.com,${telemetryTarget}`
  );

  // =========================================================================
  // L2 · 国内 AI 前置直连 & 高敏 AI / 支付 / KYC 锁住宅出口
  // =========================================================================
  if (OPTIONS.directCnAi) {
    rules.push(
      "DOMAIN-SUFFIX,deepseek.com,DIRECT",
      "DOMAIN-SUFFIX,moonshot.cn,DIRECT",
      "DOMAIN-SUFFIX,kimi.com,DIRECT",
      "DOMAIN-SUFFIX,doubao.com,DIRECT",
      "DOMAIN-SUFFIX,bigmodel.cn,DIRECT",
      "DOMAIN-SUFFIX,zhipuai.cn,DIRECT",
      "DOMAIN-SUFFIX,chatglm.cn,DIRECT",
      "DOMAIN-SUFFIX,minimaxi.com,DIRECT",
      "DOMAIN-SUFFIX,hailuoai.com,DIRECT",
      "DOMAIN-SUFFIX,qianwen.com,DIRECT",
      "DOMAIN-SUFFIX,dashscope.aliyuncs.com,DIRECT"
    );
  }

  // 高敏 AI 核心（Claude / Anthropic / Cursor / MCP）
  rules.push(
    `DOMAIN-SUFFIX,claude.ai,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.com,${EXIT}`,
    `DOMAIN-SUFFIX,claude.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudeusercontent.com,${EXIT}`,
    `DOMAIN-SUFFIX,claude.app,${EXIT}`,
    `DOMAIN-SUFFIX,claudemcpcontent.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudemcpclient.com,${EXIT}`,
    `DOMAIN-SUFFIX,clau.de,${EXIT}`,
    `DOMAIN-SUFFIX,claude.dev,${EXIT}`,
    `DOMAIN-SUFFIX,claude.site,${EXIT}`,
    `DOMAIN-SUFFIX,claude.new,${EXIT}`,
    `DOMAIN-SUFFIX,claudeacademy.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudepages.dev,${EXIT}`,
    `DOMAIN-SUFFIX,claudestudio.com,${EXIT}`,
    `DOMAIN-SUFFIX,chatbotclaude.com,${EXIT}`,
    `DOMAIN-SUFFIX,ant.dev,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.team,${EXIT}`,
    `DOMAIN-SUFFIX,antspace.dev,${EXIT}`,
    `DOMAIN-SUFFIX,modelcontextprotocol.io,${EXIT}`,
    `DOMAIN-SUFFIX,cursor.sh,${EXIT}`,
    `DOMAIN-SUFFIX,cursor.com,${EXIT}`,
    `DOMAIN-SUFFIX,servd-anthropic-website.b-cdn.net,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.auth0.com,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic-com.ghost.io,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.com.cdn.cloudflare.net,${EXIT}`
  );

  // 支付、人机验证、KYC 身份核验与反风控
  rules.push(
    `DOMAIN-SUFFIX,stripe.com,${EXIT}`,
    `DOMAIN-SUFFIX,stripe.network,${EXIT}`,
    `DOMAIN-SUFFIX,stripecdn.com,${EXIT}`,
    `DOMAIN-SUFFIX,hcaptcha.com,${EXIT}`,
    `DOMAIN-SUFFIX,challenges.cloudflare.com,${EXIT}`,
    `DOMAIN-SUFFIX,recaptcha.net,${EXIT}`,
    `DOMAIN-SUFFIX,withpersona.com,${EXIT}`,
    `DOMAIN-SUFFIX,yoti.com,${EXIT}`,
    `DOMAIN-SUFFIX,socure.com,${EXIT}`,
    `DOMAIN-SUFFIX,workoscdn.com,${EXIT}`,
    `DOMAIN-SUFFIX,siftscience.com,${EXIT}`,
    `DOMAIN-SUFFIX,intercom.io,${EXIT}`,
    `DOMAIN-SUFFIX,intercomcdn.com,${EXIT}`,
    `DOMAIN-SUFFIX,intercomassets.com,${EXIT}`,
    `DOMAIN-SUFFIX,intercom-messenger.com,${EXIT}`,
    `DOMAIN-SUFFIX,ipinfo.io,${EXIT}`
  );

  // =========================================================================
  // L3 · 开发防误判置顶保护 & 大流量美西池分离（不占住宅 IP 流量）
  // =========================================================================
  if (OPTIONS.protectDevTraffic) {
    rules.push(
      `DOMAIN-SUFFIX,github.com,${sgPool}`,
      `DOMAIN-SUFFIX,githubusercontent.com,${sgPool}`,
      `DOMAIN-SUFFIX,githubassets.com,${sgPool}`,
      `DOMAIN-SUFFIX,npmjs.org,${usPool}`,
      `DOMAIN-SUFFIX,docker.io,${usPool}`,
      `DOMAIN-SUFFIX,docker.com,${usPool}`,
      `DOMAIN-SUFFIX,huggingface.co,${usPool}`,
      `DOMAIN-SUFFIX,amazonaws.com,${usPool}`
    );
  }

  if (OPTIONS.splitBandwidthPool) {
    // 大流量常规海外服务走美西/主选择组，避免烧住宅流量
    rules.push(
      `DOMAIN-SUFFIX,youtube.com,${usPool}`,
      `DOMAIN-SUFFIX,googlevideo.com,${usPool}`,
      `DOMAIN-SUFFIX,openai.com,${usPool}`,
      `DOMAIN-SUFFIX,chatgpt.com,${usPool}`,
      `DOMAIN-SUFFIX,oaistatic.com,${usPool}`,
      `DOMAIN-SUFFIX,oaiusercontent.com,${usPool}`,
      `DOMAIN-SUFFIX,x.com,${usPool}`,
      `DOMAIN-SUFFIX,twitter.com,${usPool}`,
      `DOMAIN-SUFFIX,twimg.com,${usPool}`,
      `DOMAIN-SUFFIX,google.com,${usPool}`,
      `DOMAIN-SUFFIX,googleapis.com,${usPool}`,
      `DOMAIN-SUFFIX,gstatic.com,${usPool}`,
      `DOMAIN-SUFFIX,googleusercontent.com,${usPool}`,
      `DOMAIN-SUFFIX,gmail.com,${usPool}`
    );
  } else {
    // 关闭大流量分离时，Google 账号相关仍走住宅出口保持登录态一致
    rules.push(
      `DOMAIN-SUFFIX,fcmtoken.googleapis.com,${EXIT}`,
      `DOMAIN-SUFFIX,google.com,${EXIT}`,
      `DOMAIN-SUFFIX,googleapis.com,${EXIT}`,
      `DOMAIN-SUFFIX,gstatic.com,${EXIT}`,
      `DOMAIN-SUFFIX,googleusercontent.com,${EXIT}`,
      `DOMAIN-SUFFIX,gmail.com,${EXIT}`
    );
  }

  // 宽泛关键词兜底（必须放在开发防误判与国内 AI 直连之后）
  rules.push(
    `DOMAIN-KEYWORD,anthropic,${EXIT}`,
    `DOMAIN-KEYWORD,claude,${EXIT}`
  );

  // =========================================================================
  // L5 · IP 补漏（强制 no-resolve）与外网 QUIC 拦截
  // =========================================================================
  rules.push(
    `IP-CIDR,34.8.0.0/16,${EXIT},no-resolve`,
    `IP-CIDR,160.79.104.0/21,${EXIT},no-resolve`,
    `IP-CIDR,153.61.208.0/20,${EXIT},no-resolve`,
    `IP-CIDR,153.61.224.0/22,${EXIT},no-resolve`,
    `IP-ASN,399358,${EXIT},no-resolve`
  );

  if (OPTIONS.rejectOutboundQuic) {
    // 仅拦截未命中前面直连/内网规则的外网 UDP 443，强制回落 TCP/TLS
    rules.push("AND,((NETWORK,UDP),(DST-PORT,443)),REJECT");
  }

  config.rules = rules.concat(config.rules || []);
  return config;
}
