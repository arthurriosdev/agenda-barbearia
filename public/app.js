const serviceSelect = document.querySelector("#service");
const dateInput = document.querySelector("#date");
const timeSelect = document.querySelector("#time");
const bookingForm = document.querySelector("#booking-form");
const message = document.querySelector("#form-message");
const serviceList = document.querySelector("#service-list");

const today = new Date();
const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
dateInput.min = localDate;
dateInput.value = localDate;

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

async function loadServices() {
  const response = await fetch("/api/services");
  if (!response.ok) throw new Error("Não foi possível carregar os serviços.");
  const services = await response.json();
  serviceSelect.replaceChildren(new Option("Selecione um serviço", ""));
  serviceList.replaceChildren();

  for (const service of services) {
    serviceSelect.add(new Option(`${service.name} — ${money(service.priceCents)}`, service.id));
    const card = document.createElement("article");
    card.className = "service-card";
    const number = document.createElement("span");
    number.className = "service-number";
    number.textContent = String(service.id).padStart(2, "0");
    const name = document.createElement("h3");
    name.textContent = service.name;
    const description = document.createElement("p");
    description.textContent = service.description;
    const details = document.createElement("div");
    details.className = "service-details";
    const duration = document.createElement("span");
    duration.textContent = `${service.durationMinutes} min`;
    const price = document.createElement("b");
    price.textContent = money(service.priceCents);
    details.append(duration, price);
    card.append(number, name, description, details);
    serviceList.append(card);
  }
  if (!services.length) {
    serviceList.textContent = "Nenhum serviço disponível no momento.";
  }
}

async function loadAvailability() {
  timeSelect.disabled = true;
  timeSelect.replaceChildren(new Option("Buscando horários...", ""));
  if (!serviceSelect.value || !dateInput.value) {
    timeSelect.replaceChildren(new Option("Escolha serviço e data", ""));
    return;
  }
  try {
    const query = new URLSearchParams({ date: dateInput.value, serviceId: serviceSelect.value });
    const response = await fetch(`/api/availability?${query}`);
    const data = await response.json();
    timeSelect.replaceChildren();
    if (!response.ok) throw new Error(data.error || "Não foi possível buscar horários.");
    if (!data.slots.length) {
      timeSelect.add(new Option("Sem horários disponíveis", ""));
      return;
    }
    timeSelect.add(new Option("Selecione um horário", ""));
    data.slots.forEach((slot) => timeSelect.add(new Option(slot, slot)));
    timeSelect.disabled = false;
  } catch (error) {
    timeSelect.replaceChildren(new Option("Erro ao carregar horários", ""));
    message.textContent = error.message;
    message.className = "form-message is-error";
  }
}

serviceSelect.addEventListener("change", loadAvailability);
dateInput.addEventListener("change", loadAvailability);
bookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  message.textContent = "Enviando seu pedido...";
  message.className = "form-message";
  const formData = new FormData(bookingForm);
  const payload = Object.fromEntries(formData.entries());
  try {
    const response = await fetch("/api/appointments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não foi possível solicitar o horário.");
    bookingForm.reset();
    dateInput.value = localDate;
    message.textContent = "Pronto! Recebemos seu pedido. A equipe vai entrar em contato para confirmar.";
    message.className = "form-message is-success";
    await loadAvailability();
  } catch (error) {
    message.textContent = error.message;
    message.className = "form-message is-error";
    await loadAvailability();
  }
});

document.querySelector(".menu-toggle").addEventListener("click", (event) => {
  const nav = document.querySelector(".main-nav");
  const expanded = event.currentTarget.getAttribute("aria-expanded") === "true";
  event.currentTarget.setAttribute("aria-expanded", String(!expanded));
  nav.classList.toggle("nav-open", !expanded);
});

loadServices()
  .then(loadAvailability)
  .catch((error) => {
    serviceList.textContent = error.message;
    message.textContent = error.message;
    message.className = "form-message is-error";
  });
