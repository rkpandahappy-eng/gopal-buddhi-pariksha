// Gopal Buddhi Pariksha admin panel: add online content to the game and read
// players' feedback. Everything is saved to GitHub (levels/*.json, pictures
// in pics/) through /api/publish; the game downloads it from GitHub Pages.
//   King / Brain   extra quiz levels after the built-in ones
//   Daily          a riddle for chosen days (replaces the built-in daily riddle)
//   Map riddles    new levels for the main riddle map (one extra world)
//   Stories        new branching stories (4 pictures each)
//   Events         festival levels that can be played only between two dates
//   News           a message shown once on the home screen

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const PER_LEVEL = 10;
// Levels already inside the app; online levels are numbered after these.
const MODES = {
  king: { name: 'Outsmart the King', builtIn: 30, file: 'levels/king.json',
    court: { or: 'ନୂଆ ଦରବାର', en: 'New Court' } },
  brain: { name: 'Brain Challenge', builtIn: 20, file: 'levels/brain.json',
    court: { or: 'ନୂଆ ପ୍ରଶ୍ନ', en: 'New Puzzles' } },
};

/** Escape text for HTML. */
const h = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let S = null; // { repo, sha, data: { king: {...}, brain: {...} } }
// Every online file the panel edits, and what it holds when it is new.
const FILES = {
  king: 'levels/king.json',
  brain: 'levels/brain.json',
  daily: 'levels/daily.json',
  riddles: 'levels/riddles.json',
  stories: 'levels/stories.json',
  events: 'levels/events.json',
  news: 'levels/news.json',
};
const EMPTY = {
  king: () => ({ court: { ...MODES.king.court }, levels: [] }),
  brain: () => ({ court: { ...MODES.brain.court }, levels: [] }),
  daily: () => ({ days: {} }),
  riddles: () => ({}),
  stories: () => ({ stories: [] }),
  events: () => ({ events: [] }),
  news: () => ({ id: '', on: false, message: { or: '', en: '' }, until: '' }),
};
const TABS = [...Object.keys(FILES), 'notify', 'feedback'];
let tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'king';
let dirty = false;
let password = '';
try { password = sessionStorage.getItem('admin_pw') || ''; } catch { /* private mode */ }

window.addEventListener('beforeunload', (e) => {
  if (dirty) { e.preventDefault(); e.returnValue = ''; }
});

function toast(msg, ms = 5000) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

class ApiError extends Error {
  constructor(code, detail, extra = {}) {
    super(detail || code);
    this.code = code;
    Object.assign(this, extra);
  }
}

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(password ? { 'x-admin-password': password } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('offline', 'No internet, or the sign-in expired.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `http_${res.status}`, data.detail, data);
  return data;
}

const raw = (path) => `${S.rawBase || `https://raw.githubusercontent.com/${S.repo}/`}${S.sha}/${path}`;

async function loadData() {
  const out = {};
  await Promise.all(Object.keys(FILES).map(async (key) => {
    const res = await fetch(raw(FILES[key]), { cache: 'no-store' });
    out[key] = { ...EMPTY[key](), ...(res.ok ? await res.json() : {}) };
  }));
  S.data = out;
}

// ---------------------------------------------------------------- start

async function start() {
  try {
    const s = await api('session');
    S = { repo: s.repo, sha: s.sha, rawBase: s.raw_base };
    await loadData();
    $('#live').textContent = s.email === 'admin' ? 'Signed in' : s.email;
    $('#live').hidden = false;
    $('#tabs').hidden = false;
    show();
  } catch (e) {
    if (e.code === 'not_signed_in') return showSignIn(e.auth);
    app.innerHTML = `<div class="errors">Could not open the admin panel: ${h(e.code)} ${h(e.message)}</div>`;
  }
}

function showSignIn(mode) {
  if (mode === 'not_configured' || mode === 'weak_password') {
    app.innerHTML = `<div class="card"><h1>Admin is not set up yet</h1>
      <p>In Cloudflare → this Worker → Settings → Variables and secrets, add
      <b>ADMIN_PASSWORD</b> (at least 12 characters) and <b>GITHUB_TOKEN</b>, then deploy again.</p>
      ${mode === 'weak_password' ? '<p class="warn">The password is shorter than 12 characters.</p>' : ''}</div>`;
    return;
  }
  app.innerHTML = `<form class="card" id="signin">
      <h1>Sign in</h1>
      <div class="field"><label for="pw">Admin password</label>
      <input type="password" id="pw" autocomplete="current-password" required></div>
      <button class="primary" type="submit">Sign in</button>
      <p class="muted small" id="msg"></p></form>`;
  $('#signin').addEventListener('submit', async (e) => {
    e.preventDefault();
    password = $('#pw').value;
    $('#msg').textContent = 'Checking…';
    try {
      await api('session');
      try { sessionStorage.setItem('admin_pw', password); } catch { /* ignore */ }
      start();
    } catch {
      $('#msg').textContent = 'Wrong password.';
    }
  });
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-tab]');
  if (!a || !S) return;
  e.preventDefault();
  if (dirty && !confirm('Leave without publishing? Your changes will be lost.')) return;
  dirty = false;
  tab = a.dataset.tab;
  history.replaceState(null, '', `#${tab}`);
  show();
});

function show() {
  for (const a of document.querySelectorAll('[data-tab]')) a.classList.toggle('on', a.dataset.tab === tab);
  const views = { feedback: showFeedback, notify: showNotify, daily: showDaily, riddles: showMapRiddles,
    stories: showStories, events: showEvents, news: showNews };
  return (views[tab] || (() => showLevels(tab)))();
}

// ---------------------------------------------------------------- level list

function showLevels(mode) {
  const M = MODES[mode];
  const file = S.data[mode];
  const n = file.levels.length;
  app.innerHTML = `
    <div class="hint">Levels added here appear after the ${M.builtIn} levels built into the game, in everyone's app,
      without a Play Store update (about 10 minutes after publishing). Each level has exactly ${PER_LEVEL} riddles,
      each with 4 answers. Players' stars are saved per level number, so a published level can be edited
      but only the <b>last</b> one can be removed.</div>
    <button class="primary newbtn" id="add">➕ Add a new level (Level ${M.builtIn + n + 1})</button>
    <div class="card">
      <h2>Group name on the map</h2>
      <p class="muted small">Shown above the online levels, like “Morning Court”.</p>
      <div class="row2">
        <div class="field"><label>Odia</label><input id="court_or" value="${h(file.court.or)}"></div>
        <div class="field"><label>English</label><input id="court_en" value="${h(file.court.en)}"></div>
      </div>
      <button id="savecourt">Save group name</button>
    </div>
    <div class="card">
      <h2>${h(M.name)} — online levels <span class="badge">${n}</span></h2>
      ${n ? `<ul class="list">${file.levels.map((lv, i) => `
        <li data-i="${i}"><div class="names">
          <div class="or">Level ${M.builtIn + i + 1}</div>
          <div class="date">${h(lv.riddles[0]?.q?.en || '')}${lv.added ? ` · added ${h(lv.added)}` : ''}</div></div>
          <span class="muted">›</span></li>`).join('')}</ul>`
        : '<p class="muted">No online levels yet.</p>'}
    </div>`;
  $('#add').onclick = () => showForm(mode, null);
  $('#savecourt').onclick = async () => {
    const or = $('#court_or').value.trim();
    const en = $('#court_en').value.trim();
    if (!or || !en) return toast('Fill in both names.');
    const next = structuredClone(file);
    next.court = { or, en };
    await publish(mode, next, `Rename ${M.name} online group`);
  };
  for (const li of app.querySelectorAll('li[data-i]')) li.onclick = () => showForm(mode, Number(li.dataset.i));
}

// ---------------------------------------------------------------- level form

const draftKey = (mode, i) => `draft_${mode}_${i ?? 'new'}`;

function blankRiddle() {
  return { q: { or: '', en: '' }, choices: [0, 1, 2, 3].map(() => ({ or: '', en: '' })), answer: 0, why: { or: '', en: '' } };
}

function showForm(mode, index) {
  const M = MODES[mode];
  const file = S.data[mode];
  let level;
  let fromDraft = false;
  try {
    const d = localStorage.getItem(draftKey(mode, index));
    if (d) { level = JSON.parse(d); fromDraft = true; }
  } catch { /* ignore */ }
  if (!level) {
    level = index == null
      ? { riddles: Array.from({ length: PER_LEVEL }, blankRiddle) }
      : structuredClone(file.levels[index]);
  }
  const num = M.builtIn + (index ?? file.levels.length) + 1;
  const isLast = index != null && index === file.levels.length - 1;
  dirty = false;
  app.innerHTML = `
    <button class="back" id="back">‹ Back to the list</button>
    <h1>${h(M.name)} — Level ${num}</h1>
    ${fromDraft ? '<div class="hint">Your unsaved draft was restored. <button id="dropdraft">Discard draft</button></div>' : ''}
    <div class="hint">Write each riddle in Odia and English. Tick the right answer — the game shuffles the
      answers for players. “Why” is shown in the answer list after the round.</div>
    <form id="lvform">
      ${level.riddles.map((r, k) => `
      <div class="card riddle">
        <h2>Riddle ${k + 1}</h2>
        <div class="row2">
          <div class="field"><label>Question (Odia)</label><textarea data-k="${k}" data-f="q.or" rows="2">${h(r.q.or)}</textarea></div>
          <div class="field"><label>Question (English)</label><textarea data-k="${k}" data-f="q.en" rows="2">${h(r.q.en)}</textarea></div>
        </div>
        ${r.choices.map((c, j) => `
        <div class="row3">
          <label class="pick"><input type="radio" name="ans${k}" value="${j}" ${r.answer === j ? 'checked' : ''}> right</label>
          <input data-k="${k}" data-f="c${j}.or" placeholder="Answer ${j + 1} (Odia)" value="${h(c.or)}">
          <input data-k="${k}" data-f="c${j}.en" placeholder="Answer ${j + 1} (English)" value="${h(c.en)}">
        </div>`).join('')}
        <div class="row2">
          <div class="field"><label>Why (Odia)</label><input data-k="${k}" data-f="why.or" value="${h(r.why.or)}"></div>
          <div class="field"><label>Why (English)</label><input data-k="${k}" data-f="why.en" value="${h(r.why.en)}"></div>
        </div>
      </div>`).join('')}
      <div id="errors"></div>
      <div class="actions">
        <button class="primary" type="submit">Publish level ${num}</button>
        ${isLast ? '<button type="button" class="danger" id="remove">Remove this level</button>' : ''}
      </div>
    </form>`;

  const read = () => {
    const out = { riddles: level.riddles.map(() => blankRiddle()) };
    for (const el of app.querySelectorAll('[data-f]')) {
      const r = out.riddles[Number(el.dataset.k)];
      const [part, lang] = el.dataset.f.split('.');
      const v = el.value.trim();
      if (part === 'q') r.q[lang] = v;
      else if (part === 'why') r.why[lang] = v;
      else r.choices[Number(part.slice(1))][lang] = v;
    }
    out.riddles.forEach((r, k) => {
      const picked = app.querySelector(`input[name="ans${k}"]:checked`);
      r.answer = picked ? Number(picked.value) : 0;
    });
    if (level.added) out.added = level.added;
    return out;
  };
  const saveDraft = () => {
    dirty = true;
    try { localStorage.setItem(draftKey(mode, index), JSON.stringify(read())); } catch { /* ignore */ }
  };
  app.querySelector('#lvform').addEventListener('input', saveDraft);
  app.querySelector('#lvform').addEventListener('change', saveDraft);
  $('#back').onclick = () => {
    if (dirty && !confirm('Go back? Your draft stays saved in this browser.')) return;
    dirty = false;
    show();
  };
  const drop = $('#dropdraft');
  if (drop) drop.onclick = () => { localStorage.removeItem(draftKey(mode, index)); dirty = false; showForm(mode, index); };
  const rm = $('#remove');
  if (rm) rm.onclick = async () => {
    if (!confirm(`Remove level ${num}? Players who reached it lose it.`)) return;
    const next = structuredClone(file);
    next.levels.pop();
    if (await publish(mode, next, `Remove ${M.name} level ${num}`)) localStorage.removeItem(draftKey(mode, index));
  };
  $('#lvform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const lv = read();
    const errors = check(lv);
    $('#errors').innerHTML = errors.length
      ? `<div class="errors"><b>Please fix:</b><ul>${errors.map((x) => `<li>${h(x)}</li>`).join('')}</ul></div>` : '';
    if (errors.length) return $('#errors').scrollIntoView({ behavior: 'smooth' });
    const next = structuredClone(file);
    if (index == null) {
      lv.added = new Date().toISOString().slice(0, 10);
      next.levels.push(lv);
    } else {
      next.levels[index] = lv;
    }
    if (await publish(mode, next, `${index == null ? 'Add' : 'Edit'} ${M.name} level ${num}`)) {
      localStorage.removeItem(draftKey(mode, index));
    }
  });
}

const ODIA = /[଀-୿]/;

/** Returns a list of problems in a level (empty when it is ready). */
function check(lv) {
  const out = [];
  if (lv.riddles.length !== PER_LEVEL) out.push(`A level needs exactly ${PER_LEVEL} riddles.`);
  const seen = new Set();
  lv.riddles.forEach((r, k) => {
    const n = `Riddle ${k + 1}`;
    const all = [['question', r.q], ['why', r.why], ...r.choices.map((c, j) => [`answer ${j + 1}`, c])];
    for (const [what, t] of all) {
      if (!t.or) out.push(`${n}: the Odia ${what} is empty.`);
      else if (!ODIA.test(t.or)) out.push(`${n}: the Odia ${what} has no Odia letters.`);
      if (!t.en) out.push(`${n}: the English ${what} is empty.`);
      else if (ODIA.test(t.en)) out.push(`${n}: the English ${what} has Odia letters.`);
    }
    for (const lang of ['or', 'en']) {
      const texts = r.choices.map((c) => c[lang].toLowerCase()).filter(Boolean);
      if (new Set(texts).size !== texts.length) out.push(`${n}: two ${lang === 'or' ? 'Odia' : 'English'} answers are the same.`);
    }
    const key = r.q.en.toLowerCase();
    if (key && seen.has(key)) out.push(`${n}: this question is already in this level.`);
    seen.add(key);
  });
  return out;
}

/** Saves one online file (and any new pictures) to GitHub. */
async function publish(key, nextFile, message, images = {}) {
  try {
    const text = `${JSON.stringify(nextFile, null, 1)}\n`;
    if (Object.keys(images).length) toast('Uploading pictures…', 60000);
    const res = await api('publish', {
      method: 'POST',
      body: { base_sha: S.sha, message, files: { [FILES[key]]: text }, images },
    });
    S.sha = res.sha;
    S.data[key] = nextFile;
    dirty = false;
    toast('Published. Players get it in about 10 minutes.');
    show();
    return true;
  } catch (e) {
    if (e.code === 'changed_elsewhere') {
      toast('Someone changed the levels meanwhile. Reloading — your draft is kept.');
      S.sha = e.sha || S.sha;
      await loadData();
      return false;
    }
    toast(`Could not publish: ${e.code} ${e.message || ''}`, 9000);
    return false;
  }
}

// ---------------------------------------------------------------- shared form tools

const getPath = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
function setPath(o, path, value) {
  const keys = path.split('.');
  let v = o;
  keys.slice(0, -1).forEach((k, i) => {
    if (v[k] == null) v[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    v = v[k];
  });
  v[keys[keys.length - 1]] = value;
}

/** Odia + English boxes for one piece of text. */
function pair(label, f, val = {}, { area = false, rows = 2, help = '' } = {}) {
  const box = (lang) => area
    ? `<textarea data-f="${f}.${lang}" rows="${rows}">${h(val[lang])}</textarea>`
    : `<input data-f="${f}.${lang}" value="${h(val[lang])}">`;
  return `<div class="row2">
    <div class="field"><label>${label} (Odia)</label>${box('or')}</div>
    <div class="field"><label>${label} (English)</label>${box('en')}</div></div>
    ${help ? `<p class="muted small">${help}</p>` : ''}`;
}

/** Four answers with a "right" tick, saved as choices + answer. */
function answers(prefix, choices, right, { textKey = '' } = {}) {
  return choices.map((c, j) => {
    const v = textKey ? (c[textKey] || {}) : c;
    const f = `${prefix}.choices.${j}${textKey ? `.${textKey}` : ''}`;
    return `<div class="row3">
      <label class="pick"><input type="radio" name="r_${prefix}" data-r="${prefix}.answer" value="${j}" ${right === j ? 'checked' : ''}> right</label>
      <input data-f="${f}.or" placeholder="Answer ${j + 1} (Odia)" value="${h(v.or)}">
      <input data-f="${f}.en" placeholder="Answer ${j + 1} (English)" value="${h(v.en)}">
    </div>`;
  }).join('');
}

// Pictures picked in the open form, not yet published: field → { path, b64, url }.
let pend = {};

/** A picture box: preview, file picker and an optional "remove" button. */
function picBox(f, current, { label = 'Picture', optional = true } = {}) {
  const shown = pend[f]?.url || (current ? raw(current) : '');
  return `<div class="field pic" data-pic="${f}" data-cur="${h(current || '')}">
    <label>${label}${optional ? ' (optional)' : ''}</label>
    <div class="photo">
      <img src="${h(shown)}" alt="" ${shown ? '' : 'hidden'}>
      <input type="file" accept="image/*" data-picfile="${f}">
      ${optional ? `<button type="button" data-picclear="${f}">Remove picture</button>` : ''}
    </div>
    <p class="muted small">Any photo or drawing; it is made smaller (WebP, up to 1024 px) before uploading.
      Draw Gopal as in the game: bald on top with black side hair, tilak, rudraksha mala, turquoise kurta.</p>
  </div>`;
}

/** Makes a picked picture smaller and turns it into WebP (base64). */
async function makeWebp(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.8, 0.65, 0.5]) {
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', q));
    if (!blob || blob.type !== 'image/webp') throw new Error('This browser cannot make WebP pictures. Use Chrome.');
    if (blob.size < 850 * 1024 || q === 0.5) {
      const b64 = await new Promise((ok) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1]);
        r.readAsDataURL(blob);
      });
      return { b64, url: URL.createObjectURL(blob) };
    }
  }
  throw new Error('Picture too big.');
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'x';

/** Wires the picture boxes of a form. [kind] names the files (pics/kind-….webp). */
function wirePics(root, kind, onChange) {
  for (const inp of root.querySelectorAll('[data-picfile]')) {
    inp.onchange = async () => {
      const file = inp.files[0];
      if (!file) return;
      const f = inp.dataset.picfile;
      try {
        toast('Preparing picture…', 20000);
        const { b64, url } = await makeWebp(file);
        const path = `pics/${slug(kind)}-${Date.now().toString(36)}-${slug(f)}.webp`;
        pend[f] = { path, b64, url };
        const img = root.querySelector(`[data-pic="${CSS.escape(f)}"] img`);
        img.src = url;
        img.hidden = false;
        toast('Picture ready. It uploads when you publish.', 3000);
        onChange();
      } catch (e) {
        toast(e.message || 'Could not read that picture.', 8000);
      }
    };
  }
  for (const b of root.querySelectorAll('[data-picclear]')) {
    b.onclick = () => {
      const f = b.dataset.picclear;
      pend[f] = { path: '', b64: '', url: '' };
      const img = root.querySelector(`[data-pic="${CSS.escape(f)}"] img`);
      img.hidden = true;
      img.removeAttribute('src');
      onChange();
    };
  }
}

/** Reads every field of a form into [obj] (text, ticks and pictures). */
function readForm(root, obj) {
  for (const el of root.querySelectorAll('[data-f]')) setPath(obj, el.dataset.f, el.value.trim());
  const radios = new Set([...root.querySelectorAll('[data-r]')].map((r) => r.dataset.r));
  for (const r of radios) {
    const on = root.querySelector(`[data-r="${CSS.escape(r)}"]:checked`);
    setPath(obj, r, on ? Number(on.value) : 0);
  }
  for (const box of root.querySelectorAll('[data-pic]')) {
    const f = box.dataset.pic;
    setPath(obj, f, pend[f] ? pend[f].path : box.dataset.cur);
  }
  for (const el of root.querySelectorAll('[data-sel]')) setPath(obj, el.dataset.sel, el.value);
  return obj;
}

/** New pictures to upload with a publish ({ path: base64 }). */
const newImages = () => Object.fromEntries(Object.values(pend).filter((p) => p.b64).map((p) => [p.path, p.b64]));

/** Problems with one Odia/English text. */
function checkText(out, where, t) {
  t = t || {};
  if (!t.or) out.push(`${where}: the Odia text is empty.`);
  else if (!ODIA.test(t.or)) out.push(`${where}: the Odia text has no Odia letters.`);
  if (!t.en) out.push(`${where}: the English text is empty.`);
  else if (ODIA.test(t.en)) out.push(`${where}: the English text has Odia letters.`);
}

function checkChoices(out, where, list) {
  for (const lang of ['or', 'en']) {
    const texts = list.map((c) => (c?.[lang] || '').toLowerCase()).filter(Boolean);
    if (new Set(texts).size !== texts.length) out.push(`${where}: two ${lang === 'or' ? 'Odia' : 'English'} answers are the same.`);
  }
}

function showErrors(errors) {
  $('#errors').innerHTML = errors.length
    ? `<div class="errors"><b>Please fix:</b><ul>${errors.slice(0, 40).map((x) => `<li>${h(x)}</li>`).join('')}</ul></div>` : '';
  if (errors.length) $('#errors').scrollIntoView({ behavior: 'smooth' });
  return errors.length === 0;
}

/**
 * Opens a form: [render](data) gives its HTML, [save](data) publishes it.
 * Drafts are kept in this browser until published (pictures are not kept).
 */
function openForm({ key, title, data, render, save, remove, kind, intro = '' }) {
  pend = {};
  let fromDraft = false;
  try {
    const d = localStorage.getItem(`draft_${key}`);
    if (d) { data = JSON.parse(d); fromDraft = true; }
  } catch { /* ignore */ }
  dirty = false;
  const draw = () => {
    app.innerHTML = `
      <button class="back" id="back">‹ Back to the list</button>
      <h1>${h(title)}</h1>
      ${fromDraft ? '<div class="hint">Your unsaved draft was restored (pictures must be picked again). <button type="button" id="dropdraft">Discard draft</button></div>' : ''}
      ${intro ? `<div class="hint">${intro}</div>` : ''}
      <form id="cform">${render(data)}
        <div id="errors"></div>
        <div class="actions">
          <button class="primary" type="submit">Publish</button>
          ${remove ? `<button type="button" class="danger" id="remove">${h(remove.label)}</button>` : ''}
        </div>
      </form>`;
    const form = $('#cform');
    const saveDraft = () => {
      dirty = true;
      data = readForm(form, structuredClone(data));
      try { localStorage.setItem(`draft_${key}`, JSON.stringify(data)); } catch { /* ignore */ }
    };
    form.addEventListener('input', saveDraft);
    form.addEventListener('change', (e) => { if (!e.target.matches('[data-picfile]')) saveDraft(); });
    wirePics(form, kind, saveDraft);
    for (const b of form.querySelectorAll('[data-act]')) {
      b.onclick = () => {
        saveDraft();
        openForm.actions[b.dataset.act]?.(data);
        try { localStorage.setItem(`draft_${key}`, JSON.stringify(data)); } catch { /* ignore */ }
        draw();
      };
    }
    $('#back').onclick = () => {
      if (dirty && !confirm('Go back? Your draft stays saved in this browser.')) return;
      dirty = false;
      show();
    };
    const drop = $('#dropdraft');
    if (drop) drop.onclick = () => { localStorage.removeItem(`draft_${key}`); dirty = false; show(); };
    const rm = $('#remove');
    if (rm) rm.onclick = async () => {
      if (!confirm(remove.ask)) return;
      if (await remove.run()) localStorage.removeItem(`draft_${key}`);
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      data = readForm(form, structuredClone(data));
      if (await save(data)) {
        localStorage.removeItem(`draft_${key}`);
        pend = {};
      }
    });
  };
  draw();
}
openForm.actions = {};

const today = () => new Date().toLocaleDateString('en-CA'); // 2026-12-07
const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
const niceDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

// ---------------------------------------------------------------- main-game riddle (daily + map)

function blankMain() {
  const t = () => ({ or: '', en: '' });
  return { title: t(), scene: t(), question: t(), choices: [t(), t(), t(), t()], answer: 0, hint: t(), reply: t(), pic: '', difficulty: 'medium' };
}

function mainRiddleHtml(p, r, heading) {
  return `<div class="card riddle">
    ${heading ? `<h2>${h(heading)}</h2>` : ''}
    ${pair('Title', `${p}.title`, r.title, { help: 'Short name, like “The Golden Mango”.' })}
    ${pair('Story', `${p}.scene`, r.scene, { area: true, rows: 3, help: 'What happens: the Raja\'s problem or the trick, told in 2–4 lines.' })}
    ${pair('Question', `${p}.question`, r.question, { area: true })}
    ${answers(p, r.choices, r.answer)}
    ${pair('Hint', `${p}.hint`, r.hint, { help: 'A small clue that does not give the answer away.' })}
    ${pair('Gopal\'s answer', `${p}.reply`, r.reply, { area: true, help: 'Shown after solving: how Gopal explains it.' })}
    <div class="field"><label>How hard</label>
      <select data-sel="${p}.difficulty">${['easy', 'medium', 'hard'].map((d) => `<option ${r.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <span class="muted small">Easy 5 · medium 7 · hard 10 coins per star.</span></div>
    ${picBox(`${p}.pic`, r.pic, { label: 'Picture (must not show the answer)' })}
  </div>`;
}

function checkMain(out, where, r) {
  checkText(out, `${where} title`, r.title);
  checkText(out, `${where} story`, r.scene);
  checkText(out, `${where} question`, r.question);
  r.choices.forEach((c, j) => checkText(out, `${where} answer ${j + 1}`, c));
  checkChoices(out, where, r.choices);
  checkText(out, `${where} hint`, r.hint);
  checkText(out, `${where} Gopal's answer`, r.reply);
}

// ---------------------------------------------------------------- daily riddles

function showDaily() {
  const days = S.data.daily.days;
  const t = today();
  const list = Object.keys(days).sort();
  const coming = list.filter((d) => d >= t);
  const past = list.filter((d) => d < t).reverse();
  const row = (d) => `<li data-day="${d}"><div class="names">
      <div class="or">${h(niceDate(d))}${d === t ? ' · <b>today</b>' : ''}</div>
      <div class="date">${h(days[d].title?.en || '')} — ${h(days[d].question?.en || '')}</div></div>
      <span class="muted">›</span></li>`;
  let next = t;
  while (days[next]) next = addDays(next, 1);
  app.innerHTML = `
    <div class="hint">On a day you fill here, every player's <b>Daily Challenge</b> is your riddle instead of the
      built-in one. Days you leave empty keep the built-in riddles, so you can fill as many or as few as you like
      (festival days, for example). Days older than 60 days are cleared automatically.</div>
    <div class="card row">
      <div class="field"><label for="newday">Day</label><input type="date" id="newday" value="${next}" min="${t}"></div>
      <button class="primary" id="add">➕ Add riddle for this day</button>
    </div>
    <div class="card"><h2>Coming days <span class="badge">${coming.length}</span></h2>
      ${coming.length ? `<ul class="list">${coming.map(row).join('')}</ul>` : '<p class="muted">Nothing planned. Players get the built-in daily riddles.</p>'}</div>
    ${past.length ? `<div class="card"><h2>Past days</h2><ul class="list">${past.slice(0, 15).map(row).join('')}</ul></div>` : ''}`;
  $('#add').onclick = () => {
    const d = $('#newday').value;
    if (!d) return toast('Pick a day.');
    if (days[d]) return toast('That day already has a riddle — open it from the list to edit.');
    dailyForm(d);
  };
  for (const li of app.querySelectorAll('[data-day]')) li.onclick = () => dailyForm(li.dataset.day);
}

function dailyForm(day) {
  const file = S.data.daily;
  const exists = Boolean(file.days[day]);
  openForm({
    key: `daily_${day}`,
    kind: `daily-${day}`,
    title: `Daily riddle — ${niceDate(day)}`,
    intro: 'Players see this riddle as the Daily Challenge on this day only (their phone\'s date). The answers are shuffled by the game.',
    data: { r: exists ? structuredClone(file.days[day]) : blankMain() },
    render: (d) => mainRiddleHtml('r', d.r),
    save: async (d) => {
      const errors = [];
      checkMain(errors, 'Riddle', d.r);
      if (!showErrors(errors)) return false;
      const next = structuredClone(file);
      next.days[day] = d.r;
      const cut = addDays(today(), -60);
      for (const k of Object.keys(next.days)) if (k < cut) delete next.days[k];
      return publish('daily', next, `Daily riddle for ${day}`, newImages());
    },
    remove: exists && {
      label: 'Remove this day',
      ask: `Remove the riddle for ${day}? Players get the built-in riddle that day.`,
      run: () => {
        const next = structuredClone(file);
        delete next.days[day];
        return publish('daily', next, `Remove daily riddle for ${day}`);
      },
    },
  });
}

// ---------------------------------------------------------------- map riddles

const WORLD_ART = {
  world_fair: 'Village fair', world_river: 'River ghat', world_kitchen: 'Royal kitchen',
  world_forest: 'Forest path', world_lights: 'Festival of lights', world_village: 'Village',
  world_court: 'Royal court', world_wisdom: 'Wisdom', world_mystery: 'Mystery', world_victory: 'Victory',
};
const MAP_WORLDS = 5; // worlds with built-in riddles; worlds 6-10 are filled here
// Names and pictures the game already shows for worlds 6-10 ("Coming soon").
const ONLINE_WORLDS = [
  { title: { or: 'ମେଳା ପଡ଼ିଆ', en: 'The Village Fair' }, art: 'world_fair' },
  { title: { or: 'ନଦୀ ଘାଟ', en: 'The River Ghat' }, art: 'world_river' },
  { title: { or: 'ରାଜରୋଷେଇ', en: 'The Royal Kitchen' }, art: 'world_kitchen' },
  { title: { or: 'ଜଙ୍ଗଲ ବାଟ', en: 'The Forest Path' }, art: 'world_forest' },
  { title: { or: 'ଆଲୁଅର ପର୍ବ', en: 'Festival of Lights' }, art: 'world_lights' },
];
let mapWorld = 0; // which of worlds 6-10 is open in the tab (0-4)

/** The riddles file in its current shape: five worlds, each with levels. */
function mapFile() {
  const f = structuredClone(S.data.riddles);
  if (!Array.isArray(f.worlds)) {
    // First version: one world {world, art, levels}.
    f.worlds = [{ title: f.world, art: f.art, levels: f.levels || [] }];
  }
  delete f.world; delete f.art; delete f.levels;
  for (let w = 0; w < ONLINE_WORLDS.length; w++) {
    f.worlds[w] = { ...structuredClone(ONLINE_WORLDS[w]), levels: [], ...(f.worlds[w] || {}) };
    if (!f.worlds[w].title?.or) f.worlds[w].title = structuredClone(ONLINE_WORLDS[w].title);
    if (!f.worlds[w].art) f.worlds[w].art = ONLINE_WORLDS[w].art;
  }
  return f;
}

function showMapRiddles() {
  const file = mapFile();
  const W = file.worlds[mapWorld];
  const id = MAP_WORLDS + 1 + mapWorld;
  const n = W.levels.length;
  app.innerHTML = `
    <div class="hint">Worlds 6–10 of the main <b>Gopal's Riddles</b> map are filled from here. A world without
      levels shows “Coming soon” in the game; as soon as you publish its first level it opens (after the player
      finishes the world before it). Each level has ${PER_LEVEL} full riddles, pictures optional. Stars are saved
      per riddle, so only the <b>last</b> level of a world can be removed.</div>
    <div class="card"><h2>Choose a world</h2>
      <div class="groups">${file.worlds.map((w, k) => `<label class="check"><input type="radio" name="mapw" value="${k}" ${k === mapWorld ? 'checked' : ''}>
        World ${MAP_WORLDS + 1 + k} — ${h(w.title.en)} <span class="badge">${w.levels.length}</span></label>`).join('')}</div>
    </div>
    <button class="primary newbtn" id="add">➕ Add a new level (World ${id} · Level ${n + 1})</button>
    <div class="card">
      <h2>World ${id} name and picture</h2>
      ${pair('World name', 'title', W.title)}
      <div class="field"><label>Map picture</label>
        <select id="art">${Object.entries(WORLD_ART).map(([k, v]) => `<option value="${k}" ${W.art === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <button id="saveworld">Save world name</button>
    </div>
    <div class="card"><h2>World ${id} levels <span class="badge">${n}</span></h2>
      ${n ? `<ul class="list">${W.levels.map((lv, i) => `<li data-i="${i}"><div class="names">
        <div class="or">Level ${i + 1}${lv.title?.en ? ` — ${h(lv.title.en)}` : ''}</div>
        <div class="date">${h(lv.riddles[0]?.question?.en || '')}${lv.added ? ` · added ${h(lv.added)}` : ''}</div></div>
        <span class="muted">›</span></li>`).join('')}</ul>` : '<p class="muted">No levels yet — players see “Coming soon”.</p>'}
    </div>`;
  for (const r of app.querySelectorAll('input[name="mapw"]')) {
    r.onchange = () => { mapWorld = Number(r.value); showMapRiddles(); };
  }
  $('#add').onclick = () => mapForm(null);
  $('#saveworld').onclick = async () => {
    const next = mapFile();
    const w = next.worlds[mapWorld];
    w.title = { or: app.querySelector('[data-f="title.or"]').value.trim(), en: app.querySelector('[data-f="title.en"]').value.trim() };
    w.art = $('#art').value;
    const errors = [];
    checkText(errors, 'World name', w.title);
    if (errors.length) return toast(errors[0]);
    await publish('riddles', next, `Rename world ${id}`);
  };
  for (const li of app.querySelectorAll('li[data-i]')) li.onclick = () => mapForm(Number(li.dataset.i));
}

function mapForm(index) {
  const w = mapWorld;
  const id = MAP_WORLDS + 1 + w;
  const levels = mapFile().worlds[w].levels;
  const num = (index ?? levels.length) + 1;
  const isLast = index != null && index === levels.length - 1;
  openForm({
    key: `riddles_${w}_${index ?? 'new'}`,
    kind: `map-${id}-${num}`,
    title: `World ${id} · Level ${num}`,
    intro: 'Pictures are optional — riddles without one show the palace picture. A picture must never show the answer.',
    data: index == null
      ? { title: { or: '', en: '' }, riddles: Array.from({ length: PER_LEVEL }, blankMain) }
      : structuredClone(levels[index]),
    render: (d) => `<div class="card">${pair('Level name', 'title', d.title || {}, { help: 'Shown as the chapter name, like “At the Fair”.' })}</div>
      ${d.riddles.map((r, k) => mainRiddleHtml(`riddles.${k}`, r, `Riddle ${k + 1}`)).join('')}`,
    save: async (d) => {
      const errors = [];
      checkText(errors, 'Level name', d.title);
      d.riddles.forEach((r, k) => checkMain(errors, `Riddle ${k + 1}`, r));
      const qs = d.riddles.map((r) => r.question.en.toLowerCase());
      if (new Set(qs).size !== qs.length) errors.push('Two riddles in this level have the same question.');
      if (!showErrors(errors)) return false;
      const next = mapFile();
      const list = next.worlds[w].levels;
      if (index == null) {
        d.added = today();
        list.push(d);
      } else {
        list[index] = d;
      }
      return publish('riddles', next, `${index == null ? 'Add' : 'Edit'} world ${id} level ${num}`, newImages());
    },
    remove: isLast && {
      label: 'Remove this level',
      ask: `Remove World ${id} level ${num}? Players lose its stars.`,
      run: () => {
        const next = mapFile();
        next.worlds[w].levels.pop();
        return publish('riddles', next, `Remove world ${id} level ${num}`);
      },
    },
  });
}

// ---------------------------------------------------------------- stories

const BUILT_IN_STORIES = 60;

function blankStory() {
  const t = () => ({ or: '', en: '' });
  const step = () => ({ text: t(), question: t(), right: 0, choices: [0, 1, 2].map(() => ({ text: t(), fail: t() })) });
  return { title: t(), a: step(), b: step(), good: { text: t(), reply: t() }, pics: { a: '', b: '', good: '', bad: '' } };
}

function stepHtml(key, s, n, pic) {
  return `<div class="card riddle"><h2>Step ${n}</h2>
    ${pair('What happens', `${key}.text`, s.text, { area: true, rows: 3 })}
    ${pair('Question', `${key}.question`, s.question, { help: 'Like “What should Gopal do?”' })}
    ${s.choices.map((c, j) => `<div class="item">
      <label class="pick"><input type="radio" name="r_${key}" data-r="${key}.right" value="${j}" ${s.right === j ? 'checked' : ''}> clever choice</label>
      ${pair(`Choice ${j + 1}`, `${key}.choices.${j}.text`, c.text)}
      ${pair('If picked and it is wrong: what happens', `${key}.choices.${j}.fail`, c.fail, { area: true, help: 'Not needed for the clever choice.' })}
    </div>`).join('')}
    ${picBox(`pics.${key}`, pic, { optional: false, label: `Step ${n} picture` })}
  </div>`;
}

function showStories() {
  const list = S.data.stories.stories;
  app.innerHTML = `
    <div class="hint">New stories for <b>Story Mode</b>, after the ${BUILT_IN_STORIES} built-in ones. Each story has two
      steps with three choices (one clever), a happy ending, and 4 pictures: step 1, step 2, the happy ending and
      the bad ending. Progress is saved per story, so only the <b>last</b> story can be removed.</div>
    <button class="primary newbtn" id="add">➕ Add a new story (Story ${BUILT_IN_STORIES + list.length + 1})</button>
    <div class="card"><h2>Online stories <span class="badge">${list.length}</span></h2>
      ${list.length ? `<ul class="list">${list.map((st, i) => `<li data-i="${i}">
        <img class="thumb" src="${h(raw(st.pics.a))}" alt="">
        <div class="names"><div class="or">Story ${BUILT_IN_STORIES + i + 1} — ${h(st.title.en)}</div>
        <div class="en">${h(st.title.or)}</div></div><span class="muted">›</span></li>`).join('')}</ul>`
        : '<p class="muted">No online stories yet.</p>'}
    </div>`;
  $('#add').onclick = () => storyForm(null);
  for (const li of app.querySelectorAll('li[data-i]')) li.onclick = () => storyForm(Number(li.dataset.i));
}

function storyForm(index) {
  const file = S.data.stories;
  const num = BUILT_IN_STORIES + (index ?? file.stories.length) + 1;
  const isLast = index != null && index === file.stories.length - 1;
  openForm({
    key: `stories_${index ?? 'new'}`,
    kind: `story-${num}`,
    title: `Story ${num}`,
    intro: 'Players choose for Gopal at each step. The clever choice leads on; a wrong one shows its “what happens” text with the bad-ending picture.',
    data: index == null ? blankStory() : structuredClone(file.stories[index]),
    render: (d) => `<div class="card">${pair('Story title', 'title', d.title)}</div>
      ${stepHtml('a', d.a, 1, d.pics.a)}
      ${stepHtml('b', d.b, 2, d.pics.b)}
      <div class="card riddle"><h2>Happy ending</h2>
        ${pair('What happens', 'good.text', d.good.text, { area: true, rows: 3 })}
        ${pair('Gopal\'s last line', 'good.reply', d.good.reply, { area: true })}
        ${picBox('pics.good', d.pics.good, { optional: false, label: 'Happy ending picture' })}
      </div>
      <div class="card riddle"><h2>Bad ending picture</h2>
        <p class="muted small">Shown with every wrong choice (Gopal in trouble, the Raja angry…).</p>
        ${picBox('pics.bad', d.pics.bad, { optional: false, label: 'Bad ending picture' })}
      </div>`,
    save: async (d) => {
      const errors = [];
      checkText(errors, 'Title', d.title);
      for (const [key, n] of [['a', 1], ['b', 2]]) {
        const s = d[key];
        checkText(errors, `Step ${n} text`, s.text);
        checkText(errors, `Step ${n} question`, s.question);
        s.choices.forEach((c, j) => {
          checkText(errors, `Step ${n} choice ${j + 1}`, c.text);
          if (j !== s.right) checkText(errors, `Step ${n} choice ${j + 1} “what happens”`, c.fail);
        });
        checkChoices(errors, `Step ${n}`, s.choices.map((c) => c.text));
      }
      checkText(errors, 'Happy ending', d.good.text);
      checkText(errors, 'Gopal\'s last line', d.good.reply);
      for (const [k, name] of [['a', 'step 1'], ['b', 'step 2'], ['good', 'happy ending'], ['bad', 'bad ending']]) {
        if (!d.pics[k]) errors.push(`Add the ${name} picture.`);
      }
      if (!showErrors(errors)) return false;
      const next = structuredClone(file);
      if (index == null) next.stories.push(d);
      else next.stories[index] = d;
      return publish('stories', next, `${index == null ? 'Add' : 'Edit'} story ${num}`, newImages());
    },
    remove: isLast && {
      label: 'Remove this story',
      ask: `Remove story ${num}?`,
      run: () => {
        const next = structuredClone(file);
        next.stories.pop();
        return publish('stories', next, `Remove story ${num}`);
      },
    },
  });
}

// ---------------------------------------------------------------- festival events

function quizRiddleHtml(p, r, heading) {
  return `<div class="card riddle"><h2>${h(heading)}</h2>
    ${pair('Question', `${p}.q`, r.q, { area: true })}
    ${answers(p, r.choices, r.answer)}
    ${pair('Why', `${p}.why`, r.why)}
  </div>`;
}

function showEvents() {
  const list = S.data.events.events;
  const t = today();
  const state = (e) => (t < e.from ? 'coming' : t > e.to ? 'finished' : '<b>on now</b>');
  app.innerHTML = `
    <div class="hint">A festival event is a few quick levels (like Outsmart the King) shown on the home screen only
      between its two dates — for Rath Yatra, Raja, Diwali… Players' phones use their own date.</div>
    <button class="primary newbtn" id="add">➕ Add a festival event</button>
    <div class="card"><h2>Events <span class="badge">${list.length}</span></h2>
      ${list.length ? `<ul class="list">${list.map((e, i) => `<li data-i="${i}"><div class="names">
        <div class="or">${h(e.title.en)} · ${h(e.title.or)}</div>
        <div class="date">${h(niceDate(e.from))} → ${h(niceDate(e.to))} · ${e.levels.length} levels · ${state(e)}</div></div>
        <span class="muted">›</span></li>`).join('')}</ul>` : '<p class="muted">No events yet.</p>'}
    </div>`;
  $('#add').onclick = () => eventForm(null);
  for (const li of app.querySelectorAll('li[data-i]')) li.onclick = () => eventForm(Number(li.dataset.i));
}

function eventForm(index) {
  const file = S.data.events;
  const blankLevel = () => ({ riddles: Array.from({ length: PER_LEVEL }, blankRiddle) });
  const data = index == null
    ? { id: `e${Date.now().toString(36)}`, title: { or: '', en: '' }, from: today(), to: addDays(today(), 10), levels: [blankLevel()] }
    : structuredClone(file.events[index]);
  openForm.actions.addLevel = (d) => { if (d.levels.length < 5) d.levels.push(blankLevel()); };
  openForm.actions.dropLevel = (d) => { if (d.levels.length > 1) d.levels.pop(); };
  openForm({
    key: `events_${data.id}`,
    kind: `event-${data.id}`,
    title: index == null ? 'New festival event' : `Event — ${data.title.en}`,
    intro: 'Each level has 10 quick riddles with a sand-timer; 7 right opens the next level. Up to 5 levels.',
    data,
    render: (d) => `<div class="card">
        ${pair('Event name', 'title', d.title, { help: 'Like “Rath Yatra Special”.' })}
        <div class="row">
          <div class="field"><label>First day</label><input type="date" data-f="from" value="${h(d.from)}"></div>
          <div class="field"><label>Last day</label><input type="date" data-f="to" value="${h(d.to)}"></div>
        </div></div>
      ${d.levels.map((lv, l) => `<h2>Level ${l + 1}</h2>${lv.riddles.map((r, k) => quizRiddleHtml(`levels.${l}.riddles.${k}`, r, `Level ${l + 1} · Riddle ${k + 1}`)).join('')}`).join('')}
      <div class="card row">
        ${d.levels.length < 5 ? '<button type="button" data-act="addLevel">➕ Add a level</button>' : ''}
        ${d.levels.length > 1 ? '<button type="button" class="danger" data-act="dropLevel">Remove the last level</button>' : ''}
      </div>`,
    save: async (d) => {
      const errors = [];
      checkText(errors, 'Event name', d.title);
      if (!d.from || !d.to) errors.push('Pick the first and last day.');
      else if (d.to < d.from) errors.push('The last day is before the first day.');
      d.levels.forEach((lv, l) => {
        for (const e of check(lv)) errors.push(`Level ${l + 1} · ${e}`);
      });
      if (!showErrors(errors)) return false;
      const next = structuredClone(file);
      if (index == null) next.events.push(d);
      else next.events[index] = d;
      return publish('events', next, `${index == null ? 'Add' : 'Edit'} event ${d.title.en}`);
    },
    remove: index != null && {
      label: 'Delete this event',
      ask: 'Delete this event? It disappears from players\' games.',
      run: () => {
        const next = structuredClone(file);
        next.events.splice(index, 1);
        return publish('events', next, `Delete event ${data.title.en}`);
      },
    },
  });
}

// ---------------------------------------------------------------- home message

function showNews() {
  const n = S.data.news;
  app.innerHTML = `
    <div class="hint">A short message players see <b>once</b> in a pop-up on the home screen, like
      “Happy Rath Yatra! New levels added.” Changing the text shows it again to everyone.</div>
    <form class="card" id="newsform">
      <label class="check"><input type="checkbox" id="on" ${n.on ? 'checked' : ''}> Show this message</label>
      ${pair('Message', 'message', n.message, { area: true, rows: 3 })}
      <div class="field"><label>Last day to show (optional)</label><input type="date" id="until" value="${h(n.until || '')}"></div>
      <div id="errors"></div>
      <div class="actions"><button class="primary" type="submit">Publish</button></div>
    </form>`;
  $('#newsform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = readForm($('#newsform'), { message: { or: '', en: '' } });
    next.on = $('#on').checked;
    next.until = $('#until').value;
    const errors = [];
    if (next.on) checkText(errors, 'Message', next.message);
    if (!showErrors(errors)) return;
    const changed = next.message.or !== n.message.or || next.message.en !== n.message.en;
    next.id = changed || !n.id ? `n${Date.now().toString(36)}` : n.id;
    await publish('news', next, next.on ? 'Update home message' : 'Hide home message');
  });
}

// ---------------------------------------------------------------- notifications

const OPEN_CHOICES = {
  home: 'Home screen', daily: 'Daily Challenge', riddles: 'Riddle map (worlds)', king: 'Outsmart the King',
  brain: 'Brain Challenge', stories: 'Story Mode', cases: 'Court Cases', event: 'Festival event (if one is on)',
};
let notifyDraft = { title: { or: '', en: '' }, body: { or: '', en: '' }, open: 'home' };
try { notifyDraft = JSON.parse(localStorage.getItem('draft_notify')) || notifyDraft; } catch { /* ignore */ }

async function showNotify() {
  app.innerHTML = '<p class="muted center">Loading…</p>';
  let d;
  try {
    d = await api('admin/notifications');
  } catch (e) {
    app.innerHTML = `<div class="errors">Could not load notifications: ${h(e.code)}</div>`;
    return;
  }
  const when = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const n = notifyDraft;
  app.innerHTML = `
    <div class="hint">A notification appears on players' phones even when the game is closed. Odia players get
      the Odia text, English players the English text. Keep it short and friendly, and don't send too many —
      at most one every 6 hours (a few a week is best). Use <b>Send test</b> first: it goes only to test phones
      (debug builds of the game).</div>
    ${d.ready ? '' : `<div class="errors">The Firebase sending key is not set up yet. In Cloudflare → this Worker →
      Settings → Variables and secrets, add a <b>Secret</b> named <b>FIREBASE_SERVICE_ACCOUNT</b> with the whole key
      file from Firebase (Project settings → Service accounts → Generate new private key).</div>`}
    <form class="card" id="nform">
      ${pair('Title', 'title', n.title, { help: 'Up to 65 letters, like “ନୂଆ ପ୍ରଶ୍ନ ଆସିଲା! 🎉”.' })}
      ${pair('Message', 'body', n.body, { area: true, rows: 3, help: 'Up to 240 letters.' })}
      <div class="field"><label>When tapped, open</label>
        <select data-sel="open">${Object.entries(OPEN_CHOICES).map(([k, v]) => `<option value="${k}" ${n.open === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div id="errors"></div>
      <div class="actions">
        <button type="button" id="ntest">Send test</button>
        <button class="primary" type="submit" ${d.ready ? '' : 'disabled'}>Send to everyone</button>
      </div>
      ${d.next_allowed ? `<p class="warn">Next notification to everyone allowed after ${h(when(d.next_allowed))}.</p>` : ''}
    </form>
    <div class="card"><h2>Sent <span class="badge">${d.list.length}</span></h2>
      ${d.list.length ? `<ul class="list fb">${d.list.map((m) => `<li><div class="names">
        <div class="date">${h(when(m.created))} · ${m.test ? '<b>test</b>' : 'everyone'} · opens ${h(OPEN_CHOICES[m.open] || m.open)} · ${h(m.result || '')}</div>
        <div class="or">${h(m.title_or)} · ${h(m.title_en)}</div>
        <div class="msg">${h(m.body_or)}\n${h(m.body_en)}</div></div></li>`).join('')}</ul>`
        : '<p class="muted">Nothing sent yet.</p>'}
    </div>`;
  const form = $('#nform');
  const read = () => readForm(form, { title: {}, body: {}, open: 'home' });
  form.addEventListener('input', () => {
    notifyDraft = read();
    try { localStorage.setItem('draft_notify', JSON.stringify(notifyDraft)); } catch { /* ignore */ }
  });
  const send = async (test) => {
    const m = read();
    const errors = [];
    const any = ['or', 'en'].some((l) => m.title[l] && m.body[l]);
    if (!any) errors.push('Write a title and a message in Odia, English or both.');
    for (const l of ['or', 'en']) {
      if (Boolean(m.title[l]) !== Boolean(m.body[l])) errors.push(`The ${l === 'or' ? 'Odia' : 'English'} title and message must both be filled (or both empty).`);
    }
    if (m.title.or && !ODIA.test(m.title.or + m.body.or)) errors.push('The Odia text has no Odia letters.');
    if (m.title.en && ODIA.test(m.title.en + m.body.en)) errors.push('The English text has Odia letters.');
    if (!showErrors(errors)) return;
    if (!test && !confirm('Send this notification to ALL players now? It cannot be taken back.')) return;
    try {
      toast('Sending…', 20000);
      const r = await api('admin/notify', { method: 'POST', body: { ...m, test } });
      toast(test ? 'Test sent. Check the test phone.' : 'Sent to everyone.');
      if (!test) {
        notifyDraft = { title: { or: '', en: '' }, body: { or: '', en: '' }, open: 'home' };
        localStorage.removeItem('draft_notify');
      }
      showNotify();
      return r;
    } catch (e) {
      toast(e.code === 'too_soon'
        ? `Too soon — the next notification to everyone is allowed after ${when(e.next_allowed)}.`
        : `Could not send: ${e.code} ${e.result || ''}`, 9000);
      showNotify();
    }
  };
  $('#ntest').onclick = () => send(true);
  form.addEventListener('submit', (e) => { e.preventDefault(); send(false); });
}

// ---------------------------------------------------------------- feedback

async function showFeedback() {
  app.innerHTML = '<p class="muted center">Loading…</p>';
  let d;
  try {
    d = await api('admin/feedback');
  } catch (e) {
    app.innerHTML = `<div class="errors">${e.code === 'db_missing'
      ? 'The feedback database is not connected yet.'
      : `Could not load feedback: ${h(e.code)}`}</div>`;
    return;
  }
  const when = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  app.innerHTML = `
    <div class="hint">Messages players sent from the game. Only you can see them. The game never sends names or phone numbers.</div>
    <div class="card">
      <h2>Messages <span class="badge">${d.messages.length}</span></h2>
      ${d.messages.length ? `<ul class="list fb">${d.messages.map((m) => `
        <li><div class="names">
          <div class="date">${h(when(m.created))} · ${h(m.lang)}${m.place ? ` · ${h(m.place)}` : ''}${m.app ? ` · app ${h(m.app)}` : ''}</div>
          <div class="msg">${h(m.message)}</div></div>
          <button class="danger" data-del="${m.id}" title="Delete this message">🗑</button>
        </li>`).join('')}</ul>`
        : '<p class="muted">No messages yet.</p>'}
    </div>`;
  for (const b of app.querySelectorAll('[data-del]')) {
    b.onclick = async () => {
      if (!confirm('Delete this message?')) return;
      try {
        await api('admin/feedback/delete', { method: 'POST', body: { ids: [Number(b.dataset.del)] } });
        toast('Deleted.');
        showFeedback();
      } catch (e) {
        toast(`Could not delete: ${e.code}`);
      }
    };
  }
}

start();
