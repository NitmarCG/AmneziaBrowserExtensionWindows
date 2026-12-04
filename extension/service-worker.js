importScripts("routing.js");

const HOST_NAME = "com.amnezia.browser_vpn";
const PROXY_PORT = 1080;
const STATE_KEY = "vpnState";

function invokeHost(command, config = "") {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST_NAME, { command, config }, (response) => {
      const error = chrome.runtime.lastError;
      if (error) { reject(new Error(error.message)); return; }
      if (!response?.ok) { reject(new Error(response?.message || "Локальный компонент вернул ошибку.")); return; }
      resolve(response);
    });
  });
}

function proxyValue(port, routing) {
  if (routing.mode === "selected") return selectiveProxy(port, routing.sites);
  return {
    mode: "fixed_servers",
    rules: {
      singleProxy: { scheme: "socks5", host: "127.0.0.1", port: port || PROXY_PORT },
      bypassList: ["127.0.0.1", "[::1]", "localhost", "<local>"]
    }
  };
}

function getProxySettings() {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.get({ incognito: false }, (details) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(details);
    });
  });
}

function setProxy(settings) {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.set({ value: settings, scope: "regular" }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

function clearProxy() {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.clear({ scope: "regular" }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

function getWebRTCPolicy() {
  return new Promise((resolve, reject) => {
    chrome.privacy.network.webRTCIPHandlingPolicy.get({ incognito: false }, (details) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(details);
    });
  });
}

function setWebRTCPolicy(value) {
  return new Promise((resolve, reject) => {
    chrome.privacy.network.webRTCIPHandlingPolicy.set({ value, scope: "regular" }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

function clearWebRTCPolicy() {
  return new Promise((resolve, reject) => {
    chrome.privacy.network.webRTCIPHandlingPolicy.clear({ scope: "regular" }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function restorePreviousProxy(state) {
  if (state?.previousProxy?.value && state.previousProxy.levelOfControl === "controlled_by_this_extension") {
    await setProxy(state.previousProxy.value);
  } else {
    await clearProxy();
  }
  if (state?.previousWebRTC?.value && state.previousWebRTC.levelOfControl === "controlled_by_this_extension") {
    await setWebRTCPolicy(state.previousWebRTC.value);
  } else {
    await clearWebRTCPolicy();
  }
}

async function saveRouting(input) {
  const routing = normalizeRouting(input);
  const stored = await chrome.storage.local.get([STATE_KEY, ROUTING_KEY]);
  const state = stored[STATE_KEY];
  if (!state?.active || state.tunnelStopped) {
    await chrome.storage.local.set({ [ROUTING_KEY]: routing });
    return routing;
  }
  const current = await getProxySettings();
  if (current.levelOfControl !== "controlled_by_this_extension") {
    throw new Error("Браузер передал управление прокси другой настройке или расширению.");
  }
  await setProxy(proxyValue(state.proxyPort, routing));
  try {
    await chrome.storage.local.set({ [ROUTING_KEY]: routing });
  } catch (error) {
    await setProxy(current.value);
    throw error;
  }
  return routing;
}

async function connect(profile) {
  if (!profile?.config || !profile.id) throw new Error("Сначала выберите сохранённый конфиг.");
  const stored = await chrome.storage.local.get([STATE_KEY, ROUTING_KEY]);
  if (stored[STATE_KEY]?.active) throw new Error("Сначала отключите текущий VPN.");
  const routing = normalizeRouting(stored[ROUTING_KEY] || DEFAULT_ROUTING);
  const current = await getProxySettings();
  if (current.levelOfControl !== "controlled_by_this_extension" && current.levelOfControl !== "controllable_by_this_extension") {
    throw new Error("Настройки прокси Chromium контролируются другим расширением или политикой.");
  }
  const currentWebRTC = await getWebRTCPolicy();
  if (currentWebRTC.levelOfControl !== "controlled_by_this_extension" && currentWebRTC.levelOfControl !== "controllable_by_this_extension") {
    throw new Error("Настройка WebRTC контролируется политикой или другим расширением, поэтому нельзя исключить прямой UDP-трафик браузера.");
  }

  const response = await invokeHost("start", profile.config);
  // Компонент выбирает свободный порт: 1080 часто занят другим SOCKS-клиентом.
  const proxyPort = Number.isInteger(response?.port) ? response.port : PROXY_PORT;
  const state = {
    active: true, profileId: profile.id, profileName: profile.name, proxyPort,
    previousProxy: current, previousWebRTC: currentWebRTC, startedAt: new Date().toISOString()
  };
  try {
    await setProxy(proxyValue(proxyPort, routing));
    await setWebRTCPolicy("disable_non_proxied_udp");
    await chrome.storage.local.set({ [STATE_KEY]: state });
  } catch (error) {
    const stopped = await invokeHost("stop").then(() => true).catch(() => false);
    try {
      if (!stopped) throw error;
      await restorePreviousProxy(state);
    } catch {
      await chrome.storage.local.set({ [STATE_KEY]: { ...state, tunnelStopped: stopped } });
    }
    throw error;
  }
  return { active: true, message: response.message };
}

async function disconnect() {
  const stored = await chrome.storage.local.get(STATE_KEY);
  const state = stored[STATE_KEY];
  // Stop the tunnel first. The browser remains pointed at the local SOCKS port
  // until it is restored, so a failed stop cannot send requests outside VPN.
  const response = await invokeHost("stop");
  try {
    await restorePreviousProxy(state);
  } catch (error) {
    await chrome.storage.local.set({ [STATE_KEY]: { ...state, tunnelStopped: true } });
    throw error;
  }
  await chrome.storage.local.set({ [STATE_KEY]: { active: false } });
  return { active: false, message: response.message };
}

async function syncStatus() {
  const stored = await chrome.storage.local.get(STATE_KEY);
  const state = stored[STATE_KEY] || { active: false };
  if (!state.active) {
    try {
      const orphan = await invokeHost("status");
      if (orphan.running) await invokeHost("stop");
    } catch { /* Native host may not be installed yet. */ }
    return { active: false };
  }
  if (state.tunnelStopped) {
    await restorePreviousProxy(state);
    await chrome.storage.local.set({ [STATE_KEY]: { active: false } });
    return { active: false, message: "Локальный туннель остановлен." };
  }
  const response = await invokeHost("status").catch(() => null);
  if (!response) {
    return { active: true, profileId: state.profileId, profileName: state.profileName, warning: "Не удалось проверить локальный компонент." };
  }
  if (response.running) {
    const proxy = await getProxySettings();
    const warning = proxy.levelOfControl === "controlled_by_this_extension" ? "" :
      "Прокси контролируется другой настройкой или расширением.";
    return { active: true, profileId: state.profileId, profileName: state.profileName, warning };
  }
  await restorePreviousProxy(state);
  await chrome.storage.local.set({ [STATE_KEY]: { active: false } });
  return { active: false, message: "Локальный VPN-компонент остановлен." };
}

let operation = Promise.resolve();
function enqueue(task) {
  const result = operation.then(task);
  operation = result.catch(() => {});
  return result;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  enqueue(async () => {
    if (message?.type === "vpn:connect") return connect(message.profile);
    if (message?.type === "vpn:disconnect") return disconnect();
    if (message?.type === "vpn:status") return syncStatus();
    if (message?.type === "vpn:routing") return { routing: await saveRouting(message.routing) };
    throw new Error("Неизвестная команда.");
  }).then(sendResponse).catch((error) => sendResponse({ error: error.message || String(error) }));
  return true;
});

chrome.runtime.onStartup.addListener(() => { enqueue(syncStatus); });
