import { parseScript, guessTitle } from './parser.js';
import { Tracker } from './tracker.js';
import { Listener, speechSupported } from './speech.js';
import * as drive from './drive.js';

const $ = (s) => document.querySelector(s);

// ─────────────────────────── storage ───────────────────────────
const store = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Could not save (storage full?)'); }
  },
};

const DEFAULTS = {
  mirrorH: true, mirrorV: false,
  fontSize: 56, lineHeight: 1.35, margin: 8, readLine: 33,
  theme: 'white', align: 'left', orientation: 'any',
  dimRead: true, showHud: true, countdown: true,
  mode: speechSupported ? 'voice' : 'auto',
  resumeWords: 2, lang: 'en-US', autoSpeed: 60,
  clientId: '', driveFolder: '',
};
const settings = { ...DEFAULTS, ...store.get('settings', {}) };
const saveSettings = () => { store.set('settings', settings); applySettings(); };

const DEMO = `Welcome to Cue
This is a demo script so you can try voice follow. Start reading out loud and the words will move up to meet the red reading line, as fast or as slow as you talk.
[[Stage notes in double brackets look like this. Cue never waits for them.]]
Single brackets mark an ad-lib. When you reach one, scrolling stops and the screen says AD LIB. [Say anything you like here, then carry on with the script]
And just like that, saying these words picks things back up again.
Lost your place? Tap any word to jump there. Then open a script from Google Drive and you are ready to roll.`;

let scripts = store.get('scripts', null);
if (!scripts) {
  scripts = [{ id: 'demo', title: 'Welcome to Cue (demo)', text: DEMO, source: 'paste', updated: Date.now() }];
  store.set('scripts', scripts);
}
const saveScripts = () => store.set('scripts', scripts);

// ─────────────────────────── helpers ───────────────────────────
let toastTimer = 0;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
// The toast lives in the prompter view; make it work on the library too.
document.body.appendChild($('#toast'));
$('#toast').style.position = 'fixed';

const fmtTime = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const estMinutes = (words) => Math.max(1, Math.round(words / 150));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ─────────────────────────── settings UI ───────────────────────────
const OUT_FMT = {
  fontSize: (v) => `${v}px`, lineHeight: (v) => `${(+v).toFixed(2)}×`, margin: (v) => `${v}%`,
  readLine: (v) => `${v}% from top`, autoSpeed: (v) => `${v} px/s`,
};
function bindSettings() {
  document.querySelectorAll('[data-set]').forEach((el) => {
    const key = el.dataset.set;
    if (el.type === 'checkbox') el.checked = !!settings[key];
    else el.value = settings[key];
    const out = document.querySelector(`[data-out="${key}"]`);
    if (out) out.textContent = OUT_FMT[key](settings[key]);
    el.oninput = () => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'range' || key === 'resumeWords') v = Number(v);
      if (typeof v === 'string') v = v.trim();
      settings[key] = v;
      if (out) out.textContent = OUT_FMT[key](v);
      saveSettings();
    };
  });
}

function applySettings() {
  const r = document.documentElement.style;
  r.setProperty('--p-size', settings.fontSize + 'px');
  r.setProperty('--p-lh', settings.lineHeight);
  r.setProperty('--p-margin', settings.margin + '%');
  r.setProperty('--p-readline', settings.readLine + '%');
  document.body.className = settings.theme === 'white' ? '' : 'theme-' + settings.theme;
  const stage = $('#stage');
  stage.classList.toggle('mirror-h', settings.mirrorH);
  stage.classList.toggle('mirror-v', settings.mirrorV);
  $('#text').classList.toggle('center', settings.align === 'center');
  $('#text').classList.toggle('dim', settings.dimRead);
  $('#hud').hidden = !settings.showHud;
  $('#cMode').textContent = settings.mode === 'voice' ? '🎤' : '⏬';
  $('#speedGroup').hidden = settings.mode !== 'auto';
  $('#speedVal').textContent = settings.autoSpeed;
  if (P) {
    P.tracker.resumeWords = settings.resumeWords;
    requestAnimationFrame(() => refreshScroll(true));
  }
}

// ─────────────────────────── library ───────────────────────────
function renderLibrary() {
  const list = $('#scriptList');
  list.innerHTML = '';
  $('#libEmpty').hidden = scripts.length > 0;
  const sorted = [...scripts].sort((a, b) => (b.opened || b.updated) - (a.opened || a.updated));
  for (const s of sorted) {
    const words = s.text.split(/\s+/).filter(Boolean).length;
    const li = document.createElement('li');
    li.className = 'script-item';
    li.innerHTML = `
      <button class="script-open">
        <div class="script-title">${esc(s.title)}</div>
        <div class="script-meta"><span class="badge">${s.source === 'drive' ? 'Drive' : 'Pasted'}</span>
          ${words} words · ~${estMinutes(words)} min</div>
      </button>
      ${s.source === 'drive'
        ? '<button class="icon-btn" data-act="refresh" aria-label="Refresh from Drive">↻</button>'
        : '<button class="icon-btn" data-act="edit" aria-label="Edit">✎</button>'}
      <button class="icon-btn" data-act="delete" aria-label="Delete">🗑</button>`;
    li.querySelector('.script-open').onclick = () => openPrompter(s);
    li.querySelector('[data-act=delete]').onclick = () => {
      if (!confirm(`Remove "${s.title}" from this phone?${s.source === 'drive' ? ' (It stays in Google Drive.)' : ''}`)) return;
      scripts = scripts.filter((x) => x !== s);
      saveScripts();
      renderLibrary();
    };
    const edit = li.querySelector('[data-act=edit]');
    if (edit) edit.onclick = () => openPaste(s);
    const refresh = li.querySelector('[data-act=refresh]');
    if (refresh) {
      refresh.onclick = async () => {
        refresh.innerHTML = '<span class="spin">↻</span>';
        try {
          const changed = await refreshFromDrive(s, true);
          toast(changed ? 'Updated from Drive' : 'Already up to date');
        } catch (e) { toast(e.message, 4000); }
        renderLibrary();
      };
    }
    list.appendChild(li);
  }
}

async function refreshFromDrive(s, force = false) {
  const meta = await drive.fetchMeta(settings.clientId, s.driveId);
  if (!force && meta.modifiedTime === s.modified) return false;
  if (meta.modifiedTime === s.modified && force) {
    // fall through anyway on a manual refresh: cheap and reassuring
  }
  const text = await drive.fetchDoc(settings.clientId, s.driveId);
  const changed = text !== s.text || meta.name !== s.title;
  Object.assign(s, { text, title: meta.name, modified: meta.modifiedTime, updated: Date.now() });
  saveScripts();
  return changed;
}

// ─────────────────────────── paste dialog ───────────────────────────
let editing = null;
function openPaste(s = null) {
  editing = s;
  $('#pasteHeading').textContent = s ? 'Edit script' : 'Paste a script';
  $('#pasteTitle').value = s ? s.title : '';
  $('#pasteText').value = s ? s.text : '';
  $('#pasteDlg').showModal();
}
$('#openPaste').onclick = () => openPaste();
$('#pasteSave').onclick = () => {
  const text = $('#pasteText').value;
  if (!text.trim()) { $('#pasteText').focus(); return; }
  const title = $('#pasteTitle').value.trim() || guessTitle(text);
  if (editing) Object.assign(editing, { text, title, updated: Date.now() });
  else scripts.push({ id: 'p' + Date.now(), title, text, source: 'paste', updated: Date.now() });
  saveScripts();
  $('#pasteDlg').close();
  renderLibrary();
};

// ─────────────────────────── drive dialog ───────────────────────────
let searchTimer = 0;
async function loadDriveList() {
  const status = $('#driveStatus');
  const list = $('#driveList');
  $('#driveFolderNote').hidden = !settings.driveFolder;
  $('#driveFolderNote').textContent = `Showing docs in "${settings.driveFolder}"`;
  if (!settings.clientId) {
    list.innerHTML = '';
    status.innerHTML = 'To connect Drive, paste your Google OAuth Client ID in <a href="#" id="goSettings">Settings</a>. (Setup steps are in the README.)';
    $('#goSettings').onclick = (e) => { e.preventDefault(); $('#driveDlg').close(); openSettings(); };
    return;
  }
  if (!drive.isSignedIn()) {
    list.innerHTML = '<li><button type="button" id="driveSignIn"><b>Sign in with Google</b><small>Read-only access to your Docs</small></button></li>';
    status.textContent = '';
    $('#driveSignIn').onclick = async () => {
      status.textContent = 'Signing in…';
      try { await drive.signIn(settings.clientId); loadDriveList(); } catch (e) { status.textContent = e.message; }
    };
    return;
  }
  status.textContent = 'Loading…';
  try {
    const files = await drive.listDocs(settings.clientId, {
      search: $('#driveSearch').value.trim(), folderName: settings.driveFolder,
    });
    list.innerHTML = '';
    status.textContent = files.length ? '' : 'No Google Docs found.';
    for (const f of files) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `${esc(f.name)}<small>Edited ${new Date(f.modifiedTime).toLocaleString()}</small>`;
      b.onclick = () => importDoc(f, b);
      li.appendChild(b);
      list.appendChild(li);
    }
  } catch (e) {
    status.textContent = e.message;
  }
}

async function importDoc(f, btn) {
  btn.disabled = true;
  btn.querySelector('small').textContent = 'Loading…';
  try {
    const text = await drive.fetchDoc(settings.clientId, f.id);
    let s = scripts.find((x) => x.driveId === f.id);
    if (!s) { s = { id: 'd' + f.id, driveId: f.id, source: 'drive' }; scripts.push(s); }
    Object.assign(s, { title: f.name, text, modified: f.modifiedTime, updated: Date.now() });
    saveScripts();
    renderLibrary();
    $('#driveDlg').close();
    openPrompter(s);
  } catch (e) {
    btn.disabled = false;
    btn.querySelector('small').textContent = e.message;
  }
}

$('#openDrive').onclick = () => { $('#driveDlg').showModal(); loadDriveList(); };
$('#driveSearch').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadDriveList, 400); };
$('#driveSearch').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); loadDriveList(); } };
$('#driveSignOut').onclick = () => { drive.signOut(); loadDriveList(); };

function openSettings() { bindSettings(); $('#settingsDlg').showModal(); }
$('#openSettings').onclick = openSettings;

// ─────────────────────────── prompter ───────────────────────────
let P = null;        // current prompter session
let listener = null;
let wakeLock = null;
let fadeTimer = 0;

function render(parsed) {
  const text = $('#text');
  text.innerHTML = '';
  const tokenSpan = new Map();
  for (const para of parsed.paragraphs) {
    const p = document.createElement('p');
    para.forEach((tok, i) => {
      const span = document.createElement('span');
      if (tok.type === 'word') {
        span.className = 'w';
        span.dataset.i = tok.first;
        span.textContent = tok.text;
      } else {
        span.className = tok.type;
        span.textContent = tok.text;
        span.dataset.tok = tok.id;
      }
      tokenSpan.set(tok.id, span);
      if (i) p.append(' ');
      p.appendChild(span);
    });
    text.appendChild(p);
  }
  return {
    wordSpans: parsed.words.map((w) => tokenSpan.get(w.tokenId)),
    adlibSpans: [...text.querySelectorAll('.adlib')],
    tokenSpan,
  };
}

function openPrompter(s) {
  s.opened = Date.now();
  saveScripts();
  const parsed = parseScript(s.text);
  $('#library').hidden = true;
  $('#prompter').hidden = false;
  const dom = render(parsed);
  P = {
    script: s,
    parsed,
    ...dom,
    tracker: new Tracker(parsed, { resumeWords: settings.resumeWords }),
    state: 'ready',
    offset: 0,
    lastPos: 0,
    autoAdlibIdx: 0,     // next ad-lib span auto-scroll should stop at
    stats: null,
  };
  $('#wrap').hidden = true;
  $('#adlibBanner').hidden = true;
  applySettings();
  setPlayIcon();
  updateHud();
  requestAnimationFrame(() => { markPosition(true); });
  revealControls(false);
  lockOrientation();

  // Quietly pick up edits made in Google Docs since last time.
  if (s.source === 'drive' && drive.isSignedIn() && navigator.onLine) {
    refreshFromDrive(s).then((changed) => {
      if (!changed || !P || P.script !== s) return;
      if (P.state === 'ready') { toast('Updated from Drive'); openPrompter(s); }
      else toast('A newer version is on Drive. Reopen to load it.', 4000);
    }).catch(() => {});
  }
}

function closePrompter() {
  stopRunning();
  P = null;
  releaseWake();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  try { screen.orientation.unlock(); } catch { /* not supported */ }
  $('#prompter').hidden = true;
  $('#library').hidden = false;
  renderLibrary();
}

// ── scrolling ──
function readLineY() {
  return $('#stage').clientHeight * settings.readLine / 100;
}
function setOffset(y, instant = false) {
  P.offset = y;
  const t = $('#text');
  t.classList.toggle('no-anim', instant || settings.mode === 'auto');
  t.style.transform = `translateY(${-y}px)`;
}
function centerOn(el, instant = false) {
  if (!el) return;
  setOffset(el.offsetTop + el.offsetHeight / 2 - readLineY(), instant);
}

/** Point the screen at the tracker's position and update word colours. */
function markPosition(instant = false) {
  const { tracker, wordSpans } = P;
  const pos = tracker.pos;
  const from = Math.min(P.lastPos, pos);
  const to = Math.max(P.lastPos, pos);
  for (let i = Math.max(0, from - 1); i <= Math.min(wordSpans.length - 1, to); i++) {
    wordSpans[i].classList.toggle('read', i < pos);
    wordSpans[i].classList.remove('cur');
  }
  if (instant) wordSpans.forEach((s, i) => s.classList.toggle('read', i < pos));
  if (pos > 0 && pos <= wordSpans.length) wordSpans[pos - 1].classList.add('cur');
  P.lastPos = pos;

  // ad-lib styling
  P.adlibSpans.forEach((s) => s.classList.remove('active'));
  for (const [g, tokId] of tracker.gates) {
    P.tokenSpan.get(tokId).classList.toggle('done', tracker.cleared.has(g));
  }
  if (tracker.mode === 'adlib') {
    const span = P.tokenSpan.get(tracker.gates.get(tracker.activeGate));
    span.classList.add('active');
    centerOn(span, instant);
    const n = tracker.resumeCount();
    const cue = P.parsed.words.slice(tracker.activeGate, tracker.activeGate + n)
      .map((w) => P.parsed.paragraphs.flat().find((t) => t.id === w.tokenId).text)
      .filter((t, i, a) => a.indexOf(t) === i).join(' ');
    showAdlib(cue ? `Back to script on: “${cue}”` : '');
  } else {
    hideAdlib();
    centerOn(wordSpans[Math.min(pos, wordSpans.length - 1)], instant);
  }
}

function refreshScroll(instant) {
  if (!P) return;
  if (settings.mode === 'voice' || P.state === 'ready') markPosition(instant);
}

// ── ad-lib banner ──
function showAdlib(hint) {
  if (!$('#adlibBanner').hidden) return;
  $('#adlibHint').textContent = hint;
  $('#adlibBanner').hidden = false;
  P.adlibStart = performance.now();
  if (P.stats) P.stats.adlibs++;
}
function hideAdlib() {
  if ($('#adlibBanner').hidden) return;
  $('#adlibBanner').hidden = true;
  if (P.stats && P.adlibStart && P.state === 'running') P.stats.adlibMs += performance.now() - P.adlibStart;
  P.adlibStart = 0;
}

// ── voice ──
function onWords(tail) {
  if (!P || P.state !== 'running' || settings.mode !== 'voice') return;
  const before = P.tracker.pos;
  if (!P.tracker.hear(tail)) return;
  if (P.stats) P.stats.words += Math.max(0, P.tracker.pos - before);
  markPosition();
  if (P.tracker.done) setTimeout(() => P && P.tracker.done && P.state === 'running' && finish(), 1200);
}
function onMicState(state, detail) {
  $('#micDot').className = 'mic-dot ' + state;
  if (state === 'denied') toast('Microphone blocked. Allow it for this site in Chrome settings.', 5000);
  if (state === 'error' && detail === 'network') toast('Voice needs an internet connection', 3000);
}

// ── auto-scroll ──
function autoLoop(now) {
  if (!P || P.state !== 'running' || settings.mode !== 'auto') return;
  const dt = Math.min(0.1, (now - (P.lastFrame || now)) / 1000);
  P.lastFrame = now;
  if (P.autoPaused) { requestAnimationFrame(autoLoop); return; }
  let next = P.offset + settings.autoSpeed * dt;
  const line = readLineY();
  const ad = P.adlibSpans[P.autoAdlibIdx];
  if (ad && ad.offsetTop + ad.offsetHeight / 2 <= next + line) {
    centerOn(ad);
    ad.classList.add('active');
    P.autoPaused = true;
    showAdlib(ad.textContent);
    requestAnimationFrame(autoLoop);
    return;
  }
  setOffset(next);
  // dim what's scrolled past the reading line
  if (settings.dimRead) {
    let i = P.autoWordIdx || 0;
    while (i < P.wordSpans.length && P.wordSpans[i].offsetTop + P.wordSpans[i].offsetHeight <= next + line) {
      P.wordSpans[i].classList.add('read');
      i++;
    }
    P.autoWordIdx = i;
  }
  const textEl = $('#text');
  const endY = textEl.scrollHeight - window.innerHeight; // bottom padding is 100vh
  if (next + line > endY) { finish(); return; }
  requestAnimationFrame(autoLoop);
}
function resumeAutoAdlib() {
  const ad = P.adlibSpans[P.autoAdlibIdx];
  if (ad) { ad.classList.remove('active'); ad.classList.add('done'); }
  P.autoAdlibIdx++;
  P.autoPaused = false;
  hideAdlib();
}

/** Word index sitting on the reading line right now (for switching modes). */
function wordAtReadLine() {
  const y = P.offset + readLineY();
  const spans = P.wordSpans;
  let lo = 0, hi = spans.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].offsetTop + spans[mid].offsetHeight < y) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// ── run state ──
function setPlayIcon() {
  const running = P && (P.state === 'running' || P.state === 'countdown');
  $('#cPlay').textContent = running ? '⏸' : '▶';
}

async function start() {
  if (!P) return;
  if (P.state === 'done') restart();
  enterFullscreen();
  acquireWake();
  if (!P.stats) P.stats = { elapsed: 0, words: 0, adlibs: 0, adlibMs: 0 };
  if (settings.mode === 'voice') startListening();
  if (settings.countdown && P.state === 'ready') {
    P.state = 'countdown';
    setPlayIcon();
    const cd = $('#countdown');
    cd.hidden = false;
    for (const n of [3, 2, 1]) {
      if (!P || P.state !== 'countdown') { cd.hidden = true; return; }
      cd.textContent = n;
      cd.classList.remove('tick'); void cd.offsetWidth; cd.classList.add('tick');
      await new Promise((r) => setTimeout(r, 1000));
    }
    cd.hidden = true;
    if (!P || P.state !== 'countdown') return;
  }
  P.state = 'running';
  P.runStart = performance.now();
  if (P.adlibStart) P.adlibStart = performance.now();
  P.lastFrame = 0;
  setPlayIcon();
  revealControls();
  if (settings.mode === 'auto') requestAnimationFrame(autoLoop);
}

function pause() {
  if (!P) return;
  if (P.state === 'running') {
    P.stats.elapsed += performance.now() - P.runStart;
    if (P.adlibStart) { P.stats.adlibMs += performance.now() - P.adlibStart; P.adlibStart = performance.now(); }
  }
  if (P.state === 'running' || P.state === 'countdown') P.state = 'paused';
  $('#countdown').hidden = true;
  stopRunning();
  setPlayIcon();
  revealControls(false);
}

function stopRunning() {
  if (listener) listener.stop();
  $('#micDot').className = 'mic-dot';
}

function startListening() {
  if (!speechSupported) { toast('Voice follow is not supported in this browser'); return; }
  if (!listener) listener = new Listener({ lang: settings.lang, onWords, onState: onMicState });
  listener.lang = settings.lang;
  listener.clear();
  listener.start();
}

function togglePlay() {
  if (!P) return;
  if (P.state === 'running' || P.state === 'countdown') pause(); else start();
}

function restart() {
  if (!P) return;
  const wasRunning = P.state === 'running';
  if (wasRunning) pause();
  P.tracker.reset();
  P.lastPos = P.wordSpans.length;
  P.autoAdlibIdx = 0;
  P.autoWordIdx = 0;
  P.autoPaused = false;
  P.stats = null;
  P.state = 'ready';
  P.adlibStart = 0;
  $('#wrap').hidden = true;
  $('#adlibBanner').hidden = true;
  P.adlibSpans.forEach((s) => s.classList.remove('active', 'done'));
  markPosition(true);
  if (settings.mode === 'auto') hideAdlib();
  updateHud();
  setPlayIcon();
}

function finish() {
  if (!P || P.state === 'done') return;
  pause();
  P.state = 'done';
  setPlayIcon();
  const st = P.stats;
  const speakingMin = Math.max(0.01, (st.elapsed - st.adlibMs) / 60000);
  const rows = [
    ['Total time', fmtTime(st.elapsed)],
    ['Words', P.parsed.wordCount],
    ['Pace', settings.mode === 'voice' ? `${Math.round(st.words / speakingMin)} wpm` : `${settings.autoSpeed} px/s`],
  ];
  if (st.adlibs) rows.push(['Ad-libs', `${st.adlibs} · ${fmtTime(st.adlibMs)}`]);
  $('#wrapStats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('#wrap').hidden = false;
  releaseWake();
}

// ── manual navigation ──
function jumpToWord(i) {
  if (!P) return;
  if (settings.mode === 'auto') {
    const span = P.wordSpans[i];
    if (!span) return;
    P.autoAdlibIdx = P.adlibSpans.findIndex((a) => a.offsetTop + a.offsetHeight / 2 > span.offsetTop + span.offsetHeight / 2);
    if (P.autoAdlibIdx < 0) P.autoAdlibIdx = P.adlibSpans.length;
    P.autoPaused = false;
    hideAdlib();
    P.adlibSpans.forEach((a, k) => { a.classList.remove('active'); a.classList.toggle('done', k < P.autoAdlibIdx); });
    P.wordSpans.forEach((s, k) => s.classList.toggle('read', k < i));
    P.autoWordIdx = i;
    centerOn(span);
    return;
  }
  P.tracker.jumpTo(i);
  if (listener) listener.clear();
  markPosition();
}

function moveLine(dir) {
  if (!P) return;
  if (settings.mode === 'auto') {
    const lh = settings.fontSize * settings.lineHeight;
    setOffset(Math.max(-readLineY(), P.offset + dir * lh));
    return;
  }
  const spans = P.wordSpans;
  const n = spans.length;
  if (!n) return;
  if (P.tracker.mode === 'adlib' && dir > 0) { P.tracker.skipAdlib(); markPosition(); return; }
  const pos = Math.min(P.tracker.pos, n - 1);
  const top = spans[pos].offsetTop;
  let i = pos;
  if (dir > 0) {
    while (i < n - 1 && spans[i].offsetTop <= top + 2) i++;
    if (spans[i].offsetTop <= top + 2) return;
  } else {
    while (i > 0 && spans[i].offsetTop >= top - 2) i--;
    const prevTop = spans[i].offsetTop;
    if (prevTop >= top - 2) { jumpToWord(0); return; }
    while (i > 0 && spans[i - 1].offsetTop >= prevTop - 2) i--;
  }
  jumpToWord(i);
}

function skipOrToggle() {
  if (!P) return;
  if (P.state === 'running' && settings.mode === 'voice' && P.tracker.mode === 'adlib') {
    P.tracker.skipAdlib();
    markPosition();
  } else if (P.state === 'running' && settings.mode === 'auto' && P.autoPaused) {
    resumeAutoAdlib();
  } else {
    togglePlay();
  }
}

// ── HUD ──
function updateHud() {
  if (!P) return;
  const st = P.stats;
  let elapsed = st ? st.elapsed : 0;
  if (P.state === 'running') elapsed += performance.now() - P.runStart;
  $('#hudTime').textContent = fmtTime(elapsed);
  let adlibMs = st ? st.adlibMs : 0;
  if (P.adlibStart && P.state === 'running') {
    const cur = performance.now() - P.adlibStart;
    adlibMs += cur;
    $('#adlibTimer').textContent = fmtTime(cur);
  }
  const speakingMin = (elapsed - adlibMs) / 60000;
  const wpm = st && speakingMin > 0.15 && settings.mode === 'voice' ? Math.round(st.words / speakingMin) : 0;
  $('#hudWpm').textContent = wpm ? `${wpm} wpm` : '— wpm';
  const left = P.tracker.words.length - P.tracker.pos;
  $('#hudLeft').textContent = settings.mode === 'voice' ? `~${fmtTime((left / (wpm || 150)) * 60000)} left` : '';
}
setInterval(updateHud, 250);

// ── controls fade ──
function revealControls(autoFade = true) {
  const c = $('#controls');
  c.classList.remove('faded');
  clearTimeout(fadeTimer);
  if (autoFade && P && P.state === 'running') fadeTimer = setTimeout(() => c.classList.add('faded'), 3000);
}

// ── device niceties ──
async function acquireWake() {
  try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* denied */ }
  if (wakeLock) wakeLock.addEventListener?.('release', () => { wakeLock = null; });
}
function releaseWake() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}
function enterFullscreen() {
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(lockOrientation).catch(() => {});
  }
}
function lockOrientation() {
  if (settings.orientation === 'any') return;
  try { screen.orientation.lock(settings.orientation).catch(() => {}); } catch { /* unsupported */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && P && P.state === 'running') pause();
  if (!document.hidden && P && P.state === 'running') acquireWake();
});
window.addEventListener('resize', () => refreshScroll(true));

// ── wiring ──
$('#cPlay').onclick = togglePlay;
$('#cBack').onclick = closePrompter;
$('#cRestart').onclick = restart;
$('#cPrevLine').onclick = () => moveLine(-1);
$('#cNextLine').onclick = () => moveLine(1);
$('#cBigger').onclick = () => { settings.fontSize = Math.min(140, settings.fontSize + 4); saveSettings(); };
$('#cSmaller').onclick = () => { settings.fontSize = Math.max(24, settings.fontSize - 4); saveSettings(); };
$('#cFaster').onclick = () => { settings.autoSpeed = Math.min(300, settings.autoSpeed + 5); saveSettings(); };
$('#cSlower').onclick = () => { settings.autoSpeed = Math.max(10, settings.autoSpeed - 5); saveSettings(); };
$('#cMirror').onclick = () => {
  const states = [[true, false], [false, false], [false, true], [true, true]];
  const i = states.findIndex(([h, v]) => h === settings.mirrorH && v === settings.mirrorV);
  [settings.mirrorH, settings.mirrorV] = states[(i + 1) % states.length];
  saveSettings();
  toast(['Mirrored ↔', 'Normal', 'Flipped ↕', 'Mirrored ↔ and flipped ↕'][(i + 1) % states.length]);
};
$('#cMode').onclick = () => {
  if (!P) return;
  if (settings.mode === 'voice') {
    settings.mode = 'auto';
    if (listener) listener.stop();
    P.autoAdlibIdx = 0;
    jumpToWord(Math.min(P.tracker.pos, P.wordSpans.length - 1));
    toast('Auto-scroll: steady speed, use − / + to adjust');
  } else {
    if (!speechSupported) { toast('Voice follow is not supported in this browser'); return; }
    settings.mode = 'voice';
    const i = wordAtReadLine();
    P.tracker.jumpTo(i);
    P.autoPaused = false;
    hideAdlib();
    markPosition(true);
    if (P.state === 'running') startListening();
    toast('Voice follow: scrolls as you speak');
  }
  saveSettings();
  if (P.state === 'running' && settings.mode === 'auto') { P.lastFrame = 0; requestAnimationFrame(autoLoop); }
};
$('#wrapAgain').onclick = () => { restart(); };
$('#wrapDone').onclick = closePrompter;

$('#stage').addEventListener('click', (e) => {
  revealControls();
  if (!P || P.state === 'countdown') return;
  const w = e.target.closest('.w');
  if (w && +w.dataset.i >= 0) { jumpToWord(+w.dataset.i); return; }
  if (e.target.closest('.adlib.active')) skipOrToggle();
});
$('#controls').addEventListener('pointerdown', () => revealControls());

document.addEventListener('keydown', (e) => {
  if (!P || document.querySelector('dialog[open]')) return;
  switch (e.key) {
    case ' ': case 'Enter': case 'MediaPlayPause': case 'k':
      skipOrToggle(); break;
    case 'ArrowDown': case 'PageDown': case 'ArrowRight':
      moveLine(1); break;
    case 'ArrowUp': case 'PageUp': case 'ArrowLeft':
      moveLine(-1); break;
    case 'Escape':
      if (P.state !== 'running') closePrompter(); else pause();
      break;
    case 'r': restart(); break;
    case 'm': $('#cMirror').click(); break;
    default: return;
  }
  e.preventDefault();
});

// ─────────────────────────── boot ───────────────────────────
applySettings();
renderLibrary();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// Expose for debugging / automated tests.
window.cue = { get P() { return P; }, settings, onWords, openPrompter, scripts: () => scripts };
