import { createHmac, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

process.env.TZ ||= "America/Sao_Paulo";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const PORT = Number(process.env.PORT || 3000);
const OPEN_HOUR = 9;
const CLOSE_HOUR = 19;
const SLOT_INTERVAL_MINUTES = 30;
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(32).toString("hex");

if (!ADMIN_PASSWORD) {
  throw new Error("Defina ADMIN_PASSWORD antes de iniciar o servidor.");
}

await mkdir(DATA_DIR, { recursive: true });
const databasePath = process.env.DB_PATH || path.join(DATA_DIR, "agenda.sqlite");
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    service_id INTEGER NOT NULL REFERENCES services(id),
    starts_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'confirmed', 'cancelled')),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS appointments_starts_at_idx
    ON appointments(starts_at, status);
`);

if (!db.prepare("SELECT id FROM services LIMIT 1").get()) {
  const addService = db.prepare(`
    INSERT INTO services (name, description, duration_minutes, price_cents)
    VALUES (?, ?, ?, ?)
  `);
  addService.run("Corte clássico", "Corte na tesoura ou máquina, finalizado no capricho.", 45, 4500);
  addService.run("Corte + barba", "Corte completo e barba com toalha quente.", 75, 7500);
  addService.run("Barba", "Acabamento e cuidado para manter o visual em dia.", 30, 3000);
}

const services = () => db.prepare(`
  SELECT id, name, description, duration_minutes AS durationMinutes,
         price_cents AS priceCents
  FROM services WHERE active = 1 ORDER BY id
`).all();

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function toMinutes(time) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function getAvailability(date, serviceId) {
  if (!isValidDate(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const requestedDate = new Date(year, month - 1, day);
  const dayOfWeek = requestedDate.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 1) return [];
  const service = db.prepare(`
    SELECT duration_minutes AS durationMinutes FROM services
    WHERE id = ? AND active = 1
  `).get(serviceId);
  if (!service) return null;

  const duration = service.durationMinutes;
  const open = OPEN_HOUR * 60;
  const close = CLOSE_HOUR * 60;
  const booked = db.prepare(`
    SELECT a.starts_at, s.duration_minutes AS durationMinutes
    FROM appointments a JOIN services s ON s.id = a.service_id
    WHERE a.starts_at >= ? AND a.starts_at < ? AND a.status != 'cancelled'
  `).all(`${date} 00:00`, `${date} 23:59`);
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  if (date < today) return [];
  const isToday = date === today;

  const slots = [];
  for (let start = open; start + duration <= close; start += SLOT_INTERVAL_MINUTES) {
    const end = start + duration;
    if (isToday && start <= now.getHours() * 60 + now.getMinutes()) continue;
    const overlaps = booked.some(({ starts_at, durationMinutes }) => {
      const bookedStart = toMinutes(starts_at.slice(11));
      return bookedStart !== null && start < bookedStart + durationMinutes && bookedStart < end;
    });
    if (!overlaps) {
      slots.push(`${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`);
    }
  }
  return slots;
}

function json(response, status, payload, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 32_768) {
      const error = new Error("Corpo da requisição muito grande.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    const error = new Error("Envie um JSON válido.");
    error.status = 400;
    throw error;
  }
}

function sessionCookie(value, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `admin_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function createSession() {
  const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const signature = createHmac("sha256", SESSION_SECRET).update(String(expires)).digest("hex");
  return `${expires}.${signature}`;
}

function hasAdminSession(request) {
  const cookie = request.headers.cookie || "";
  const token = cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith("admin_session="))?.slice("admin_session=".length);
  if (!token) return false;
  const [expires, signature] = token.split(".");
  if (!expires || !signature || !/^\d+$/.test(expires) || Number(expires) < Date.now() / 1000) return false;
  const expected = createHmac("sha256", SESSION_SECRET).update(expires).digest("hex");
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

const loginAttempts = new Map();
function passwordMatches(candidate) {
  const expected = createHash("sha256").update(ADMIN_PASSWORD).digest();
  const actual = createHash("sha256").update(candidate).digest();
  return timingSafeEqual(expected, actual);
}

async function serveStatic(response, pathname) {
  const routes = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/admin": ["admin.html", "text/html; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
    "/app.js": ["app.js", "text/javascript; charset=utf-8"],
    "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
    "/favicon.svg": ["favicon.svg", "image/svg+xml"],
  };
  const asset = routes[pathname];
  if (!asset) return false;
  const content = await readFile(path.join(PUBLIC_DIR, asset[0]));
  response.writeHead(200, {
    "Content-Type": asset[1],
    "Cache-Control": "no-cache",
  });
  response.end(content);
  return true;
}

const server = createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'self'; frame-ancestors 'none'");

  try {
    const url = new URL(request.url, "http://localhost");
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return json(response, 200, { ok: true });
    }
    if (pathname === "/api/services" && request.method === "GET") {
      return json(response, 200, services());
    }
    if (pathname === "/api/availability" && request.method === "GET") {
      const date = url.searchParams.get("date") || "";
      const serviceId = Number(url.searchParams.get("serviceId"));
      const slots = getAvailability(date, serviceId);
      if (!slots) return json(response, 400, { error: "Data ou serviço inválido." });
      return json(response, 200, { slots });
    }
    if (pathname === "/api/appointments" && request.method === "POST") {
      const body = await readJson(request);
      const customerName = typeof body.name === "string" ? body.name.trim() : "";
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      const phoneDigits = phone.replace(/\D/g, "");
      const serviceId = Number(body.serviceId);
      const date = typeof body.date === "string" ? body.date : "";
      const time = typeof body.time === "string" ? body.time : "";
      const note = typeof body.note === "string" ? body.note.trim() : "";
      const service = db.prepare("SELECT id FROM services WHERE id = ? AND active = 1").get(serviceId);

      if (customerName.length < 2 || customerName.length > 80) {
        return json(response, 400, { error: "Informe seu nome (de 2 a 80 caracteres)." });
      }
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        return json(response, 400, { error: "Informe um telefone válido." });
      }
      if (!service || !isValidDate(date) || toMinutes(time) === null || note.length > 500) {
        return json(response, 400, { error: "Confira os dados do agendamento." });
      }
      if (!getAvailability(date, serviceId)?.includes(time)) {
        return json(response, 409, { error: "Esse horário não está mais disponível. Escolha outro." });
      }
      const result = db.prepare(`
        INSERT INTO appointments (customer_name, phone, service_id, starts_at, note)
        VALUES (?, ?, ?, ?, ?)
      `).run(customerName, phone, serviceId, `${date} ${time}`, note);
      return json(response, 201, { id: Number(result.lastInsertRowid), message: "Horário solicitado com sucesso." });
    }
    if (pathname === "/api/admin/login" && request.method === "POST") {
      const ip = request.socket.remoteAddress || "unknown";
      const attempts = loginAttempts.get(ip);
      if (attempts && attempts.count >= 8 && Date.now() - attempts.since < 15 * 60_000) {
        return json(response, 429, { error: "Muitas tentativas. Tente novamente em alguns minutos." });
      }
      const body = await readJson(request);
      if (typeof body.password !== "string" || !passwordMatches(body.password)) {
        const current = loginAttempts.get(ip);
        loginAttempts.set(ip, current && Date.now() - current.since < 15 * 60_000
          ? { since: current.since, count: current.count + 1 }
          : { since: Date.now(), count: 1 });
        return json(response, 401, { error: "Senha incorreta." });
      }
      loginAttempts.delete(ip);
      return json(response, 200, { ok: true }, { "Set-Cookie": sessionCookie(createSession(), SESSION_TTL_SECONDS) });
    }
    if (pathname === "/api/admin/session" && request.method === "GET") {
      return json(response, 200, { authenticated: hasAdminSession(request) });
    }
    if (pathname.startsWith("/api/admin/")) {
      if (!hasAdminSession(request)) return json(response, 401, { error: "Faça login para continuar." });
      if (pathname === "/api/admin/logout" && request.method === "POST") {
        return json(response, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) });
      }
      if (pathname === "/api/admin/appointments" && request.method === "GET") {
        const date = url.searchParams.get("date") || "";
        if (date && !isValidDate(date)) return json(response, 400, { error: "Data inválida." });
        const rows = date
          ? db.prepare(`
              SELECT a.id, a.customer_name AS name, a.phone, a.starts_at AS startsAt,
                     a.status, a.note, s.name AS serviceName, s.duration_minutes AS durationMinutes
              FROM appointments a JOIN services s ON s.id = a.service_id
              WHERE substr(a.starts_at, 1, 10) = ?
              ORDER BY a.starts_at
            `).all(date)
          : db.prepare(`
              SELECT a.id, a.customer_name AS name, a.phone, a.starts_at AS startsAt,
                     a.status, a.note, s.name AS serviceName, s.duration_minutes AS durationMinutes
              FROM appointments a JOIN services s ON s.id = a.service_id
              WHERE substr(a.starts_at, 1, 10) >= date('now', 'localtime')
              ORDER BY a.starts_at
            `).all();
        return json(response, 200, rows);
      }
      const appointmentMatch = /^\/api\/admin\/appointments\/(\d+)$/.exec(pathname);
      if (appointmentMatch && request.method === "PATCH") {
        const body = await readJson(request);
        if (!["confirmed", "cancelled"].includes(body.status)) {
          return json(response, 400, { error: "Status inválido." });
        }
        const result = db.prepare("UPDATE appointments SET status = ? WHERE id = ?")
          .run(body.status, Number(appointmentMatch[1]));
        if (!result.changes) return json(response, 404, { error: "Agendamento não encontrado." });
        return json(response, 200, { ok: true });
      }
      return json(response, 404, { error: "Rota não encontrada." });
    }

    if (request.method === "GET" && await serveStatic(response, pathname)) return;
    return json(response, 404, { error: "Página não encontrada." });
  } catch (error) {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error(error);
    return json(response, status, { error: status >= 500 ? "Erro interno. Tente novamente." : error.message });
  }
});

server.listen(PORT, process.env.HOST || "0.0.0.0", () => {
  console.log(`Agenda da Barbearia disponível na porta ${PORT}`);
  if (!process.env.SESSION_SECRET) {
    console.warn("SESSION_SECRET não definida; sessões serão invalidadas ao reiniciar o servidor.");
  }
});
