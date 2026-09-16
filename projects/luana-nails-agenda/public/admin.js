const adminState = { overview: null };
const $ = (selector) => document.querySelector(selector);
const money = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const days = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Não foi possível concluir.');
  return body;
}

function displayDate(value) {
  const date = new Date(value);
  return `${date.toLocaleDateString('pt-BR', { timeZone: adminState.overview?.settings?.timezone || 'America/Fortaleza' })} · ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: adminState.overview?.settings?.timezone || 'America/Fortaleza' })}`;
}

function esc(value) { return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char])); }

function renderCalendar(status) {
  $('#calendarTitle').textContent = status.connected ? 'Google Calendar conectado' : 'Calendar ainda não conectado';
  $('#calendarDescription').textContent = status.connected ? `${status.account_email} · a disponibilidade é lida em tempo real.` : status.configured ? 'Conecte a conta profissional para liberar horários reais.' : 'Preencha o OAuth do Google nas variáveis do servidor para começar.';
  $('#connectCalendar').textContent = status.connected ? 'Reconectar Calendar →' : 'Conectar Google Calendar →';
  $('#connectCalendar').disabled = !status.configured;
}

function renderBookings(bookings) {
  const table = $('#bookingTable');
  table.innerHTML = '';
  if (!bookings.length) { table.innerHTML = '<tr><td colspan="5">Nenhum agendamento ativo nos próximos dias.</td></tr>'; return; }
  const serviceMap = new Map((adminState.overview.services || []).map((service) => [service.id, service.name]));
  bookings.forEach((booking) => {
    const row = document.createElement('tr');
    row.innerHTML = `<td>${esc(displayDate(booking.starts_at))}</td><td><strong>${esc(booking.client_name)}</strong><br><small>${esc(booking.client_phone)}</small></td><td>${esc(serviceMap.get(booking.service_id) || 'Serviço')}</td><td><span class="status-pill ${booking.status === 'pending' ? 'pending' : ''}">${esc(booking.status)}</span></td><td>${booking.status !== 'cancelled' ? `<button class="cancel-button" data-cancel="${esc(booking.id)}" type="button">Cancelar</button>` : ''}</td>`;
    table.appendChild(row);
  });
  table.querySelectorAll('[data-cancel]').forEach((button) => button.addEventListener('click', () => cancelBooking(button.dataset.cancel)));
}

function renderServices(services) {
  const container = $('#serviceAdminList');
  container.innerHTML = '';
  services.forEach((service) => {
    const row = document.createElement('div');
    row.className = 'service-admin-row';
    row.innerHTML = `<div class="service-admin-name"><strong>${esc(service.name)}</strong><small>${esc(service.category)}</small></div><label>Preço<input data-price value="${Math.round(Number(service.price_cents) / 100)}" type="number" min="0" step="1"></label><label>Duração<input data-duration value="${esc(service.duration_minutes)}" type="number" min="15" step="15"></label><label class="toggle-label"><input data-active type="checkbox" ${service.active ? 'checked' : ''}> ativo</label><button class="mini-button" data-save type="button">Salvar</button>`;
    row.querySelector('[data-save]').addEventListener('click', async () => {
      try {
        await request(`/api/admin/services/${service.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ price_cents: Number(row.querySelector('[data-price]').value) * 100, duration_minutes: Number(row.querySelector('[data-duration]').value), active: row.querySelector('[data-active]').checked }) });
        showFeedback('Serviço atualizado.');
      } catch (error) { showFeedback(error.message, true); }
    });
    container.appendChild(row);
  });
}

function renderHours(hours) {
  const container = $('#hoursAdminList');
  container.innerHTML = '';
  hours.forEach((hour) => {
    const row = document.createElement('div');
    row.className = 'hours-admin-row';
    row.innerHTML = `<div class="service-admin-name"><strong>${days[hour.weekday]}</strong><small>Dia ${hour.weekday}</small></div><label>Abre<input data-start type="time" value="${esc(String(hour.start_local).slice(0, 5))}"></label><label>Fecha<input data-end type="time" value="${esc(String(hour.end_local).slice(0, 5))}"></label><label class="toggle-label"><input data-active type="checkbox" ${hour.active ? 'checked' : ''}> aberto</label><button class="mini-button" data-save type="button">Salvar</button>`;
    row.querySelector('[data-save]').addEventListener('click', async () => {
      try {
        await request(`/api/admin/working-hours/${hour.weekday}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start_local: row.querySelector('[data-start]').value, end_local: row.querySelector('[data-end]').value, active: row.querySelector('[data-active]').checked }) });
        showFeedback('Horário atualizado.');
      } catch (error) { showFeedback(error.message, true); }
    });
    container.appendChild(row);
  });
}

async function loadOverview() {
  const body = await request('/api/admin/overview');
  adminState.overview = body;
  $('#bookingCount').textContent = body.bookings.length;
  renderCalendar(body.calendar);
  renderBookings(body.bookings);
  renderServices(body.services);
  renderHours(body.working_hours);
}

async function cancelBooking(id) {
  if (!window.confirm('Cancelar este agendamento?')) return;
  try { await request(`/api/admin/bookings/${id}/cancel`, { method: 'POST' }); showFeedback('Agendamento cancelado.'); await loadOverview(); }
  catch (error) { showFeedback(error.message, true); }
}

function showFeedback(message, error = false) { const element = $('#adminFeedback'); element.textContent = message; element.style.color = error ? '#a8544c' : '#52705a'; }

async function showDashboard() {
  $('#loginView').hidden = true;
  $('#dashboardView').hidden = false;
  $('#logoutButton').hidden = false;
  try { await loadOverview(); }
  catch (error) { showFeedback(error.message, true); if (/login|sessão|permissão/i.test(error.message)) showLogin(); }
}

function showLogin() { $('#loginView').hidden = false; $('#dashboardView').hidden = true; $('#logoutButton').hidden = true; }

async function init() {
  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('#loginButton'); const message = $('#loginMessage'); message.textContent = ''; button.disabled = true; button.textContent = 'Entrando…';
    try { const data = Object.fromEntries(new FormData(event.currentTarget).entries()); await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); await showDashboard(); }
    catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; button.innerHTML = 'Entrar no painel <span aria-hidden="true">→</span>'; }
  });
  $('#logoutButton').addEventListener('click', async () => { await request('/api/auth/logout', { method: 'POST' }).catch(() => {}); showLogin(); });
  $('#refreshButton').addEventListener('click', () => loadOverview().then(() => showFeedback('Agenda atualizada.')).catch((error) => showFeedback(error.message, true)));
  $('#connectCalendar').addEventListener('click', () => { window.location.href = '/auth/google/start'; });
  const params = new URLSearchParams(window.location.search);
  if (params.get('calendar') === 'connected') showFeedback('Google Calendar conectado.');
  const auth = await request('/api/auth/me').catch(() => ({ authenticated: false }));
  if (auth.authenticated) await showDashboard(); else showLogin();
}

document.addEventListener('DOMContentLoaded', init);
