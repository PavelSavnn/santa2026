const { webcrypto, createHash, timingSafeEqual, randomInt } = require("node:crypto");
const crypto = webcrypto;

const DEFAULT_DB_URL = "https://santa-98402-default-rtdb.europe-west1.firebasedatabase.app/santa2026";
const SERVER_VERSION = "2.1";
const MIN_CLIENT_VERSION = "2.1";
const DB_TIMEOUT_MS = 8000;

class StageError extends Error {
  constructor(message, stage = "server", httpStatus = 500) {
    super(message);
    this.stage = stage;
    this.httpStatus = httpStatus;
  }
}

function makeStageError(message, stage = "server", status = 500) {
  return new StageError(message, stage, status);
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Cache-Control, Pragma");
  res.setHeader("Cache-Control", "no-store");
}

function jsonRes(res, data, status = 200) {
  setCors(res);
  return res.status(status).json(data);
}

function compareVersions(a, b) {
  const pa = String(a || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function getClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (xff) return String(xff).split(",")[0].trim();
  const xri = req.headers["x-real-ip"];
  if (xri) return String(xri).trim();
  if (req.socket && req.socket.remoteAddress) return String(req.socket.remoteAddress);
  return "";
}

function normalizeNameKey(rawName) {
  return String(rawName || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function toBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function fromBase64(b64) {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

async function hashPin(pin, saltB64) {
  const enc = new TextEncoder();
  const salt = saltB64 ? fromBase64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(pin)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );
  return {
    salt: toBase64(salt),
    hash: toBase64(new Uint8Array(bits))
  };
}

async function verifyPin(pin, userObj) {
  if (!userObj || !pin) return false;
  if (userObj.pinHash && userObj.pinSalt) {
    const derived = await hashPin(pin, userObj.pinSalt);
    return derived.hash === userObj.pinHash;
  }
  if (userObj.pin) {
    return String(userObj.pin) === String(pin);
  }
  return false;
}

function buildDbUrl(pathSuffix = "") {
  const base = (process.env.FIREBASE_DB_URL || DEFAULT_DB_URL).replace(/\/+$/, "");
  const secret = (process.env.FIREBASE_SECRET || "").trim();
  if (!secret) {
    throw makeStageError("Сервер не настроен: отсутствует FIREBASE_SECRET.", "config", 500);
  }
  const cleanSuffix = pathSuffix ? "/" + pathSuffix.replace(/^\/+/, "") : "";
  return `${base}${cleanSuffix}.json?auth=${encodeURIComponent(secret)}`;
}

async function fetchDbWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DB_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw makeStageError(`База данных Firebase не ответила за ${DB_TIMEOUT_MS / 1000} с.`, "database", 504);
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw makeStageError(`Не удалось подключиться к базе Firebase: ${detail}`, "database", 502);
  } finally {
    clearTimeout(timer);
  }
}

async function readDb() {
  const url = buildDbUrl();
  const res = await fetchDbWithTimeout(url, { method: "GET" });
  if (!res.ok) {
    throw makeStageError(`База данных Firebase вернула ошибку (HTTP ${res.status}).`, "database", 502);
  }
  const data = await res.json();
  return {
    users: data && typeof data.users === "object" && data.users ? data.users : {},
    isDrawn: Boolean(data && data.isDrawn),
    assignments: data && typeof data.assignments === "object" && data.assignments ? data.assignments : {}
  };
}

async function writeDb(dbData) {
  const url = buildDbUrl();
  const res = await fetchDbWithTimeout(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dbData)
  });
  if (!res.ok) {
    throw makeStageError(`Ошибка записи в базу Firebase (HTTP ${res.status}).`, "database", 502);
  }
}

function checkAdmin(adminPass) {
  const expected = (process.env.ADMIN_PASS || "").trim();
  if (!expected) {
    throw makeStageError("Сервер не настроен: отсутствует ADMIN_PASS.", "config", 500);
  }
  if (!adminPass) return false;
  const a = createHash("sha256").update(String(adminPass)).digest();
  const b = createHash("sha256").update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

function buildPublicState(db, currentKey, verifiedMe) {
  const users = db.users || {};
  const keys = Object.keys(users);
  let me = null;
  let target = null;

  if (verifiedMe && currentKey && users[currentKey]) {
    me = {
      key: currentKey,
      name: users[currentKey].name,
      wish: users[currentKey].wish || ""
    };
    if (db.isDrawn && db.assignments && db.assignments[currentKey]) {
      const targetKey = db.assignments[currentKey];
      const targetUser = users[targetKey];
      if (targetUser) {
        target = {
          name: targetUser.name,
          wish: targetUser.wish || "Пожелание не указано"
        };
      }
    }
  }

  return {
    participantCount: keys.length,
    isDrawn: Boolean(db.isDrawn),
    me,
    target
  };
}

async function resolveSession(db, currentKey, pin) {
  if (!currentKey) {
    return { sessionStatus: "none", verified: false };
  }
  const userObj = db.users[currentKey];
  if (!userObj) {
    return { sessionStatus: "missing", verified: false };
  }
  if (!pin) {
    return { sessionStatus: "needs_pin", verified: false };
  }
  const ok = await verifyPin(pin, userObj);
  return {
    sessionStatus: ok ? "valid" : "pin_invalid",
    verified: ok
  };
}

function makeDerangement(keys) {
  const n = keys.length;
  for (let attempt = 0; attempt < 200; attempt++) {
    const shuffled = keys.slice();
    for (let i = n - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    let valid = true;
    for (let i = 0; i < n; i++) {
      if (shuffled[i] === keys[i]) {
        valid = false;
        break;
      }
    }
    if (valid) {
      const map = {};
      for (let i = 0; i < n; i++) {
        map[keys[i]] = shuffled[i];
      }
      return map;
    }
  }
  const fallback = {};
  for (let i = 0; i < n; i++) {
    fallback[keys[i]] = keys[(i + 1) % n];
  }
  return fallback;
}

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET") {
    try {
      if (req.query && req.query.check === "db") {
        const started = Date.now();
        const db = await readDb();
        return jsonRes(res, {
          ok: true,
          service: "santa2026-vercel",
          serverVersion: SERVER_VERSION,
          dbOk: true,
          participantCount: Object.keys(db.users).length,
          ms: Date.now() - started
        });
      }
      return jsonRes(res, {
        ok: true,
        service: "santa2026-vercel",
        serverVersion: SERVER_VERSION
      });
    } catch (err) {
      const stage = err instanceof StageError ? err.stage : "server";
      const httpStatus = err instanceof StageError ? err.httpStatus : 500;
      const message = err instanceof Error && err.message ? err.message : "Внутренняя ошибка сервера";
      return jsonRes(res, { ok: false, stage, error: message }, httpStatus);
    }
  }

  if (req.method !== "POST") {
    return jsonRes(res, { ok: false, stage: "request", error: "Method not allowed" }, 405);
  }

  let body = {};
  try {
    if (req.body && typeof req.body === "object") {
      body = req.body;
    } else if (typeof req.body === "string" && req.body.trim()) {
      body = JSON.parse(req.body);
    }
  } catch {
    return jsonRes(res, { ok: false, stage: "request", error: "Некорректный JSON" }, 400);
  }

  const action = String((body && body.action) || "");

  try {
    if (action === "handshake") {
      const clientVersion = String(body.clientVersion || "").trim();
      const versionOk = !clientVersion || compareVersions(clientVersion, MIN_CLIENT_VERSION) >= 0;
      const db = await readDb();
      const currentKey = body.currentKey ? String(body.currentKey) : null;
      const pin = body.pin ? String(body.pin) : "";
      const { sessionStatus, verified } = await resolveSession(db, currentKey, pin);

      return jsonRes(res, {
        ok: true,
        handshake: true,
        stage: "ready",
        serverVersion: SERVER_VERSION,
        minClientVersion: MIN_CLIENT_VERSION,
        versionOk,
        sessionStatus,
        ...buildPublicState(db, currentKey, verified)
      });
    }

    if (action === "state") {
      const db = await readDb();
      const currentKey = body.currentKey ? String(body.currentKey) : null;
      const pin = body.pin ? String(body.pin) : "";
      const { sessionStatus, verified } = await resolveSession(db, currentKey, pin);

      return jsonRes(res, {
        ok: true,
        serverVersion: SERVER_VERSION,
        sessionStatus,
        ...buildPublicState(db, currentKey, verified)
      });
    }

    if (action === "auth") {
      const rawName = String(body.name || "").trim().replace(/\s+/g, " ");
      const pin = String(body.pin || "").replace(/\D/g, "").slice(0, 4);
      const wish = String(body.wish || "").trim().slice(0, 500);
      const deviceId = String(body.deviceId || "").trim().slice(0, 128);
      const ip = getClientIp(req);

      if (!/^[а-яА-ЯёЁ]+\s[а-яА-ЯёЁ]+$/.test(rawName)) {
        return jsonRes(res, { error: "Введи ровно 2 слова на кириллице: Имя и Фамилию." }, 400);
      }
      if (pin.length !== 4) {
        return jsonRes(res, { error: "PIN-код должен состоять из 4 цифр." }, 400);
      }

      const db = await readDb();
      const key = normalizeNameKey(rawName);
      const existing = db.users[key];

      if (existing) {
        const ok = await verifyPin(pin, existing);
        if (!ok) {
          return jsonRes(res, { error: "Участник с таким именем уже есть, а PIN-код неверный." }, 403);
        }
        if (wish) existing.wish = wish;
        if (ip) existing.ip = ip;
        if (deviceId) existing.deviceId = deviceId;
        db.users[key] = existing;
        await writeDb(db);
        return jsonRes(res, {
          ok: true,
          currentKey: key,
          sessionStatus: "valid",
          ...buildPublicState(db, key, true)
        });
      }

      if (db.isDrawn) {
        return jsonRes(res, { error: "Жеребьёвка уже проведена — регистрация новых участников закрыта." }, 403);
      }

      if (deviceId) {
        const duplicateDev = Object.values(db.users).find((u) => u && u.deviceId && u.deviceId === deviceId);
        if (duplicateDev) {
          return jsonRes(res, { error: `С этого устройства уже зарегистрирован участник (${duplicateDev.name}).` }, 403);
        }
      }

      const hashed = await hashPin(pin);
      db.users[key] = {
        name: rawName,
        pinHash: hashed.hash,
        pinSalt: hashed.salt,
        wish: wish || "Пожелание не указано",
        ip,
        deviceId,
        createdAt: Date.now()
      };

      await writeDb(db);
      return jsonRes(res, {
        ok: true,
        currentKey: key,
        sessionStatus: "valid",
        ...buildPublicState(db, key, true)
      });
    }

    if (action === "admin_list") {
      if (!checkAdmin(body.adminPass)) {
        return jsonRes(res, { error: "Неверный пароль организатора." }, 403);
      }
      const db = await readDb();
      const users = Object.entries(db.users).map(([key, u]) => {
        const targetKey = db.isDrawn && db.assignments ? db.assignments[key] : null;
        const targetName = targetKey && db.users[targetKey] ? db.users[targetKey].name : "";
        return {
          key,
          name: u.name,
          ip: u.ip || "",
          deviceId: u.deviceId || "",
          targetName
        };
      });
      return jsonRes(res, { ok: true, isDrawn: db.isDrawn, users });
    }

    if (action === "admin_draw") {
      if (!checkAdmin(body.adminPass)) {
        return jsonRes(res, { error: "Неверный пароль организатора." }, 403);
      }
      const db = await readDb();
      const keys = Object.keys(db.users);
      if (keys.length < 2) {
        return jsonRes(res, { error: "Для жеребьёвки нужно минимум 2 участника." }, 400);
      }
      db.assignments = makeDerangement(keys);
      db.isDrawn = true;
      await writeDb(db);
      return jsonRes(res, { ok: true, isDrawn: true });
    }

    if (action === "admin_kick") {
      if (!checkAdmin(body.adminPass)) {
        return jsonRes(res, { error: "Неверный пароль организатора." }, 403);
      }
      const targetKey = String(body.targetKey || "");
      const db = await readDb();
      if (targetKey && db.users[targetKey]) {
        delete db.users[targetKey];
        if (db.assignments) {
          delete db.assignments[targetKey];
          for (const [k, v] of Object.entries(db.assignments)) {
            if (v === targetKey) delete db.assignments[k];
          }
        }
        await writeDb(db);
      }
      return jsonRes(res, { ok: true });
    }

    if (action === "admin_reset") {
      if (!checkAdmin(body.adminPass)) {
        return jsonRes(res, { error: "Неверный пароль организатора." }, 403);
      }
      await writeDb({ users: {}, isDrawn: false, assignments: {} });
      return jsonRes(res, { ok: true });
    }

    return jsonRes(res, { ok: false, stage: "request", error: "Неизвестное действие" }, 400);
  } catch (err) {
    const stage = err instanceof StageError ? err.stage : "server";
    const httpStatus = err instanceof StageError ? err.httpStatus : 500;
    const message = err instanceof Error && err.message ? err.message : "Внутренняя ошибка сервера";
    return jsonRes(res, { ok: false, stage, error: message }, httpStatus);
  }
};
