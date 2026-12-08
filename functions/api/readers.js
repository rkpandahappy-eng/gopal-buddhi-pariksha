// Players' feedback from the game (no sign-in), plus the admin's view of it.
// Stored in Cloudflare D1 (binding DB, free plan).
//
//   POST /api/feedback                 {lang: or|en, where, message, app}
//   GET  /api/admin/feedback           (admin) newest messages
//   POST /api/admin/feedback/delete    (admin) {ids: [1, 2]}
//
// No names, emails or device ids are stored. To stop flooding, the player's
// IP address is turned into a scrambled code that changes every hour; the
// code is deleted after about two hours.

const LANGS = ['or', 'en'];
const MAX_BODY = 6000;
const MAX_MESSAGE = 1000;
const LIMIT_PER_HOUR = 6;

export class ReaderError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

let tablesReady = false;
export function resetForTests() {
  tablesReady = false;
}

async function db(env) {
  if (!env.DB) throw new ReaderError(503, 'db_missing');
  if (!tablesReady) {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lang TEXT NOT NULL, place TEXT,
        message TEXT NOT NULL, app TEXT, created TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS hits (
        who TEXT NOT NULL, hour INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (who, hour))`),
    ]);
    tablesReady = true;
  }
  return env.DB;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ReaderError(413, 'too_large');
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch { /* fall through */ }
  throw new ReaderError(400, 'bad_request');
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Counts this player's messages for the hour; false when over the limit. */
async function allowed(DB, request, now) {
  const hour = Math.floor(now / 3600e3);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const who = (await sha256hex(`${ip}|${hour}|gopal-buddhi-pariksha`)).slice(0, 20);
  await DB.prepare('DELETE FROM hits WHERE hour < ?').bind(hour - 1).run();
  const row = await DB.prepare(
    `INSERT INTO hits (who, hour, n) VALUES (?, ?, 1)
     ON CONFLICT (who, hour) DO UPDATE SET n = n + 1 RETURNING n`,
  ).bind(who, hour).first();
  return row.n <= LIMIT_PER_HOUR;
}

/** Handles the players' route; returns null for any other route. */
export async function readerRoute(route, request, env, now = Date.now()) {
  if (route === 'feedback' && request.method === 'POST') {
    const body = await readBody(request);
    const lang = String(body.lang || '');
    if (!LANGS.includes(lang)) throw new ReaderError(400, 'bad_lang');
    const message = clean(body.message, MAX_MESSAGE + 1);
    if (message.length < 2) throw new ReaderError(400, 'empty_message');
    if (message.length > MAX_MESSAGE) throw new ReaderError(413, 'message_too_long');
    const DB = await db(env);
    if (!(await allowed(DB, request, now))) throw new ReaderError(429, 'slow_down');
    await DB.prepare(
      'INSERT INTO feedback (lang, place, message, app, created) VALUES (?, ?, ?, ?, ?)',
    ).bind(lang, clean(body.where, 80) || null, message, clean(body.app, 20) || null,
      new Date(now).toISOString()).run();
    return json({ ok: true });
  }
  return null;
}

/** The admin's routes (the caller has already checked the sign-in). */
export async function adminReaderRoute(route, request, env) {
  if (route === 'admin/feedback' && request.method === 'GET') {
    const DB = await db(env);
    const messages = (await DB.prepare(
      'SELECT id, lang, place, message, app, created FROM feedback ORDER BY id DESC LIMIT 300',
    ).all()).results;
    return json({ messages });
  }
  if (route === 'admin/feedback/delete' && request.method === 'POST') {
    const body = await readBody(request);
    const ids = [].concat(body.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
    if (!ids.length) throw new ReaderError(400, 'nothing_to_delete');
    const DB = await db(env);
    await DB.prepare(`DELETE FROM feedback WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
    return json({ deleted: ids.length });
  }
  return null;
}
