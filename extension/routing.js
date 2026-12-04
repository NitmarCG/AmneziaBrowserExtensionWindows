const ROUTING_KEY = "vpnRouting";
const DEFAULT_ROUTING = { mode: "all", sites: [] };

function normalizeRouting({ mode, sites }) {
  if (!["all", "selected"].includes(mode) || !Array.isArray(sites) || sites.length > 500) {
    throw new Error("Выберите режим и укажите до 500 доменов.");
  }
  const domains = new Set();
  for (const site of sites) {
    const input = site.trim();
    if (!input) continue;
    try {
      const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
      const domain = url.hostname.replace(/\.$/, "");
      const labels = domain.split(".");
      if (url.username || url.password || labels.length < 2 || domain.length > 253 ||
          /^\d+$/.test(labels.at(-1)) ||
          !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
        throw new Error();
      }
      domains.add(domain);
    } catch {
      throw new Error(`Укажите домен или веб-адрес. Проверьте «${input.slice(0, 80)}».`);
    }
  }
  if (mode === "selected" && !domains.size) {
    throw new Error("Добавьте хотя бы один домен для подключения по списку.");
  }
  return { mode, sites: [...domains] };
}

function selectiveProxy(port, sites) {
  return {
    mode: "pac_script",
    pacScript: {
      mandatory: true,
      data: `var domains = ${JSON.stringify(sites)};
function FindProxyForURL(url, host) {
  host = host.toLowerCase().replace(/\\.$/, "");
  for (var i = 0; i < domains.length; i++) {
    var domain = domains[i];
    if (host === domain || host.slice(-(domain.length + 1)) === "." + domain) {
      return "SOCKS5 127.0.0.1:${port}";
    }
  }
  return "DIRECT";
}`
    }
  };
}
