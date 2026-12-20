import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let child;
let baseUrl;
let dataDir;

async function unusedPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function findOpenDate() {
  const date = new Date();
  for (let i = 1; i < 15; i += 1) {
    const candidate = new Date(date.getFullYear(), date.getMonth(), date.getDate() + i);
    if (candidate.getDay() >= 2 && candidate.getDay() <= 6) {
      return [
        candidate.getFullYear(),
        String(candidate.getMonth() + 1).padStart(2, "0"),
        String(candidate.getDate()).padStart(2, "0"),
      ].join("-");
    }
  }
  throw new Error("Could not find an open business day.");
}

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "agenda-barbearia-test-"));
  const port = await unusedPort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      ADMIN_PASSWORD: "test-password-for-suite",
      DB_PATH: path.join(dataDir, "test.sqlite"),
      PORT: String(port),
      SESSION_SECRET: "test-session-secret-with-sufficient-length",
    },
    stdio: "ignore",
  });
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Test server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Test server did not start.");
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("public booking blocks overlapping time slots and admin can manage appointments", async () => {
  const date = await findOpenDate();
  const slotsResponse = await fetch(`${baseUrl}/api/availability?date=${date}&serviceId=1`);
  assert.equal(slotsResponse.status, 200);
  assert.ok((await slotsResponse.json()).slots.includes("09:00"));

  const booking = {
    name: "Cliente Teste",
    phone: "11999999999",
    serviceId: "1",
    date,
    time: "09:00",
    note: "Preferência de acabamento",
  };
  const created = await fetch(`${baseUrl}/api/appointments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(booking),
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();

  const conflict = await fetch(`${baseUrl}/api/appointments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...booking, time: "09:30" }),
  });
  assert.equal(conflict.status, 409);

  const locked = await fetch(`${baseUrl}/api/admin/appointments?date=${date}`);
  assert.equal(locked.status, 401);
  const anonymousSession = await fetch(`${baseUrl}/api/admin/session`);
  assert.deepEqual(await anonymousSession.json(), { authenticated: false });

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-password-for-suite" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const activeSession = await fetch(`${baseUrl}/api/admin/session`, {
    headers: { Cookie: cookie },
  });
  assert.deepEqual(await activeSession.json(), { authenticated: true });

  const agenda = await fetch(`${baseUrl}/api/admin/appointments?date=${date}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(agenda.status, 200);
  const appointments = await agenda.json();
  assert.equal(appointments.length, 1);
  assert.equal(appointments[0].status, "pending");
  assert.equal(appointments[0].note, "Preferência de acabamento");

  const update = await fetch(`${baseUrl}/api/admin/appointments/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ status: "confirmed" }),
  });
  assert.equal(update.status, 200);
  const updatedAgenda = await fetch(`${baseUrl}/api/admin/appointments?date=${date}`, {
    headers: { Cookie: cookie },
  });
  assert.equal((await updatedAgenda.json())[0].status, "confirmed");
});

test("availability rejects invalid dates and returns no slots on closed weekdays", async () => {
  const invalidDate = await fetch(`${baseUrl}/api/availability?date=2026-02-30&serviceId=1`);
  assert.equal(invalidDate.status, 400);

  const monday = new Date();
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
  const date = [
    monday.getFullYear(),
    String(monday.getMonth() + 1).padStart(2, "0"),
    String(monday.getDate()).padStart(2, "0"),
  ].join("-");
  const closedDay = await fetch(`${baseUrl}/api/availability?date=${date}&serviceId=1`);
  assert.equal(closedDay.status, 200);
  assert.deepEqual((await closedDay.json()).slots, []);
});
