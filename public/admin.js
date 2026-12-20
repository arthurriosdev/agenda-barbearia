const loginPanel = document.querySelector("#login-panel");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const dateInput = document.querySelector("#agenda-date");
const list = document.querySelector("#appointment-list");
const summary = document.querySelector("#agenda-summary");

const today = new Date();
const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
dateInput.value = todayString;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Algo deu errado.");
  return data;
}

function showDashboard() {
  loginPanel.classList.add("hidden");
  dashboard.classList.remove("hidden");
  loadAppointments();
}

function labelStatus(status) {
  return ({ pending: "Aguardando", confirmed: "Confirmado", cancelled: "Cancelado" })[status] || status;
}

function renderAppointments(appointments) {
  list.replaceChildren();
  const active = appointments.filter((appointment) => appointment.status !== "cancelled");
  summary.textContent = `${active.length} ${active.length === 1 ? "horário ativo" : "horários ativos"} · ${appointments.filter((a) => a.status === "pending").length} aguardando confirmação`;
  if (!appointments.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Nenhum agendamento para esta data.";
    list.append(empty);
    return;
  }
  for (const appointment of appointments) {
    const card = document.createElement("article");
    card.className = "appointment-card";
    const time = document.createElement("time");
    time.className = "appointment-time";
    time.textContent = appointment.startsAt.slice(11);
    const details = document.createElement("div");
    details.className = "appointment-details";
    const name = document.createElement("h3");
    name.textContent = appointment.name;
    const service = document.createElement("p");
    service.textContent = `${appointment.serviceName} · ${appointment.durationMinutes} min`;
    const phone = document.createElement("a");
    phone.href = `tel:${appointment.phone.replace(/[^\d+]/g, "")}`;
    phone.textContent = appointment.phone;
    details.append(name, service, phone);
    if (appointment.note) {
      const note = document.createElement("p");
      note.className = "appointment-note";
      note.textContent = `Observação: ${appointment.note}`;
      details.append(note);
    }
    const status = document.createElement("span");
    status.className = `status status-${appointment.status}`;
    status.textContent = labelStatus(appointment.status);
    const actions = document.createElement("div");
    actions.className = "appointment-actions";
    if (appointment.status === "pending") {
      const confirm = document.createElement("button");
      confirm.className = "button button-small button-gold";
      confirm.textContent = "Confirmar";
      confirm.addEventListener("click", () => updateStatus(appointment.id, "confirmed"));
      actions.append(confirm);
    }
    if (appointment.status !== "cancelled") {
      const cancel = document.createElement("button");
      cancel.className = "button button-small button-outline";
      cancel.textContent = "Cancelar";
      cancel.addEventListener("click", () => updateStatus(appointment.id, "cancelled"));
      actions.append(cancel);
    }
    card.append(time, details, status, actions);
    list.append(card);
  }
}

async function loadAppointments() {
  list.textContent = "Carregando agenda...";
  try {
    const query = new URLSearchParams({ date: dateInput.value });
    renderAppointments(await api(`/api/admin/appointments?${query}`));
  } catch (error) {
    if (error.message.includes("login")) {
      loginPanel.classList.remove("hidden");
      dashboard.classList.add("hidden");
      return;
    }
    list.textContent = error.message;
  }
}

async function updateStatus(id, status) {
  try {
    await api(`/api/admin/appointments/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await loadAppointments();
  } catch (error) {
    window.alert(error.message);
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginMessage.textContent = "Verificando...";
  loginMessage.className = "form-message";
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: document.querySelector("#password").value }),
    });
    loginForm.reset();
    showDashboard();
  } catch (error) {
    loginMessage.textContent = error.message;
    loginMessage.className = "form-message is-error";
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", { method: "POST" });
    dashboard.classList.add("hidden");
    loginPanel.classList.remove("hidden");
  } catch (error) {
    window.alert(error.message);
  }
});

document.querySelector("#today-button").addEventListener("click", () => {
  dateInput.value = todayString;
  loadAppointments();
});
dateInput.addEventListener("change", loadAppointments);

api("/api/admin/session")
  .then(({ authenticated }) => {
    if (authenticated) showDashboard();
  })
  .catch((error) => {
    loginMessage.textContent = error.message;
    loginMessage.className = "form-message is-error";
  });
