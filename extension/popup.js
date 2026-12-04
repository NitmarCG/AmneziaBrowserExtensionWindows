const STORAGE_KEY = "amneziaProfiles";
const byId = (id) => document.getElementById(id);

const fileInput = byId("config-file");
const configText = byId("config-text");
const configName = byId("config-name");


function showMessage(target, message, isError = false) {
  target.textContent = message;
  target.classList.toggle("error", isError);
}

// Report the earliest AWG format that supports the parameters in this file.
// https://github.com/amnezia-vpn/amneziawg-go#configuration
function detectAwg(values) {
  const options = new Map();
  for (const [field, value] of values) {
    if (field.startsWith("interface.")) {
      options.set(field.slice("interface.".length).replaceAll("_", ""), value.split(/[;#]/, 1)[0].trim());
    }
  }

  const any = (keys, matches) => keys.some((key) => matches(options.get(key) || ""));
  const legacy = ["jc", "jmin", "jmax", "s1", "s2"];
  const headers = ["h1", "h2", "h3", "h4"];
  const signature = ["i1", "i2", "i3", "i4", "i5"];
  const padding = ["s3", "s4"];
  const advanced = ["contentpaddingaddition", "rekeyaftertime", "rekeytimeout", "rejectaftertime", "keepalivetimeout", "maxhandshakeattempts"];
  const flags = ["randomtrailers", "disablecookies"];
  const protection = ["headerprotectionkey"];
  const markers = [...legacy, ...headers, ...signature, ...padding, ...advanced, ...flags, ...protection];
  if (!markers.some((key) => options.has(key))) return { protocol: "WireGuard" };

  let awgVersion = "";
  if (any(flags, (value) => /^(?:on|off|true|false|[01])$/i.test(value))) {
    awgVersion = "3.1";
  } else if (any(protection, (value) => /^(?:[A-Za-z0-9+/]{43}=?|[a-f0-9]{64})$/i.test(value)) ||
      any(advanced, (value) => /^\d+(?:\s*-\s*\d+)?$/.test(value))) {
    awgVersion = "3.0";
  } else if (any(headers, (value) => {
    const range = value.match(/^(\d+)\s*-\s*(\d+)$/);
    return range && Number(range[1]) <= Number(range[2]) && Number(range[2]) <= 0xffffffff;
  }) || any(padding, (value) => /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 65535)) {
    awgVersion = "2.0";
  } else if (any(signature, (value) => /^<[^<>]+>(?:\s*<[^<>]+>)*$/.test(value))) {
    awgVersion = "1.5";
  } else if (any([...legacy, ...headers], (value) => /^\d+$/.test(value) && Number(value) > 0)) {
    awgVersion = "1.0";
  }
  return { protocol: "AmneziaWG", awgVersion };
}

function protocolLabel(meta) {
  if (meta?.protocol !== "AmneziaWG") return meta?.protocol;
  return meta.awgVersion ? `AmneziaWG ${meta.awgVersion}+` : "AmneziaWG · версия не определена";
}

function profileProtocolLabel(profile) {
  if (profile.meta?.awgVersion !== undefined || typeof profile.config !== "string") {
    return protocolLabel(profile.meta);
  }
  try {
    return protocolLabel(parseConfig(profile.config));
  } catch {
    return protocolLabel(profile.meta);
  }
}

function parseConfig(source) {
  const sections = new Set();
  const values = new Map();
  let current = "";
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) { current = section[1].toLowerCase(); sections.add(current); continue; }
    const pair = line.match(/^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!pair || !current) continue;
    const key = pair[1].toLowerCase();
    if (!values.has(`${current}.${key}`)) values.set(`${current}.${key}`, pair[2]);
  }
  const required = ["interface.privatekey", "interface.address", "peer.publickey", "peer.endpoint", "peer.allowedips"];
  const missing = required.filter((key) => !values.get(key));
  if (!sections.has("interface") || !sections.has("peer") || missing.length) {
    throw new Error("Не удалось распознать AmneziaWG/WireGuard конфиг. Проверьте секции [Interface], [Peer] и обязательные поля.");
  }
  return {
    endpoint: values.get("peer.endpoint"),
    address: values.get("interface.address"),
    ...detectAwg(values)
  };
}

const SELECTION_KEY = "vpnSelectedProfile";
const routingForm = byId("routing-form");
const importForm = byId("import-config");
const routeFields = byId("route-fields");
const importFields = byId("import-fields");
const routeSave = byId("save-routing");
const importSave = byId("save-config");
const routingNotice = byId("routing-notice");
const importNotice = byId("import-notice");
const connectButton = byId("connect");
const connectionPanel = byId("connection");
const siteEntry = byId("site-entry");
const tags = byId("site-tags");
const sitesEditor = byId("sites-editor");
const profileList = byId("profile-list");
const dialog = byId("delete-dialog");
const chooseFile = byId("choose-file");
const pageTitle = byId("page-title");
const nav = document.querySelector(".bottom-nav");
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
const runningAnimations = new WeakMap();

const views = {
  home: { panel: byId("home-panel"), title: "Amnezia", index: 0 },
  routing: { panel: routingForm, title: "Маршрутизация", index: 1 },
  profiles: { panel: byId("profiles-panel"), title: "Профили VPN", index: 2 },
  import: { panel: importForm, title: "Добавить профиль", index: 2 }
};

let currentView = "home";
let importFrom = "profiles";
let profiles = [];
let selectedId = "";
let connection = { active: false };
let connectionPhase = "checking";
let connectionProblem = "";
let savedRouting = DEFAULT_ROUTING;
let draftSites = [];
let busy = true;
let fileSource = "";
let deleteId = "";

chrome.tabs.getCurrent().then((tab) => {
  if (tab) document.documentElement.dataset.tab = "";
}).catch(() => {});

// React Bits Animated Content and Fade Content, adapted to the Web Animations API.
function animateElement(element, keyframes, timing) {
  runningAnimations.get(element)?.cancel();
  if (motionPreference.matches) return Promise.resolve();
  const style = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(style.getPropertyValue(timing));
  const animation = element.animate(keyframes, { duration, easing: style.getPropertyValue("--ease").trim() });
  runningAnimations.set(element, animation);
  return animation.finished.then(() => {}, () => {});
}

function reveal(element, distance, timing = "--view") {
  return animateElement(element, [
    { opacity: .63, transform: `translateX(${distance}px)` },
    { opacity: 1, transform: "translateX(0)" }
  ], timing);
}

function showView(name, focus = pageTitle) {
  if (currentView === name) return;
  const previous = currentView;
  currentView = name;
  const view = views[name];
  for (const [key, { panel }] of Object.entries(views)) {
    panel.hidden = key !== name;
  }
  byId("back").hidden = name !== "import";
  byId("brand-mark").hidden = name === "import";
  byId("brand-subtitle").hidden = name !== "home";
  pageTitle.textContent = view.title;
  document.title = name === "home" ? "Amnezia Browser VPN" : `${view.title} · Amnezia Browser VPN`;
  nav.style.setProperty("--slot", view.index);
  for (const button of nav.querySelectorAll("button")) {
    if (views[button.dataset.view].index === view.index) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  const forward = name === "import" || (previous !== "import" && view.index > views[previous].index);
  reveal(view.panel, forward ? 7 : -7, "--view");
  focus?.focus({ preventScroll: true });
}

function updateControls() {
  routeFields.disabled = busy;
  importFields.disabled = busy;
  importSave.disabled = busy;
  connectButton.disabled = busy || (!profiles.length && !connection.active);
  byId("empty-import").disabled = busy;
  byId("open-import").disabled = busy;
  byId("back").disabled = busy;
  updateRouteButton();
}

function selectedProfile() {
  return profiles.find((profile) => profile.id === selectedId);
}

function renderHome() {
  const phase = connectionPhase || (connectionProblem || connection.warning ? "error" :
    connection.active ? "active" : profiles.length ? "idle" : "empty");
  const descriptions = {
    checking: ["Проверяем подключение…", ""],
    empty: ["Добавьте профиль", "Поддерживаются AmneziaWG и WireGuard."],
    idle: ["VPN отключён", "Подключение по выбранному профилю"],
    connecting: ["Подключаем VPN…", selectedProfile()?.name],
    active: ["VPN подключён", connection.profileName],
    disconnecting: ["Отключаем VPN…", connection.profileName],
    error: [connection.active ? "Проверьте подключение" : "Ошибка подключения", connectionProblem || connection.warning]
  };
  connectionPanel.dataset.state = phase;
  byId("connection-title").textContent = descriptions[phase][0];
  byId("connection-subtitle").textContent = descriptions[phase][1] || "";
  connectButton.setAttribute("aria-label", connection.active ? "Отключить VPN" : "Подключить VPN");
  byId("power-icon").setAttribute("href", phase === "active" ? "#i-check" : phase === "error" ? "#i-alert" : "#i-power");
  byId("empty-import").hidden = profiles.length > 0 || connection.active || phase === "checking";
  const profileName = (connection.active ? connection.profileName : selectedProfile()?.name) || "Не выбран";
  byId("profile-summary").textContent = profileName;
  byId("profile-summary").title = profileName;
  byId("routing-summary").textContent = savedRouting.mode === "selected" ? `Выбранные сайты · ${savedRouting.sites.length}` : "Все сайты";
  updateControls();
}

function renderProfiles(focusId) {
  const template = byId("profile-template");
  const items = profiles.map((profile) => {
    const row = template.content.firstElementChild.cloneNode(true);
    row.dataset.profileId = profile.id;
    const choice = row.querySelector(".profile-choice");
    choice.setAttribute("aria-pressed", String(profile.id === selectedId));
    choice.querySelector("strong").textContent = profile.name;
    choice.querySelector("strong").title = profile.name;
    const active = connection.active && connection.profileId === profile.id;
    const detail = choice.querySelector("small");
    detail.textContent = [profileProtocolLabel(profile), active ? "Подключён" : profile.meta?.endpoint].filter(Boolean).join(" · ");
    detail.title = detail.textContent;
    const summary = row.querySelector("summary");
    summary.setAttribute("aria-label", `Действия профиля «${profile.name}»`);
    row.querySelector(".profile-delete").disabled = active;
    return row;
  });
  const scroll = profileList.scrollTop;
  profileList.replaceChildren(...items);
  profileList.scrollTop = scroll;
  byId("profiles-empty").hidden = profiles.length > 0;
  if (focusId) {
    (items.find((row) => row.dataset.profileId === focusId)?.querySelector(".profile-choice") || byId("open-import")).focus();
  }
}

async function send(type, fields = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...fields });
  if (!response || response.error) throw new Error(response?.error || "Расширение не ответило.");
  return response;
}

async function exclusive(operation, onError) {
  if (busy) return;
  const previousFocus = document.activeElement;
  busy = true;
  updateControls();
  try {
    await operation();
  } catch (error) {
    onError(error);
  } finally {
    busy = false;
    updateControls();
    if (document.activeElement === document.body && !previousFocus.closest("[hidden]") && !previousFocus.disabled) {
      previousFocus.focus();
    }
  }
}

function buttonPhase(button, state, text) {
  button.dataset.phase = state;
  button.querySelector("span:last-child").textContent = text;
  if (state === "success") {
    animateElement(button, [{ opacity: .64 }, { opacity: 1 }], "--confirm");
  }
}

function setError(field, target, message = "") {
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
  showMessage(target, message, Boolean(message));
}

function goToSection(name, focus) {
  if (busy) return;
  closeMenus();
  if (name === "profiles") renderProfiles();
  showView(name, focus);
}

nav.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-view]");
  if (button) goToSection(button.dataset.view, button);
});
byId("home-routing").addEventListener("click", () => goToSection("routing"));
byId("home-profile").addEventListener("click", () => goToSection("profiles"));

connectButton.addEventListener("click", () => {
  if (!connection.active && !selectedProfile()) return;
  exclusive(async () => {
    const disconnecting = connection.active;
    connectionProblem = "";
    connectionPhase = disconnecting ? "disconnecting" : "connecting";
    renderHome();
    if (disconnecting) {
      const result = await send("vpn:disconnect");
      if (result.active !== false) throw new Error("Не получено подтверждение отключения.");
      connection = { active: false };
    } else {
      const profile = selectedProfile();
      const result = await send("vpn:connect", { profile });
      if (result.active !== true) throw new Error("Не получено подтверждение подключения.");
      connection = { active: true, profileId: profile.id, profileName: profile.name };
    }
    connectionPhase = "";
    renderHome();
  }, (error) => {
    connectionPhase = "";
    connectionProblem = error.message;
    renderHome();
  });
});

function hasRouteChanges() {
  return routingForm.elements.mode.value !== savedRouting.mode ||
    JSON.stringify(draftSites) !== JSON.stringify(savedRouting.sites) ||
    (!sitesEditor.hidden && Boolean(siteEntry.value.trim()));
}

function updateRouteButton() {
  routeSave.setAttribute("aria-disabled", String(busy || !hasRouteChanges()));
}

function resetRouteFeedback() {
  setError(siteEntry, routingNotice);
  buttonPhase(routeSave, "", "Сохранить");
}

function updateTagCount() {
  byId("site-count").textContent = `${draftSites.length} / 500`;
  updateRouteButton();
}

function createTag(domain, animate = false) {
  const tag = document.createElement("li");
  tag.className = "tag";
  const label = document.createElement("span");
  label.textContent = label.title = domain;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset.domain = domain;
  remove.setAttribute("aria-label", `Удалить домен ${domain}`);
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(icon.namespaceURI, "use");
  icon.setAttribute("class", "icon");
  icon.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-close");
  icon.append(use);
  remove.append(icon);
  tag.append(label, remove);
  tags.append(tag);
  if (animate) reveal(tag, 4, "--chip");
}

function addSites(value) {
  const candidates = value.split(/[\s,;]+/).filter(Boolean);
  if (!candidates.length) return true;
  try {
    const domains = normalizeRouting({ mode: "all", sites: candidates }).sites;
    const newSites = domains.filter((domain) => !draftSites.includes(domain));
    if (draftSites.length + newSites.length > 500) throw new Error("Можно добавить до 500 доменов.");
    resetRouteFeedback();
    siteEntry.value = "";
    draftSites.push(...newSites);
    for (const domain of newSites) createTag(domain, newSites.length <= 8);
    if (!newSites.length) showMessage(routingNotice, "Эти домены уже в списке.");
    updateTagCount();
    return true;
  } catch (error) {
    setError(siteEntry, routingNotice, error.message);
    siteEntry.focus();
    return false;
  }
}

routingForm.addEventListener("change", (event) => {
  if (event.target.name !== "mode") return;
  resetRouteFeedback();
  sitesEditor.hidden = routingForm.elements.mode.value !== "selected";
  if (!sitesEditor.hidden) {
    animateElement(sitesEditor, [{ opacity: .55, transform: "translateY(-5px)" }, { opacity: 1, transform: "translateY(0)" }], "--tab");
  }
  updateRouteButton();
});
siteEntry.addEventListener("input", () => {
  resetRouteFeedback();
  updateRouteButton();
});
siteEntry.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Backspace" && !siteEntry.value) {
    const last = [...tags.querySelectorAll("button:not(:disabled)")].at(-1);
    if (last) {
      event.preventDefault();
      last.click();
      siteEntry.focus();
    }
    return;
  }
  if (event.key !== "Enter") return;
  event.preventDefault();
  addSites(siteEntry.value);
});
siteEntry.addEventListener("paste", (event) => {
  const value = event.clipboardData?.getData("text")?.trim() || "";
  if (value.split(/[\s,;]+/).length < 2) return;
  event.preventDefault();
  siteEntry.value = value;
  addSites(value);
});
byId("add-site").addEventListener("click", () => {
  addSites(siteEntry.value);
  siteEntry.focus();
});
tags.addEventListener("click", async (event) => {
  const remove = event.target.closest("button[data-domain]");
  if (busy || !remove || remove.disabled) return;
  const tag = remove.closest("li");
  const next = tag.nextElementSibling?.querySelector("button:not(:disabled)") ||
    tag.previousElementSibling?.querySelector("button:not(:disabled)") || siteEntry;
  remove.disabled = true;
  next.focus({ preventScroll: true });
  tag.setAttribute("aria-hidden", "true");
  draftSites = draftSites.filter((domain) => domain !== remove.dataset.domain);
  resetRouteFeedback();
  updateTagCount();
  await animateElement(tag, [{ opacity: 1 }, { opacity: 0, transform: "translateX(-4px)" }], "--chip");
  tag.remove();
});
routingForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy || !hasRouteChanges()) return;
  if (!sitesEditor.hidden && !addSites(siteEntry.value)) return;
  const mode = routingForm.elements.mode.value;
  let input;
  try {
    input = normalizeRouting({ mode, sites: draftSites });
  } catch (error) {
    buttonPhase(routeSave, "error", "Сохранить");
    setError(siteEntry, routingNotice, error.message);
    siteEntry.focus();
    return;
  }
  exclusive(async () => {
    buttonPhase(routeSave, "pending", "Сохраняем…");
    const { routing } = await send("vpn:routing", { routing: input });
    savedRouting = routing;
    renderHome();
    buttonPhase(routeSave, "success", "Сохранено");
    showMessage(routingNotice, "Маршруты сохранены.");
  }, (error) => {
    buttonPhase(routeSave, "error", "Повторить");
    showMessage(routingNotice, error.message, true);
  });
});

function closeMenus(except) {
  for (const details of profileList.querySelectorAll("details[open]")) {
    if (details !== except) details.open = false;
  }
}

profileList.addEventListener("toggle", (event) => {
  if (event.target.matches("details") && event.target.open) {
    closeMenus(event.target);
    const action = event.target.querySelector("button");
    reveal(action, 4, "--chip");
    if (!action.disabled) action.focus();
  }
}, true);
profileList.addEventListener("keydown", (event) => {
  const menu = event.target.closest("details[open]");
  if (event.key === "Escape" && menu) {
    event.preventDefault();
    event.stopPropagation();
    menu.open = false;
    menu.querySelector("summary").focus();
  }
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".profile-menu")) closeMenus();
});
profileList.addEventListener("click", (event) => {
  const row = event.target.closest("[data-profile-id]");
  if (!row || busy) return;
  const profile = profiles.find((item) => item.id === row.dataset.profileId);
  if (event.target.closest(".profile-delete")) {
    if (connection.active && connection.profileId === profile.id) return;
    deleteId = profile.id;
    byId("delete-description").textContent = profile.name;
    dialog.returnValue = "";
    dialog.showModal();
  } else if (event.target.closest(".profile-choice") && profile.id !== selectedId) {
    exclusive(async () => {
      await chrome.storage.local.set({ [SELECTION_KEY]: profile.id });
      selectedId = profile.id;
      renderHome();
      renderProfiles(selectedId);
    }, (error) => showMessage(byId("profile-notice"), error.message, true));
  }
});
dialog.addEventListener("close", () => {
  const id = deleteId;
  deleteId = "";
  if (dialog.returnValue !== "delete") return;
  exclusive(async () => {
    const remaining = profiles.filter((profile) => profile.id !== id);
    const next = remaining.some((profile) => profile.id === selectedId) ? selectedId :
      (remaining.find((profile) => profile.id === connection.profileId) || remaining[0])?.id || "";
    await chrome.storage.local.set({ [STORAGE_KEY]: remaining, [SELECTION_KEY]: next });
    profiles = remaining;
    selectedId = next;
    renderHome();
    renderProfiles(next);
    if (!next) pageTitle.focus();
    showMessage(byId("profile-notice"), "Профиль удалён.");
  }, (error) => showMessage(byId("profile-notice"), error.message, true));
});

function currentImportSource() {
  return importForm.elements["import-mode"].value === "file" ? fileSource : configText.value.trim();
}

function validateImport(reportEmpty = false) {
  const field = importForm.elements["import-mode"].value === "file" ? chooseFile : configText;
  chooseFile.removeAttribute("aria-invalid");
  configText.removeAttribute("aria-invalid");
  const source = currentImportSource();
  if (!source && !reportEmpty) {
    showMessage(importNotice, "");
    return;
  }
  try {
    if (!source) throw new Error(field === chooseFile ? "Выберите файл .conf." : "Вставьте содержимое конфига.");
    const meta = parseConfig(source);
    showMessage(importNotice, `${protocolLabel(meta)} · конфигурация распознана.`);
    return { source, meta };
  } catch (error) {
    setError(field, importNotice, error.message);
    if (reportEmpty) field.focus();
  }
}

function showImport(from) {
  if (busy) return;
  importFrom = from;
  showView("import");
}
byId("empty-import").addEventListener("click", () => showImport("home"));
byId("open-import").addEventListener("click", () => showImport("profiles"));
byId("back").addEventListener("click", () => {
  if (!busy) showView(importFrom, importFrom === "home" ? byId("empty-import") : byId("open-import"));
});
importForm.addEventListener("change", (event) => {
  if (event.target.name !== "import-mode") return;
  const isFile = event.target.value === "file";
  byId("file-panel").hidden = !isFile;
  byId("text-panel").hidden = isFile;
  reveal(byId(isFile ? "file-panel" : "text-panel"), isFile ? -5 : 5, "--tab");
  validateImport();
});
configText.addEventListener("blur", () => {
  if (!busy && currentView === "import") validateImport();
});

function readImport(file) {
  if (!file) return;
  exclusive(async () => {
    fileSource = "";
    byId("file-name").textContent = file.name;
    if (!/\.conf$/i.test(file.name)) throw new Error("Выберите файл с расширением .conf.");
    fileSource = (await file.text()).trim();
    if (!configName.value.trim()) configName.value = file.name.replace(/\.conf$/i, "").slice(0, 48);
    validateImport(true);
  }, (error) => setError(chooseFile, importNotice, error.message));
}
chooseFile.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  readImport(file);
});
chooseFile.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if (!busy) chooseFile.dataset.dragging = "";
});
chooseFile.addEventListener("dragleave", (event) => {
  if (!chooseFile.contains(event.relatedTarget)) delete chooseFile.dataset.dragging;
});
chooseFile.addEventListener("drop", (event) => {
  event.preventDefault();
  delete chooseFile.dataset.dragging;
  readImport(event.dataTransfer.files[0]);
});
importForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy) return;
  const parsed = validateImport(true);
  if (!parsed) return;
  exclusive(async () => {
    buttonPhase(importSave, "pending", "Сохраняем…");
    const id = crypto.randomUUID();
    const name = configName.value.trim() || `Конфиг ${profiles.length + 1}`;
    const profile = { id, name, config: parsed.source, meta: parsed.meta, createdAt: new Date().toISOString() };
    const updated = [...profiles, profile];
    await chrome.storage.local.set({ [STORAGE_KEY]: updated, [SELECTION_KEY]: id });
    profiles = updated;
    selectedId = id;
    fileSource = "";
    importForm.reset();
    byId("file-name").textContent = "Выбрать файл .conf";
    byId("file-panel").hidden = false;
    byId("text-panel").hidden = true;
    showMessage(importNotice, "");
    buttonPhase(importSave, "", "Сохранить профиль");
    renderHome();
    renderProfiles();
    showView("profiles");
    const feedback = byId("profile-notice");
    showMessage(feedback, "Профиль добавлен.");
    animateElement(feedback, [{ opacity: .55 }, { opacity: 1 }], "--confirm");
  }, (error) => {
    buttonPhase(importSave, "error", "Повторить");
    showMessage(importNotice, error.message, true);
  });
});

async function initialize() {
  try {
    const stored = await chrome.storage.local.get([STORAGE_KEY, SELECTION_KEY, ROUTING_KEY]);
    profiles = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
    savedRouting = stored[ROUTING_KEY] || DEFAULT_ROUTING;
    try {
      connection = await send("vpn:status");
    } catch (error) {
      connectionProblem = error.message;
    }
    const selected = profiles.find((profile) => profile.id === stored[SELECTION_KEY]) ||
      profiles.find((profile) => profile.id === connection.profileId) || profiles[0];
    selectedId = selected?.id || "";
  } catch (error) {
    connectionProblem = error.message;
  } finally {
    connectionPhase = "";
    busy = false;
    draftSites = [...savedRouting.sites];
    routingForm.elements.mode.value = savedRouting.mode;
    sitesEditor.hidden = savedRouting.mode !== "selected";
    for (const domain of draftSites) createTag(domain);
    updateTagCount();
    renderHome();
    renderProfiles();
  }
}
initialize();
