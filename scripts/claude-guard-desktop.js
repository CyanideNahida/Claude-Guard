// Claude Guard · Desktop (Clash Verge Rev / Clash Party) JavaScript 覆写脚本 · 64 条规则版
//
// 作用：将 Claude、Google、支付、验证码与风控遥测相关域名与网段统一走住宅出口（🏠住宅出口-勿选），
//       并拦截 Anthropic IPv6 网段，避免 IPv6 旁路泄露真实或机房出口。
// 链路：本机 → 机场主选择组当前节点（前置跳板）→ 🏠住宅出口-勿选（住宅 SOCKS5）→ 目标站点。
//
// 使用前请将下方 HOME 中的 server / port / username / password 替换为你自己的住宅代理信息。
//
// 跳板默认跟随机场的“主选择组”（你平时手动切节点的那个组）：你选哪个节点，住宅代理就经由哪个节点落地。
// 主选择组识别顺序：订阅末尾 MATCH / FINAL 规则指向的组 → 第一个 select 组 → 自动兜底测速组 CG_Relay。
// 如需直连住宅代理，把 FORCE_RELAY 改为 "DIRECT"；如需固定经由某个代理组或节点，填入其精确名称即可。

const HOME = {
  server: "<YOUR_PROXY_HOST>", // 替换为你的住宅代理服务器地址
  port: 1080, // 替换为你的住宅代理端口（数字）
  username: "<YOUR_PROXY_USERNAME>", // 替换为你的代理用户名
  password: "<YOUR_PROXY_PASSWORD>", // 替换为你的代理密码
};

const EXIT = "🏠住宅出口-勿选";
const RELAY = "CG_Relay";
const FORCE_RELAY = ""; // 留空 = 跟随主选择组；填 "DIRECT" 或某个代理组名 / 节点名 = 固定使用
const RELAY_EXCLUDE = "(?i)住宅出口|到期|过期|剩余|官网|网址|失联|故障|重置|套餐|Expire|Traffic|Reset|^(DIRECT|REJECT|COMPATIBLE|PASS)$";

// 查找机场的主选择组：最后一条 MATCH / FINAL 规则指向的组 → 第一个 select 组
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

  // 排除 include-all 自动收录组中的住宅出口，防止被选作跳板形成回环死循环
  for (const g of groups) {
    if (g["include-all"] || g["include-all-proxies"]) {
      g["exclude-filter"] = g["exclude-filter"] ? g["exclude-filter"] + "|住宅出口" : "住宅出口";
    }
  }

  // 跳板：跟随主选择组；若未匹配到则创建隐藏自动测速组兜底
  let relay = FORCE_RELAY || mainGroup(config);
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

  config.proxies.push({
    name: EXIT,
    type: "socks5",
    ...HOME,
    "dialer-proxy": relay,
  });

  const rules = [
    "IP-CIDR6,2607:6bc0::/48,REJECT,no-resolve",
    "IP-CIDR6,2607:6bc0:11::/48,REJECT,no-resolve",
    `DOMAIN-SUFFIX,claude.ai,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.com,${EXIT}`,
    `DOMAIN-SUFFIX,claude.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudeusercontent.com,${EXIT}`,
    `DOMAIN-SUFFIX,claude.app,${EXIT}`,
    `DOMAIN-SUFFIX,claudemcpcontent.com,${EXIT}`,
    `DOMAIN-SUFFIX,clau.de,${EXIT}`,
    `DOMAIN-SUFFIX,intercom.io,${EXIT}`,
    `DOMAIN-SUFFIX,intercomcdn.com,${EXIT}`,
    `DOMAIN-SUFFIX,intercomassets.com,${EXIT}`,
    `DOMAIN-SUFFIX,intercom-messenger.com,${EXIT}`,
    `DOMAIN-SUFFIX,us5.datadoghq.com,${EXIT}`,
    `DOMAIN-SUFFIX,browser-intake-us5-datadoghq.com,${EXIT}`,
    `DOMAIN-SUFFIX,r.stripe.com,${EXIT}`,
    `DOMAIN-SUFFIX,us.sentry.io,${EXIT}`,
    `DOMAIN-SUFFIX,siftscience.com,${EXIT}`,
    `DOMAIN-SUFFIX,fcmtoken.googleapis.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudemcpclient.com,${EXIT}`,
    `DOMAIN-SUFFIX,servd-anthropic-website.b-cdn.net,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.auth0.com,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic-com.ghost.io,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.com.cdn.cloudflare.net,${EXIT}`,
    `DOMAIN-SUFFIX,claude.dev,${EXIT}`,
    `DOMAIN-SUFFIX,claude.site,${EXIT}`,
    `DOMAIN-SUFFIX,claudeacademy.com,${EXIT}`,
    `DOMAIN-SUFFIX,claude.new,${EXIT}`,
    `DOMAIN-SUFFIX,ant.dev,${EXIT}`,
    `DOMAIN-SUFFIX,anthropic.team,${EXIT}`,
    `DOMAIN-SUFFIX,antspace.dev,${EXIT}`,
    `DOMAIN-SUFFIX,chatbotclaude.com,${EXIT}`,
    `DOMAIN-SUFFIX,claudepages.dev,${EXIT}`,
    `DOMAIN-SUFFIX,claudestudio.com,${EXIT}`,
    `DOMAIN-SUFFIX,hcaptcha.com,${EXIT}`,
    `DOMAIN-SUFFIX,challenges.cloudflare.com,${EXIT}`,
    `DOMAIN-SUFFIX,withpersona.com,${EXIT}`,
    `DOMAIN-SUFFIX,yoti.com,${EXIT}`,
    `DOMAIN-SUFFIX,statsigapi.net,${EXIT}`,
    `DOMAIN-SUFFIX,usefathom.com,${EXIT}`,
    `DOMAIN-SUFFIX,modelcontextprotocol.io,${EXIT}`,
    `DOMAIN-KEYWORD,anthropic,${EXIT}`,
    `DOMAIN-KEYWORD,claude,${EXIT}`,
    `IP-CIDR,34.8.0.0/16,${EXIT},no-resolve`,
    `IP-CIDR,160.79.104.0/21,${EXIT},no-resolve`,
    `IP-CIDR,153.61.208.0/20,${EXIT},no-resolve`,
    `IP-CIDR,153.61.224.0/22,${EXIT},no-resolve`,
    `IP-ASN,399358,${EXIT},no-resolve`,
    `DOMAIN-SUFFIX,sentry.io,${EXIT}`,
    `DOMAIN-KEYWORD,browser-intake,${EXIT}`,
    `DOMAIN-SUFFIX,datadoghq.com,${EXIT}`,
    `DOMAIN-SUFFIX,growthbook.io,${EXIT}`,
    `DOMAIN-SUFFIX,segment.io,${EXIT}`,
    `DOMAIN-SUFFIX,recaptcha.net,${EXIT}`,
    `DOMAIN-SUFFIX,stripe.com,${EXIT}`,
    `DOMAIN-SUFFIX,stripe.network,${EXIT}`,
    `DOMAIN-SUFFIX,stripecdn.com,${EXIT}`,
    `DOMAIN-SUFFIX,google.com,${EXIT}`,
    `DOMAIN-SUFFIX,googleapis.com,${EXIT}`,
    `DOMAIN-SUFFIX,gstatic.com,${EXIT}`,
    `DOMAIN-SUFFIX,googleusercontent.com,${EXIT}`,
    `DOMAIN-SUFFIX,gmail.com,${EXIT}`,
    `DOMAIN-SUFFIX,webshare.io,${EXIT}`,
    `DOMAIN-SUFFIX,ipinfo.io,${EXIT}`,
  ];
  config.rules = rules.concat(config.rules || []);
  return config;
}
