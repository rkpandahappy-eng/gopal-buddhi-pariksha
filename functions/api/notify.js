// Notifications to players' phones, sent from the admin panel through
// Firebase Cloud Messaging (free).
//
//   GET  /api/admin/notifications   (admin) {ready, next_allowed, list}
//   POST /api/admin/notify          (admin) {title:{or,en}, body:{or,en}, open, test}
//
// The game puts every phone in the topic of its language (pariksha_lang_or /
// pariksha_lang_en); debug builds also join "pariksha_test". The Odia text goes to
// pariksha_lang_or and the English text to pariksha_lang_en; "test" sends both to
// the test topic only. The "pariksha_" prefix matters: this game shares its Firebase
// project with the Bengali game, whose phones are in lang_bn / lang_en / all / test.
const TOPIC = 'pariksha_';
//
// Needs the Worker secret FIREBASE_SERVICE_ACCOUNT: the whole JSON key file
// from Firebase → Project settings → Service accounts → Generate new private key.
// The key never leaves Cloudflare; this file only uses it to get a short-lived
// sending token from Google.

import { ReaderError } from './readers.js';

const OPEN = ['home', 'daily', 'riddles', 'king', 'brain', 'stories', 'cases', 'event'];
const MAX_TITLE = 65;
const MAX_BODY = 240;
const GAP_HOURS = 6; // at least this long between notifications to everyone

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

let ready = false;
async function db(env) {
  if (!env.DB) throw new ReaderError(503, 'db_missing');
  if (!ready) {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created TEXT NOT NULL, test INTEGER NOT NULL,
      title_or TEXT, title_en TEXT, body_or TEXT, body_en TEXT, open TEXT, result TEXT)`).run();
    ready = true;
  }
  return env.DB;
}

function serviceAccount(env) {
  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '');
    if (sa.client_email && sa.private_key && sa.project_id) return sa;
  } catch { /* fall through */ }
  return null;
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

let token = null; // {value, until}

/** A short-lived Google token allowed to send Firebase messages. */
async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (token && token.until > now + 60) return token.value;
  const head = b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlText(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${head}.${claims}.${b64url(sig)}`,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new ReaderError(502, 'firebase_sign_in_failed');
  token = { value: data.access_token, until: now + (data.expires_in || 3600) };
  return token.value;
}

async function sendOne(sa, bearer, topic, title, body, open) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
    body: JSON.stringify({
      message: {
        topic,
        notification: { title, body },
        data: { open },
        android: { priority: 'HIGH', notification: { channel_id: 'news' } },
      },
    }),
  });
  if (res.ok) return 'ok';
  const err = await res.json().catch(() => ({}));
  return `error ${res.status} ${err.error?.status || ''}`.trim();
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

async function nextAllowed(DB) {
  const last = await DB.prepare(
    "SELECT created FROM notifications WHERE test = 0 AND result LIKE '%ok%' ORDER BY id DESC LIMIT 1",
  ).first();
  if (!last) return null;
  const t = Date.parse(last.created) + GAP_HOURS * 3600e3;
  return t > Date.now() ? new Date(t).toISOString() : null;
}

/** The admin's notification routes (the caller has checked the sign-in). */
export async function adminNotifyRoute(route, request, env) {
  if (route === 'admin/notifications' && request.method === 'GET') {
    const DB = await db(env);
    const list = (await DB.prepare(
      'SELECT id, created, test, title_or, title_en, body_or, body_en, open, result FROM notifications ORDER BY id DESC LIMIT 100',
    ).all()).results;
    return json({ ready: Boolean(serviceAccount(env)), next_allowed: await nextAllowed(DB), list });
  }
  if (route === 'admin/notify' && request.method === 'POST') {
    const sa = serviceAccount(env);
    if (!sa) throw new ReaderError(503, 'firebase_key_missing');
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new ReaderError(400, 'bad_request');
    const t = { or: clean(body.title?.or, MAX_TITLE), en: clean(body.title?.en, MAX_TITLE) };
    const b = { or: clean(body.body?.or, MAX_BODY), en: clean(body.body?.en, MAX_BODY) };
    const open = OPEN.includes(body.open) ? body.open : 'home';
    const test = body.test === true;
    const langs = ['or', 'en'].filter((l) => t[l] && b[l]);
    if (!langs.length) throw new ReaderError(400, 'empty_message');
    const DB = await db(env);
    if (!test) {
      const wait = await nextAllowed(DB);
      if (wait) return json({ error: 'too_soon', next_allowed: wait }, 429);
    }
    const bearer = await accessToken(sa);
    const results = {};
    for (const l of langs) {
      results[l] = await sendOne(sa, bearer, test ? `${TOPIC}test` : `${TOPIC}lang_${l}`, t[l], b[l], open);
    }
    const result = langs.map((l) => `${l}: ${results[l]}`).join(', ');
    await DB.prepare(
      `INSERT INTO notifications (created, test, title_or, title_en, body_or, body_en, open, result)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(new Date().toISOString(), test ? 1 : 0, t.or, t.en, b.or, b.en, open, result).run();
    const ok = Object.values(results).every((r) => r === 'ok');
    return json({ ok, result }, ok ? 200 : 502);
  }
  return null;
}
