const DB_URL = "https://santa-98402-default-rtdb.europe-west1.firebasedatabase.app/santa2026";
const ADMIN_PASS = "santa2026";

let db = { users: {}, isDrawn: false };
let currentKey = localStorage.getItem("santa_win11_current") || null;
const revealedIps = new Set();

const $ = (id) => document.getElementById(id);
const makeKey = (name) => name.trim().toLowerCase().replace(/[^a-zа-яё0-9]/g, "_");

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

function showConfirm(text, title = "Подтверждение", okLabel = "Перезаписать", cancelLabel = "Отмена", okClass = "btn-warn") {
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
  return !$("adminPanel").classList.contains("hidden");
}

function lockAdmin() {
  $("adminPanel").classList.add("hidden");
  $("adminPrompt").classList.add("hidden");
  $("adminUsersList").classList.add("hidden");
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

async function handleAuth() {
  const rawName = $("name").value.trim().replace(/\s+/g, " ");
  const words = rawName ? rawName.split(" ") : [];
  const pin = $("pin").value.replace(/\D/g, "").slice(0, 4);
  const wish = $("wish").value.trim();

  if (words.length !== 2) {
    return showNotice("Введи ровно 2 слова: Имя и Фамилию.", "Некорректное имя");
  }
  if (pin.length !== 4) {
    return showNotice("PIN-код должен состоять ровно из 4 цифр.", "Некорректный PIN");
  }

  await pullCloud();
  const key = makeKey(rawName);
  const clientIp = await getClientIp();

  if (db.users[key]) {
    if (db.users[key].pin !== pin) {
      return showNotice("Введён неверный PIN-код для этого участника.", "Ошибка входа");
    }
    if (wish && !db.isDrawn) db.users[key].wish = wish;
    if (clientIp && !db.users[key].ip) db.users[key].ip = clientIp;
  } else {
    if (db.isDrawn) {
      return showNotice("Жеребьёвка уже проведена, регистрация новых участников закрыта.", "Регистрация закрыта");
    }
    if (!wish) {
      return showNotice("При первой регистрации обязательно напиши пожелание к подарку.", "Пустое пожелание");
    }

    if (clientIp) {
      const sameIpKey = Object.keys(db.users).find((k) => db.users[k].ip === clientIp);
      if (sameIpKey) {
        const oldName = db.users[sameIpKey].name;
        const confirmed = await showConfirm(
          `С твоего IP-адреса уже зарегистрирован аккаунт «${oldName}». Если продолжить, старый аккаунт будет удалён и заменён на «${rawName}».`,
          "Обнаружен аккаунт с этого IP"
        );
        if (!confirmed) return;
        delete db.users[sameIpKey];
      }
    }

    db.users[key] = { name: rawName, pin, wish, targetKey: null, ip: clientIp || "" };
  }

  currentKey = key;
  localStorage.setItem("santa_win11_current", key);
  await pushCloud();
}

function render() {
  const keys = Object.keys(db.users);
  $("status").textContent = `Участников: ${keys.length}`;
  $("adminSummary").textContent = `Участников: ${keys.length} • Статус: ${db.isDrawn ? "жеребьёвка проведена" : "сбор заявок"}`;

  if (keys.length === 0) {
    $("adminUsersList").innerHTML = `<div class="admin-empty-msg">Пока никто не зарегистрировался</div>`;
  } else {
    $("adminUsersList").innerHTML = keys.map((k, idx) => {
      const u = db.users[k];
      const ipText = u.ip ? escapeHtml(u.ip) : "IP не определён";
      const isOpen = revealedIps.has(k);
      return `
        <div class="admin-user-row">
          <div class="admin-user-info">
            <div class="admin-user-main">
              <span class="admin-user-num">${idx + 1}.</span>
              <span>${escapeHtml(u.name)}</span>
            </div>
            <span class="ip-spoiler${isOpen ? " revealed" : ""}" data-ip-key="${escapeHtml(k)}" title="Нажми, чтобы показать или скрыть IP">IP: ${ipText}</span>
          </div>
          <button type="button" class="kick-btn" data-kick-key="${escapeHtml(k)}" title="Кикнуть участника">
            <svg class="ico" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
          </button>
        </div>
      `;
    }).join("");
  }

  const me = currentKey && db.users[currentKey];
  $("auth").classList.toggle("hidden", Boolean(me));
  $("cabinet").classList.toggle("hidden", !me);

  if (me) {
    $("meInfo").innerHTML = `<div style="font-weight:700;font-size:15px">${escapeHtml(me.name)}</div><div style="color:var(--muted);font-size:12px">Профиль активен</div>`;

    if (db.isDrawn && me.targetKey && db.users[me.targetKey]) {
      const target = db.users[me.targetKey];
      $("waitBox").classList.add("hidden");
      $("result").classList.remove("hidden");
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
      $("waitBox").classList.remove("hidden");
      $("result").classList.add("hidden");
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
    if (currentKey === k) {
      currentKey = null;
      localStorage.removeItem("santa_win11_current");
    }
    await pushCloud();
    return;
  }

  const spoiler = e.target.closest(".ip-spoiler");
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
  localStorage.removeItem("santa_win11_current");
  $("name").value = "";
  $("pin").value = "";
  $("wish").value = "";
  render();
});

$("toggleAdminBtn").addEventListener("click", () => {
  if (isAdminOpen()) {
    lockAdmin();
    return;
  }
  const promptVisible = !$("adminPrompt").classList.contains("hidden");
  $("adminPass").value = "";
  $("adminPrompt").classList.toggle("hidden", promptVisible);
  if (!promptVisible) $("adminPass").focus();
});

async function unlockAdmin() {
  if ($("adminPass").value !== ADMIN_PASS) {
    $("adminPass").value = "";
    return showNotice("Введён неверный пароль организатора.", "Доступ запрещён");
  }
  $("adminPass").value = "";
  $("adminPrompt").classList.add("hidden");
  $("adminPanel").classList.remove("hidden");
  await pullCloud();
}

$("unlockAdminBtn").addEventListener("click", unlockAdmin);
$("adminPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") unlockAdmin();
});

$("lockAdminBtn").addEventListener("click", lockAdmin);

$("toggleUsersBtn").addEventListener("click", () => {
  if (!isAdminOpen()) return;
  $("adminUsersList").classList.toggle("hidden");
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
  localStorage.removeItem("santa_win11_current");
  await pushCloud();
});

$("name").addEventListener("input", () => {
  const parts = $("name").value.replace(/^\s+/, "").split(/\s+/);
  if (parts.length > 2) {
    $("name").value = parts.slice(0, 2).join(" ");
  }
});

$("pin").addEventListener("input", () => {
  $("pin").value = $("pin").value.replace(/\D/g, "").slice(0, 4);
});

const canvas = $("fxCanvas");
const ctx = canvas.getContext("2d");
let w = 0;
let h = 0;
let bgFlakes = [];
let cursorFlakes = [];
let lastCursorSpawn = 0;

function resizeFx() {
  w = canvas.width = window.innerWidth;
  h = canvas.height = window.innerHeight;
  const count = Math.min(85, Math.floor((w * h) / 16000));
  bgFlakes = Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.3 + Math.random() * 2.2,
    vy: 0.65 + Math.random() * 1.2,
    vx: -0.35 + Math.random() * 0.7,
    alpha: 0.22 + Math.random() * 0.5,
    phase: Math.random() * Math.PI * 2
  }));
}

function spawnCursorSnow(x, y, burst = false) {
  const now = performance.now();
  if (!burst && now - lastCursorSpawn < 22) return;
  lastCursorSpawn = now;

  const amount = burst ? 8 : 2;
  for (let i = 0; i < amount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = burst ? 1.2 + Math.random() * 2.4 : 0.4 + Math.random() * 1.1;
    cursorFlakes.push({
      x,
      y,
      r: 1.8 + Math.random() * 2.4,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (burst ? 0.6 : 0.2),
      alpha: 0.9,
      life: 1,
      decay: 0.018 + Math.random() * 0.015
    });
  }
  if (cursorFlakes.length > 220) {
    cursorFlakes = cursorFlakes.slice(-220);
  }
}

window.addEventListener("pointermove", (e) => {
  spawnCursorSnow(e.clientX, e.clientY, false);
}, { passive: true });

window.addEventListener("pointerdown", (e) => {
  spawnCursorSnow(e.clientX, e.clientY, true);
}, { passive: true });

function tickFx() {
  ctx.clearRect(0, 0, w, h);

  for (const f of bgFlakes) {
    f.phase += 0.015;
    f.y += f.vy;
    f.x += f.vx + Math.sin(f.phase) * 0.28;
    if (f.y > h + 8) {
      f.y = -8;
      f.x = Math.random() * w;
    }
    if (f.x > w + 8) f.x = -8;
    if (f.x < -8) f.x = w + 8;

    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(248, 250, 252, ${f.alpha})`;
    ctx.fill();
  }

  for (let i = cursorFlakes.length - 1; i >= 0; i--) {
    const p = cursorFlakes[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.035;
    p.vx *= 0.985;
    p.life -= p.decay;

    if (p.life <= 0) {
      cursorFlakes.splice(i, 1);
      continue;
    }

    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * Math.max(0.3, p.life), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(186, 230, 253, ${p.alpha * p.life})`;
    ctx.fill();
  }

  requestAnimationFrame(tickFx);
}

window.addEventListener("resize", resizeFx);
resizeFx();
tickFx();

pullCloud();
setInterval(() => {
  if (!isAdminOpen()) pullCloud();
}, 4000);
