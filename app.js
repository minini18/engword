/* 영어 단어 탐험대 — words/ 폴더의 .txt 파일을 회차로 읽어 공부·게임하는 앱 */
'use strict';

const $app = document.getElementById('app');

/* ================= 저장소 (아이 기기 안) ================= */
const store = {
  get(k, d) {
    try { const v = localStorage.getItem('wq_' + k); return v == null ? d : JSON.parse(v); }
    catch { return d; }
  },
  set(k, v) { try { localStorage.setItem('wq_' + k, JSON.stringify(v)); } catch {} },
};

const state = {
  rounds: [],
  selected: new Set(store.get('selected', [])),
  count: store.get('count', 10),
  modes: store.get('modes', null) || [store.get('mode', 'en2ko')],   // 여러 개 선택 가능
  sound: store.get('sound', true),
};

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
state.modes = state.modes.filter(id => id !== 'speak' || SR);
if (!state.modes.length) state.modes = ['en2ko'];

const MODES = [
  { id: 'en2ko',  ic: '🔤', nm: '뜻 고르기',   ds: '영어 보고 뜻 고르기' },
  { id: 'ko2en',  ic: '💬', nm: '영어 고르기', ds: '뜻 보고 영어 고르기' },
  { id: 'listen', ic: '🎧', nm: '듣고 고르기', ds: '발음 듣고 고르기' },
  { id: 'spell',  ic: '✏️', nm: '철자 쓰기',   ds: '뜻 보고 영어 쓰기' },
  { id: 'speak',  ic: '🎤', nm: '말하기',      ds: SR ? '뜻 보고 영어로 말하기' : '이 브라우저는 안 돼요' },
];
const modeName = m => {
  const ids = Array.isArray(m) ? m : [m];
  if (ids.length > 2) return `섞어서 ${ids.length}종류`;
  return ids.map(id => (MODES.find(x => x.id === id) || {}).nm || id).join(' + ');
};

/* 게임 종류 켜고 끄기 (최소 1개는 남김) */
function toggleMode(id) {
  const on = state.modes.includes(id);
  if (on && state.modes.length === 1) { toast('게임 종류는 하나 이상 골라야 해요'); return; }
  state.modes = on ? state.modes.filter(x => x !== id) : MODES.map(m => m.id).filter(x => x === id || state.modes.includes(x));
  store.set('modes', state.modes);
}
const modesHtml = (withDesc = true) => MODES.map(m => `
  <button class="mode ${state.modes.includes(m.id) ? 'on' : ''}" data-mode="${m.id}" ${m.id === 'speak' && !SR ? 'disabled' : ''}>
    <span class="ic">${m.ic}</span><span class="nm">${m.nm}</span>${withDesc ? `<span class="ds">${m.ds}</span>` : ''}
  </button>`).join('');

/* ================= 유틸 ================= */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const koText = w => w.ko.join(', ');
const norm = s => s.toLowerCase().replace(/[^a-z' -]/g, ' ').replace(/\s+/g, ' ').trim();

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ================= 확인창 (앱 화면 안에 그림 — 브라우저 confirm은 일부 환경에서 안 뜸) ================= */
function askConfirm(title, sub, okLabel = '확인', cancelLabel = '취소', okClass = 'danger') {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true">
        <div class="modal-title">${esc(title)}</div>
        ${sub ? `<div class="modal-sub">${esc(sub).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="${cancelLabel ? 'row' : 'stack'}">
          ${cancelLabel ? `<button class="btn" data-a="no">${esc(cancelLabel)}</button>` : ''}
          <button class="btn ${okClass}" data-a="yes">${esc(okLabel)}</button>
        </div>
      </div>`;
    const close = v => { document.removeEventListener('keydown', onKey); wrap.remove(); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(false); };
    wrap.onclick = e => { if (e.target === wrap) close(false); };
    const noBtn = wrap.querySelector('[data-a="no"]');
    if (noBtn) noBtn.onclick = () => close(false);
    wrap.querySelector('[data-a="yes"]').onclick = () => close(true);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    (noBtn || wrap.querySelector('[data-a="yes"]')).focus();
  });
}

/* ================= 발음 =================
 * 1순위: 원어민 녹음 (Wiktionary에 올라온 Wikimedia Commons 녹음 파일)
 * 2순위: 기기에 설치된 영어 음성 (speechSynthesis)
 * 녹음 주소는 기기에 저장해 두고, 단어를 고르면 미리 찾아 둔다. */
let voice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices();
  const en = vs.filter(v => /^en[-_]US/i.test(v.lang));
  const pref = ['Google US English', 'Samantha', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Zira'];
  voice = pref.map(p => en.find(v => v.name.includes(p))).find(Boolean) || en[0] || vs.find(v => /^en/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

const audioUrls = store.get('audio2', {});   // 단어 → 녹음 주소 ('' = 녹음 없음)
const audioJobs = new Map();
const player = new Audio();
player.preload = 'auto';

async function getJson(url) {
  const r = await fetch(url);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

async function findWikiAudio(word) {
  const api = 'https://en.wiktionary.org/w/api.php?action=query&format=json&origin=*&prop=images&imlimit=50&titles=';
  const j = await getJson(api + encodeURIComponent(word));
  const files = Object.values((j && j.query && j.query.pages) || {})
    .flatMap(p => (p.images || []).map(i => i.title))
    .filter(t => /^File:(en[-_]|LL-Q1860 \(eng\))/i.test(t) && /\.(ogg|oga|wav|mp3|flac)$/i.test(t));
  if (!files.length) return '';
  // 미국식 기본형 > 형용사형 > Lingua Libre 녹음 > 그 밖의 미국식 > 영국식 등
  const exact = new RegExp('^File:en-us-' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(ogg|oga|wav|mp3|flac)$', 'i');
  const rank = t => exact.test(t) ? 0 : /^File:en-us-.*adj/i.test(t) ? 1 : /LL-Q1860/.test(t) ? 2 : /^File:en-us-/i.test(t) ? 3 : 4;
  const file = files.sort((a, b) => rank(a) - rank(b))[0];
  const info = await getJson('https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=videoinfo&viprop=url|derivatives&titles=' + encodeURIComponent(file));
  const page = Object.values((info && info.query && info.query.pages) || {})[0];
  const vi = page && page.videoinfo && page.videoinfo[0];
  if (!vi) return '';
  const mp3 = (vi.derivatives || []).find(d => /mpeg|mp3/.test(d.type));
  return mp3 ? mp3.src : vi.url;
}

function lookupAudio(word) {
  const k = word.toLowerCase().trim();
  if (k in audioUrls) return Promise.resolve(audioUrls[k]);
  if (audioJobs.has(k)) return audioJobs.get(k);
  const job = (async () => {
    try {
      const url = await findWikiAudio(k);
      audioUrls[k] = url;
      store.set('audio2', audioUrls);
      return url;
    } catch {
      return '';   // 인터넷 오류는 저장하지 않고 다음에 다시 시도
    } finally {
      audioJobs.delete(k);
    }
  })();
  audioJobs.set(k, job);
  return job;
}

/* 고른 단어들의 녹음 주소를 미리 찾아 둔다 (4개씩 동시에) */
async function prefetchAudio(words) {
  const todo = [...new Set(words.map(w => w.en.toLowerCase()))].filter(k => !(k in audioUrls));
  for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(lookupAudio));
}

function stopAudio() {
  try { player.pause(); } catch {}
  if (window.speechSynthesis) speechSynthesis.cancel();
}

function playUrl(url, slow) {
  return new Promise(res => {
    player.onerror = () => res(false);
    player.src = url;
    player.playbackRate = slow ? 0.7 : 1;
    player.preservesPitch = player.mozPreservesPitch = player.webkitPreservesPitch = true;
    const p = player.play();
    if (p && p.then) p.then(() => res(true), () => res(false)); else res(true);
  });
}

let warnedVoice = false;
function speakTTS(text, slow) {
  if (!('speechSynthesis' in window)) { toast('이 브라우저는 발음 기능이 없어요'); return; }
  if (!voice && !warnedVoice) { warnedVoice = true; toast('이 단어는 원어민 녹음이 없어서 기기 음성으로 읽어요'); }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (voice) u.voice = voice;
  u.rate = slow ? 0.55 : 0.9;
  speechSynthesis.speak(u);
}

let speakSeq = 0;
async function speak(text, slow = false) {
  const seq = ++speakSeq;
  stopAudio();
  const k = text.toLowerCase().trim();
  // 이미 찾아 둔 주소면 바로 재생 (아이패드는 누른 직후에 재생해야 소리가 남)
  let url = audioUrls[k];
  if (url === undefined) {
    url = await Promise.race([lookupAudio(k), new Promise(r => setTimeout(() => r(''), 2500))]);
    if (seq !== speakSeq) return;
  }
  // 기본 녹음(En-us, 대부분 같은 여자 목소리)이 없고 기기에 영어 음성이 있으면
  // 다른 사람 녹음 대신 기기 영어 음성으로 읽어 목소리를 맞춘다
  if (url && !isMainVoice(url) && voice) url = '';
  if (url && await playUrl(url, slow)) return;
  if (seq !== speakSeq) return;
  speakTTS(text, slow);
}

/* Wiktionary의 기본 미국식 녹음(En-us-단어.ogg)인지 — 다른 녹음(Lingua Libre 등)은 녹음한 사람마다 목소리가 다름 */
const isMainVoice = url => /\/En-us-[^/]*$/i.test(decodeURIComponent(url));

/* ================= 효과음 ================= */
let actx;
function beep(good) {
  if (!state.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = good ? [660, 880] : [220, 180];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = good ? 'sine' : 'square';
      o.frequency.value = f;
      const t = actx.currentTime + i * 0.12;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(good ? 0.25 : 0.08, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + 0.2);
    });
  } catch {}
}

/* ================= 단어 불러오기 ================= */
function parseWords(text) {
  let title = '';
  const words = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) { if (!title) title = line.replace(/^#+/, '').trim(); continue; }
    const m = line.match(/^([^,\t]+)[,\t](.+)$/);
    if (!m) continue;
    const en = m[1].trim();
    const ko = m[2].split('/').map(s => s.trim()).filter(Boolean);
    if (en && ko.length) words.push({ en, ko });
  }
  return { title, words };
}

async function fetchText(path) {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return r.text();
}

/* GitHub Pages면 GitHub API로 words 폴더 목록을 읽고, 아니면 01.txt, 02.txt… 순서로 찾아본다 */
/* GitHub Pages 주소(아이디.github.io/저장소)에서 "아이디/저장소"를 알아낸다 */
function detectRepo() {
  const host = location.hostname;
  if (!host.endsWith('.github.io')) return '';
  const owner = host.split('.')[0];
  const first = location.pathname.split('/').filter(Boolean)[0];
  return `${owner}/${first && !first.includes('.') ? first : host}`;
}

async function listFromGitHub() {
  const repo = detectRepo();
  if (!repo) return null;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/words`, { cache: 'no-cache' });
    if (!r.ok) return null;
    const list = await r.json();
    return list.filter(f => f.type === 'file' && /\.txt$/i.test(f.name)).map(f => f.name);
  } catch { return null; }
}

async function probeFiles() {
  const found = [];
  let miss = 0;
  for (let i = 1; i <= 200 && miss < 3; i++) {
    const name = String(i).padStart(2, '0') + '.txt';
    try { found.push({ name, text: await fetchText('words/' + name) }); miss = 0; }
    catch { miss++; }
  }
  return found;
}

function makeRound(name, text) {
  const id = name.replace(/\.txt$/i, '');
  const num = /^\d+$/.test(id) ? parseInt(id, 10) : null;
  const { title, words } = parseWords(text);
  return { id, file: name, label: num != null ? `Day ${num}` : id, title: title.replace(/^Day\s*\d+\s*·?\s*/i, ''), words };
}

async function loadRounds() {
  let files;
  const names = await listFromGitHub();
  if (names) {
    files = await Promise.all(names.map(async n => {
      try { return { name: n, text: await fetchText('words/' + encodeURIComponent(n)) }; } catch { return null; }
    }));
    files = files.filter(Boolean);
  } else {
    files = await probeFiles();
  }
  const collator = new Intl.Collator('ko', { numeric: true });
  const rounds = files.map(f => makeRound(f.name, f.text))
    .filter(r => r.words.length)
    .sort((a, b) => collator.compare(a.id, b.id));
  if (rounds.length) store.set('cache', rounds);
  return rounds;
}

/* ================= 오답 노트 · 기록 · 별 ================= */
const getWrong = () => store.get('wrong', {});
function markWrong(w) {
  const m = getWrong(), k = w.en.toLowerCase();
  m[k] = { en: w.en, ko: w.ko, n: ((m[k] && m[k].n) || 0) + 1, t: Date.now() };
  store.set('wrong', m);
}
function markRight(w) {
  const m = getWrong(), k = w.en.toLowerCase();
  if (!m[k]) return;
  m[k].n -= 1;
  if (m[k].n <= 0) delete m[k];
  store.set('wrong', m);
}
const addStars = n => store.set('stars', store.get('stars', 0) + n);

function poolWords() {
  return state.rounds.filter(r => state.selected.has(r.id)).flatMap(r => r.words);
}
function selectedLabel() {
  const rs = state.rounds.filter(r => state.selected.has(r.id));
  if (rs.length <= 3) return rs.map(r => r.label).join(', ');
  return `${rs[0].label} 외 ${rs.length - 1}개`;
}

/* ================= 아이에게 보이는 Day =================
 * 40개 Day 파일이 모두 words/에 있고, 부모님이 비밀번호를 넣고 보일 Day만 고른다.
 * 고른 목록은 그 기기에 저장된다 (아이 기기에서 골라 주세요). */
const MANAGE_PASS = '3625';   // 아이가 실수로 바꾸지 않게 하는 잠금 (보안용 아님)
let manageOk = false;   // Day 관리에 들어갈 때마다 비밀번호를 묻는다 (나가면 다시 잠김)
const DEFAULT_SHOWN = ['01', '02', '03'];
const getShown = () => new Set(store.get('shown', null) || DEFAULT_SHOWN);
const setShown = set => store.set('shown', [...set]);
const visibleRounds = () => { const s = getShown(); return state.rounds.filter(r => s.has(r.id)); };

/* ================= 화면: 홈 ================= */
function renderHome() {
  if (quiz) stopListening();
  quiz = null;
  const shownRounds = visibleRounds();
  const ids = shownRounds.map(r => r.id);
  state.selected = new Set([...state.selected].filter(id => ids.includes(id)));
  const allOn = ids.length && ids.every(id => state.selected.has(id));
  const pool = poolWords();
  const wrongN = Object.keys(getWrong()).length;
  prefetchAudio(pool);

  $app.innerHTML = `
    <header class="top">
      <h1>🚀 영어 단어 탐험대</h1>
      <div class="stars">⭐ ${store.get('stars', 0)}</div>
    </header>

    <section class="card">
      <div class="sec-head">
        <h2>1. Day 고르기</h2>
        <button class="link" id="selAll">${allOn ? '모두 해제' : '모두 선택'}</button>
      </div>
      <div class="rounds">
        ${shownRounds.length ? '' : '<div class="empty" style="grid-column:1/-1;padding:14px 0">아직 열린 Day가 없어요.<br>부모님이 <b>🔒 Day 관리</b>에서 골라 주세요.</div>'}
        ${shownRounds.map(r => `
          <button class="round ${state.selected.has(r.id) ? 'on' : ''}" data-id="${esc(r.id)}">
            <div class="no">${esc(r.label)}</div>
            <div class="title">${esc(r.title || ' ')}</div>
            <div class="cnt">${r.words.length}단어</div>
          </button>`).join('')}
      </div>
    </section>

    <section class="card">
      <h2>2. 공부하기 <small style="color:var(--muted);font-weight:600;font-size:15px">· 고른 단어 ${pool.length}개</small></h2>
      <div class="row">
        <button class="btn soft" data-go="list">📖 단어 보기</button>
        <button class="btn soft" data-go="flash">🃏 플래시카드</button>
      </div>
    </section>

    <section class="card">
      <h2>3. 게임하기</h2>
      <div class="label">문제 수</div>
      <div class="seg">
        ${[10, 20].map(n => `<button data-count="${n}" class="${state.count === n ? 'on' : ''}">${n}문제</button>`).join('')}
      </div>
      <div class="label">게임 종류 <span style="font-weight:500">· 여러 개 고르면 골고루 섞여 나와요</span></div>
      <div class="modes">${modesHtml()}</div>
      <button class="btn primary huge" id="start">게임 시작! ▶</button>
    </section>

    <div class="row3">
      <button class="btn" data-go="wrong">📝 오답 노트${wrongN ? `<span class="badge">${wrongN}</span>` : ''}</button>
      <button class="btn" data-go="history">📊 내 기록</button>
      <button class="btn" data-go="add">🔒 Day 관리</button>
    </div>

    <div class="foot">
      <button id="sound">${state.sound ? '🔔 효과음 켜짐' : '🔕 효과음 꺼짐'}</button>
      <button id="reload">🔄 단어 새로고침</button>
    </div>`;

  const redraw = () => { const y = window.scrollY; renderHome(); window.scrollTo(0, y); };
  $app.querySelectorAll('.round').forEach(b => b.onclick = () => {
    const id = b.dataset.id;
    state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
    store.set('selected', [...state.selected]);
    redraw();
  });
  $app.querySelector('#selAll').onclick = () => {
    state.selected = allOn ? new Set() : new Set(ids);
    store.set('selected', [...state.selected]);
    redraw();
  };
  $app.querySelectorAll('[data-count]').forEach(b => b.onclick = () => {
    state.count = +b.dataset.count; store.set('count', state.count); redraw();
  });
  $app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { toggleMode(b.dataset.mode); redraw(); });
  $app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    const go = b.dataset.go;
    if ((go === 'list' || go === 'flash') && !pool.length) return toast('먼저 Day를 골라 주세요 👆');
    ({ list: renderList, flash: () => renderFlash(pool), wrong: renderWrong, history: renderHistory, add: () => openManage(renderManage) })[go]();
  });
  $app.querySelector('#start').onclick = () => {
    if (!pool.length) return toast('먼저 Day를 골라 주세요 👆');
    if (pool.length < state.count) toast(`단어가 ${pool.length}개라서 ${pool.length}문제로 할게요`);
    startQuiz(pool, state.modes, Math.min(state.count, pool.length), selectedLabel());
  };
  $app.querySelector('#sound').onclick = () => { state.sound = !state.sound; store.set('sound', state.sound); redraw(); };
  $app.querySelector('#reload').onclick = async () => { await boot(true); toast('단어를 새로 불러왔어요'); };
  window.scrollTo(0, 0);
}

function topBar(title, right = '') {
  return `<header class="top"><button class="back" id="back" aria-label="뒤로">←</button><h2>${title}</h2>${right}</header>`;
}
function bindBack(fn = renderHome) { $app.querySelector('#back').onclick = fn; }
function bindSay(root = $app) {
  root.querySelectorAll('[data-say]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    speak(b.dataset.say, b.classList.contains('slow'));
  });
}
const sayBtns = en => `<button class="say" data-say="${esc(en)}" aria-label="발음 듣기">🔊</button><button class="say slow" data-say="${esc(en)}" aria-label="천천히 듣기">🐢</button>`;

/* ================= 화면: 단어 보기 ================= */
function renderList() {
  const rs = state.rounds.filter(r => state.selected.has(r.id));
  $app.innerHTML = topBar('📖 단어 보기') + rs.map(r => `
    <section class="card">
      <h2>${esc(r.label)}${r.title ? ' · ' + esc(r.title) : ''}</h2>
      <ul class="wl">
        ${r.words.map(w => `<li><span class="en">${esc(w.en)}</span><span class="ko">${esc(koText(w))}</span>${sayBtns(w.en)}</li>`).join('')}
      </ul>
    </section>`).join('');
  bindBack(); bindSay(); window.scrollTo(0, 0);
}

/* ================= 화면: 플래시카드 ================= */
function renderFlash(words, back = renderHome) {
  let list = words.slice(), i = 0, flipped = false;
  const draw = () => {
    const w = list[i];
    $app.innerHTML = topBar('🃏 플래시카드', `<button class="link" id="shuf">🔀 섞기</button>`) + `
      <div class="flash ${flipped ? 'flipped' : ''}" id="card">
        <div class="flash-inner">
          <div class="face face-front"><div class="big">${esc(w.en)}</div><div class="hint">카드를 누르면 뜻이 나와요</div></div>
          <div class="face face-back"><div class="big" style="font-size:40px">${esc(koText(w))}</div><div class="hint">${esc(w.en)}</div></div>
        </div>
      </div>
      <div class="flash-ctrl">
        <button class="btn" id="prev" ${i === 0 ? 'disabled' : ''}>◀ 이전</button>
        <div class="pos">${i + 1} / ${list.length}</div>
        <button class="btn primary" id="next">${i === list.length - 1 ? '처음으로' : '다음 ▶'}</button>
      </div>
      <div style="display:flex;justify-content:center;gap:12px;margin-top:16px">${sayBtns(w.en)}</div>`;
    bindBack(back); bindSay();
    $app.querySelector('#card').onclick = () => { flipped = !flipped; $app.querySelector('#card').classList.toggle('flipped', flipped); };
    $app.querySelector('#prev').onclick = () => { if (i > 0) { i--; flipped = false; draw(); speak(list[i].en); } };
    $app.querySelector('#next').onclick = () => { i = (i + 1) % list.length; flipped = false; draw(); speak(list[i].en); };
    $app.querySelector('#shuf').onclick = () => { list = shuffle(list); i = 0; flipped = false; draw(); toast('카드를 섞었어요'); };
  };
  draw();
  window.scrollTo(0, 0);
}

/* ================= 게임 ================= */
let quiz = null;
let recog = null;

/* 고른 게임 종류를 문제 수만큼 골고루 나눠 담고 섞는다
 * 예) 10문제 · 3종류 → 4/3/3개 (어느 종류가 4개가 될지는 매번 무작위)
 *     같은 종류가 3번 넘게 연달아 나오지 않게 다시 섞는다 */
function spreadModes(modes, n) {
  const order = shuffle(modes);
  const list = Array.from({ length: n }, (_, i) => order[i % order.length]);
  if (modes.length < 2) return list;
  let best = list;
  for (let t = 0; t < 30; t++) {
    const s = shuffle(list);
    if (!s.some((m, i) => i >= 2 && m === s[i - 1] && m === s[i - 2])) return s;
    best = s;
  }
  return best;
}

function startQuiz(words, modes, n, label, back = renderHome) {
  modes = [].concat(modes);
  quiz = {
    modes, label, back, source: words,
    items: shuffle(words).slice(0, n),
    modeList: spreadModes(modes, n),
    i: 0, correct: 0, combo: 0, maxCombo: 0, wrongs: [],
  };
  renderQ();
}

function makeOptions(w, field) {
  const all = state.rounds.flatMap(r => r.words);
  const base = quiz.source.length >= 4 ? quiz.source : all;
  const shown = new Set([field === 'en' ? w.en.toLowerCase() : koText(w)]);
  const others = [];
  for (const o of shuffle(base)) {
    const key = field === 'en' ? o.en.toLowerCase() : koText(o);
    if (shown.has(key)) continue;
    // 뜻이 겹치는 단어(예: good 기쁜 / glad 기쁜)는 헷갈리니 보기에서 뺀다
    if (o.ko.some(k => w.ko.includes(k))) continue;
    shown.add(key); others.push(o);
    if (others.length === 3) break;
  }
  return shuffle([w, ...others]).map(o => ({ label: field === 'en' ? o.en : koText(o), ok: o === w }));
}

function renderQ() {
  const q = quiz, w = q.items[q.i];
  q.locked = false;
  q.opts = null;
  q.mode = q.modeList[q.i];   // 이번 문제의 게임 종류
  const head = `
    <div class="qtop">
      <button class="back" id="quit" aria-label="그만하기">✕</button>
      <div class="bar"><i style="width:${(q.i / q.items.length) * 100}%"></i></div>
      <div class="qnum">${q.i + 1}/${q.items.length}</div>
    </div>
    <div class="combo">${q.combo >= 2 ? `🔥 ${q.combo}연속 정답!` : ''}</div>`;

  let body = '';
  if (q.mode === 'en2ko') {
    q.opts = makeOptions(w, 'ko');
    body = `<div class="qcard"><div class="ask">이 단어의 뜻은?</div><div class="word">${esc(w.en)}</div><div class="minis">${sayBtns(w.en)}</div></div>` + optsHtml(q.opts);
  } else if (q.mode === 'ko2en') {
    q.opts = makeOptions(w, 'en');
    body = `<div class="qcard"><div class="ask">이 뜻의 영어 단어는?</div><div class="word ko">${esc(koText(w))}</div></div>` + optsHtml(q.opts);
  } else if (q.mode === 'listen') {
    q.opts = makeOptions(w, 'en');
    body = `<div class="qcard"><div class="ask">잘 듣고 맞는 단어를 고르세요</div><button class="bigsay" data-say="${esc(w.en)}">🔊</button><div class="minis"><button class="say slow" data-say="${esc(w.en)}">🐢</button></div></div>` + optsHtml(q.opts);
  } else if (q.mode === 'spell') {
    const blanks = w.en.split('').map((c, i) => (i === 0 ? c : c === ' ' ? ' ' : '_')).join(' ');
    body = `<div class="qcard"><div class="ask">영어로 써 보세요</div><div class="word ko">${esc(koText(w))}</div><div class="blanks">${esc(blanks)}</div><div class="minis"><button class="btn soft" id="hint" style="padding:8px 14px;font-size:15px">🔊 소리 힌트</button></div></div>
      <form class="spell" id="spellForm" autocomplete="off">
        <input id="spellIn" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="여기에 쓰기" enterkeyhint="done">
        <button class="btn primary" type="submit">확인</button>
      </form>
      <button class="skip" id="skip">모르겠어요</button>`;
  } else if (q.mode === 'speak') {
    q.tries = 3;
    body = `<div class="qcard"><div class="ask">영어로 말해 보세요</div><div class="word ko">${esc(koText(w))}</div></div>
      <div class="speak-box">
        <button class="mic" id="mic" aria-label="말하기">🎤</button>
        <div class="heard" id="heard">마이크를 누르고 말해요</div>
        <div class="tries" id="tries">기회 3번</div>
        <button class="skip" id="skip">모르겠어요</button>
      </div>`;
  }

  $app.innerHTML = head + body + `<div class="fb" id="fb"></div>`;
  bindSay();
  $app.querySelector('#quit').onclick = async () => {
    stopListening();
    const ok = await askConfirm('게임을 그만할까요?', '지금까지 푼 문제는 저장되지 않아요.', '그만하기', '계속하기');
    if (!ok || quiz !== q) return;
    stopAudio();
    quiz = null;   // 정답 후 자동 넘김 타이머가 게임 화면을 다시 띄우지 않게
    (q.back || renderHome)();
  };

  if (q.opts) {
    $app.querySelectorAll('.opt').forEach(b => b.onclick = () => {
      if (q.locked) return;
      const opt = q.opts[+b.dataset.k];
      $app.querySelectorAll('.opt').forEach((el, k) => {
        if (q.opts[k].ok) el.classList.add('good');
        else if (el === b) el.classList.add('bad');
        else el.classList.add('dim');
      });
      answer(opt.ok);
    });
  }
  if (q.mode === 'en2ko' || q.mode === 'listen') setTimeout(() => speak(w.en), 250);

  if (q.mode === 'spell') {
    const inp = $app.querySelector('#spellIn');
    setTimeout(() => inp.focus(), 50);
    $app.querySelector('#hint').onclick = () => speak(w.en, true);
    $app.querySelector('#spellForm').onsubmit = e => {
      e.preventDefault();
      if (q.locked) return;
      const v = norm(inp.value);
      if (!v) return toast('단어를 써 주세요');
      const ok = v === norm(w.en);
      inp.classList.add(ok ? 'good' : 'bad');
      inp.disabled = true;
      answer(ok, ok ? '' : `내가 쓴 답: ${esc(inp.value)}`);
    };
    $app.querySelector('#skip').onclick = () => { if (!q.locked) { inp.disabled = true; answer(false); } };
  }

  if (q.mode === 'speak') {
    $app.querySelector('#mic').onclick = () => listenOnce(w);
    $app.querySelector('#skip').onclick = () => { if (!q.locked) { stopListening(); answer(false); } };
  }
  window.scrollTo(0, 0);
}

const optsHtml = opts => `<div class="options">${opts.map((o, k) => `<button class="opt" data-k="${k}">${esc(o.label)}</button>`).join('')}</div>`;

/* ---------- 말하기(음성 인식) ---------- */
function stopListening() {
  if (recog) { try { recog.abort(); } catch {} recog = null; }
}

function heardMatches(alts, target) {
  const t = norm(target);
  return alts.some(a => {
    const s = norm(a);
    return s === t || (' ' + s + ' ').includes(' ' + t + ' ');
  });
}

function listenOnce(w) {
  const q = quiz;
  if (q.locked || recog) return;
  const mic = $app.querySelector('#mic'), heard = $app.querySelector('#heard'), tries = $app.querySelector('#tries');
  stopAudio();
  recog = new SR();
  recog.lang = 'en-US';
  recog.interimResults = false;
  recog.continuous = false;
  recog.maxAlternatives = 5;
  let got = false;
  mic.classList.add('on');
  heard.textContent = '듣고 있어요… 말해 보세요!';

  recog.onresult = e => {
    got = true;
    const alts = Array.from(e.results[0]).map(a => a.transcript);
    if (heardMatches(alts, w.en)) {
      heard.innerHTML = `들린 말: <b>${esc(alts[0])}</b>`;
      answer(true);
    } else {
      q.tries -= 1;
      heard.innerHTML = `들린 말: <b>${esc(alts[0] || '?')}</b>`;
      if (q.tries <= 0) { tries.textContent = ''; answer(false); }
      else { tries.textContent = `다시 해 봐요! 기회 ${q.tries}번 남음`; beep(false); }
    }
  };
  recog.onerror = e => {
    got = true;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') heard.textContent = '마이크를 쓸 수 있게 허용해 주세요 🙏';
    else if (e.error === 'no-speech') heard.textContent = '소리가 안 들렸어요. 다시 눌러 주세요';
    else if (e.error !== 'aborted') heard.textContent = '잘 안 됐어요. 다시 눌러 주세요';
  };
  recog.onend = () => {
    mic && mic.classList.remove('on');
    if (!got) heard.textContent = '소리가 안 들렸어요. 다시 눌러 주세요';
    recog = null;
  };
  try { recog.start(); } catch { recog = null; mic.classList.remove('on'); }
}

/* ---------- 채점 ---------- */
function answer(ok, extra = '') {
  const q = quiz, w = q.items[q.i];
  if (q.locked) return;
  q.locked = true;
  beep(ok);
  const fb = $app.querySelector('#fb');
  if (ok) {
    q.correct++; q.combo++; q.maxCombo = Math.max(q.maxCombo, q.combo);
    markRight(w);
    const cheers = ['정답! 🎉', '최고예요! 👍', '완벽해요! ✨', '잘했어요! 😄', '대단해요! 🌟'];
    fb.className = 'fb good show';
    fb.innerHTML = cheers[Math.floor(Math.random() * cheers.length)];
    if (q.mode !== 'en2ko' && q.mode !== 'listen') speak(w.en);
    setTimeout(nextQ, 1200);
  } else {
    q.combo = 0;
    q.wrongs.push(w);
    markWrong(w);
    fb.className = 'fb bad show';
    fb.innerHTML = `아쉬워요! 정답은
      <div class="ans">${esc(w.en)} <small>${esc(koText(w))}</small></div>
      ${extra ? `<div style="font-weight:600;margin-bottom:8px">${extra}</div>` : ''}
      <button class="btn primary" id="nextBtn">다음 ▶</button>`;
    speak(w.en);
    const nb = fb.querySelector('#nextBtn');
    nb.onclick = nextQ;
    nb.focus();
  }
}

function nextQ() {
  if (!quiz) return;
  quiz.i++;
  if (quiz.i >= quiz.items.length) renderResult();
  else renderQ();
}

/* ================= 화면: 결과 ================= */
function renderResult() {
  const q = quiz, total = q.items.length, pct = Math.round((q.correct / total) * 100);
  const bonus = q.correct === total ? 5 : 0;
  const earned = q.correct + bonus;
  addStars(earned);
  const hist = store.get('history', []);
  hist.unshift({ t: Date.now(), label: q.label, mode: q.modes, score: q.correct, total });
  store.set('history', hist.slice(0, 100));

  const [emoji, msg] = pct === 100 ? ['🏆', '만점! 완벽해요!'] : pct >= 80 ? ['🎉', '아주 잘했어요!'] : pct >= 50 ? ['😊', '좋아요, 조금만 더!'] : ['💪', '다시 하면 더 잘할 수 있어요!'];

  $app.innerHTML = `
    <div class="card result">
      <div class="emoji">${emoji}</div>
      <div class="score">${q.correct} / ${total}</div>
      <div class="msg">${msg}</div>
      <div class="earn">⭐ ${earned}개 획득!${bonus ? ' (만점 보너스 +5)' : ''}${q.maxCombo >= 3 ? ` · 🔥 최고 ${q.maxCombo}연속` : ''}</div>
    </div>
    ${q.wrongs.length ? `
      <section class="card">
        <h2>틀린 단어 ${q.wrongs.length}개</h2>
        <ul class="wl">${q.wrongs.map(w => `<li><span class="en">${esc(w.en)}</span><span class="ko">${esc(koText(w))}</span>${sayBtns(w.en)}</li>`).join('')}</ul>
      </section>` : ''}
    <div class="stack">
      ${q.wrongs.length ? `<button class="btn primary" id="retryWrong">틀린 것만 다시 하기 (${q.wrongs.length}개)</button>` : ''}
      <button class="btn soft" id="again">한 번 더 하기 🔁</button>
      <button class="btn" id="home">처음으로 🏠</button>
    </div>`;
  bindSay();
  const back = q.back;
  const wrongs = [...new Set(q.wrongs)];
  const src = q.source, modes = q.modes, label = q.label;
  $app.querySelector('#again').onclick = () => startQuiz(src, modes, total, label, back);
  $app.querySelector('#home').onclick = () => (back || renderHome)();
  const rw = $app.querySelector('#retryWrong');
  if (rw) rw.onclick = () => startQuiz(wrongs, modes, wrongs.length, label + ' (틀린 것)', back);
  window.scrollTo(0, 0);
}

/* ================= 화면: 오답 노트 ================= */
function renderWrong() {
  const list = Object.values(getWrong()).sort((a, b) => b.n - a.n || b.t - a.t);
  $app.innerHTML = topBar('📝 오답 노트') + `
    <section class="card">
      ${list.length ? `
        <p style="margin:0 0 10px;color:var(--muted);font-size:15px">틀린 횟수만큼 맞히면 노트에서 사라져요.</p>
        <ul class="wl">${list.map(w => `<li><span class="en">${esc(w.en)}</span><span class="ko">${esc(w.ko.join(', '))}</span><span class="n">×${w.n}</span>${sayBtns(w.en)}</li>`).join('')}</ul>`
      : `<div class="empty">틀린 단어가 없어요! 🎉</div>`}
    </section>
    ${list.length ? `
    <section class="card">
      <h2>오답만 게임하기</h2>
      <div class="label" style="margin-top:0">여러 개 고르면 골고루 섞여 나와요</div>
      <div class="modes">${modesHtml(false)}</div>
      <div class="row" style="margin-top:14px">
        <button class="btn soft" id="flashW">🃏 카드로 보기</button>
        <button class="btn primary" id="playW">게임 시작 ▶</button>
      </div>
    </section>
    <button class="skip" id="clearW">오답 노트 비우기</button>` : ''}`;
  bindBack(); bindSay();
  if (!list.length) return;
  const words = list.slice(0, 20).map(w => ({ en: w.en, ko: w.ko }));
  prefetchAudio(words);
  $app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { toggleMode(b.dataset.mode); const y = window.scrollY; renderWrong(); window.scrollTo(0, y); });
  $app.querySelector('#playW').onclick = () => startQuiz(words, state.modes, words.length, '오답 노트', renderWrong);
  $app.querySelector('#flashW').onclick = () => renderFlash(words, renderWrong);
  $app.querySelector('#clearW').onclick = async () => {
    if (await askConfirm('오답 노트를 모두 지울까요?', '지운 단어는 되돌릴 수 없어요.', '지우기', '취소')) {
      store.set('wrong', {}); renderWrong(); toast('오답 노트를 비웠어요');
    }
  };
  window.scrollTo(0, 0);
}

/* ================= 화면: 단어 추가 =================
 * 단어는 GitHub 저장소의 words/ 폴더에 저장된다.
 * - 토큰을 연결하면: 앱에서 바로 GitHub 파일에 저장 (부모님 기기에서만 연결 권장)
 * - 토큰 없이: 추가할 줄을 복사하고 GitHub 편집 화면을 열어 준다 */
const ghRepo = () => store.get('ghRepo', '') || detectRepo();
const ghToken = () => store.get('ghToken', '');
const ghBranch = () => store.get('ghBranch', '') || 'main';

const b64enc = s => { let bin = ''; new TextEncoder().encode(s).forEach(b => { bin += String.fromCharCode(b); }); return btoa(bin); };
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

async function ghFetch(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (ghToken()) headers.Authorization = 'Bearer ' + ghToken();
  if (opts.body) headers['Content-Type'] = 'application/json';
  let r;
  try { r = await fetch(`https://api.github.com/repos/${ghRepo()}${path}`, { ...opts, headers, cache: 'no-store' }); }
  catch { const e = new Error('network'); e.status = 0; throw e; }
  if (!r.ok) { const e = new Error('GitHub ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

function ghErrorText(e) {
  return ({
    0: '인터넷 연결을 확인해 주세요.',
    401: '토큰이 맞지 않거나 기한이 지났어요. 토큰을 다시 넣어 주세요.',
    403: '토큰에 쓰기 권한이 없어요. Contents 권한을 "Read and write"로 만들어 주세요.',
    404: '저장소를 찾을 수 없어요. 저장소 이름과 토큰의 저장소 선택을 확인해 주세요.',
    409: '그사이 GitHub에서 파일이 바뀌었어요. 한 번 더 눌러 주세요.',
    422: '저장하지 못했어요. 한 번 더 눌러 주세요.',
  })[e.status] || `저장하지 못했어요 (${e.message})`;
}

const wordLine = w => `${w.en}, ${w.ko.join('/')}`;

function nextRoundId() {
  const nums = state.rounds.map(r => r.id).filter(id => /^\d+$/.test(id)).map(Number);
  return String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0');
}

/* ================= 화면: Day 관리 (비밀번호) ================= */
function openManage(next) {
  manageOk = false;
  $app.innerHTML = topBar('🔒 부모님 확인') + `
    <section class="card">
      <h2>비밀번호를 넣어 주세요</h2>
      <form id="lockForm" class="lockform" autocomplete="off">
        <input id="pass" class="field" type="password" inputmode="numeric" placeholder="비밀번호" autocomplete="off">
        <button class="btn primary" type="submit">열기</button>
      </form>
      <div class="hint">Day 관리는 부모님만 할 수 있어요</div>
    </section>`;
  bindBack();
  const inp = $app.querySelector('#pass');
  inp.focus();
  $app.querySelector('#lockForm').onsubmit = e => {
    e.preventDefault();
    if (inp.value.trim() !== MANAGE_PASS) { inp.value = ''; inp.focus(); return toast('비밀번호가 틀렸어요'); }
    manageOk = true;
    next();
  };
  window.scrollTo(0, 0);
}

function renderManage() {
  if (!manageOk) return openManage(renderManage);
  const shown = getShown();
  const all = state.rounds;
  const n = all.filter(r => shown.has(r.id)).length;
  const allOn = all.length && n === all.length;
  $app.innerHTML = topBar('🗂️ Day 관리', '<button class="link" id="lock">🔒 잠그기</button>') + `
    <section class="card">
      <div class="sec-head">
        <h2>아이에게 보일 Day <small style="color:var(--muted);font-weight:600;font-size:15px">· ${n}개 열림</small></h2>
        <button class="link" id="allShown">${allOn ? '모두 닫기' : '모두 열기'}</button>
      </div>
      <div class="hint" style="margin:-4px 0 10px">눌러서 열고 닫아요. 열린 Day만 첫 화면에 보여요. (이 기기에 저장돼요)</div>
      <div class="rounds">
        ${all.map(r => `
          <button class="round ${shown.has(r.id) ? 'on' : 'off'}" data-show="${esc(r.id)}">
            <div class="no">${esc(r.label)}</div>
            <div class="title">${esc(r.title || ' ')}</div>
            <div class="cnt">${r.words.length}단어 · ${shown.has(r.id) ? '열림' : '닫힘'}</div>
          </button>`).join('')}
      </div>
    </section>
    <section class="card">
      <h2>단어 고치기 · 추가</h2>
      <div class="hint" style="margin:-4px 0 10px">Day 안의 오타를 고치거나, 단어나 새 Day를 추가해요 (GitHub 연결 필요)</div>
      <button class="btn soft" id="toAdd" style="width:100%">✏️ 단어 고치기 · 추가</button>
    </section>`;
  bindBack(() => { manageOk = false; renderHome(); });
  const redraw = () => { const y = window.scrollY; renderManage(); window.scrollTo(0, y); };
  $app.querySelectorAll('[data-show]').forEach(b => b.onclick = () => {
    const id = b.dataset.show, s = getShown();
    s.has(id) ? s.delete(id) : s.add(id);
    setShown(s); redraw();
  });
  $app.querySelector('#allShown').onclick = () => { setShown(allOn ? new Set() : new Set(all.map(r => r.id))); redraw(); };
  $app.querySelector('#toAdd').onclick = renderAdd;
  $app.querySelector('#lock').onclick = () => { manageOk = false; renderHome(); toast('잠갔어요 🔒'); };
}

// 작성 중인 단어 목록 (다른 화면에 갔다 와도 남아 있게)
const addDraft = { target: null, title: '', items: [] };

function renderAdd() {
  const d = addDraft;
  const newId = nextRoundId();
  if (d.target == null || (d.target !== 'new' && !state.rounds.some(r => r.id === d.target))) {
    d.target = state.rounds.length ? state.rounds[state.rounds.length - 1].id : 'new';
  }
  const round = state.rounds.find(r => r.id === d.target);
  const repo = ghRepo(), connected = !!(repo && ghToken());

  $app.innerHTML = topBar('✏️ 단어 관리') + `
    <section class="card">
      <div class="label" style="margin-top:0">어느 Day에 넣을까요?</div>
      <select id="target" class="field">
        ${state.rounds.map(r => `<option value="${esc(r.id)}" ${d.target === r.id ? 'selected' : ''}>${esc(r.label)}${r.title ? ' · ' + esc(r.title) : ''} (${r.words.length}단어)</option>`).join('')}
        <option value="new" ${d.target === 'new' ? 'selected' : ''}>➕ 새 Day 만들기 (Day ${parseInt(newId, 10)})</option>
      </select>
      ${d.target === 'new' ? `<input id="title" class="field" style="margin-top:10px" placeholder="Day 제목 (예: 동물) — 안 써도 돼요" value="${esc(d.title)}">` : ''}
    </section>

    <section class="card">
      <h2>새 단어</h2>
      <form id="addForm" class="addform" autocomplete="off">
        <input id="en" class="field" placeholder="영어 (예: apple)" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next">
        <input id="ko" class="field" placeholder="뜻 (예: 사과)" enterkeyhint="done">
        <button class="btn primary" type="submit">추가</button>
      </form>
      <div class="hint">뜻이 여러 개면 <b>/</b> 로 나눠요 (예: 달리다/뛰다)</div>
      <details class="bulk">
        <summary>여러 개 한꺼번에 붙여넣기</summary>
        <textarea id="bulk" class="field" rows="5" placeholder="apple, 사과&#10;banana, 바나나&#10;run, 달리다/뛰다"></textarea>
        <button class="btn soft" id="bulkAdd" type="button">목록에 넣기</button>
      </details>
      ${d.items.length ? `
        <ul class="wl" style="margin-top:12px">
          ${d.items.map((w, i) => `<li>
            <span class="en">${esc(w.en)}</span><span class="ko">${esc(koText(w))}</span>
            <span class="rec" data-rec="${esc(w.en)}"></span>
            <button class="say" data-say="${esc(w.en)}" aria-label="발음 듣기">🔊</button>
            <button class="say del" data-del="${i}" aria-label="빼기">✕</button>
          </li>`).join('')}
        </ul>` : `<div class="empty" style="padding:18px 0 4px">추가할 단어를 위에 써 주세요</div>`}
    </section>

    <section class="card">
      <button class="btn primary huge" id="save" style="margin-top:0" ${d.items.length ? '' : 'disabled'}>💾 GitHub에 저장 (${d.items.length}개)</button>
      <div class="ghstate">${connected
        ? `✅ <b>${esc(repo)}</b> 에 바로 저장돼요`
        : `⚠️ 아직 GitHub에 연결되지 않았어요. 아래 <b>GitHub 연결 설정</b>을 해 주세요.`}</div>
      <button class="skip" id="noToken" ${d.items.length ? '' : 'disabled'}>연결 없이 저장하기 (복사해서 GitHub에 붙여넣기)</button>
    </section>

    ${round ? `
    <section class="card">
      <div class="sec-head">
        <h2>${esc(round.label)}${round.title ? ' · ' + esc(round.title) : ''} 단어 (${round.words.length})</h2>
        <button class="link" id="editTitle">제목 고치기</button>
      </div>
      <div class="hint" style="margin:-4px 0 6px">오타가 있으면 ✏️를 눌러 고치거나 지울 수 있어요</div>
      <ul class="wl">
        ${round.words.map((w, i) => `<li>
          <span class="en">${esc(w.en)}</span><span class="ko">${esc(koText(w))}</span>
          <button class="say" data-say="${esc(w.en)}" aria-label="발음 듣기">🔊</button>
          <button class="say edit" data-edit="${i}" aria-label="고치기">✏️</button>
        </li>`).join('')}
      </ul>
    </section>` : ''}

    <details class="card ghset" ${connected ? '' : 'open'}>
      <summary><b>⚙️ GitHub 연결 설정</b> <span style="color:var(--muted);font-size:14px">(부모님용 · 처음 한 번)</span></summary>
      <div class="label">저장소 (아이디/저장소이름)</div>
      <input id="ghRepo" class="field" placeholder="예: myid/english" value="${esc(store.get('ghRepo', '') || detectRepo())}" autocapitalize="off" spellcheck="false">
      <div class="label">토큰</div>
      <input id="ghToken" class="field" type="password" placeholder="github_pat_로 시작하는 토큰" value="${esc(ghToken())}" autocomplete="off">
      <ol class="howto">
        <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">토큰 만들기 페이지</a>를 엽니다.</li>
        <li><b>Repository access</b> → <b>Only select repositories</b> → 이 저장소만 고릅니다.</li>
        <li><b>Permissions</b> → <b>Contents</b> → <b>Read and write</b>로 바꿉니다.</li>
        <li><b>Generate token</b>을 누르고, 나온 토큰을 위 칸에 붙여넣습니다.</li>
      </ol>
      <div class="hint">🔒 토큰은 이 기기에만 저장돼요. 아이 기기 말고 <b>부모님 기기에서만</b> 연결해 주세요.</div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="ghClear" type="button">연결 해제</button>
        <button class="btn primary" id="ghSave" type="button">연결 저장</button>
      </div>
    </details>`;

  bindBack(renderManage); bindSay();

  $app.querySelector('#target').onchange = e => { d.target = e.target.value; renderAdd(); };
  const titleIn = $app.querySelector('#title');
  if (titleIn) titleIn.oninput = () => { d.title = titleIn.value; };

  const enIn = $app.querySelector('#en'), koIn = $app.querySelector('#ko');
  enIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); koIn.focus(); } };
  $app.querySelector('#addForm').onsubmit = e => {
    e.preventDefault();
    const en = enIn.value.trim().replace(/\s+/g, ' ');
    const ko = koIn.value.split('/').map(s => s.trim()).filter(Boolean);
    if (!en) { enIn.focus(); return toast('영어 단어를 써 주세요'); }
    if (!/^[A-Za-z][A-Za-z '\-.]*$/.test(en)) { enIn.focus(); return toast('영어 칸에는 영어만 써 주세요'); }
    if (!ko.length) { koIn.focus(); return toast('뜻을 써 주세요'); }
    if (addWords([{ en, ko }]) === 0) return;
    renderAdd();
    $app.querySelector('#en').focus();
  };
  $app.querySelector('#bulkAdd').onclick = () => {
    const ta = $app.querySelector('#bulk');
    const { words } = parseWords(ta.value);
    if (!words.length) return toast('"영어, 뜻" 모양으로 한 줄에 하나씩 써 주세요');
    const n = addWords(words);
    if (n) { toast(`${n}개를 목록에 넣었어요`); renderAdd(); }
  };
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { d.items.splice(+b.dataset.del, 1); renderAdd(); });

  // 원어민 녹음이 있는지 표시
  $app.querySelectorAll('[data-rec]').forEach(el => {
    lookupAudio(el.dataset.rec).then(url => {
      const main = url && isMainVoice(url);
      el.textContent = main ? '🎙️원어민' : url ? '🎙️다른 목소리' : '🤖기계음';
      el.title = main ? '원어민 녹음이 있어요'
        : url ? '원어민 녹음이지만 다른 단어와 목소리가 달라요 (기기에 영어 음성이 있으면 그걸로 읽어요)'
        : '녹음이 없어서 기기 음성으로 읽어요';
      el.className = 'rec ' + (main ? 'ok' : url ? 'mid' : 'no');
    });
  });

  $app.querySelector('#save').onclick = saveDraft;
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editExistingWord(round, round.words[+b.dataset.edit]));
  const et = $app.querySelector('#editTitle');
  if (et) et.onclick = () => editRoundTitle(round);
  $app.querySelector('#noToken').onclick = saveWithoutToken;
  $app.querySelector('#ghSave').onclick = () => {
    const r = $app.querySelector('#ghRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
    const t = $app.querySelector('#ghToken').value.trim();
    if (r && !/^[\w.-]+\/[\w.-]+$/.test(r)) return toast('저장소는 "아이디/저장소이름" 모양으로 써 주세요');
    store.set('ghRepo', r); store.set('ghToken', t);
    toast(r && t ? '연결 정보를 저장했어요' : '저장소와 토큰을 모두 넣어 주세요');
    renderAdd();
  };
  $app.querySelector('#ghClear').onclick = async () => {
    if (await askConfirm('GitHub 연결을 해제할까요?', '이 기기에 저장된 토큰을 지워요.', '해제', '취소')) {
      store.set('ghToken', ''); renderAdd(); toast('연결을 해제했어요');
    }
  };
}

/* 목록에 단어 넣기 (같은 회차에 이미 있거나 목록에 있으면 건너뜀). 넣은 개수를 돌려준다 */
function addWords(words) {
  const d = addDraft;
  const round = state.rounds.find(r => r.id === d.target);
  const have = new Set([...(round ? round.words : []), ...d.items].map(w => w.en.toLowerCase()));
  let added = 0;
  const dup = [];
  for (const w of words) {
    const k = w.en.toLowerCase();
    if (have.has(k)) { dup.push(w.en); continue; }
    have.add(k); d.items.push(w); added++;
  }
  if (dup.length) toast(`이미 있는 단어는 뺐어요: ${dup.slice(0, 3).join(', ')}${dup.length > 3 ? ' …' : ''}`);
  return added;
}

async function saveDraft() {
  const d = addDraft;
  if (!d.items.length) return;
  if (!ghRepo() || !ghToken()) {
    const set = $app.querySelector('.ghset');
    set.open = true; set.scrollIntoView({ behavior: 'smooth' });
    return toast('먼저 GitHub 연결 설정을 해 주세요 👇');
  }
  const btn = $app.querySelector('#save');
  btn.disabled = true; btn.textContent = '저장하는 중… ⏳';
  try {
    let name, text, sha, label, added = d.items;
    if (d.target === 'new') {
      let num = parseInt(nextRoundId(), 10);
      // 혹시 같은 이름 파일이 이미 GitHub에 있으면 다음 번호로
      for (;;) {
        name = String(num).padStart(2, '0') + '.txt';
        try { await ghFetch(`/contents/words/${name}?ref=${ghBranch()}`); num++; }
        catch (e) { if (e.status === 404) break; throw e; }
      }
      text = (d.title.trim() ? `# ${d.title.trim()}\n` : '') + d.items.map(wordLine).join('\n') + '\n';
      label = `Day ${num}`;
    } else {
      const round = state.rounds.find(r => r.id === d.target);
      name = round.file || round.id + '.txt';
      label = round.label;
      // GitHub의 최신 내용을 받아서 그 뒤에 덧붙인다 (웹에서 고친 내용을 덮어쓰지 않게)
      let current = '';
      try {
        const cur = await ghFetch(`/contents/words/${encodeURIComponent(name)}?ref=${ghBranch()}`);
        sha = cur.sha; current = b64dec(cur.content);
      } catch (e) { if (e.status !== 404) throw e; }
      const have = new Set(parseWords(current).words.map(w => w.en.toLowerCase()));
      added = d.items.filter(w => !have.has(w.en.toLowerCase()));
      if (!added.length) { toast('모두 이미 들어 있는 단어예요'); d.items = []; return renderAdd(); }
      text = (current.trim() ? current.replace(/\s*$/, '\n') : '') + added.map(wordLine).join('\n') + '\n';
    }
    await ghFetch(`/contents/words/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify({ message: `단어 추가: ${label} (${added.length}개)`, content: b64enc(text), branch: ghBranch(), ...(sha ? { sha } : {}) }),
    });
    // 앱에 바로 반영 (GitHub Pages 주소에는 1~2분 뒤 반영)
    const r = makeRound(name, text);
    state.rounds = state.rounds.filter(x => x.id !== r.id).concat(r)
      .sort((a, b) => new Intl.Collator('ko', { numeric: true }).compare(a.id, b.id));
    store.set('cache', state.rounds);
    d.items = []; d.title = ''; d.target = r.id;
    { const sh = getShown(); sh.add(r.id); setShown(sh); }
    renderAdd();
    await askConfirm('저장했어요! 🎉', `${label}에 단어 ${added.length}개를 넣었어요.\n아이 기기에는 1~2분 뒤에 보여요.`, '확인', null, 'primary');
  } catch (e) {
    btn.disabled = false; btn.textContent = `💾 GitHub에 저장 (${d.items.length}개)`;
    await askConfirm('저장하지 못했어요 😢', ghErrorText(e), '확인', null, 'primary');
  }
}

/* 토큰 없이: 추가할 줄을 복사하고, GitHub 편집(또는 새 파일) 화면을 연다 */
async function saveWithoutToken() {
  const d = addDraft;
  if (!d.items.length) return;
  const repo = ghRepo(), branch = ghBranch();
  const lines = d.items.map(wordLine).join('\n');
  let text, url, title, sub;
  if (d.target === 'new') {
    const name = nextRoundId() + '.txt';
    text = (d.title.trim() ? `# ${d.title.trim()}\n` : '') + lines + '\n';
    if (repo) {
      url = `https://github.com/${repo}/new/${branch}?filename=${encodeURIComponent('words/' + name)}&value=${encodeURIComponent(text)}`;
      title = 'GitHub 새 파일 화면을 열게요';
      sub = `단어가 미리 채워져 있어요.\n화면 아래 초록색 "Commit changes"만 누르면 돼요.`;
    } else {
      title = '내용을 복사했어요';
      sub = `words 폴더에 ${name} 파일을 만들고 붙여넣어 주세요.`;
    }
  } else {
    const round = state.rounds.find(r => r.id === d.target);
    const name = round.file || round.id + '.txt';
    text = lines + '\n';
    if (repo) url = `https://github.com/${repo}/edit/${branch}/words/${encodeURIComponent(name)}`;
    title = '추가할 단어를 복사했어요';
    sub = repo
      ? `GitHub 편집 화면이 열리면\n① 맨 아래 줄에 붙여넣기 (Ctrl+V)\n② "Commit changes" 누르기`
      : `words/${name} 파일 맨 아래에 붙여넣어 주세요.`;
  }
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch {}
  if (!url && !copied) {
    // 복사도 안 되는 환경이면 직접 보여 준다
    return askConfirm('아래 내용을 직접 복사해 주세요', text, '닫기', null, 'primary');
  }
  const go = await askConfirm(title, sub, url ? 'GitHub 열기' : '확인', url ? '취소' : null, 'primary');
  if (go && url) window.open(url, '_blank', 'noopener');
}

/* ================= 단어 고치기 · 지우기 =================
 * GitHub의 최신 파일을 받아 해당 줄만 바꾼 뒤 다시 저장한다 (다른 줄은 그대로) */

/* 영어·뜻 입력 검사. 맞으면 {en, ko}, 틀리면 안내 문장(string)을 돌려준다 */
function checkWord(enRaw, koRaw) {
  const en = enRaw.trim().replace(/\s+/g, ' ');
  const ko = koRaw.split('/').map(s => s.trim()).filter(Boolean);
  if (!en) return '영어 단어를 써 주세요';
  if (!/^[A-Za-z][A-Za-z '\-.]*$/.test(en)) return '영어 칸에는 영어만 써 주세요';
  if (!ko.length) return '뜻을 써 주세요';
  if (ko.some(k => k.includes(','))) return '뜻에는 쉼표(,) 대신 / 를 써 주세요';
  return { en, ko };
}

/* 입력칸이 있는 창. fields: [{id, label, value, placeholder}] → 저장 시 {id: 값}, 취소 시 null, 지우기 시 'delete' */
function formDialog(title, fields, { delLabel = '' } = {}) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true">
        <div class="modal-title">${esc(title)}</div>
        <form autocomplete="off" style="text-align:left">
          ${fields.map(f => `
            <div class="label">${esc(f.label)}</div>
            <input class="field" name="${f.id}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" autocapitalize="off" autocorrect="off" spellcheck="false">`).join('')}
          <div class="row" style="margin-top:18px">
            <button class="btn" type="button" data-a="cancel">취소</button>
            <button class="btn primary" type="submit">저장</button>
          </div>
          ${delLabel ? `<button class="skip" type="button" data-a="del" style="color:var(--bad)">${esc(delLabel)}</button>` : ''}
        </form>
      </div>`;
    const close = v => { document.removeEventListener('keydown', onKey); wrap.remove(); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    wrap.onclick = e => { if (e.target === wrap) close(null); };
    wrap.querySelector('[data-a="cancel"]').onclick = () => close(null);
    const del = wrap.querySelector('[data-a="del"]');
    if (del) del.onclick = () => close('delete');
    wrap.querySelector('form').onsubmit = e => {
      e.preventDefault();
      close(Object.fromEntries(fields.map(f => [f.id, wrap.querySelector(`[name="${f.id}"]`).value])));
    };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    const first = wrap.querySelector('input');
    first.focus(); first.setSelectionRange(first.value.length, first.value.length);
  });
}

/* GitHub 연결이 없을 때: GitHub 편집 화면에서 직접 고치도록 안내 */
async function needConnection(round) {
  const repo = ghRepo();
  const name = round.file || round.id + '.txt';
  if (!repo) {
    const set = $app.querySelector('.ghset');
    if (set) { set.open = true; set.scrollIntoView({ behavior: 'smooth' }); }
    return toast('먼저 GitHub 연결 설정을 해 주세요 👇');
  }
  const go = await askConfirm('GitHub 연결이 필요해요',
    '아래 ⚙️ GitHub 연결 설정을 하면 여기서 바로 고칠 수 있어요.\n지금은 GitHub 편집 화면에서 직접 고칠 수도 있어요.',
    'GitHub에서 고치기', '닫기', 'primary');
  if (go) window.open(`https://github.com/${repo}/edit/${ghBranch()}/words/${encodeURIComponent(name)}`, '_blank', 'noopener');
}

/* 회차 파일을 GitHub에서 받아 transform(text)으로 바꾼 뒤 저장. 성공하면 true */
async function commitRound(round, transform, message, doneMsg) {
  const name = round.file || round.id + '.txt';
  toast('저장하는 중… ⏳');
  try {
    const cur = await ghFetch(`/contents/words/${encodeURIComponent(name)}?ref=${ghBranch()}`);
    let text = transform(b64dec(cur.content));
    if (!text.endsWith('\n')) text += '\n';
    await ghFetch(`/contents/words/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: b64enc(text), branch: ghBranch(), sha: cur.sha }),
    });
    const r = makeRound(name, text);
    state.rounds = state.rounds.map(x => (x.id === r.id ? r : x));
    store.set('cache', state.rounds);
    renderAdd();
    toast(`${doneMsg} 아이 기기에는 1~2분 뒤에 보여요`);
    return true;
  } catch (e) {
    const msg = e.status === 'notfound'
      ? 'GitHub 파일에서 이 단어를 찾지 못했어요.\n처음 화면의 🔄 단어 새로고침을 누른 뒤 다시 해 주세요.'
      : ghErrorText(e);
    await askConfirm('저장하지 못했어요 😢', msg, '확인', null, 'primary');
    return false;
  }
}

async function editExistingWord(round, w, typed = null) {
  if (!ghRepo() || !ghToken()) return needConnection(round);
  const res = await formDialog(`단어 고치기 · ${round.label}`, [
    { id: 'en', label: '영어', value: typed ? typed.en : w.en },
    { id: 'ko', label: '뜻 (여러 개면 / 로 나눠요)', value: typed ? typed.ko : w.ko.join('/') },
  ], { delLabel: '🗑️ 이 단어 지우기' });
  if (!res) return;

  let next = null;   // null = 지우기
  if (res === 'delete') {
    if (!await askConfirm(`"${w.en}"을(를) 지울까요?`, `${round.label}에서 빠져요.`, '지우기', '취소')) return;
  } else {
    next = checkWord(res.en, res.ko);
    if (typeof next === 'string') { toast(next); return editExistingWord(round, w, res); }   // 쓴 내용 그대로 다시 열기
    if (next.en === w.en && next.ko.join('/') === w.ko.join('/')) return toast('바뀐 내용이 없어요');
    const k = next.en.toLowerCase();
    if (k !== w.en.toLowerCase() && round.words.some(x => x.en.toLowerCase() === k)) return toast('이 Day에 이미 있는 단어예요');
  }

  const key = w.en.toLowerCase();
  const ok = await commitRound(round, text => {
    let found = false;
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const p = parseWords(line).words[0];
      if (!found && p && p.en.toLowerCase() === key) {
        found = true;
        if (next) out.push(wordLine(next));
        continue;
      }
      out.push(line);
    }
    if (!found) { const e = new Error('notfound'); e.status = 'notfound'; throw e; }
    return out.join('\n').replace(/\n+$/, '\n');
  }, next ? `단어 수정: ${round.label} ${w.en} → ${next.en}` : `단어 삭제: ${round.label} ${w.en}`,
     next ? '고쳤어요! ✅' : '지웠어요!');

  // 오답 노트에 있던 단어도 같이 고친다
  if (ok) {
    const m = getWrong();
    if (m[key]) {
      const old = m[key]; delete m[key];
      if (next) m[next.en.toLowerCase()] = { ...old, en: next.en, ko: next.ko };
      store.set('wrong', m);
    }
  }
}

async function editRoundTitle(round) {
  if (!ghRepo() || !ghToken()) return needConnection(round);
  const res = await formDialog(`${round.label} 제목 고치기`, [
    { id: 'title', label: 'Day 제목 (비워 두면 제목 없음)', value: round.title, placeholder: '예: 동물' },
  ]);
  if (!res) return;
  const title = res.title.trim().replace(/^#+\s*/, '');
  if (title === round.title) return toast('바뀐 내용이 없어요');
  await commitRound(round, text => {
    const lines = text.split(/\r?\n/);
    const i = lines.findIndex(l => l.trim());
    const hasTitle = i >= 0 && lines[i].trim().startsWith('#');
    if (hasTitle) { if (title) lines[i] = `# ${title}`; else lines.splice(i, 1); }
    else if (title) lines.unshift(`# ${title}`);
    return lines.join('\n').replace(/^\n+/, '');
  }, `Day 제목: ${round.label} ${round.title || '(없음)'} → ${title || '(없음)'}`, '제목을 고쳤어요! ✅');
}

/* ================= 화면: 기록 ================= */
function renderHistory() {
  const hist = store.get('history', []);
  const fmt = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const games = hist.length, sumC = hist.reduce((s, h) => s + h.score, 0), sumT = hist.reduce((s, h) => s + h.total, 0);
  $app.innerHTML = topBar('📊 내 기록', `<div class="stars">⭐ ${store.get('stars', 0)}</div>`) + `
    <section class="card">
      <div class="row" style="text-align:center">
        <div><div style="font-size:32px;font-weight:900;color:var(--primary)">${games}</div><div style="color:var(--muted);font-size:15px">게임 횟수</div></div>
        <div><div style="font-size:32px;font-weight:900;color:var(--primary)">${sumT ? Math.round(sumC / sumT * 100) : 0}%</div><div style="color:var(--muted);font-size:15px">평균 정답률</div></div>
      </div>
    </section>
    <section class="card">
      ${hist.length ? `<ul class="wl hist">${hist.slice(0, 50).map(h => `
        <li><div><div>${esc(h.label)} · ${esc(modeName(h.mode))}</div><div class="d">${fmt(h.t)}</div></div><div class="s">${h.score} / ${h.total}</div></li>`).join('')}</ul>`
      : `<div class="empty">아직 기록이 없어요. 게임을 해 보세요!</div>`}
    </section>`;
  bindBack(); window.scrollTo(0, 0);
}

/* ================= 시작 ================= */
async function boot(reload = false) {
  if (location.protocol === 'file:') {
    $app.innerHTML = `<div class="error"><h2>⚠️ 파일을 직접 열면 단어를 못 읽어요</h2><p>GitHub Pages 주소로 접속하거나, 이 폴더에서 아래 명령으로 미리보기 서버를 켜 주세요.</p><pre>python -m http.server 8000</pre><p>그다음 <b>http://localhost:8000</b> 으로 접속</p></div>`;
    return;
  }
  if (!reload) $app.innerHTML = `<div class="loading">단어를 불러오는 중… 🚀</div>`;
  let rounds = [];
  try { rounds = await loadRounds(); } catch {}
  if (!rounds.length) {
    rounds = store.get('cache', []);
    if (rounds.length) toast('인터넷이 안 돼서 저장된 단어로 보여줘요');
  }
  state.rounds = rounds;
  if (!rounds.length) {
    $app.innerHTML = `<div class="error"><h2>단어 파일을 찾지 못했어요 😢</h2><p><b>words</b> 폴더에 <b>01.txt</b> 같은 파일이 있는지 확인해 주세요.</p><pre># 감정\nhappy, 행복한\nsad, 슬픈</pre></div>`;
    return;
  }
  if (!store.get('selected', null) && visibleRounds().length) { state.selected = new Set([visibleRounds()[0].id]); store.set('selected', [...state.selected]); }
  renderHome();
}

boot();
