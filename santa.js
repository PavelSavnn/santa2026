const API_URL = "https://script.google.com/macros/s/AKfycbyWQu8i3Nkjl2kPgKUXL3kcpVTMySKTTnTDpcFA1FHBsB1mgJmvLoc8BluFSsqvLiWNsQ/exec";
const CLIENT_VERSION = window.__SANTA_VERSION__ || "2.5";
const DEVICE_STORAGE_KEY = "santa_device_id";
const BG_SNOW_KEY = "santa_bg_snow";
const CURSOR_SNOW_KEY = "santa_cursor_snow";
const SESSION_PIN_KEY = "santa_session_pin";
const BASE_PATH_KEY = "santa_base_path";

const VALID_ROUTES = new Set(["/", "/account", "/extra", "/admin"]);
const BASE_PATH = (typeof window.__SANTA_BASE__ === "string" && window.__SANTA_BASE__) || "/";

class ApiError extends Error {
  constructor(message, { stage = "server", httpStatus = 0, isNetwork = false, isTimeout = false, rawError = "", action = "" } = {}) {
    super(message);
    this.stage = stage;
    this.httpStatus = httpStatus;
    this.isNetwork = isNetwork;
    this.isTimeout = isTimeout;
    this.rawError = rawError;
    this.action = action;
  }
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (e) {}
}

function safeSessionGet(key) {
  try {
    return sessionStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function safeSessionSet(key, value) {
  try {
    sessionStorage.setItem(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

function safeSessionRemove(key) {
  try {
    sessionStorage.removeItem(key);
  } catch (e) {}
}

safeStorageSet(BASE_PATH_KEY, BASE_PATH);

function normalizeRoute(rawRoute) {
  let clean = String(rawRoute || "/").split("?")[0].split("#")[0].trim();
  if (!clean.startsWith("/")) clean = "/" + clean;
  if (clean.length > 1) clean = clean.replace(/\/+$/, "");
  return VALID_ROUTES.has(clean) ? clean : "/";
}

function routeToUrl(route) {
  const clean = normalizeRoute(route);
  if (clean === "/") return BASE_PATH;
  return BASE_PATH + clean.slice(1);
}

function readRouteFromLocation() {
  const pathname = window.location.pathname || "/";
  if (pathname.startsWith(BASE_PATH)) {
    return normalizeRoute("/" + pathname.slice(BASE_PATH.length));
  }
  return normalizeRoute(pathname);
}

let currentRoute = normalizeRoute(window.__SANTA_INITIAL_ROUTE__ || readRouteFromLocation());
try {
  history.replaceState({ route: currentRoute }, "", routeToUrl(currentRoute));
} catch (e) {}

let state = { participantCount: 0, isDrawn: false, me: null, target: null };
let adminUsers = [];
let sessionAdminPass = "";
let sessionPin = safeSessionGet(SESSION_PIN_KEY) || "";
let currentKey = safeStorageGet("santa_win11_current") || null;

let handshakeDone = false;
let isHandshaking = false;
let isPulling = false;
let connectionModalShown = false;

const PARTICIPANT_MAX_ATTEMPTS = 3;
const PARTICIPANT_LOCK_MS = 5 * 60 * 1000;
const PARTICIPANT_ATTEMPTS_KEY = "santa_participant_attempts";
const PARTICIPANT_LOCK_UNTIL_KEY = "santa_participant_lock_until";
let participantLockTimer = null;

const revealedIps = new Set();
const revealedDevices = new Set();

const $ = (id) => document.getElementById(id);

function readSnowPref(key, fallback = true) {
  const val = safeStorageGet(key);
  if (val === "0" || val === "false") return false;
  if (val === "1" || val === "true") return true;
  return fallback;
}

function writeSnowPref(key, enabled) {
  safeStorageSet(key, enabled ? "1" : "0");
}

let bgSnowEnabled = readSnowPref(BG_SNOW_KEY, true);
let cursorSnowEnabled = readSnowPref(CURSOR_SNOW_KEY, true);

const CH_AMP = String.fromCharCode(38);
const CH_LT = String.fromCharCode(60);
const CH_GT = String.fromCharCode(62);
const CH_QUOT = String.fromCharCode(34);

function escapeHtml(str) {
  return String(str)
    .split(CH_AMP).join(CH_AMP + "amp;")
    .split(CH_LT).join(CH_AMP + "lt;")
    .split(CH_GT).join(CH_AMP + "gt;")
    .split(CH_QUOT).join(CH_AMP + "quot;");
}

function generateId() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
  } catch (e) {}
  return "dev_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
}

function readCookie(name) {
  try {
    const match = document.cookie.match(
      new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()\[\]\\/+^])/g, "\\$1") + "=([^;]*)")
    );
    return match ? decodeURIComponent(match[1]) : null;
  } catch (e) {
    return null;
  }
}

function writeCookie(name, value) {
  try {
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; max-age=31536000; path=/; SameSite=Lax`;
  } catch (e) {}
}

function tryGetDeviceId() {
  let id = safeStorageGet(DEVICE_STORAGE_KEY);
  if (!id) id = readCookie(DEVICE_STORAGE_KEY);
  if (!id) {
    const generated = generateId();
    safeStorageSet(DEVICE_STORAGE_KEY, generated);
    writeCookie(DEVICE_STORAGE_KEY, generated);
    let verified = safeStorageGet(DEVICE_STORAGE_KEY);
    if (!verified) verified = readCookie(DEVICE_STORAGE_KEY);
    id = verified || null;
  } else {
    safeStorageSet(DEVICE_STORAGE_KEY, id);
    writeCookie(DEVICE_STORAGE_KEY, id);
  }
  return id;
}

const myDeviceId = tryGetDeviceId();

function setStatusUI(mode, text) {
  const bar = $("statusBar");
  const statusEl = $("status");
  if (statusEl) statusEl.textContent = text;
  if (!bar) return;
  bar.classList.remove("is-ok", "is-error");
  if (mode === "ok") {
    bar.classList.add("is-ok");
    bar.title = "";
  } else if (mode === "error") {
    bar.classList.add("is-error");
    bar.title = "Нажмите, чтобы повторить подключение к серверу";
  } else {
    bar.title = "";
  }
}

function setSectionOpen(el, open) {
  if (!el) return;
  el.classList.toggle("is-collapsed", !open);
}

function isSectionOpen(el) {
  return Boolean(el && !el.classList.contains("is-collapsed"));
}

function updateDocumentTitle(route) {
  const titles = {
    "/": "Вход • Тайный Санта 2026",
    "/account": "Личный кабинет • Тайный Санта 2026",
    "/extra": "Дополнительно • Тайный Санта 2026",
    "/admin": "Панель организатора • Тайный Санта 2026"
  };
  document.title = titles[route] || "Тайный Санта 2026";
}

function navigate(route, { replace = false } = {}) {
  let next = normalizeRoute(route);
  const hasMe = Boolean(state.me && state.me.name);
  if (handshakeDone && next === "/account" && !hasMe) {
    next = "/";
  }
  if (handshakeDone && next === "/" && hasMe) {
    next = "/account";
  }

  const changed = next !== currentRoute;
  currentRoute = next;

  try {
    const targetUrl = routeToUrl(next);
    if (replace) {
      history.replaceState({ route: next }, "", targetUrl);
    } else if (changed) {
      history.pushState({ route: next }, "", targetUrl);
    }
  } catch (e) {}

  if (next === "/admin" && !sessionAdminPass) {
    syncAdminLockUI();
  }

  render();
}

window.addEventListener("popstate", () => {
  currentRoute = readRouteFromLocation();
  render();
});

function setNameValidationUI(hasError, hintText) {
  const shell = $("nameShell");
  const hint = $("nameHint");
  if (hintText) hint.textContent = hintText;
  shell.classList.toggle("has-error", hasError);
  hint.classList.toggle("visible", hasError);
}

function validateCyrillicNameInput(rawValue) {
  if (/[^а-яА-ЯёЁ\s]/.test(rawValue)) {
    return {
      ok: false,
      msg: "Допустимы только русские буквы (кириллица) — без латиницы, цифр и символов (-, +, _ и т.д.)."
    };
  }
  const trimmed = rawValue.trim().replace(/\s+/g, " ");
  if (!trimmed) return { ok: true, msg: "" };
  if (trimmed.split(" ").length > 2) {
    return { ok: false, msg: "Введи только 2 слова: Имя и Фамилию." };
  }
  return { ok: true, msg: "" };
}

function getParticipantAttempts() {
  return Math.max(0, parseInt(safeStorageGet(PARTICIPANT_ATTEMPTS_KEY) || "0", 10) || 0);
}

function setParticipantAttempts(n) {
  if (n > 0) safeStorageSet(PARTICIPANT_ATTEMPTS_KEY, String(n));
  else safeStorageRemove(PARTICIPANT_ATTEMPTS_KEY);
}

function getParticipantLockUntil() {
  return Math.max(0, parseInt(safeStorageGet(PARTICIPANT_LOCK_UNTIL_KEY) || "0", 10) || 0);
}

function setParticipantLockUntil(ts) {
  if (ts > 0) safeStorageSet(PARTICIPANT_LOCK_UNTIL_KEY, String(ts));
  else safeStorageRemove(PARTICIPANT_LOCK_UNTIL_KEY);
}

function setPinValidationUI(hasError, hintText) {
  const shell = $("pinShell");
  const hint = $("pinHint");
  if (!shell || !hint) return;
  if (hintText !== undefined) hint.textContent = hintText;
  shell.classList.toggle("has-error", hasError);
  hint.classList.toggle("visible", hasError);
}

function syncParticipantLockUI() {
  const lockUntil = getParticipantLockUntil();
  const remaining = lockUntil - Date.now();
  const pinEl = $("pin");
  const btnEl = $("loginBtn");

  if (remaining > 0) {
    const mins = Math.ceil(remaining / 60000);
    setPinValidationUI(
      true,
      `Слишком много попыток. Попробуйте через ${mins} ${pluralRu(mins, "минуту", "минуты", "минут")}.`
    );
    if (pinEl) pinEl.disabled = true;
    if (btnEl) btnEl.disabled = true;
    if (!participantLockTimer) {
      participantLockTimer = setInterval(syncParticipantLockUI, 1000);
    }
    return true;
  }

  if (lockUntil > 0) {
    setParticipantLockUntil(0);
    setParticipantAttempts(0);
  }
  if (participantLockTimer) {
    clearInterval(participantLockTimer);
    participantLockTimer = null;
  }
  setPinValidationUI(false, "");
  if (pinEl) pinEl.disabled = false;
  if (btnEl) btnEl.disabled = false;
  return false;
}

function clearParticipantLock() {
  setParticipantAttempts(0);
  setParticipantLockUntil(0);
  syncParticipantLockUI();
}

function resetModalInputUI() {
  const inputWrap = $("uiModalInputWrap");
  const inputShell = $("uiModalInputShell");
  const input = $("uiModalInput");
  const errEl = $("uiModalError");
  if (inputWrap) inputWrap.classList.add("hidden");
  if (inputShell) inputShell.classList.remove("has-error");
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.remove("visible");
  }
  if (input) {
    input.value = "";
    input.oninput = null;
    input.onkeydown = null;
  }
}

function isModalOpen() {
  const modal = $("uiModal");
  return Boolean(modal && !modal.classList.contains("hidden"));
}

function showNotice(text, title = "Внимание") {
  return new Promise((resolve) => {
    resetModalInputUI();
    const modal = $("uiModal");
    $("uiModalTitle").textContent = title;
    $("uiModalText").textContent = text;
    $("uiModalActions").innerHTML = `<button id="modalOkBtn" class="btn btn-accent">Понятно</button>`;
    modal.classList.remove("hidden");
    $("modalOkBtn").focus();
    $("modalOkBtn").onclick = () => {
      modal.classList.add("hidden");
      resolve(true);
    };
  });
}

function showConfirm(text, title = "Подтверждение", okLabel = "Подтвердить", cancelLabel = "Отмена", okClass = "btn-warn") {
  return new Promise((resolve) => {
    resetModalInputUI();
    const modal = $("uiModal");
    $("uiModalTitle").textContent = title;
    $("uiModalText").textContent = text;
    $("uiModalActions").innerHTML = `
      <button id="modalCancelBtn" class="btn btn-glass">${escapeHtml(cancelLabel)}</button>
      <button id="modalConfirmBtn" class="btn ${okClass}">${escapeHtml(okLabel)}</button>
    `;
    modal.classList.remove("hidden");
    $("modalCancelBtn").onclick = () => {
      modal.classList.add("hidden");
      resolve(false);
    };
    $("modalConfirmBtn").onclick = () => {
      modal.classList.add("hidden");
      resolve(true);
    };
  });
}

function showHandshakeModal(title, text, actionLabel = "Повторить", onAction = null) {
  if (isModalOpen()) return Promise.resolve(false);
  return new Promise((resolve) => {
    resetModalInputUI();
    const modal = $("uiModal");
    $("uiModalTitle").textContent = title;
    $("uiModalText").textContent = text;
    $("uiModalActions").innerHTML = `
      <button id="modalCancelBtn" class="btn btn-glass">Закрыть</button>
      <button id="modalRetryBtn" class="btn btn-accent">${escapeHtml(actionLabel)}</button>
    `;
    modal.classList.remove("hidden");
    $("modalCancelBtn").onclick = () => {
      modal.classList.add("hidden");
      resolve(false);
    };
    $("modalRetryBtn").onclick = () => {
      modal.classList.add("hidden");
      if (typeof onAction === "function") onAction();
      resolve(true);
    };
  });
}

function showPasswordPrompt(
  text,
  title = "Подтверждение",
  okLabel = "Подтвердить",
  cancelLabel = "Отмена",
  okClass = "btn-accent",
  validateFn = null
) {
  return new Promise((resolve) => {
    resetModalInputUI();
    const modal = $("uiModal");
    const inputWrap = $("uiModalInputWrap");
    const inputShell = $("uiModalInputShell");
    const input = $("uiModalInput");
    const errEl = $("uiModalError");

    $("uiModalTitle").textContent = title;
    $("uiModalText").textContent = text;
    inputWrap.classList.remove("hidden");

    $("uiModalActions").innerHTML = `
      <button id="modalCancelBtn" class="btn btn-glass">${escapeHtml(cancelLabel)}</button>
      <button id="modalConfirmBtn" class="btn ${okClass}">${escapeHtml(okLabel)}</button>
    `;

    const closeWith = (result) => {
      resetModalInputUI();
      modal.classList.add("hidden");
      resolve(result);
    };

    const submit = () => {
      const val = input.value;
      if (typeof validateFn === "function") {
        const errMsg = validateFn(val);
        if (errMsg) {
          errEl.textContent = errMsg;
          errEl.classList.add("visible");
          inputShell.classList.add("has-error");
          input.focus();
          return;
        }
      }
      closeWith(val);
    };

    $("modalCancelBtn").onclick = () => closeWith(null);
    $("modalConfirmBtn").onclick = submit;

    input.oninput = () => {
      if (inputShell.classList.contains("has-error")) {
        inputShell.classList.remove("has-error");
        errEl.classList.remove("visible");
      }
    };

    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeWith(null);
      }
    };

    modal.classList.remove("hidden");
    setTimeout(() => input.focus(), 60);
  });
}

async function apiCall(payload, timeoutMs = 15000) {
  const action = String((payload && payload.action) || "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = Boolean(err && err.name === "AbortError");
    const rawDetail = err && err.name
      ? `${err.name}: ${err.message || "нет описания"}`
      : String(err || "Unknown fetch error");
    const message = isTimeout
      ? `Превышено время ожидания ответа от сервера (${Math.round(timeoutMs / 1000)} с).`
      : (err && err.message ? err.message : "Ошибка сетевого запроса (fetch).");
    throw new ApiError(message, {
      stage: "network",
      isNetwork: true,
      isTimeout,
      rawError: rawDetail,
      action
    });
  }
  clearTimeout(timer);

  const rawText = await res.text().catch(() => "");
  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!data || typeof data !== "object") {
    const snippet = rawText ? rawText.replace(/\s+/g, " ").trim().slice(0, 160) : "(пустой ответ)";
    throw new ApiError(`Сервер вернул не-JSON ответ (HTTP ${res.status}${res.statusText ? " " + res.statusText : ""}).`, {
      stage: "server",
      httpStatus: res.status,
      rawError: snippet,
      action
    });
  }

  if (!res.ok || data.error) {
    throw new ApiError(data.error || `HTTP ${res.status}${res.statusText ? " " + res.statusText : ""}`, {
      stage: data.stage || "server",
      httpStatus: res.status,
      rawError: data.error || `HTTP ${res.status}`,
      action
    });
  }
  return data;
}

function formatHandshakeErrorMessage(err) {
  const stageLabels = {
    network: "Сеть / Запрос (fetch)",
    config: "Конфигурация сервера",
    database: "База данных Firebase",
    request: "Запрос клиента",
    server: "Сервер (Worker)"
  };
  const stageName = (err && stageLabels[err.stage]) || (err && err.stage) || "Система";
  const lines = [`Этап: ${stageName}`];
  if (err && err.action) lines.push(`Действие: ${err.action}`);
  if (err && err.httpStatus) lines.push(`HTTP код: ${err.httpStatus}`);
  lines.push(`Ошибка: ${(err && err.message) || "Неизвестная ошибка"}`);
  if (err && err.rawError && err.rawError !== err.message) {
    lines.push(`Детали: ${err.rawError}`);
  }
  return lines.join("\n");
}

function handleSessionInvalidation(data) {
  if (!data || !currentKey) return;
  if (data.sessionStatus !== "missing" && data.sessionStatus !== "pin_invalid") return;

  const wasLoggedIn = Boolean((state && state.me) || sessionPin);
  const wasMissing = data.sessionStatus === "missing";
  currentKey = null;
  sessionPin = "";
  state.me = null;
  state.target = null;
  safeStorageRemove("santa_win11_current");
  safeSessionRemove(SESSION_PIN_KEY);

  if (currentRoute === "/account") {
    currentRoute = "/";
    try { history.replaceState({ route: "/" }, "", routeToUrl("/")); } catch (e) {}
  }

  render();

  if (wasLoggedIn && wasMissing && !isModalOpen()) {
    showNotice(
      "Ваш профиль больше не найден в базе (возможно, организатор удалил участника или сбросил игру). Пожалуйста, войдите или зарегистрируйтесь заново.",
      "Сессия завершена"
    );
  }
}

async function performHandshake(interactive = true) {
  if (isHandshaking) return;
  isHandshaking = true;
  if (interactive) {
    setStatusUI("connecting", "Рукопожатие с сервером...");
  }

  try {
    const data = await apiCall({
      action: "handshake",
      clientVersion: CLIENT_VERSION,
      deviceId: myDeviceId || "",
      currentKey,
      pin: sessionPin || undefined
    });

    handshakeDone = true;
    connectionModalShown = false;
    state = data;

    if (data.versionOk === false) {
      setStatusUI("error", "Требуется обновление страницы");
      render();
      if (interactive) {
        await showHandshakeModal(
          "Обновление сайта",
          `Версия клиента устарела: v${CLIENT_VERSION}, требуется v${data.minClientVersion || data.serverVersion}.`,
          "Обновить",
          () => location.reload()
        );
      }
      return;
    }

    handleSessionInvalidation(data);

    const hasMe = Boolean(state.me && state.me.name);
    if (currentRoute === "/account" && !hasMe) {
      navigate("/", { replace: true });
      return;
    }
    if (currentRoute === "/" && hasMe) {
      navigate("/account", { replace: true });
      return;
    }

    render();
  } catch (err) {
    setStatusUI("error", "Нет связи с сервером");
    if (interactive || !connectionModalShown) {
      connectionModalShown = true;
      await showHandshakeModal(
        "Ошибка рукопожатия",
        formatHandshakeErrorMessage(err),
        "Повторить",
        () => performHandshake(true)
      );
    }
  } finally {
    isHandshaking = false;
  }
}

async function pullState() {
  if (isHandshaking || isPulling) return;
  if (!handshakeDone) {
    await performHandshake(false);
    return;
  }

  isPulling = true;
  try {
    const data = await apiCall({
      action: "state",
      currentKey,
      pin: sessionPin || undefined
    });
    connectionModalShown = false;
    state = data;
    handleSessionInvalidation(data);
    render();
  } catch (err) {
    setStatusUI("error", "Нет связи с сервером");
    if (!connectionModalShown) {
      connectionModalShown = true;
      await showHandshakeModal(
        "Проблема связи с сервером",
        formatHandshakeErrorMessage(err),
        "Повторить",
        () => performHandshake(true)
      );
    }
  } finally {
    isPulling = false;
  }
}

function isAdminOpen() {
  return currentRoute === "/admin" && Boolean(sessionAdminPass);
}

function lockAdmin() {
  sessionAdminPass = "";
  adminUsers = [];
  setSectionOpen($("adminUsersCollapse"), false);
  $("adminPass").value = "";
  navigate(state.me && state.me.name ? "/account" : "/");
}

async function handleAuth() {
  if (syncParticipantLockUI()) return;
  const rawInput = $("name").value;
  const check = validateCyrillicNameInput(rawInput);
  if (!check.ok) {
    setNameValidationUI(true, check.msg);
    $("name").focus();
    return;
  }

  const rawName = rawInput.trim().replace(/\s+/g, " ");
  const words = rawName ? rawName.split(" ") : [];
  const pin = $("pin").value.replace(/\D/g, "").slice(0, 4);
  const wish = $("wish").value.trim();

  if (words.length !== 2 || !/^[а-яА-ЯёЁ]+\s[а-яА-ЯёЁ]+$/.test(rawName)) {
    setNameValidationUI(true, "Введи ровно 2 слова на кириллице: Имя и Фамилию (без цифр и символов).");
    $("name").focus();
    return;
  }
  setNameValidationUI(false);

  if (pin.length !== 4) {
    return showNotice("PIN-код должен состоять ровно из 4 цифр.", "Некорректный PIN");
  }

  try {
    const data = await apiCall({
      action: "auth",
      name: rawName,
      pin,
      wish,
      deviceId: myDeviceId || ""
    });
    handshakeDone = true;
    connectionModalShown = false;
    currentKey = data.currentKey;
    sessionPin = pin;
    safeStorageSet("santa_win11_current", currentKey);
    safeSessionSet(SESSION_PIN_KEY, pin);
    clearParticipantLock();
    state = data;
    navigate("/account");
  } catch (err) {
    const isNet = err instanceof ApiError && err.isNetwork;
    if (!isNet) {
      const attempts = getParticipantAttempts() + 1;
      setParticipantAttempts(attempts);
      if (attempts >= PARTICIPANT_MAX_ATTEMPTS) {
        setParticipantLockUntil(Date.now() + PARTICIPANT_LOCK_MS);
        syncParticipantLockUI();
        return;
      }
    }
    await showNotice(isNet ? formatHandshakeErrorMessage(err) : err.message, "Доступ отклонён");
  }
}

async function refreshAdminList() {
  if (!isAdminOpen() || !sessionAdminPass) return;
  const data = await apiCall({ action: "admin_list", adminPass: sessionAdminPass });
  adminUsers = Array.isArray(data.users) ? data.users : [];
  state.isDrawn = Boolean(data.isDrawn);
  state.participantCount = adminUsers.length;
  handshakeDone = true;
  connectionModalShown = false;
  render();
}

function render() {
  const count = state.participantCount || 0;
  if (handshakeDone) {
    setStatusUI("ok", `Участников: ${count}`);
  }
  $("adminSummary").textContent = `Участников: ${count} • Статус: ${state.isDrawn ? "жеребьёвка проведена" : "сбор заявок"}`;

  const me = state.me && state.me.name ? state.me : null;
  if (handshakeDone) {
    if (currentRoute === "/account" && !me) {
      currentRoute = "/";
      try { history.replaceState({ route: "/" }, "", routeToUrl("/")); } catch (e) {}
    } else if (currentRoute === "/" && me) {
      currentRoute = "/account";
      try { history.replaceState({ route: "/account" }, "", routeToUrl("/account")); } catch (e) {}
    }
  }

  updateDocumentTitle(currentRoute);

  const navMainBtn = $("navMainBtn");
  const navExtraBtn = $("navExtraBtn");
  const navMainLabel = $("navMainLabel");
  if (navMainLabel) {
    navMainLabel.textContent = me ? "Кабинет" : "Вход";
  }
  if (navMainBtn) {
    navMainBtn.classList.toggle("is-active", currentRoute === "/" || currentRoute === "/account");
  }
  if (navExtraBtn) {
    navExtraBtn.classList.toggle("is-active", currentRoute === "/extra" || currentRoute === "/admin");
  }

  const adminUnlocked = Boolean(sessionAdminPass);
  if (currentRoute === "/admin" && adminUnlocked) {
    const usersWithoutId = adminUsers.filter((u) => !u.deviceId).map((u) => u.name);
    const noticeParts = [];
    if (!myDeviceId) {
      noticeParts.push("На этом устройстве не удалось получить ID (хранилище/cookie заблокированы браузером).");
    }
    if (usersWithoutId.length > 0) {
      noticeParts.push(`Не удалось получить ID у участников: ${usersWithoutId.join(", ")}.`);
    }
    if (noticeParts.length > 0) {
      $("adminIdNoticeText").textContent = noticeParts.join(" ");
      setSectionOpen($("adminIdNoticeCollapse"), true);
    } else {
      setSectionOpen($("adminIdNoticeCollapse"), false);
    }

    if (adminUsers.length === 0) {
      $("adminUsersList").innerHTML = `<div class="admin-empty-msg">Пока никто не зарегистрировался</div>`;
    } else {
      $("adminUsersList").innerHTML = adminUsers.map((u, idx) => {
        const k = u.key;
        const ipText = u.ip ? escapeHtml(u.ip) : "IP не определён";
        const hasDevId = Boolean(u.deviceId);
        const devText = hasDevId ? escapeHtml(u.deviceId.slice(0, 12)) : "не удалось получить ID";
        const isIpOpen = revealedIps.has(k);
        const isDevOpen = revealedDevices.has(k);
        const targetInfo = u.targetName ? ` → дарит: ${escapeHtml(u.targetName)}` : "";
        return `
          <div class="admin-user-row">
            <div class="admin-user-info">
              <div class="admin-user-main">
                <span class="admin-user-num">${idx + 1}.</span>
                <span>${escapeHtml(u.name)}${targetInfo}</span>
              </div>
              <div class="spoiler-row">
                <span class="ip-spoiler${isIpOpen ? " revealed" : ""}" data-ip-key="${escapeHtml(k)}" title="Нажми, чтобы показать или скрыть IP">IP: ${ipText}</span>
                <span class="ip-spoiler${hasDevId ? "" : " warn-badge"}${isDevOpen ? " revealed" : ""}" data-dev-key="${escapeHtml(k)}" title="Нажми, чтобы показать или скрыть ID устройства">ID: ${devText}</span>
              </div>
            </div>
            <button type="button" class="kick-btn" data-kick-key="${escapeHtml(k)}" title="Кикнуть участника">
              <svg class="ico" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
            </button>
          </div>
        `;
      }).join("");
    }
  }

  setSectionOpen($("auth"), currentRoute === "/" && !me);
  setSectionOpen($("cabinet"), currentRoute === "/account" && (Boolean(me) || !handshakeDone));
  setSectionOpen($("extraView"), currentRoute === "/extra");
  setSectionOpen($("adminView"), currentRoute === "/admin");
  setSectionOpen($("adminPrompt"), !adminUnlocked);
  setSectionOpen($("adminPanel"), adminUnlocked);

  if (me) {
    $("meInfo").innerHTML = `<div style="font-weight:700;font-size:15px">${escapeHtml(me.name)}</div><div style="color:var(--muted);font-size:12px">Профиль активен</div>`;

    if (state.isDrawn && state.target && state.target.name) {
      setSectionOpen($("waitCollapse"), false);
      setSectionOpen($("resultCollapse"), true);
      $("result").innerHTML = `
        <div class="target-caption">
          <svg viewBox="0 0 24 24" style="width:14px;height:14px;"><path d="M20 7h-2.18A3 3 0 0 0 15 3c-1.3 0-2.4.84-2.82 2H11.82A3 3 0 0 0 9 3a3 3 0 0 0-2.82 4H4a2 2 0 0 0-2 2v3a1 1 0 0 0 1 1h1v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6h1a1 1 0 0 0 1-1V9a2 2 0 0 0-2-2z"/></svg>
          Ты даришь подарок
        </div>
        <div class="target-person">${escapeHtml(state.target.name)}</div>
        <div class="target-wish-label">Пожелание к подарку:</div>
        <div class="target-wish">${escapeHtml(state.target.wish)}</div>
      `;
    } else {
      setSectionOpen($("waitCollapse"), true);
      setSectionOpen($("resultCollapse"), false);
    }
  }
}

$("navMainBtn").addEventListener("click", () => {
  const hasMe = Boolean(state.me && state.me.name);
  navigate(hasMe ? "/account" : "/");
});

$("navExtraBtn").addEventListener("click", () => {
  if (currentRoute === "/extra" || currentRoute === "/admin") {
    const hasMe = Boolean(state.me && state.me.name);
    navigate(hasMe ? "/account" : "/");
    return;
  }
  navigate("/extra");
});

$("goToAdminBtn").addEventListener("click", () => {
  navigate("/admin");
});

$("adminBackToExtraBtn").addEventListener("click", () => {
  navigate("/extra");
});

$("statusBar").addEventListener("click", () => {
  if ($("statusBar").classList.contains("is-error")) {
    performHandshake(true);
  }
});

$("adminUsersList").addEventListener("click", async (e) => {
  const kickBtn = e.target.closest(".kick-btn");
  if (kickBtn) {
    if (!isAdminOpen()) return;
    const k = kickBtn.getAttribute("data-kick-key");
    const found = adminUsers.find((u) => u.key === k);
    if (!k || !found) return;
    const ok = await showConfirm(
      `Удалить участника «${found.name}» из списка?${state.isDrawn ? "\nВнимание: жеребьёвка уже проведена, после удаления лучше запустить её заново." : ""}`,
      "Кикнуть участника?",
      "Кикнуть",
      "Отмена",
      "btn-danger"
    );
    if (!ok) return;
    try {
      await apiCall({ action: "admin_kick", adminPass: sessionAdminPass, targetKey: k });
      revealedIps.delete(k);
      revealedDevices.delete(k);
      if (currentKey === k) {
        currentKey = null;
        sessionPin = "";
        safeStorageRemove("santa_win11_current");
        safeSessionRemove(SESSION_PIN_KEY);
      }
      await refreshAdminList();
      await pullState();
    } catch (err) {
      const isNet = err instanceof ApiError && err.isNetwork;
      await showNotice(isNet ? formatHandshakeErrorMessage(err) : err.message, "Ошибка");
    }
    return;
  }

  const devSpoiler = e.target.closest("[data-dev-key]");
  if (devSpoiler) {
    const k = devSpoiler.getAttribute("data-dev-key");
    if (!k) return;
    if (revealedDevices.has(k)) { revealedDevices.delete(k); devSpoiler.classList.remove("revealed"); }
    else { revealedDevices.add(k); devSpoiler.classList.add("revealed"); }
    return;
  }

  const spoiler = e.target.closest("[data-ip-key]");
  if (!spoiler) return;
  const k = spoiler.getAttribute("data-ip-key");
  if (!k) return;
  if (revealedIps.has(k)) { revealedIps.delete(k); spoiler.classList.remove("revealed"); }
  else { revealedIps.add(k); spoiler.classList.add("revealed"); }
});

$("loginBtn").addEventListener("click", handleAuth);

$("logoutBtn").addEventListener("click", () => {
  currentKey = null;
  sessionPin = "";
  state.me = null;
  state.target = null;
  safeStorageRemove("santa_win11_current");
  safeSessionRemove(SESSION_PIN_KEY);
  $("name").value = "";
  $("pin").value = "";
  $("wish").value = "";
  setNameValidationUI(false);
  navigate("/");
});

const ADMIN_MAX_ATTEMPTS = 3;
const ADMIN_LOCK_MS = 5 * 60 * 1000;
const ADMIN_ATTEMPTS_KEY = "santa_admin_attempts";
const ADMIN_LOCK_UNTIL_KEY = "santa_admin_lock_until";
let adminLockTimer = null;

function getAdminAttempts() {
  return Math.max(0, parseInt(safeStorageGet(ADMIN_ATTEMPTS_KEY) || "0", 10) || 0);
}

function setAdminAttempts(n) {
  if (n > 0) safeStorageSet(ADMIN_ATTEMPTS_KEY, String(n));
  else safeStorageRemove(ADMIN_ATTEMPTS_KEY);
}

function getAdminLockUntil() {
  return Math.max(0, parseInt(safeStorageGet(ADMIN_LOCK_UNTIL_KEY) || "0", 10) || 0);
}

function setAdminLockUntil(ts) {
  if (ts > 0) safeStorageSet(ADMIN_LOCK_UNTIL_KEY, String(ts));
  else safeStorageRemove(ADMIN_LOCK_UNTIL_KEY);
}

function setAdminPassErrorUI(hasError, hintText) {
  const shell = $("adminPassShell");
  const hint = $("adminPassHint");
  if (!shell || !hint) return;
  if (hintText !== undefined) hint.textContent = hintText;
  shell.classList.toggle("has-error", hasError);
  hint.classList.toggle("visible", hasError);
}

function syncAdminLockUI() {
  const lockUntil = getAdminLockUntil();
  const remaining = lockUntil - Date.now();
  const passEl = $("adminPass");
  const btnEl = $("unlockAdminBtn");

  if (remaining > 0) {
    const mins = Math.ceil(remaining / 60000);
    setAdminPassErrorUI(
      true,
      `Слишком много попыток. Попробуйте через ${mins} ${pluralRu(mins, "минуту", "минуты", "минут")}.`
    );
    if (passEl) passEl.disabled = true;
    if (btnEl) btnEl.disabled = true;
    if (!adminLockTimer) {
      adminLockTimer = setInterval(syncAdminLockUI, 1000);
    }
    return true;
  }

  if (lockUntil > 0) {
    setAdminLockUntil(0);
    setAdminAttempts(0);
  }
  if (adminLockTimer) {
    clearInterval(adminLockTimer);
    adminLockTimer = null;
  }
  setAdminPassErrorUI(false, "");
  if (passEl) passEl.disabled = false;
  if (btnEl) btnEl.disabled = false;
  return false;
}

const bgSnowToggleEl = $("bgSnowToggle");
const cursorSnowToggleEl = $("cursorSnowToggle");

if (bgSnowToggleEl) {
  bgSnowToggleEl.checked = bgSnowEnabled;
  bgSnowToggleEl.addEventListener("change", () => {
    bgSnowEnabled = bgSnowToggleEl.checked;
    writeSnowPref(BG_SNOW_KEY, bgSnowEnabled);
  });
}

if (cursorSnowToggleEl) {
  cursorSnowToggleEl.checked = cursorSnowEnabled;
  cursorSnowToggleEl.addEventListener("change", () => {
    cursorSnowEnabled = cursorSnowToggleEl.checked;
    if (!cursorSnowEnabled) pointer.spawnAccumulator = 0;
    writeSnowPref(CURSOR_SNOW_KEY, cursorSnowEnabled);
  });
}

async function unlockAdmin() {
  if (syncAdminLockUI()) return;
  const pass = $("adminPass").value;
  try {
    const data = await apiCall({ action: "admin_list", adminPass: pass });
    setAdminAttempts(0);
    setAdminLockUntil(0);
    setAdminPassErrorUI(false, "");
    sessionAdminPass = pass;
    adminUsers = Array.isArray(data.users) ? data.users : [];
    state.isDrawn = Boolean(data.isDrawn);
    state.participantCount = adminUsers.length;
    handshakeDone = true;
    connectionModalShown = false;
    $("adminPass").value = "";
    navigate("/admin", { replace: true });
  } catch (err) {
    $("adminPass").value = "";
    const isNet = err instanceof ApiError && err.isNetwork;
    if (!isNet) {
      const attempts = getAdminAttempts() + 1;
      setAdminAttempts(attempts);
      if (attempts >= ADMIN_MAX_ATTEMPTS) {
        setAdminLockUntil(Date.now() + ADMIN_LOCK_MS);
        syncAdminLockUI();
        return;
      }
    }
    await showNotice(
      isNet ? formatHandshakeErrorMessage(err) : (err.message || "Введён неверный пароль организатора."),
      "Доступ запрещён"
    );
  }
}

$("unlockAdminBtn").addEventListener("click", unlockAdmin);
$("adminPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") unlockAdmin();
});

$("lockAdminBtn").addEventListener("click", lockAdmin);

$("toggleUsersBtn").addEventListener("click", () => {
  if (!isAdminOpen()) return;
  const listEl = $("adminUsersCollapse");
  setSectionOpen(listEl, !isSectionOpen(listEl));
});

$("drawBtn").addEventListener("click", async () => {
  if (!isAdminOpen()) return;

  const confirmedPass = await showPasswordPrompt(
    "Для защиты от случайного запуска введите пароль организатора ещё раз.",
    "Подтверждение жеребьёвки",
    "Провести",
    "Отмена",
    "btn-success",
    (val) => {
      if (!val) return "Введите пароль организатора.";
      if (val !== sessionAdminPass) return "Неверный пароль организатора.";
      return "";
    }
  );
  if (!confirmedPass) return;

  try {
    await apiCall({ action: "admin_draw", adminPass: confirmedPass });
    await refreshAdminList();
    await pullState();
  } catch (err) {
    const isNet = err instanceof ApiError && err.isNetwork;
    await showNotice(isNet ? formatHandshakeErrorMessage(err) : err.message, "Ошибка жеребьёвки");
  }
});

$("resetBtn").addEventListener("click", async () => {
  if (!isAdminOpen()) return;
  const ok = await showConfirm(
    "Все зарегистрированные участники и результаты жеребьёвки будут удалены из базы.",
    "Сбросить базу?",
    "Сбросить",
    "Отмена",
    "btn-danger"
  );
  if (!ok) return;
  try {
    await apiCall({ action: "admin_reset", adminPass: sessionAdminPass });
    currentKey = null;
    sessionPin = "";
    revealedIps.clear();
    revealedDevices.clear();
    safeStorageRemove("santa_win11_current");
    safeSessionRemove(SESSION_PIN_KEY);
    clearParticipantLock();
    await refreshAdminList();
    await pullState();
  } catch (err) {
    const isNet = err instanceof ApiError && err.isNetwork;
    await showNotice(isNet ? formatHandshakeErrorMessage(err) : err.message, "Ошибка сброса");
  }
});

$("name").addEventListener("input", () => {
  const val = $("name").value;
  const res = validateCyrillicNameInput(val);
  setNameValidationUI(!res.ok, res.msg);
});

$("pin").addEventListener("input", () => {
  $("pin").value = $("pin").value.replace(/\D/g, "").slice(0, 4);
});

// --- Эффекты: снег, салют и шлейф курсора ---
const canvas = $("fxCanvas");
const ctx = canvas.getContext("2d");
let w = 0, h = 0;
let bgFlakes = [], cursorFlakes = [], fireworkParticles = [];

const pointer = {
  x: -999, y: -999, smoothX: -999, smoothY: -999,
  prevSmoothX: -999, prevSmoothY: -999, active: false, spawnAccumulator: 0
};

function createCrystalSprite(baseSize, withGlow) {
  const pad = withGlow ? Math.ceil(baseSize * 1.4) : 4;
  const dim = Math.ceil((baseSize + pad) * 2);
  const off = document.createElement("canvas");
  off.width = dim; off.height = dim;
  const octx = off.getContext("2d");
  const c = dim / 2;
  octx.translate(c, c);
  octx.strokeStyle = "#e8f3ff";
  octx.lineCap = "round";
  octx.lineWidth = Math.max(1.2, baseSize * 0.16);
  if (withGlow) {
    octx.shadowColor = "rgba(186, 230, 253, 0.75)";
    octx.shadowBlur = baseSize * 1.05;
  }
  for (let i = 0; i < 6; i++) {
    octx.save();
    octx.rotate((i * Math.PI) / 3);
    octx.beginPath();
    octx.moveTo(0, 0);
    octx.lineTo(0, -baseSize);
    const branchPos = -baseSize * 0.62;
    const branchLen = baseSize * 0.28;
    octx.moveTo(0, branchPos);
    octx.lineTo(-branchLen * 0.7, branchPos - branchLen * 0.7);
    octx.moveTo(0, branchPos);
    octx.lineTo(branchLen * 0.7, branchPos - branchLen * 0.7);
    octx.stroke();
    octx.restore();
  }
  return { canvas: off, radius: baseSize, fullSize: dim };
}

const spriteBg = createCrystalSprite(16, false);
const spriteGlow = createCrystalSprite(18, true);

function drawCrystalSprite(sprite, x, y, targetSize, rot, alpha) {
  if (alpha <= 0.01) return;
  const scale = targetSize / sprite.radius;
  const drawDim = sprite.fullSize * scale;
  const half = drawDim * 0.5;
  ctx.save();
  ctx.globalAlpha = alpha > 1 ? 1 : alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(sprite.canvas, -half, -half, drawDim, drawDim);
  ctx.restore();
}

function resizeFx() {
  w = canvas.width = window.innerWidth;
  h = canvas.height = window.innerHeight;
  const count = Math.min(48, Math.max(22, Math.floor((w * h) / 32000)));
  bgFlakes = Array.from({ length: count }, () => ({
    x: Math.random() * w, y: Math.random() * h,
    size: 3 + Math.random() * 4.5, vy: 0.45 + Math.random() * 0.75,
    vx: -0.25 + Math.random() * 0.5, rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 0.009, alpha: 0.14 + Math.random() * 0.22,
    phase: Math.random() * Math.PI * 2
  }));
}

function spawnFlakeAt(x, y, vxBase, vyBase, speedFactor, burst = false) {
  const angle = Math.random() * Math.PI * 2;
  const spread = burst ? 1.1 + Math.random() * 2.2 : 0.25 + Math.random() * (0.55 + speedFactor * 0.8);
  cursorFlakes.push({
    x: x + (Math.random() - 0.5) * 8, y: y + (Math.random() - 0.5) * 8,
    size: burst ? 5.2 + Math.random() * 3.0 : 4.2 + Math.random() * (2.8 + speedFactor * 2.0),
    vx: Math.cos(angle) * spread + vxBase * 0.14,
    vy: Math.sin(angle) * spread + vyBase * 0.14 - (burst ? 0.5 : 0.12),
    rot: Math.random() * Math.PI * 2, vRot: (Math.random() - 0.5) * 0.035,
    alpha: burst ? 0.88 : 0.45 + speedFactor * 0.4, life: 1,
    decay: burst ? 0.02 + Math.random() * 0.012 : 0.019 + Math.random() * 0.012
  });
  if (cursorFlakes.length > 55) cursorFlakes.splice(0, cursorFlakes.length - 55);
}

function launchFirework(x, y) {
  const palette = ["#fde047", "#38bdf8", "#4ade80", "#f43f5e", "#c084fc", "#ffffff"];
  const color = palette[Math.floor(Math.random() * palette.length)];
  const count = 36;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.2;
    const speed = 1.4 + Math.random() * 3.6;
    fireworkParticles.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      r: 1.8 + Math.random() * 2.1, color, life: 1, decay: 0.014 + Math.random() * 0.01
    });
  }
  if (fireworkParticles.length > 350) fireworkParticles.splice(0, fireworkParticles.length - 350);
}

const NEW_YEAR_MSK_TS = Date.UTC(2026, 11, 31, 21, 0, 0);
let nyCelebrated = false;
let nySaluteTimer = null;
const prevTimerVals = { d: "", h: "", m: "", s: "" };

function pluralRu(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const n1 = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}

function triggerDigitSwipe(el) {
  if (!el) return;
  el.classList.remove("tick-swipe");
  void el.offsetWidth;
  el.classList.add("tick-swipe");
}

function updateNewYearTimer() {
  const card = $("nyTimerCard");
  if (!card) return;
  const diff = NEW_YEAR_MSK_TS - Date.now();
  if (diff <= 0) {
    if (!nyCelebrated) {
      nyCelebrated = true;
      card.classList.add("is-celebrating");
      const burstSeries = () => {
        const cx = (w || window.innerWidth) * (0.2 + Math.random() * 0.6);
        const cy = (h || window.innerHeight) * (0.14 + Math.random() * 0.32);
        launchFirework(cx, cy);
      };
      burstSeries();
      setTimeout(burstSeries, 350);
      setTimeout(burstSeries, 750);
      nySaluteTimer = setInterval(burstSeries, 2400);
    }
    return;
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const dStr = String(days).padStart(2, "0");
  const hStr = String(hours).padStart(2, "0");
  const mStr = String(minutes).padStart(2, "0");
  const sStr = String(seconds).padStart(2, "0");

  if (prevTimerVals.d !== dStr) { prevTimerVals.d = dStr; $("nyDays").textContent = dStr; $("nyDaysLbl").textContent = pluralRu(days, "день", "дня", "дней"); triggerDigitSwipe($("nyDays")); }
  if (prevTimerVals.h !== hStr) { prevTimerVals.h = hStr; $("nyHours").textContent = hStr; $("nyHoursLbl").textContent = pluralRu(hours, "час", "часа", "часов"); triggerDigitSwipe($("nyHours")); }
  if (prevTimerVals.m !== mStr) { prevTimerVals.m = mStr; $("nyMinutes").textContent = mStr; $("nyMinutesLbl").textContent = pluralRu(minutes, "минута", "минуты", "минут"); triggerDigitSwipe($("nyMinutes")); }
  if (prevTimerVals.s !== sStr) { prevTimerVals.s = sStr; $("nySeconds").textContent = sStr; $("nySecondsLbl").textContent = pluralRu(seconds, "секунда", "секунды", "секунд"); triggerDigitSwipe($("nySeconds")); }
}

$("nyTimerCard").addEventListener("click", () => {
  if (nyCelebrated) {
    launchFirework((w || window.innerWidth) * (0.25 + Math.random() * 0.5), (h || window.innerHeight) * (0.15 + Math.random() * 0.3));
  }
});

window.addEventListener("pointermove", (e) => {
  pointer.x = e.clientX; pointer.y = e.clientY;
  if (!pointer.active) { pointer.smoothX = pointer.prevSmoothX = e.clientX; pointer.smoothY = pointer.prevSmoothY = e.clientY; pointer.active = true; }
}, { passive: true });

window.addEventListener("pointerdown", (e) => {
  pointer.x = pointer.smoothX = pointer.prevSmoothX = e.clientX;
  pointer.y = pointer.smoothY = pointer.prevSmoothY = e.clientY;
  pointer.active = true;
  if (cursorSnowEnabled) {
    for (let i = 0; i < 6; i++) spawnFlakeAt(e.clientX, e.clientY, 0, 0, 1, true);
  }
}, { passive: true });

function tickFx() {
  ctx.clearRect(0, 0, w, h);
  if (bgSnowEnabled) {
    for (const f of bgFlakes) {
      f.phase += 0.014; f.y += f.vy; f.x += f.vx + Math.sin(f.phase) * 0.22; f.rot += f.vRot;
      if (f.y > h + 14) { f.y = -14; f.x = Math.random() * w; }
      if (f.x > w + 14) f.x = -14;
      if (f.x < -14) f.x = w + 14;
      drawCrystalSprite(spriteBg, f.x, f.y, f.size, f.rot, f.alpha);
    }
  }
  for (let i = fireworkParticles.length - 1; i >= 0; i--) {
    const fp = fireworkParticles[i];
    fp.x += fp.vx; fp.y += fp.vy; fp.vy += 0.045; fp.vx *= 0.97; fp.vy *= 0.97; fp.life -= fp.decay;
    if (fp.life <= 0) { fireworkParticles.splice(i, 1); continue; }
    ctx.save(); ctx.globalAlpha = Math.max(0, fp.life); ctx.beginPath();
    ctx.arc(fp.x, fp.y, fp.r * fp.life, 0, Math.PI * 2); ctx.fillStyle = fp.color; ctx.fill(); ctx.restore();
  }
  if (pointer.active) {
    pointer.smoothX += (pointer.x - pointer.smoothX) * 0.28;
    pointer.smoothY += (pointer.y - pointer.smoothY) * 0.28;
    const dx = pointer.smoothX - pointer.prevSmoothX;
    const dy = pointer.smoothY - pointer.prevSmoothY;
    const speed = Math.hypot(dx, dy);
    pointer.prevSmoothX = pointer.smoothX; pointer.prevSmoothY = pointer.smoothY;
    if (cursorSnowEnabled) {
      const speedFactor = Math.min(1, speed / 18);
      if (speed > 0.5) {
        pointer.spawnAccumulator += 0.04 + Math.pow(speedFactor, 1.35) * 0.95;
        while (pointer.spawnAccumulator >= 1) { pointer.spawnAccumulator -= 1; spawnFlakeAt(pointer.smoothX, pointer.smoothY, dx, dy, speedFactor, false); }
      } else {
        pointer.spawnAccumulator *= 0.85;
      }
    }
  }
  for (let i = cursorFlakes.length - 1; i >= 0; i--) {
    const p = cursorFlakes[i];
    p.x += p.vx; p.y += p.vy; p.vy += 0.025; p.vx *= 0.985; p.rot += p.vRot; p.life -= p.decay;
    if (p.life <= 0) { cursorFlakes.splice(i, 1); continue; }
    drawCrystalSprite(spriteGlow, p.x, p.y, p.size * (0.65 + p.life * 0.35), p.rot, p.life * p.life * p.alpha);
  }
  requestAnimationFrame(tickFx);
}

window.addEventListener("resize", resizeFx);
resizeFx();
tickFx();

updateNewYearTimer();
setInterval(updateNewYearTimer, 250);
syncAdminLockUI();
syncParticipantLockUI();
render();

performHandshake(true);
setInterval(() => {
  if (!isAdminOpen()) pullState();
}, 4000);
