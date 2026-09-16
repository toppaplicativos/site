import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const env = process.env;
const PORT = Number(env.PORT || 8080);
const NODE_ENV = env.NODE_ENV || 'development';
const IS_PRODUCTION = NODE_ENV === 'production';
const BUSINESS_TIMEZONE = env.BUSINESS_TIMEZONE || 'America/Fortaleza';
const REQUIRE_GOOGLE_CALENDAR = env.REQUIRE_GOOGLE_CALENDAR !== 'false';
const ALLOW_LOCAL_AVAILABILITY = env.ALLOW_LOCAL_AVAILABILITY === 'true';
const APP_BASE_URL = (env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const ASSET_BASE_URL = (env.PUBLIC_ASSET_BASE_URL || 'https://luana-nails-links.cybertoppworld.chatgpt.site/assets').replace(/\/$/, '');
const WHATSAPP_NUMBER = (env.WHATSAPP_NUMBER || '').replace(/\D/g, '');
const COOKIE_SECURE = IS_PRODUCTION;

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8'
};

class HttpError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function requireEnv(name) {
  if (!env[name]) throw new HttpError(503, `Configuração ausente: ${name}`);
  return env[name];
}

function supabaseBase() {
  return requireEnv('SUPABASE_URL').replace(/\/$/, '');
}

function supabaseServiceKey() {
  return requireEnv('SUPABASE_SERVICE_ROLE_KEY');
}

function supabaseAnonKey() {
  return requireEnv('SUPABASE_ANON_KEY');
}

function json(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...securityHeaders(),
    ...headers
  });
  res.end(body);
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  };
}

function html(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...securityHeaders(),
    ...headers
  });
  res.end(body);
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { Location: location, ...securityHeaders(), ...headers });
  res.end();
}

function sendError(res, error) {
  const status = error instanceof HttpError ? error.status : 500;
  if (!(error instanceof HttpError) || status >= 500) console.error(error);
  json(res, status, {
    error: status >= 500 ? 'Não foi possível concluir a operação.' : error.message,
    code: error.code || undefined,
    details: IS_PRODUCTION ? undefined : error.details || undefined
  });
}

async function readBody(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 64 * 1024) throw new HttpError(413, 'Requisição muito grande.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
}

function parseCookies(req) {
  const cookies = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function fromBase64url(value) {
  return Buffer.from(value, 'base64url');
}

function sessionSecret() {
  return requireEnv('SESSION_SECRET');
}

function sign(value) {
  return createHmac('sha256', sessionSecret()).update(value).digest('base64url');
}

function signedValue(value) {
  return `${value}.${sign(value)}`;
}

function verifySignedValue(value) {
  if (!value) return null;
  const index = value.lastIndexOf('.');
  if (index < 1) return null;
  const data = value.slice(0, index);
  const signature = value.slice(index + 1);
  const expected = sign(data);
  if (signature.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return data;
}

function cookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (COOKIE_SECURE) parts.push('Secure');
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join('; ');
}

function clearCookie(name) {
  return cookie(name, '', { maxAge: 0 });
}

function createSessionValue(accessToken, expiresIn = 3600) {
  const payload = base64url(JSON.stringify({
    accessToken,
    expiresAt: Date.now() + Math.max(60, Number(expiresIn) - 30) * 1000
  }));
  return signedValue(payload);
}

function readSession(req) {
  const data = verifySignedValue(parseCookies(req).luana_session);
  if (!data) return null;
  try {
    const session = JSON.parse(fromBase64url(data).toString('utf8'));
    if (!session.accessToken || session.expiresAt <= Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

function createStateValue(payload) {
  return signedValue(base64url(JSON.stringify(payload)));
}

function readStateValue(value) {
  const data = verifySignedValue(value);
  if (!data) return null;
  try {
    const payload = JSON.parse(fromBase64url(data).toString('utf8'));
    if (!payload.createdAt || Date.now() - payload.createdAt > 10 * 60 * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

function uuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function cleanText(value, max = 500) {
  return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);
}

function isValidDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
}

function isValidTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function pad(value) {
  return String(value).padStart(2, '0');
}

const dateTimeFormatters = new Map();
function formatter(options) {
  const key = JSON.stringify(options);
  if (!dateTimeFormatters.has(key)) dateTimeFormatters.set(key, new Intl.DateTimeFormat('en-US', options));
  return dateTimeFormatters.get(key);
}

function zonedParts(date) {
  const parts = formatter({
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const result = {};
  for (const part of parts) if (part.type !== 'literal') result[part.type] = Number(part.value);
  return result;
}

function weekdayAt(date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TIMEZONE, weekday: 'short' }).format(date);
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[name];
}

function localDateNow() {
  const parts = zonedParts(new Date());
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function localDateToUtc(dateValue, timeValue) {
  if (!isValidDate(dateValue) || !isValidTime(timeValue)) throw new HttpError(422, 'Data ou horário inválido.');
  const [year, month, day] = dateValue.split('-').map(Number);
  const [hour, minute] = timeValue.split(':').map(Number);
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = desired;
  for (let index = 0; index < 4; index += 1) {
    const actual = zonedParts(new Date(guess));
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second, 0);
    guess = desired - (actualAsUtc - guess);
  }
  return new Date(guess);
}

function addLocalDays(dateValue, amount) {
  const [year, month, day] = dateValue.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount, 12, 0, 0));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function localWeekday(dateValue) {
  return weekdayAt(localDateToUtc(dateValue, '12:00'));
}

function localTime(date) {
  const parts = zonedParts(date);
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

function localDateTimeLabel(date) {
  const parts = zonedParts(date);
  return `${pad(parts.day)}/${pad(parts.month)} às ${pad(parts.hour)}:${pad(parts.minute)}`;
}

function timeMinutes(value) {
  const [hours, minutes] = String(value).slice(0, 5).split(':').map(Number);
  return hours * 60 + minutes;
}

function queryParams(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, value);
  return params.toString();
}

async function supabaseRequest(endpoint, options = {}) {
  const response = await fetch(`${supabaseBase()}/rest/v1/${endpoint.replace(/^\//, '')}`, {
    method: options.method || 'GET',
    headers: {
      apikey: supabaseServiceKey(),
      Authorization: `Bearer ${supabaseServiceKey()}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...options.headers
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const raw = await response.text();
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
  if (!response.ok) {
    const error = new HttpError(response.status === 409 ? 409 : 502, body?.message || body?.hint || 'Erro no banco de dados.', body);
    error.code = body?.code;
    throw error;
  }
  return body;
}

async function authRequest(endpoint, options = {}) {
  const response = await fetch(`${supabaseBase()}/auth/v1/${endpoint.replace(/^\//, '')}`, {
    method: options.method || 'GET',
    headers: {
      apikey: supabaseAnonKey(),
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...options.headers
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const raw = await response.text();
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
  if (!response.ok) throw new HttpError(response.status === 400 ? 401 : 502, body?.msg || body?.message || 'Não foi possível autenticar.', body);
  return body;
}

async function currentUser(req) {
  const session = readSession(req);
  if (!session) return null;
  try {
    return await authRequest('user', { headers: { Authorization: `Bearer ${session.accessToken}` } });
  } catch {
    return null;
  }
}

function configuredAdminEmails() {
  return String(env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
}

async function adminForUser(user) {
  if (!user?.id || !uuid(user.id)) return null;
  const rows = await supabaseRequest(`/admin_users?${queryParams({
    user_id: `eq.${user.id}`,
    active: 'eq.true',
    select: 'user_id,email,role,active',
    limit: '1'
  })}`);
  if (rows?.[0]) return rows[0];
  const email = String(user.email || '').toLowerCase();
  if (!email || !configuredAdminEmails().includes(email)) return null;
  try {
    const created = await supabaseRequest('/admin_users', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: { user_id: user.id, email: user.email, role: 'owner', active: true }
    });
    return created?.[0] || { user_id: user.id, email: user.email, role: 'owner', active: true };
  } catch (error) {
    if (error.status !== 409) throw error;
    return { user_id: user.id, email: user.email, role: 'owner', active: true };
  }
}

async function requireAdmin(req) {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, 'Faça login para acessar o painel.');
  const admin = await adminForUser(user);
  if (!admin) throw new HttpError(403, 'Este usuário não tem permissão de administrador.');
  return { user, admin };
}

async function settings() {
  const rows = await supabaseRequest('/business_settings?select=*&limit=1');
  return rows?.[0] || {
    business_name: 'Luana Nails',
    timezone: BUSINESS_TIMEZONE,
    slot_interval_minutes: 30,
    booking_horizon_days: 60,
    buffer_minutes: 0
  };
}

async function activeServices() {
  return await supabaseRequest(`/services?${queryParams({
    active: 'eq.true',
    select: 'id,name,slug,category,description,price_cents,duration_minutes,sort_order',
    order: 'sort_order.asc,name.asc'
  })}`);
}

async function serviceById(id) {
  if (!uuid(id)) throw new HttpError(422, 'Serviço inválido.');
  const rows = await supabaseRequest(`/services?${queryParams({ id: `eq.${id}`, active: 'eq.true', select: '*', limit: '1' })}`);
  if (!rows?.[0]) throw new HttpError(404, 'Serviço não encontrado.');
  return rows[0];
}

function intervalOverlaps(start, end, intervals) {
  return intervals.some((interval) => new Date(interval.starts_at || interval.start) < end && new Date(interval.ends_at || interval.end) > start);
}

async function databaseBusy(start, end) {
  return await supabaseRequest(`/bookings?${queryParams({
    starts_at: `lt.${end.toISOString()}`,
    ends_at: `gt.${start.toISOString()}`,
    status: 'in.(pending,confirmed)',
    select: 'id,starts_at,ends_at'
  })}`);
}

async function blockedBusy(start, end) {
  return await supabaseRequest(`/blocked_periods?${queryParams({
    starts_at: `lt.${end.toISOString()}`,
    ends_at: `gt.${start.toISOString()}`,
    select: 'id,starts_at,ends_at,reason'
  })}`);
}

async function calendarConnection() {
  const rows = await supabaseRequest(`/calendar_connections?${queryParams({
    provider: 'eq.google',
    select: 'id,provider,calendar_id,account_email,refresh_token_encrypted,scopes,connected_at,updated_at,last_error',
    limit: '1'
  })}`);
  return rows?.[0] || null;
}

function encryptionKey() {
  const raw = env.TOKEN_ENCRYPTION_KEY || '';
  let key;
  if (/^[0-9a-f]{64}$/i.test(raw)) key = Buffer.from(raw, 'hex');
  else {
    try { key = Buffer.from(raw, 'base64'); } catch { key = null; }
  }
  if (!key || key.length !== 32) throw new HttpError(503, 'TOKEN_ENCRYPTION_KEY precisa ter 32 bytes.');
  return key;
}

function encrypt(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decrypt(value) {
  const [version, ivValue, tagValue, encryptedValue] = String(value || '').split(':');
  if (version !== 'v1' || !ivValue || !tagValue || !encryptedValue) throw new HttpError(503, 'Token do calendário inválido.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedValue, 'base64url')), decipher.final()]).toString('utf8');
}

function googleConfigured() {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
}

async function googleToken(connection) {
  if (!googleConfigured()) throw new HttpError(503, 'Google Calendar ainda não foi configurado no servidor.');
  const refreshToken = decrypt(connection.refresh_token_encrypted);
  const form = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new HttpError(502, 'Não foi possível renovar a conexão com o Google Calendar.', body);
  return body.access_token;
}

async function googleRequest(pathname, options = {}) {
  const response = await fetch(`https://www.googleapis.com/calendar/v3${pathname}`, options);
  const raw = await response.text();
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
  if (!response.ok) throw new HttpError(502, body?.error?.message || 'O Google Calendar recusou a operação.', body);
  return body;
}

async function googleBusy(start, end, connection) {
  const accessToken = await googleToken(connection);
  const body = await googleRequest('/freeBusy', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      timeZone: BUSINESS_TIMEZONE,
      items: [{ id: connection.calendar_id || 'primary' }]
    })
  });
  const errors = body?.calendars?.[connection.calendar_id || 'primary']?.errors;
  if (errors?.length) throw new HttpError(502, 'Não foi possível consultar a disponibilidade do Google Calendar.', errors);
  return body?.calendars?.[connection.calendar_id || 'primary']?.busy || [];
}

async function googleCreateEvent(connection, service, booking) {
  const accessToken = await googleToken(connection);
  const event = {
    summary: `Luana Nails · ${service.name} · ${booking.client_name}`,
    description: [
      `Cliente: ${booking.client_name}`,
      `Telefone: ${booking.client_phone}`,
      booking.client_email ? `Email: ${booking.client_email}` : '',
      booking.note ? `Observação: ${booking.note}` : '',
      'Origem: link da bio do Instagram'
    ].filter(Boolean).join('\n'),
    start: { dateTime: booking.starts_at, timeZone: BUSINESS_TIMEZONE },
    end: { dateTime: new Date(new Date(booking.starts_at).getTime() + service.duration_minutes * 60000).toISOString(), timeZone: BUSINESS_TIMEZONE },
    colorId: '4',
    reminders: { useDefault: true }
  };
  if (booking.client_email) event.attendees = [{ email: booking.client_email }];
  const params = new URLSearchParams({ sendUpdates: 'none' });
  return await googleRequest(`/calendars/${encodeURIComponent(connection.calendar_id || 'primary')}/events?${params}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(event)
  });
}

async function googleDeleteEvent(connection, eventId) {
  if (!eventId) return;
  const accessToken = await googleToken(connection);
  const params = new URLSearchParams({ sendUpdates: 'none' });
  await googleRequest(`/calendars/${encodeURIComponent(connection.calendar_id || 'primary')}/events/${encodeURIComponent(eventId)}?${params}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
}

async function availability(dateValue, serviceId) {
  if (!isValidDate(dateValue)) throw new HttpError(422, 'Escolha uma data válida.');
  const [config, service] = await Promise.all([settings(), serviceById(serviceId)]);
  const today = localDateNow();
  const maximum = addLocalDays(today, Number(config.booking_horizon_days || 60));
  if (dateValue < today || dateValue > maximum) {
    throw new HttpError(422, `A agenda permite datas entre ${today} e ${maximum}.`);
  }
  const weekday = localWeekday(dateValue);
  const workRows = await supabaseRequest(`/working_hours?${queryParams({ weekday: `eq.${weekday}`, active: 'eq.true', select: 'weekday,start_local,end_local,active', limit: '1' })}`);
  if (!workRows?.[0]) return { date: dateValue, service, slots: [], calendar: { connected: true, source: 'closed' }, message: 'Não atendemos neste dia.' };

  const start = localDateToUtc(dateValue, String(workRows[0].start_local).slice(0, 5));
  const workEnd = localDateToUtc(dateValue, String(workRows[0].end_local).slice(0, 5));
  const [booked, blocked, connection] = await Promise.all([databaseBusy(start, workEnd), blockedBusy(start, workEnd), calendarConnection()]);
  const calendar = { connected: Boolean(connection), account_email: connection?.account_email || null, source: connection ? 'google_calendar' : 'local' };
  if (REQUIRE_GOOGLE_CALENDAR && !connection && !ALLOW_LOCAL_AVAILABILITY) {
    return {
      date: dateValue,
      service,
      slots: [],
      calendar,
      setupRequired: true,
      message: 'A agenda online está em configuração. Tente novamente em alguns instantes.'
    };
  }

  let googleBlocked = [];
  if (connection) {
    try {
      googleBlocked = await googleBusy(start, workEnd, connection);
    } catch (error) {
      await supabaseRequest('/calendar_connections?provider=eq.google', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: { last_error: error.message }
      }).catch(() => {});
      throw error;
    }
  }

  const interval = Math.max(5, Number(config.slot_interval_minutes || 30));
  const occupied = [...booked, ...blocked, ...googleBlocked];
  const slots = [];
  const now = new Date();
  const occupancyMinutes = Number(service.duration_minutes || 60) + Number(config.buffer_minutes || 0);
  for (let cursor = new Date(start); cursor.getTime() + occupancyMinutes * 60000 <= workEnd.getTime(); cursor = new Date(cursor.getTime() + interval * 60000)) {
    const slotEnd = new Date(cursor.getTime() + occupancyMinutes * 60000);
    if (cursor <= now) continue;
    if (intervalOverlaps(cursor, slotEnd, occupied)) continue;
    slots.push({ start: cursor.toISOString(), end: new Date(cursor.getTime() + service.duration_minutes * 60000).toISOString(), label: localTime(cursor) });
  }
  return { date: dateValue, service, slots, calendar };
}

async function createBooking(body) {
  const serviceId = cleanText(body.service_id, 80);
  const dateValue = cleanText(body.date, 10);
  const timeValue = cleanText(body.time, 5);
  const clientName = cleanText(body.client_name, 120);
  const clientPhone = cleanText(body.client_phone, 40);
  const clientEmail = cleanText(body.client_email, 160);
  const note = cleanText(body.note, 500);
  const idempotencyKey = cleanText(body.idempotency_key, 100) || randomUUID();
  if (clientName.length < 2) throw new HttpError(422, 'Informe seu nome.');
  if (clientPhone.replace(/\D/g, '').length < 8) throw new HttpError(422, 'Informe um WhatsApp válido.');
  if (clientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) throw new HttpError(422, 'Informe um email válido ou deixe em branco.');
  if (!isValidDate(dateValue) || !isValidTime(timeValue)) throw new HttpError(422, 'Escolha data e horário.');
  const existing = await supabaseRequest(`/bookings?${queryParams({ idempotency_key: `eq.${idempotencyKey}`, select: 'id,status,starts_at,ends_at,google_event_id', limit: '1' })}`);
  if (existing?.[0]) {
    if (existing[0].status === 'confirmed') return { booking: existing[0], duplicate: true };
    throw new HttpError(409, 'Esta solicitação já está sendo processada. Aguarde um instante.');
  }
  const available = await availability(dateValue, serviceId);
  const selected = available.slots.find((slot) => slot.label === timeValue);
  if (!selected) throw new HttpError(409, 'Este horário acabou de ser ocupado. Escolha outro.');
  const config = await settings();
  const startsAt = new Date(selected.start);
  const endsAt = new Date(startsAt.getTime() + (Number(available.service.duration_minutes) + Number(config.buffer_minutes || 0)) * 60000);
  const connection = await calendarConnection();
  if (REQUIRE_GOOGLE_CALENDAR && !connection && !ALLOW_LOCAL_AVAILABILITY) throw new HttpError(503, 'A agenda ainda não está conectada ao Google Calendar.');

  let inserted;
  try {
    const rows = await supabaseRequest('/bookings', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        service_id: serviceId,
        client_name: clientName,
        client_phone: clientPhone,
        client_email: clientEmail || null,
        note,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        timezone: BUSINESS_TIMEZONE,
        status: 'pending',
        idempotency_key: idempotencyKey,
        source: 'instagram_bio'
      }
    });
    inserted = rows?.[0];
  } catch (error) {
    if (error.status === 409) throw new HttpError(409, 'Este horário acabou de ser ocupado. Escolha outro.');
    throw error;
  }
  if (!inserted) throw new HttpError(502, 'A reserva não foi criada.');

  let event = null;
  try {
    if (connection) event = await googleCreateEvent(connection, available.service, inserted);
    const rows = await supabaseRequest(`/bookings?id=eq.${inserted.id}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: { status: 'confirmed', google_event_id: event?.id || null }
    });
    const booking = rows?.[0] || { ...inserted, status: 'confirmed', google_event_id: event?.id || null };
    const whatsappText = `Olá, Luana! Acabei de agendar ${available.service.name} para ${localDateTimeLabel(startsAt)}. Meu nome é ${clientName}.`;
    return {
      booking,
      service: available.service,
      message: 'Agendamento confirmado com sucesso.',
      whatsapp_url: WHATSAPP_NUMBER ? `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappText)}` : null
    };
  } catch (error) {
    await supabaseRequest(`/bookings?id=eq.${inserted.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: 'failed' } }).catch(() => {});
    throw error;
  }
}

function publicConfig(config, connected) {
  return {
    business_name: config.business_name,
    timezone: config.timezone,
    booking_horizon_days: config.booking_horizon_days,
    asset_base_url: ASSET_BASE_URL,
    whatsapp_configured: Boolean(WHATSAPP_NUMBER),
    calendar_connected: Boolean(connected),
    require_calendar: REQUIRE_GOOGLE_CALENDAR && !ALLOW_LOCAL_AVAILABILITY
  };
}

async function adminOverview() {
  const [config, services, hours, connection] = await Promise.all([
    settings(),
    supabaseRequest(`/services?${queryParams({ select: 'id,name,category,price_cents,duration_minutes,active,sort_order', order: 'sort_order.asc,name.asc' })}`),
    supabaseRequest('/working_hours?select=weekday,start_local,end_local,active&order=weekday.asc'),
    calendarConnection()
  ]);
  const from = localDateToUtc(localDateNow(), '00:00');
  const to = localDateToUtc(addLocalDays(localDateNow(), 30), '23:59');
  const bookingsQuery = new URLSearchParams({
    starts_at: `gte.${from.toISOString()}`,
    ends_at: `lt.${to.toISOString()}`,
    status: 'in.(pending,confirmed)',
    select: 'id,service_id,client_name,client_phone,client_email,note,starts_at,ends_at,status,google_event_id,created_at',
    order: 'starts_at.asc'
  });
  const bookings = await supabaseRequest(`/bookings?${bookingsQuery}`);
  return {
    settings: publicConfig(config, connection),
    services,
    working_hours: hours,
    bookings,
    calendar: connection ? { connected: true, account_email: connection.account_email, calendar_id: connection.calendar_id, last_error: connection.last_error } : { connected: false }
  };
}

async function adminBookings(url) {
  const fromValue = isValidDate(url.searchParams.get('from')) ? url.searchParams.get('from') : localDateNow();
  const toValue = isValidDate(url.searchParams.get('to')) ? url.searchParams.get('to') : addLocalDays(fromValue, 30);
  const from = localDateToUtc(fromValue, '00:00');
  const to = localDateToUtc(toValue, '23:59');
  return await supabaseRequest(`/bookings?${queryParams({
    starts_at: `gte.${from.toISOString()}`,
    ends_at: `lte.${to.toISOString()}`,
    select: 'id,service_id,client_name,client_phone,client_email,note,starts_at,ends_at,status,google_event_id,created_at',
    order: 'starts_at.asc'
  })}`);
}

async function updateService(id, body) {
  if (!uuid(id)) throw new HttpError(422, 'Serviço inválido.');
  const patch = {};
  if (body.name !== undefined) patch.name = cleanText(body.name, 120);
  if (body.description !== undefined) patch.description = cleanText(body.description, 500);
  if (body.price_cents !== undefined) patch.price_cents = Math.max(0, Math.round(Number(body.price_cents)));
  if (body.duration_minutes !== undefined) patch.duration_minutes = Math.max(15, Math.round(Number(body.duration_minutes)));
  if (body.active !== undefined) patch.active = Boolean(body.active);
  if (body.sort_order !== undefined) patch.sort_order = Math.round(Number(body.sort_order));
  if (!Object.keys(patch).length) throw new HttpError(422, 'Nenhuma alteração enviada.');
  const rows = await supabaseRequest(`/services?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: patch });
  return rows?.[0] || null;
}

async function updateWorkingHour(weekday, body) {
  const day = Number(weekday);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new HttpError(422, 'Dia inválido.');
  const patch = {};
  if (body.start_local !== undefined) {
    if (!isValidTime(body.start_local)) throw new HttpError(422, 'Horário inicial inválido.');
    patch.start_local = body.start_local;
  }
  if (body.end_local !== undefined) {
    if (!isValidTime(body.end_local)) throw new HttpError(422, 'Horário final inválido.');
    patch.end_local = body.end_local;
  }
  if (body.active !== undefined) patch.active = Boolean(body.active);
  if (!Object.keys(patch).length) throw new HttpError(422, 'Nenhuma alteração enviada.');
  const rows = await supabaseRequest(`/working_hours?weekday=eq.${day}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: patch });
  return rows?.[0] || null;
}

async function cancelBooking(id) {
  if (!uuid(id)) throw new HttpError(422, 'Agendamento inválido.');
  const rows = await supabaseRequest(`/bookings?id=eq.${id}&select=*`);
  const booking = rows?.[0];
  if (!booking) throw new HttpError(404, 'Agendamento não encontrado.');
  const connection = await calendarConnection();
  if (connection && booking.google_event_id) await googleDeleteEvent(connection, booking.google_event_id).catch(() => {});
  const updated = await supabaseRequest(`/bookings?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { status: 'cancelled' } });
  return updated?.[0] || { ...booking, status: 'cancelled' };
}

async function startGoogleOAuth(req, res) {
  const { user } = await requireAdmin(req);
  if (!googleConfigured()) throw new HttpError(503, 'Preencha as variáveis do Google Cloud no VPS antes de conectar.');
  const nonce = randomBytes(24).toString('hex');
  const state = createStateValue({ nonce, userId: user.id, createdAt: Date.now() });
  const query = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/calendar',
    state
  });
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${query}`, { 'Set-Cookie': cookie('luana_google_state', state, { maxAge: 600 }) });
}

async function finishGoogleOAuth(req, res, url) {
  const state = readStateValue(url.searchParams.get('state'));
  const stateCookie = readStateValue(parseCookies(req).luana_google_state);
  if (!state || !stateCookie || state.nonce !== stateCookie.nonce || state.userId !== stateCookie.userId) throw new HttpError(400, 'Estado OAuth inválido ou expirado.');
  const user = await currentUser(req);
  if (!user || user.id !== state.userId || !(await adminForUser(user))) throw new HttpError(403, 'Sessão administrativa inválida.');
  const code = url.searchParams.get('code');
  if (!code) throw new HttpError(400, 'Autorização do Google não concluída.');
  const form = new URLSearchParams({ code, client_id: requireEnv('GOOGLE_CLIENT_ID'), client_secret: requireEnv('GOOGLE_CLIENT_SECRET'), redirect_uri: requireEnv('GOOGLE_REDIRECT_URI'), grant_type: 'authorization_code' });
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokens.refresh_token) throw new HttpError(502, 'O Google não retornou um refresh token. Tente conectar novamente.', tokens);
  const profileResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const profile = await profileResponse.json().catch(() => ({}));
  const stored = await supabaseRequest('/calendar_connections?on_conflict=provider', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: {
      provider: 'google',
      calendar_id: 'primary',
      account_email: profile.email || 'Conta Google conectada',
      refresh_token_encrypted: encrypt(tokens.refresh_token),
      scopes: 'https://www.googleapis.com/auth/calendar',
      last_error: null
    }
  });
  if (!stored?.[0]) throw new HttpError(502, 'A conexão não foi salva.');
  redirect(res, '/admin/?calendar=connected', { 'Set-Cookie': clearCookie('luana_google_state') });
}

async function api(req, res, url) {
  const pathname = url.pathname;
  if (req.method === 'GET' && pathname === '/api/config') {
    const [config, connection] = await Promise.all([settings(), calendarConnection()]);
    return json(res, 200, publicConfig(config, connection));
  }
  if (req.method === 'GET' && pathname === '/api/services') return json(res, 200, { services: await activeServices() });
  if (req.method === 'GET' && pathname === '/api/availability') {
    const result = await availability(url.searchParams.get('date'), url.searchParams.get('service_id'));
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/bookings') return json(res, 201, await createBooking(await readBody(req)));
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readBody(req);
    const email = cleanText(body.email, 160).toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) throw new HttpError(422, 'Informe email e senha.');
    const session = await authRequest('token?grant_type=password', { method: 'POST', body: { email, password } });
    const user = await authRequest('user', { headers: { Authorization: `Bearer ${session.access_token}` } });
    const admin = await adminForUser(user);
    if (!admin) throw new HttpError(403, 'Este email não está autorizado no painel.');
    return json(res, 200, { user: { id: user.id, email: user.email }, admin }, { 'Set-Cookie': cookie('luana_session', createSessionValue(session.access_token, session.expires_in), { maxAge: Math.max(60, Number(session.expires_in || 3600)) }) });
  }
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const user = await currentUser(req);
    const admin = user ? await adminForUser(user) : null;
    return json(res, 200, { authenticated: Boolean(user && admin), user: user ? { id: user.id, email: user.email } : null, admin });
  }
  if (req.method === 'POST' && pathname === '/api/auth/logout') return json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie('luana_session') });
  if (pathname.startsWith('/api/admin/')) {
    await requireAdmin(req);
    if (req.method === 'GET' && pathname === '/api/admin/overview') return json(res, 200, await adminOverview());
    if (req.method === 'GET' && pathname === '/api/admin/bookings') return json(res, 200, { bookings: await adminBookings(url) });
    const serviceMatch = pathname.match(/^\/api\/admin\/services\/([^/]+)$/);
    if (req.method === 'PATCH' && serviceMatch) return json(res, 200, { service: await updateService(serviceMatch[1], await readBody(req)) });
    const hoursMatch = pathname.match(/^\/api\/admin\/working-hours\/(\d)$/);
    if (req.method === 'PATCH' && hoursMatch) return json(res, 200, { working_hours: await updateWorkingHour(hoursMatch[1], await readBody(req)) });
    const cancelMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) return json(res, 200, { booking: await cancelBooking(cancelMatch[1]) });
    if (req.method === 'GET' && pathname === '/api/admin/calendar/status') {
      const connection = await calendarConnection();
      return json(res, 200, { configured: googleConfigured(), connected: Boolean(connection), account_email: connection?.account_email || null, last_error: connection?.last_error || null });
    }
  }
  throw new HttpError(404, 'Rota não encontrada.');
}

async function staticFile(res, fileName) {
  const safeName = fileName === '/' ? 'index.html' : fileName.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, safeName);
  if (!resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) throw new HttpError(404, 'Arquivo não encontrado.');
  let body;
  try { body = await readFile(resolved); } catch { throw new HttpError(404, 'Arquivo não encontrado.'); }
  const extension = path.extname(resolved).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[extension] || 'application/octet-stream', 'Cache-Control': extension === '.html' ? 'no-store' : 'public, max-age=3600', ...securityHeaders() });
  res.end(body);
}

async function route(req, res) {
  const url = new URL(req.url, APP_BASE_URL);
  try {
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { status: 'ok', service: 'luana-nails-agenda', google_configured: googleConfigured(), supabase_configured: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) });
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method === 'GET' && url.pathname === '/auth/google/start') return await startGoogleOAuth(req, res);
    if (req.method === 'GET' && url.pathname === '/auth/google/callback') return await finishGoogleOAuth(req, res, url);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/admin' || url.pathname === '/admin/')) return await staticFile(res, url.pathname.startsWith('/admin') ? 'admin.html' : 'index.html');
    if (req.method === 'GET') return await staticFile(res, url.pathname);
    throw new HttpError(405, 'Método não permitido.');
  } catch (error) {
    sendError(res, error);
  }
}

const server = createServer(route);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Luana Nails Agenda ouvindo na porta ${PORT}`);
});
