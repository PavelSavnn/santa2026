const DB_URL = "https://santa-98402-default-rtdb.europe-west1.firebasedatabase.app/santa2026";
const ADMIN_PASS = "santa2026";

let db = { users: {}, isDrawn: false };
let currentKey = localStorage.getItem("santa_win11_current") || null;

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
    alert("Ошибка сохранения в базу Firebase. Проверь правила базы и интернет.");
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
  const name = $("name").value.trim();
  const pin = $("pin").value.trim();
  const wish = $("wish").value.trim();

  if (!name || pin.length < 4) return alert("Введи имя и PIN минимум из 4 цифр");
  await pullCloud();
  const key = makeKey(name);

  if (db.users[key]) {
    if (db.users[key].pin !== pin) return alert("Неверный PIN-код");
    if (wish && !db.isDrawn) db.users[key].wish = wish;
  } else {
    if (db.isDrawn) return alert("Жеребьёвка уже проведена");
    if (!wish) return alert("При первом входе напиши пожелание");
    db.users[key] = { name, pin, wish, targetKey: null };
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
    $("adminUsersList").innerHTML = keys.map((k, idx) => `
      <div class="admin-user-row">
        <span class="admin-user-num">${idx + 1}.</span>
        <span>${escapeHtml(db.users[k].name)}</span>
      </div>
    `).join("");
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
    return alert("Неверный пароль");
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
  if (keys.length < 2) return alert("Нужно минимум 2 участника");
  shuffleTargets(keys);
  db.isDrawn = true;
  await pushCloud();
});

$("resetBtn").addEventListener("click", async () => {
  if (!isAdminOpen()) return;
  db = { users: {}, isDrawn: false };
  currentKey = null;
  localStorage.removeItem("santa_win11_current");
  await pushCloud();
});
(function initSnowAndCursor() {
  const canvas = $("fxCanvas");
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0;
  const ambient = [];
  const trail = [];
  let lastSpawn = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resize);
  resize();

  for (let i = 0; i < 36; i++) {
    ambient.push({
      x: Math.random() * w,
      y: Math.random() * h,
      size: Math.random() * 4.5 + 3,
      vy: Math.random() * 0.55 + 0.22,
      vx: Math.random() * 0.5 - 0.25,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.008,
      alpha: Math.random() * 0.25 + 0.1
    });
  }

  function spawnCursorFlake(x, y) {
    trail.push({
      x: x + (Math.random() * 12 - 6),
      y: y + (Math.random() * 12 - 6),
      size: Math.random() * 5.2 + 4.2,
      vx: (Math.random() - 0.5) * 0.9,
      vy: Math.random() * 0.8 + 0.25,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.035,
      life: 1
    });
    if (trail.length > 90) trail.shift();
  }

  window.addEventListener("pointermove", (e) => {
    const now = performance.now();
    if (now - lastSpawn > 32) {
      spawnCursorFlake(e.clientX, e.clientY);
      lastSpawn = now;
    }
  });

  function drawCrystal(x, y, size, rot, alpha, glow) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.strokeStyle = "#e8f3ff";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(0.8, size * 0.16);
    if (glow) {
      ctx.shadowColor = "rgba(186, 230, 253, 0.7)";
      ctx.shadowBlur = size * 1.1;
    }

    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -size);
      const branchPos = -size * 0.62;
      const branchLen = size * 0.28;
      ctx.moveTo(0, branchPos);
      ctx.lineTo(-branchLen * 0.7, branchPos - branchLen * 0.7);
      ctx.moveTo(0, branchPos);
      ctx.lineTo(branchLen * 0.7, branchPos - branchLen * 0.7);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function tick() {
    ctx.clearRect(0, 0, w, h);

    for (const f of ambient) {
      drawCrystal(f.x, f.y, f.size, f.rot, f.alpha, false);
      f.y += f.vy;
      f.x += f.vx;
      f.rot += f.vRot;
      if (f.y > h + 14) { f.y = -14; f.x = Math.random() * w; }
      if (f.x > w + 14) f.x = -14;
      if (f.x < -14) f.x = w + 14;
    }

    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i];
      const easeAlpha = p.life * p.life * 0.78;
      drawCrystal(p.x, p.y, p.size * (0.65 + p.life * 0.35), p.rot, easeAlpha, true);
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vRot;
      p.life -= 0.018;
      if (p.life <= 0) trail.splice(i, 1);
    }

    requestAnimationFrame(tick);
  }
  tick();
})();

render();
pullCloud();
setInterval(pullCloud, 4000);
