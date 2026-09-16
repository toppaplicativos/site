const state = {
  config: null,
  services: [],
  service: null,
  date: null,
  time: null,
  availability: null
};

const $ = (selector) => document.querySelector(selector);
const money = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function dateValue(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function formatDay(value) {
  const date = new Date(`${value}T12:00:00`);
  return { weekday: new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }).format(date).replace('.', ''), day: date.getDate(), month: new Intl.DateTimeFormat('pt-BR', { month: 'short' }).format(date).replace('.', '') };
}

function iconClock() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5"/></svg>';
}

function renderServices() {
  const list = $('#serviceList');
  list.innerHTML = '';
  state.services.forEach((service) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = `service-option${state.service?.id === service.id ? ' selected' : ''}`;
    option.innerHTML = `<span><span class="service-name">${escapeHtml(service.name)}</span><span class="service-meta">${iconClock()} ${service.duration_minutes} min · ${escapeHtml(service.category)}</span></span><span class="service-price">${money(service.price_cents)}</span>`;
    option.addEventListener('click', () => selectService(service));
    list.appendChild(option);
  });
}

function renderDates() {
  const strip = $('#dateStrip');
  strip.innerHTML = '';
  const today = new Date();
  for (let index = 0; index < 14; index += 1) {
    const date = new Date(today);
    date.setHours(12, 0, 0, 0);
    date.setDate(today.getDate() + index);
    const value = dateValue(date);
    const label = formatDay(value);
    const option = document.createElement('button');
    option.type = 'button';
    option.className = `date-option${state.date === value ? ' selected' : ''}`;
    option.innerHTML = `<small>${index === 0 ? 'hoje' : label.weekday}</small><strong>${label.day}</strong><span>${label.month}</span>`;
    option.addEventListener('click', () => selectDate(value));
    strip.appendChild(option);
  }
}

function renderSummary() {
  const summary = $('#selectedSummary');
  if (!state.service || !state.date || !state.time) {
    summary.innerHTML = '<span>Escolha um serviço e horário para continuar.</span>';
    return;
  }
  const day = formatDay(state.date);
  summary.innerHTML = `<div><span>Seu horário</span><strong>${escapeHtml(state.service.name)}</strong><span>${day.day} de ${day.month} às ${escapeHtml(state.time)}</span></div><button type="button" id="changeSlot">Alterar</button>`;
  $('#changeSlot').addEventListener('click', () => document.querySelector('[data-step="date"]').scrollIntoView({ behavior: 'smooth', block: 'center' }));
}

async function selectService(service) {
  state.service = service;
  state.time = null;
  renderServices();
  if (!state.date) state.date = dateValue(new Date());
  renderDates();
  renderSummary();
  await loadAvailability();
  document.querySelector('[data-step="date"]').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function selectDate(value) {
  state.date = value;
  state.time = null;
  renderDates();
  renderSummary();
  if (state.service) await loadAvailability();
}

async function loadAvailability() {
  if (!state.service || !state.date) return;
  const status = $('#availabilityStatus');
  const grid = $('#slotGrid');
  status.className = 'availability-status';
  status.textContent = 'Consultando horários disponíveis…';
  grid.innerHTML = '';
  try {
    const response = await fetch(`/api/availability?date=${encodeURIComponent(state.date)}&service_id=${encodeURIComponent(state.service.id)}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Não foi possível consultar a agenda.');
    state.availability = body;
    if (body.setupRequired) {
      status.className = 'availability-status';
      status.textContent = body.message;
      grid.innerHTML = '<div class="empty-state">A agenda será liberada assim que o calendário profissional estiver conectado. Se você já fez a conexão, atualize esta página.</div>';
      return;
    }
    if (!body.slots?.length) {
      status.textContent = body.message || 'Não há horários livres para esta data. Escolha outra opção.';
      grid.innerHTML = '<div class="empty-state">Nenhum horário disponível neste dia. Tente outra data para encontrar o melhor momento.</div>';
      return;
    }
    status.className = 'availability-status success';
    status.textContent = `${body.slots.length} horários livres${body.calendar?.connected ? ' · calendário atualizado' : ''}.`;
    body.slots.forEach((slot) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `slot${state.time === slot.label ? ' selected' : ''}`;
      button.textContent = slot.label;
      button.addEventListener('click', () => {
        state.time = slot.label;
        document.querySelectorAll('.slot').forEach((item) => item.classList.remove('selected'));
        button.classList.add('selected');
        renderSummary();
        document.querySelector('[data-step="form"]').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      grid.appendChild(button);
    });
  } catch (error) {
    status.className = 'availability-status error';
    status.textContent = error.message;
    grid.innerHTML = '<div class="empty-state">Atualize a página ou tente novamente em alguns instantes.</div>';
  }
}

async function submitBooking(event) {
  event.preventDefault();
  const message = $('#formMessage');
  const submit = $('#submitButton');
  message.textContent = '';
  if (!state.service || !state.date || !state.time) {
    message.textContent = 'Escolha o serviço, a data e o horário antes de confirmar.';
    return;
  }
  const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries());
  payload.service_id = state.service.id;
  payload.date = state.date;
  payload.time = state.time;
  payload.idempotency_key = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  submit.disabled = true;
  submit.textContent = 'Confirmando…';
  try {
    const response = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Não foi possível confirmar o agendamento.');
    const day = formatDay(state.date);
    $('#successText').textContent = `${state.service.name} · ${day.day} de ${day.month} às ${state.time}. Seu horário foi reservado com sucesso.`;
    const whatsapp = $('#whatsappButton');
    if (body.whatsapp_url) { whatsapp.href = body.whatsapp_url; whatsapp.hidden = false; }
    else whatsapp.hidden = true;
    $('#successModal').hidden = false;
    document.body.style.overflow = 'hidden';
    event.currentTarget.reset();
  } catch (error) {
    message.textContent = error.message;
    await loadAvailability();
  } finally {
    submit.disabled = false;
    submit.innerHTML = 'Confirmar agendamento <span aria-hidden="true">→</span>';
  }
}

function closeModal() {
  $('#successModal').hidden = true;
  document.body.style.overflow = '';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}

async function init() {
  try {
    const [configResponse, servicesResponse] = await Promise.all([fetch('/api/config'), fetch('/api/services')]);
    const config = await configResponse.json();
    const servicesBody = await servicesResponse.json();
    if (!configResponse.ok || !servicesResponse.ok) throw new Error('Não foi possível carregar a agenda.');
    state.config = config;
    state.services = servicesBody.services || [];
    state.date = dateValue(new Date());
    if (config.asset_base_url) {
      $('#brandLogo').src = `${config.asset_base_url}/logo-luana-nails.png`;
      $('#heroImage').src = `${config.asset_base_url}/servico-natural.jpeg`;
    }
    document.title = `${config.business_name || 'Luana Nails'} · Agendamento`;
    renderServices();
    renderDates();
    if (state.services[0]) await selectService(state.services[0]);
    else $('#serviceList').innerHTML = '<div class="empty-state">Nenhum serviço está disponível no momento.</div>';
  } catch (error) {
    $('#serviceList').innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    $('#availabilityStatus').textContent = 'A agenda está temporariamente indisponível.';
  }
  $('#bookingForm').addEventListener('submit', submitBooking);
  $('#closeSuccess').addEventListener('click', closeModal);
  $('#newBooking').addEventListener('click', () => { closeModal(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  $('#successModal').addEventListener('click', (event) => { if (event.target.id === 'successModal') closeModal(); });
}

document.addEventListener('DOMContentLoaded', init);
