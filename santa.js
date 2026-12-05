const DB_URL = "https://santa-98402-default-rtdb.europe-west1.firebasedatabase.app/santa2026";
const ADMIN_PASS = "santa2026";
const DEVICE_STORAGE_KEY = "santa_device_id";

let db = { users: {}, isDrawn: false };
let currentKey = localStorage.getItem("santa_win11_current") || null;
const revealedIps = new Set();
const revealedDevices = new Set();

const $ = (id) => document.getElementById(id);
const makeKey = (name) => name.trim().toLowerCase().replace(/[^а-яё]/g, "_");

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
  let id = null;
  try {
    id = localStorage.getItem(DEVICE_STORAGE_KEY);
  } catch (e) {}
  if (!id) {
    id = readCookie(DEVICE_STORAGE_KEY);
  }
  if (!id) {
    const generated = generateId();
    try {
      localStorage.setItem(DEVICE_STORAGE_KEY, generated);
    } catch (e) {}
    writeCookie(DEVICE_STORAGE_KEY, generated);

    let verified = null;
    try {
      verified = localStorage.getItem(DEVICE_STORAGE_KEY);
    } catch (e) {}
    if (!verified) {
      verified = readCookie(DEVICE_STORAGE_KEY);
    }
    id = verified || null;
  } else {
    try {
      localStorage.setItem(DEVICE_STORAGE_KEY, id);
    } catch (e) {}
    writeCookie(DEVICE_STORAGE_KEY, id);
  }
  return id;
}

const myDeviceId = tryGetDeviceId();

function setSectionOpen(el, open) {
  if (!el) return;
  el.classList.toggle("is-collapsed", !open);
}

function isSectionOpen(el) {
  return Boolean(el && !el.classList.contains("is-collapsed"));
}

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
  if (!trimmed) {
    return { ok: true, msg: "" };
  }
  const words = trimmed.split(" ");
  if (words.length > 2) {
    return { ok: false, msg: "Введи только 2 слова: Имя и Фамилию." };
  }
  return { ok: true, msg: "" };
}

function showNotice(text, title = "Внимание") {
  return new Promise((resolve) => {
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

async function getClientIp() {
  try {
    const res = await fetch("https://api.ipify.org?format=json", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ip ? String(data.ip).trim() : null;
  } catch (e) {
    return null;
  }
}

function normalizeDb(raw) {
  if (!raw || typeof raw !== "object") return { users: {}, isDrawn: false };
  return {
    users: raw.users && typeof raw.users === "object" ? raw.users : {},
    isDrawn: Boolean(raw.isDrawn)
  };
}

async function pullCloud() {
  try {
    const res = await fetch(DB_URL + ".json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    db = normalizeDb(data);
    render();
  } catch (e) {}
}

async function pushCloud() {
  render();
  try {
    await fetch(DB_URL + ".json", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(db)
    });
  } catch (e) {
    await showNotice("Ошибка сохранения в базу. Проверь подключение к интернету.", "Ошибка сети");
  }
}

function isAdminOpen() {
  return isSectionOpen($("adminPanel"));
}

function lockAdmin() {
  setSectionOpen($("adminPanel"), false);
  setSectionOpen($("adminPrompt"), false);
  setSectionOpen($("adminUsersCollapse"), false);
  $("adminPass").value = "";
}

function shuffleTargets(keys) {
  const targets = [...keys];
  let ok = false;
  while (!ok) {
    for (let i = targets.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [targets[i], targets[j]] = [targets[j], targets[i]];
    }
    ok = keys.every((k, i) => k !== targets[i]);
  }
  keys.forEach((k, i) => {
    db.users[k].targetKey = targets[i];
  });
}

function findDuplicateAccount(excludeKey, clientIp, deviceId) {
  const otherKeys = Object.keys(db.users).filter((k) => k !== excludeKey);

  // 1. Одинаковый IP и одинаковый ID с другим человеком -> отказ
  if (clientIp && deviceId) {
    const sameIpAndId = otherKeys.find((k) => {
      const u = db.users[k];
      return u.ip === clientIp && u.deviceId && u.deviceId === deviceId;
    });
    if (sameIpAndId) {
      return {
        user: db.users[sameIpAndId],
        reason: "С этого устройства и IP-адреса уже зарегистрирован другой участник."
      };
    }
  }

  // 2. Разные IP (или один из IP не определён), но одинаковый ID -> отказ
  if (deviceId) {
    const sameIdDiffIp = otherKeys.find((k) => {
      const u = db.users[k];
      return u.deviceId && u.deviceId === deviceId && u.ip !== clientIp;
    });
    if (sameIdDiffIp) {
      return {
        user: db.users[sameIdDiffIp],
        reason: "С этого устройства (ID) уже зарегистрирован другой участник с другого IP-адреса."
      };
    }
  }

  // 3. Одинаковый IP (независимо от ID или его отсутствия) -> отказ
  if (clientIp) {
    const sameIp = otherKeys.find((k) => db.users[k].ip === clientIp);
    if (sameIp) {
      return {
        user: db.users[sameIp],
        reason: "С этого IP-адреса уже зарегистрирован другой участник."
      };
    }
  }

  return null;
}

async function handleAuth() {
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

  await pullCloud();
  const key = makeKey(rawName);
  const clientIp = await getClientIp();

  const conflict = findDuplicateAccount(key, clientIp, myDeviceId);
  if (conflict) {
    return showNotice(
      `${conflict.reason} Аккаунт: «${conflict.user.name}». Регистрация/вход отклонены.`,
      "Доступ отклонён"
    );
  }

  if (db.users[key]) {
    if (db.users[key].pin !== pin) {
      return showNotice("Введён неверный PIN-код для этого участника.", "Ошибка входа");
    }
    if (wish && !db.isDrawn) db.users[key].wish = wish;
    if (clientIp) db.users[key].ip = clientIp;
    if (myDeviceId && !db.users[key].deviceId) db.users[key].deviceId = myDeviceId;
  } else {
    if (db.isDrawn) {
      return showNotice("Жеребьёвка уже проведена, регистрация новых участников закрыта.", "Регистрация закрыта");
    }
    if (!wish) {
      return showNotice("При первой регистрации обязательно напиши пожелание к подарку.", "Пустое пожелание");
    }

    db.users[key] = {
      name: rawName,
      pin,
      wish,
      targetKey: null,
      ip: clientIp || "",
      deviceId: myDeviceId || ""
    };
  }

  currentKey = key;
  try {
    localStorage.setItem("santa_win11_current", key);
  } catch (e) {}
  await pushCloud();
}

function render() {
  const keys = Object.keys(db.users);
  $("status").textContent = `Участников: ${keys.length}`;
  $("adminSummary").textContent = `Участников: ${keys.length} • Статус: ${db.isDrawn ? "жеребьёвка проведена" : "сбор заявок"}`;

  // Уведомление админу в панель, если не удалось получить ID (на текущем устройстве или у кого-то из участников)
  const usersWithoutId = keys.filter((k) => !db.users[k].deviceId).map((k) => db.users[k].name);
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

  if (keys.length === 0) {
    $("adminUsersList").innerHTML = `<div class="admin-empty-msg">Пока никто не зарегистрировался</div>`;
  } else {
    $("adminUsersList").innerHTML = keys.map((k, idx) => {
      const u = db.users[k];
      const ipText = u.ip ? escapeHtml(u.ip) : "IP не определён";
      const hasDevId = Boolean(u.deviceId);
      const devText = hasDevId ? escapeHtml(u.deviceId.slice(0, 12)) : "не удалось получить ID";
      const isIpOpen = revealedIps.has(k);
      const isDevOpen = revealedDevices.has(k);
      return `
        <div class="admin-user-row">
          <div class="admin-user-info">
            <div class="admin-user-main">
              <span class="admin-user-num">${idx + 1}.</span>
              <span>${escapeHtml(u.name)}</span>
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

  const me = currentKey && db.users[currentKey];
  setSectionOpen($("auth"), !me);
  setSectionOpen($("cabinet"), Boolean(me));

  if (me) {
    $("meInfo").innerHTML = `<div style="font-weight:700;font-size:15px">${escapeHtml(me.name)}</div><div style="color:var(--muted);font-size:12px">Профиль активен</div>`;

    if (db.isDrawn && me.targetKey && db.users[me.targetKey]) {
      const target = db.users[me.targetKey];
      setSectionOpen($("waitCollapse"), false);
      setSectionOpen($("resultCollapse"), true);
      $("result").innerHTML = `
        <div class="target-caption">
          <svg viewBox="0 0 24 24" style="width:14px;height:14px;"><path d="M20 7h-2.18A3 3 0 0 0 15 3c-1.3 0-2.4.84-2.82 2H11.82A3 3 0 0 0 9 3a3 3 0 0 0-2.82 4H4a2 2 0 0 0-2 2v3a1 1 0 0 0 1 1h1v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6h1a1 1 0 0 0 1-1V9a2 2 0 0 0-2-2z"/></svg>
          Ты даришь подарок
        </div>
        <div class="target-person">${escapeHtml(target.name)}</div>
        <div class="target-wish-label">Пожелание к подарку:</div>
        <div class="target-wish">${escapeHtml(target.wish)}</div>
      `;
    } else {
      setSectionOpen($("waitCollapse"), true);
      setSectionOpen($("resultCollapse"), false);
    }
  }
}

$("adminUsersList").addEventListener("click", async (e) => {
  const kickBtn = e.target.closest(".kick-btn");
  if (kickBtn) {
    if (!isAdminOpen()) return;
    const k = kickBtn.getAttribute("data-kick-key");
    if (!k || !db.users[k]) return;
    const userName = db.users[k].name;
    const ok = await showConfirm(
      `Удалить участника «${userName}» из списка?${db.isDrawn ? "\nВнимание: жеребьёвка уже проведена, после удаления лучше запустить её заново." : ""}`,
      "Кикнуть участника?",
      "Кикнуть",
      "Отмена",
      "btn-danger"
    );
    if (!ok) return;
    delete db.users[k];
    revealedIps.delete(k);
    revealedDevices.delete(k);
    if (currentKey === k) {
      currentKey = null;
      try {
        localStorage.removeItem("santa_win11_current");
      } catch (e) {}
    }
    await pushCloud();
    return;
  }

  const devSpoiler = e.target.closest("[data-dev-key]");
  if (devSpoiler) {
    const k = devSpoiler.getAttribute("data-dev-key");
    if (!k) return;
    if (revealedDevices.has(k)) {
      revealedDevices.delete(k);
      devSpoiler.classList.remove("revealed");
    } else {
      revealedDevices.add(k);
      devSpoiler.classList.add("revealed");
    }
    return;
  }

  const spoiler = e.target.closest("[data-ip-key]");
  if (!spoiler) return;
  const k = spoiler.getAttribute("data-ip-key");
  if (!k) return;
  if (revealedIps.has(k)) {
    revealedIps.delete(k);
    spoiler.classList.remove("revealed");
  } else {
    revealedIps.add(k);
    spoiler.classList.add("revealed");
  }
});

$("loginBtn").addEventListener("click", handleAuth);

$("logoutBtn").addEventListener("click", () => {
  currentKey = null;
  try {
    localStorage.removeItem("santa_win11_current");
  } catch (e) {}
  $("name").value = "";
  $("pin").value = "";
  $("wish").value = "";
  setNameValidationUI(false);
  render();
});

$("toggleAdminBtn").addEventListener("click", () => {
  if (isAdminOpen()) {
    lockAdmin();
    return;
  }
  const promptOpen = isSectionOpen($("adminPrompt"));
  $("adminPass").value = "";
  setSectionOpen($("adminPrompt"), !promptOpen);
  if (!promptOpen) {
    setTimeout(() => $("adminPass").focus(), 140);
  }
});

async function unlockAdmin() {
  if ($("adminPass").value !== ADMIN_PASS) {
    $("adminPass").value = "";
    return showNotice("Введён неверный пароль организатора.", "Доступ запрещён");
  }
  $("adminPass").value = "";
  setSectionOpen($("adminPrompt"), false);
  setSectionOpen($("adminPanel"), true);
  await pullCloud();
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
  await pullCloud();
  const keys = Object.keys(db.users);
  if (keys.length < 2) {
    return showNotice("Для запуска жеребьёвки нужно минимум 2 участника.", "Мало участников");
  }
  shuffleTargets(keys);
  db.isDrawn = true;
  await pushCloud();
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
  db = { users: {}, isDrawn: false };
  currentKey = null;
  revealedIps.clear();
  revealedDevices.clear();
  try {
    localStorage.removeItem("santa_win11_current");
  } catch (e) {}
  await pushCloud();
});

$("name").addEventListener("input", () => {
  const val = $("name").value;
  const res = validateCyrillicNameInput(val);
  setNameValidationUI(!res.ok, res.msg);
});

$("pin").addEventListener("input", () => {
  $("pin").value = $("pin").value.replace(/\D/g, "").slice(0, 4);
});

// --- Оптимизированный снег (кэшированные спрайты кристаллов), салют и плавный шлейф курсора ---
const canvas = $("fxCanvas");
const ctx = canvas.getContext("2d");
let w = 0;
let h = 0;
let bgFlakes = [];
let cursorFlakes = [];
let fireworkParticles = [];

const pointer = {
  x: -999,
  y: -999,
  smoothX: -999,
  smoothY: -999,
  prevSmoothX: -999,
  prevSmoothY: -999,
  active: false,
  spawnAccumulator: 0
};

function createCrystalSprite(baseSize, withGlow) {
  const pad = withGlow ? Math.ceil(baseSize * 1.4) : 4;
  const dim = Math.ceil((baseSize + pad) * 2);
  const off = document.createElement("canvas");
  off.width = dim;
  off.height = dim;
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
    x: Math.random() * w,
    y: Math.random() * h,
    size: 3 + Math.random() * 4.5,
    vy: 0.45 + Math.random() * 0.75,
    vx: -0.25 + Math.random() * 0.5,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 0.009,
    alpha: 0.14 + Math.random() * 0.22,
    phase: Math.random() * Math.PI * 2
  }));
}

function spawnFlakeAt(x, y, vxBase, vyBase, speedFactor, burst = false) {
  const angle = Math.random() * Math.PI * 2;
  const spread = burst ? 1.1 + Math.random() * 2.2 : 0.25 + Math.random() * (0.55 + speedFactor * 0.8);
  cursorFlakes.push({
    x: x + (Math.random() - 0.5) * 8,
    y: y + (Math.random() - 0.5) * 8,
    size: burst ? 5.2 + Math.random() * 3.0 : 4.2 + Math.random() * (2.8 + speedFactor * 2.0),
    vx: Math.cos(angle) * spread + vxBase * 0.14,
    vy: Math.sin(angle) * spread + vyBase * 0.14 - (burst ? 0.5 : 0.12),
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 0.035,
    alpha: burst ? 0.88 : 0.45 + speedFactor * 0.4,
    life: 1,
    decay: burst ? 0.02 + Math.random() * 0.012 : 0.019 + Math.random() * 0.012
  });
  if (cursorFlakes.length > 55) {
    cursorFlakes.splice(0, cursorFlakes.length - 55);
  }
}

function launchFirework(x, y) {
  const palette = ["#fde047", "#38bdf8", "#4ade80", "#f43f5e", "#c084fc", "#ffffff"];
  const color = palette[Math.floor(Math.random() * palette.length)];
  const count = 36;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.2;
    const speed = 1.4 + Math.random() * 3.6;
    fireworkParticles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 1.8 + Math.random() * 2.1,
      color,
      life: 1,
      decay: 0.014 + Math.random() * 0.01
    });
  }
  if (fireworkParticles.length > 350) {
    fireworkParticles.splice(0, fireworkParticles.length - 350);
  }
}

// --- Таймер до Нового года по МСК (1 января 2027 00:00:00 UTC+3 = 2026-12-31T21:00:00Z) ---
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

  if (prevTimerVals.d !== dStr) {
    prevTimerVals.d = dStr;
    $("nyDays").textContent = dStr;
    $("nyDaysLbl").textContent = pluralRu(days, "день", "дня", "дней");
    triggerDigitSwipe($("nyDays"));
  }
  if (prevTimerVals.h !== hStr) {
    prevTimerVals.h = hStr;
    $("nyHours").textContent = hStr;
    $("nyHoursLbl").textContent = pluralRu(hours, "час", "часа", "часов");
    triggerDigitSwipe($("nyHours"));
  }
  if (prevTimerVals.m !== mStr) {
    prevTimerVals.m = mStr;
    $("nyMinutes").textContent = mStr;
    $("nyMinutesLbl").textContent = pluralRu(minutes, "минута", "минуты", "минут");
    triggerDigitSwipe($("nyMinutes"));
  }
  if (prevTimerVals.s !== sStr) {
    prevTimerVals.s = sStr;
    $("nySeconds").textContent = sStr;
    $("nySecondsLbl").textContent = pluralRu(seconds, "секунда", "секунды", "секунд");
    triggerDigitSwipe($("nySeconds"));
  }
}

$("nyTimerCard").addEventListener("click", () => {
  if (nyCelebrated) {
    launchFirework(
      (w || window.innerWidth) * (0.25 + Math.random() * 0.5),
      (h || window.innerHeight) * (0.15 + Math.random() * 0.3)
    );
  }
});

window.addEventListener("pointermove", (e) => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  if (!pointer.active) {
    pointer.smoothX = pointer.prevSmoothX = e.clientX;
    pointer.smoothY = pointer.prevSmoothY = e.clientY;
    pointer.active = true;
  }
}, { passive: true });

window.addEventListener("pointerdown", (e) => {
  pointer.x = pointer.smoothX = pointer.prevSmoothX = e.clientX;
  pointer.y = pointer.smoothY = pointer.prevSmoothY = e.clientY;
  pointer.active = true;
  for (let i = 0; i < 6; i++) {
    spawnFlakeAt(e.clientX, e.clientY, 0, 0, 1, true);
  }
}, { passive: true });

function tickFx() {
  ctx.clearRect(0, 0, w, h);

  for (const f of bgFlakes) {
    f.phase += 0.014;
    f.y += f.vy;
    f.x += f.vx + Math.sin(f.phase) * 0.22;
    f.rot += f.vRot;
    if (f.y > h + 14) {
      f.y = -14;
      f.x = Math.random() * w;
    }
    if (f.x > w + 14) f.x = -14;
    if (f.x < -14) f.x = w + 14;

    drawCrystalSprite(spriteBg, f.x, f.y, f.size, f.rot, f.alpha);
  }

  for (let i = fireworkParticles.length - 1; i >= 0; i--) {
    const fp = fireworkParticles[i];
    fp.x += fp.vx;
    fp.y += fp.vy;
    fp.vy += 0.045;
    fp.vx *= 0.97;
    fp.vy *= 0.97;
    fp.life -= fp.decay;
    if (fp.life <= 0) {
      fireworkParticles.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, fp.life);
    ctx.beginPath();
    ctx.arc(fp.x, fp.y, fp.r * fp.life, 0, Math.PI * 2);
    ctx.fillStyle = fp.color;
    ctx.fill();
    ctx.restore();
  }

  if (pointer.active) {
    pointer.smoothX += (pointer.x - pointer.smoothX) * 0.28;
    pointer.smoothY += (pointer.y - pointer.smoothY) * 0.28;

    const dx = pointer.smoothX - pointer.prevSmoothX;
    const dy = pointer.smoothY - pointer.prevSmoothY;
    const speed = Math.hypot(dx, dy);

    pointer.prevSmoothX = pointer.smoothX;
    pointer.prevSmoothY = pointer.smoothY;

    const speedFactor = Math.min(1, speed / 18);

    if (speed > 0.5) {
      const rate = 0.04 + Math.pow(speedFactor, 1.35) * 0.95;
      pointer.spawnAccumulator += rate;

      while (pointer.spawnAccumulator >= 1) {
        pointer.spawnAccumulator -= 1;
        spawnFlakeAt(pointer.smoothX, pointer.smoothY, dx, dy, speedFactor, false);
      }
    } else {
      pointer.spawnAccumulator *= 0.85;
    }
  }

  for (let i = cursorFlakes.length - 1; i >= 0; i--) {
    const p = cursorFlakes[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.025;
    p.vx *= 0.985;
    p.rot += p.vRot;
    p.life -= p.decay;

    if (p.life <= 0) {
      cursorFlakes.splice(i, 1);
      continue;
    }

    const easeAlpha = p.life * p.life * p.alpha;
    drawCrystalSprite(spriteGlow, p.x, p.y, p.size * (0.65 + p.life * 0.35), p.rot, easeAlpha);
  }

  requestAnimationFrame(tickFx);
}

window.addEventListener("resize", resizeFx);
resizeFx();
tickFx();

updateNewYearTimer();
setInterval(updateNewYearTimer, 250);

pullCloud();
setInterval(() => {
  if (!isAdminOpen()) pullCloud();
}, 4000);
