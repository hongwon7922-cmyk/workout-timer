const $ = (id) => document.getElementById(id);
const PREPARE = 5; // 시작 전 준비 시간(초)

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch {} },
};

/* ---------- 알림음·음성 때문에 멈춘 영상 다시 재생 ---------- */
// 소리를 내기 직전에 재생 중이었다면, 잠깐 동안은 멈춰도 다시 재생한다
let resumeUntil = 0, resumeTries = 0, resumeTimer;
function keepPlaying() {
  if (!isPlaying()) return;
  if (Date.now() > resumeUntil) resumeTries = 0;
  resumeUntil = Date.now() + 3000;
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(resumeVideo, 1200);
}
function resumeVideo() {
  if (Date.now() > resumeUntil || resumeTries >= 3 || player?.getPlayerState?.() !== 2) return;
  resumeTries++;
  player.playVideo();
}

/* ---------- 알림음 ---------- */
let audio;
function unlockAudio() {
  keepPlaying();
  // 'playback'은 아이폰에서 유튜브를 멈추게 하므로 다른 소리와 섞이는 'ambient'를 쓴다
  if (navigator.audioSession) navigator.audioSession.type = 'ambient';
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ||= new Ctx();
  if (audio.state !== 'running') audio.resume();
  preloadVoice();
}
function beep(freq = 880, length = 0.15, delay = 0) {
  if (!audio) return;
  keepPlaying();
  const at = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'square';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.35, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + length);
}
const sounds = {
  tick: () => beep(880, 0.12),
  work: () => beep(1320, 0.6),
  pause: () => beep(660, 0.6),
  done: () => [0, 0.3, 0.6].forEach((d) => beep(1320, 0.25, d)),
};

/* ---------- 음성 안내 ---------- */
const phrases = {
  ko: { locale: 'ko-KR', ready: '오늘도 한 판 가자!', work: '운동 시작', pause: '휴식', setRest: '세트 휴식', last: '마지막이야, 전부 쏟아!', cheer: '버텨! 할 수 있어!', next: '다음 세트 시작', done: '해냈다! 수고했어요', start: '운동 시작' },
  en: { locale: 'en-US', ready: "Let's crush it today!", work: 'Work', pause: 'Rest', setRest: 'Set rest', last: 'Last round, give it everything!', cheer: 'Hold on, you can do it!', next: 'Next set, go', done: 'You did it! Great job', start: "Let's go" },
  ja: { locale: 'ja-JP', ready: '今日もやりきろう！', work: 'スタート', pause: '休憩', setRest: 'セット間の休憩', last: 'ラスト、全部出し切れ！', cheer: '踏ん張れ！できるよ！', next: '次のセット、スタート', done: 'やったね！お疲れ様でした', start: 'スタート' },
};
let voiceLang = store.get('voice') || 'ko';

// 안내는 녹음 파일을 알림음과 같은 통로(Web Audio)로 재생한다.
// 아이폰의 음성 읽기 기능은 유튜브를 끊기게 해서 쓰지 않는다.
const clips = new Map();
function loadClip(lang, name) {
  const url = `voice/${lang}-${name}.m4a`;
  if (!clips.has(url)) {
    clips.set(url, fetch(url)
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((data) => new Promise((ok, fail) => audio.decodeAudioData(data, ok, fail)))
      .catch(() => { clips.delete(url); return null; }));
  }
  return clips.get(url);
}
// 버튼을 누를 때 미리 받아 두어 안내가 늦지 않게 한다
function preloadVoice() {
  if (!audio || !phrases[voiceLang]) return;
  Object.keys(phrases[voiceLang]).filter((n) => n !== 'locale').forEach((name) => loadClip(voiceLang, name));
}

let voiceSource = null, speechId = 0, normalVolume = null;
// 안내 중 영상 소리를 30% 줄인다 (아이폰은 음량 조절을 막아서 적용되지 않는다)
function duck() {
  if (!player?.setVolume) return;
  normalVolume ??= player.getVolume();
  player.setVolume(Math.round(normalVolume * 0.7));
}
function restoreVolume() {
  if (normalVolume === null) return;
  player.setVolume(normalVolume);
  normalVolume = null;
}
function stopVoice() {
  speechId++;
  voiceSource?.stop();
  voiceSource = null;
  restoreVolume();
}
async function say(name) {
  const lang = voiceLang;
  if (!phrases[lang] || !audio) return;
  stopVoice();
  const id = speechId;
  const buffer = await loadClip(lang, name);
  if (!buffer || id !== speechId) return;
  keepPlaying();
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.onended = () => { if (id === speechId) { voiceSource = null; restoreVolume(); } };
  duck();
  voiceSource = source;
  source.start();
}

/* ---------- 타이머 상태 ---------- */
// 경과 시간은 시계(Date.now) 기준이라 앱을 벗어났다 와도 어긋나지 않는다.
const clock = () => ({
  base: 0, startedAt: null, phaseKey: null, lastSecond: null,
  get running() { return this.startedAt !== null; },
  get elapsed() { return this.base + (this.running ? (Date.now() - this.startedAt) / 1000 : 0); },
  start() { if (!this.running) this.startedAt = Date.now(); },
  stop() { this.base = this.elapsed; this.startedAt = null; },
  reset() { this.base = 0; this.startedAt = null; this.phaseKey = null; this.lastSecond = null; this.cheered = null; },
});
const timers = { interval: clock(), rest: clock(), watch: clock() };
let mode = 'interval';
let restSeconds = Number(store.get('restSeconds')) || 60;
let sets = 0;
let restored = false;

function num(id, fallback) {
  const el = $(id);
  const v = Math.floor(Number(el.value));
  if (el.value === '' || !Number.isFinite(v)) return fallback;
  return Math.min(Math.max(v, Number(el.min)), Number(el.max));
}

function intervalPlan() {
  const work = num('work', 20), pause = num('pause', 10), rounds = num('rounds', 8);
  const setCount = num('setCount', 1), setRest = num('setRest', 60);
  const plan = [{ type: 'ready', label: '준비', sec: PREPARE, set: 1, round: 1 }];
  for (let set = 1; set <= setCount; set++) {
    for (let r = 1; r <= rounds; r++) {
      plan.push({ type: 'work', label: '운동', sec: work, set, round: r });
      if (pause && r < rounds) plan.push({ type: 'pause', label: '휴식', sec: pause, set, round: r });
    }
    if (setRest && set < setCount) plan.push({ type: 'pause', label: '세트 휴식', sec: setRest, set, round: rounds, betweenSets: true });
  }
  return { plan, rounds, setCount };
}

/* ---------- 운동 종류와 칼로리 ---------- */
// MET는 운동 강도를 나타내는 일반적인 근삿값이다. 칼로리 = MET × 3.5 × 체중(kg) / 200 × 분
const kinds = {
  tabata: { name: '타바타', met: 8, work: 20, pause: 10, rounds: 8, setCount: 1, setRest: 60 },
  hiit: { name: '고강도 인터벌', met: 8, work: 40, pause: 20, rounds: 10, setCount: 2, setRest: 60 },
  cycle: { name: '사이클 인터벌', met: 8.5, work: 30, pause: 90, rounds: 8, setCount: 1, setRest: 60 },
  circuit: { name: '서킷', met: 7.5, work: 45, pause: 15, rounds: 8, setCount: 3, setRest: 60 },
};
const REST_MET = 2;
let kind = kinds[store.get('kind')] ? store.get('kind') : 'tabata';

// seconds 동안 진행했을 때의 칼로리
function calories(seconds) {
  const weight = num('weight', 70);
  let left = seconds, total = 0;
  for (const p of intervalPlan().plan) {
    const spent = Math.min(Math.max(left, 0), p.sec);
    if (p.type !== 'ready') total += (p.type === 'work' ? kinds[kind].met : REST_MET) * 3.5 * weight / 200 * (spent / 60);
    left -= p.sec;
  }
  return Math.round(total);
}

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/* 현재 상태를 계산한다 */
function view(name) {
  const t = timers[name];
  const idle = !t.running && t.base === 0;

  if (name === 'watch') {
    return { key: 'watch', type: '', label: '총 운동 시간', time: mmss(Math.floor(t.elapsed)), sub: '', ring: (t.elapsed % 60) / 60 };
  }
  if (name === 'rest') {
    const left = restSeconds - t.elapsed;
    const sub = `완료한 세트 ${sets}`;
    if (left <= 0) return { key: 'done', type: 'done', label: '다음 세트!', time: '00:00', sub, done: true };
    return { key: 'pause', type: idle ? '' : 'pause', label: idle ? '세트 끝나면 시작' : '휴식', time: mmss(Math.ceil(left)), left, sub, ring: left / restSeconds };
  }
  const { plan, rounds, setCount } = intervalPlan();
  const total = setCount > 1 ? `${setCount} 세트 × ${rounds} 라운드` : `${rounds} 라운드`;
  let passed = t.elapsed;
  for (let i = 0; i < plan.length; i++) {
    const p = plan[i];
    if (passed < p.sec) {
      if (idle) return { key: 'idle', type: '', label: '준비', time: mmss(plan[1].sec), sub: total };
      const left = p.sec - passed;
      return { key: i, type: p.type, label: p.label, time: mmss(Math.ceil(left)), left, sub: (setCount > 1 ? `${p.set} / ${setCount} 세트 · ` : '') + `${p.round} / ${rounds} 라운드`, ring: left / p.sec,
        cue: p.betweenSets ? 'setRest' : p.type === 'work' && p.round === rounds && p.set === setCount && rounds > 1 ? 'last' : p.type };
    }
    passed -= p.sec;
  }
  return { key: 'done', type: 'done', label: '끝! 수고했어요', time: '00:00', sub: `${total} 완료`, done: true };
}

/* 구간이 바뀌거나 3·2·1 일 때 소리를 낸다 */
function advance(name) {
  const t = timers[name];
  if (!t.running || name === 'watch') return;
  const v = view(name);
  if (v.done) {
    t.stop();
    if (name === 'rest') sets++;
    sounds.done();
    say(name === 'rest' ? 'next' : 'done');
    return;
  }
  const second = Math.ceil(v.left);
  if (v.key !== t.phaseKey) {
    if (t.phaseKey !== null) {
      sounds[v.type]?.();
      if (v.type === 'work' || v.type === 'pause') say(v.cue || v.type);
    }
    t.phaseKey = v.key;
  } else if (second !== t.lastSecond && second <= 3) {
    sounds.tick();
  }
  // 20초 이상인 운동 구간은 절반이 지났을 때 한 번 응원한다
  if (v.type === 'work' && v.ring <= 0.5 && v.left / v.ring >= 19.5 && t.cheered !== v.key) {
    t.cheered = v.key;
    if (v.ring > 0.4) say('cheer');
  }
  t.lastSecond = second;
}

/* ---------- 화면 꺼짐 방지 ---------- */
let wakeLock = null, wakePending = false;
async function syncWakeLock() {
  // 타이머나 음악 중 하나라도 돌고 있으면 화면을 켜 둔다
  const need = Object.values(timers).some((t) => t.running) || isPlaying();
  if (need && !wakeLock && !wakePending && document.visibilityState === 'visible') {
    if (!navigator.wakeLock) { $('wakeWarn').hidden = false; return; }
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      $('wakeWarn').hidden = true;
    } catch {
      $('wakeWarn').hidden = false;
    }
    wakePending = false;
  } else if (!need && wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
}

/* ---------- 응원 문구 ---------- */
function cheerFor(v, t) {
  if (v.done) return mode === 'rest' ? '다시 들어 올릴 시간 💪' : '해냈다! 오늘의 나, 최고 🏆';
  if (!t.running) return t.base ? '여기서 멈출 거야? 이어 가자' : '오늘도 한 판 가자 🔥';
  if (mode === 'watch') return '땀은 배신하지 않는다 💦';
  if (v.cue === 'last') return '마지막이야, 전부 쏟아!';
  if (v.type === 'work') return '버텨! 할 수 있어 🔥';
  if (v.type === 'pause') return '숨 고르고, 다음 준비';
  return '자세 잡고… 곧 시작!';
}

/* ---------- 그리기 ---------- */
function render() {
  Object.keys(timers).forEach(advance);
  const v = view(mode);
  const t = timers[mode];
  $('phase').textContent = v.label;
  $('time').textContent = v.time;
  $('cheer').textContent = cheerFor(v, t);
  // 마지막 3초는 숫자가 뛴다
  $('display').classList.toggle('urgent', t.running && v.left !== undefined && v.left <= 3);
  if (mode === 'interval') {
    const total = intervalPlan().plan.reduce((sum, p) => sum + p.sec, 0);
    $('progress').firstElementChild.style.width = `${Math.min(t.elapsed / total, 1) * 100}%`;
  }
  const started = t === timers.interval && (t.running || t.base > 0);
  $('kcalLabel').textContent = started ? '지금까지' : '예상 소모';
  $('kcal').textContent = calories(started ? timers.interval.elapsed : Infinity);
  document.querySelector('[data-page="timer"]').textContent = t.running ? `타이머 ${v.time}` : '타이머';
  $('sub').textContent = v.sub;
  document.body.dataset.state = v.type;
  $('logNow').hidden = !(mode === 'interval' && v.done);
  $('display').style.setProperty('--p', v.ring ?? 1);
  $('main').textContent = t.running ? '일시정지' : v.done ? '다시 시작' : t.base ? '계속' : '시작';
  // 인터벌 진행 중에는 설정을 바꾸지 못하게 한다
  const locked = timers.interval.running || (timers.interval.base > 0 && !view('interval').done);
  ['work', 'pause', 'rounds', 'setCount', 'setRest'].forEach((id) => { $(id).disabled = locked; });
  document.querySelectorAll('[data-step]').forEach((b) => { b.disabled = locked; });
  document.querySelectorAll('[data-kind]').forEach((b) => {
    b.disabled = locked;
    b.classList.toggle('on', b.dataset.kind === kind);
  });
  document.querySelectorAll('[data-sec]').forEach((b) => b.classList.toggle('on', Number(b.dataset.sec) === restSeconds));
  syncWakeLock();
  if (restored) saveTimers();
}

$('main').addEventListener('click', () => {
  unlockAudio();
  const t = timers[mode];
  if (t.running) t.stop();
  else {
    if (view(mode).done) t.reset();
    if (t.base === 0) say({ interval: 'ready', rest: 'pause', watch: 'start' }[mode]);
    t.start();
  }
  render();
});
$('reset').addEventListener('click', () => {
  timers[mode].reset();
  stopVoice();
  if (mode === 'rest') sets = 0;
  render();
});
document.querySelectorAll('nav button').forEach((button) => {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b === button));
    document.querySelectorAll('[data-for]').forEach((s) => { s.hidden = s.dataset.for !== mode; });
    render();
  });
});
// 휴식 시간 버튼은 누르면 바로 카운트다운한다
document.querySelectorAll('[data-sec]').forEach((button) => {
  button.addEventListener('click', () => {
    unlockAudio();
    restSeconds = Number(button.dataset.sec);
    store.set('restSeconds', restSeconds);
    timers.rest.reset();
    timers.rest.start();
    say('pause');
    render();
  });
});
['work', 'pause', 'rounds', 'setCount', 'setRest'].forEach((id) => {
  $(id).value = store.get(id) ?? $(id).value;
  $(id).addEventListener('change', () => {
    $(id).value = num(id, Number($(id).defaultValue));
    store.set(id, $(id).value);
    timers.interval.reset();
    render();
  });
});
document.querySelectorAll('[data-step]').forEach((button) => {
  button.addEventListener('click', () => {
    const input = $(button.dataset.target);
    input.value = num(input.id, Number(input.defaultValue)) + Number(button.dataset.step);
    input.dispatchEvent(new Event('change'));
  });
});
document.querySelectorAll('[data-kind]').forEach((button) => {
  button.addEventListener('click', () => {
    kind = button.dataset.kind;
    store.set('kind', kind);
    ['work', 'pause', 'rounds', 'setCount', 'setRest'].forEach((id) => {
      $(id).value = kinds[kind][id];
      store.set(id, $(id).value);
    });
    timers.interval.reset();
    render();
  });
});
$('weight').value = store.get('weight') ?? $('weight').value;
$('weight').addEventListener('change', () => {
  $('weight').value = num('weight', 70);
  store.set('weight', $('weight').value);
  render();
});
const markVoice = () => document.querySelectorAll('[data-voice]').forEach((b) => b.classList.toggle('on', b.dataset.voice === voiceLang));
document.querySelectorAll('[data-voice]').forEach((button) => {
  button.addEventListener('click', () => {
    voiceLang = button.dataset.voice;
    store.set('voice', voiceLang);
    markVoice();
    stopVoice();
    unlockAudio();
    say('start'); // 고른 목소리를 바로 들려준다
  });
});
markVoice();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && audio) unlockAudio();
  render();
});

/* ---------- 유튜브 ---------- */
let player = null, pendingSource = null, apiRequested = false;

function parseYouTube(text) {
  let url;
  try { url = new URL(text.trim()); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let video = null;
  if (host === 'youtu.be') video = url.pathname.split('/')[1];
  else if (host === 'youtube.com') video = url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
  else return null;
  if (!/^[\w-]{11}$/.test(video || '')) video = null;
  let list = url.searchParams.get('list');
  if (!/^[\w-]+$/.test(list || '')) list = null;
  return video || list ? { video, list } : null;
}

const isPlaying = () => player?.getPlayerState?.() === 1;

function load(source) {
  pendingSource = source;
  if (player?.cueVideoById) {
    if (source.list) player.cuePlaylist({ listType: 'playlist', list: source.list });
    else player.cueVideoById(source.video);
    return;
  }
  if (apiRequested) return;
  apiRequested = true;
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = () => {
    apiRequested = false;
    script.remove();
    $('linkMsg').textContent = '유튜브에 연결하지 못했어요. 인터넷을 확인해 주세요.';
  };
  document.head.append(script);
}

window.onYouTubeIframeAPIReady = () => {
  $('playerHint').hidden = true;
  $('enlarge').hidden = false;
  const first = pendingSource;
  player = new YT.Player('player', {
    videoId: first.list ? undefined : first.video,
    playerVars: { playsinline: 1, rel: 0, ...(first.list && { listType: 'playlist', list: first.list }) },
    events: {
      onReady: () => { if (pendingSource !== first) load(pendingSource); },
      onStateChange: (event) => {
        if (event.data === 2) setTimeout(resumeVideo, 300);
        syncWakeLock();
      },
      onError: () => { $('linkMsg').textContent = '이 영상은 앱 안에서 재생할 수 없어요. 다른 영상을 골라 주세요.'; },
    },
  });
};

function play(source, link) {
  store.set('link', link);
  $('results').hidden = true;
  $('linkMsg').textContent = '';
  load(source);
}

/* ---------- 검색 (서버가 대신 검색한다) ---------- */
const decode = (text) => new DOMParser().parseFromString(text, 'text/html').documentElement.textContent;

function showResults(items) {
  $('results').replaceChildren(...items.map(({ id, snippet }) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const image = document.createElement('img');
    const text = document.createElement('span');
    const title = document.createElement('b');
    const channel = document.createElement('small');
    button.type = 'button';
    image.src = snippet.thumbnails.default.url;
    image.alt = '';
    title.textContent = decode(snippet.title);
    channel.textContent = decode(snippet.channelTitle);
    text.append(title, channel);
    button.append(image, text);
    button.addEventListener('click', () => play({ video: id.videoId, list: null }, `https://youtu.be/${id.videoId}`));
    row.append(button);
    return row;
  }));
  $('results').hidden = false;
}

function searchFailed(query, message) {
  const a = document.createElement('a');
  a.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = '유튜브에서 검색해 링크 복사하기';
  $('linkMsg').replaceChildren(`${message} `, a);
}

async function search(query) {
  $('linkMsg').textContent = '검색 중…';
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/youtube-search`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: query.slice(0, 80) }),
    });
    const data = await response.json();
    if (!response.ok) {
      searchFailed(query, data.error === 'quota' ? '오늘 검색 한도를 다 썼어요.' : '지금은 검색할 수 없어요.');
      return;
    }
    $('linkMsg').textContent = data.items.length ? '' : '검색 결과가 없어요.';
    showResults(data.items);
  } catch {
    searchFailed(query, '검색에 연결하지 못했어요.');
  }
}

// 브라우저의 전체 화면이 안 되는 기기를 위해 앱 안에서 영상을 크게 띄운다
const setBig = (big) => $('playerBox').classList.toggle('big', big);
$('enlarge').addEventListener('click', () => setBig(true));
$('shrink').addEventListener('click', () => setBig(false));

$('linkForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('link').value.trim();
  if (!text) return;
  $('link').blur();
  $('results').hidden = true;
  const source = parseYouTube(text);
  if (source) play(source, text);
  else if (/^https?:\/\//i.test(text)) $('linkMsg').textContent = '유튜브 링크를 확인해 주세요.';
  else search(text);
});

const saved = store.get('link');
if (saved && parseYouTube(saved)) { $('link').value = saved; load(parseYouTube(saved)); }

/* ---------- 설정 화면과 운동 기록 ---------- */
function openSettings() {
  if (!$('settings').open) $('settings').showModal();
  $('settings').scrollTop = 0;
}

// 방금 한 운동을 한 줄로 요약한다
function summary() {
  const parts = [];
  if (view('interval').done) {
    const { rounds, setCount } = intervalPlan();
    parts.push(`${kinds[kind].name} ${setCount > 1 ? `${setCount}세트 × ` : ''}${rounds}라운드 (운동 ${num('work', 20)}초 / 휴식 ${num('pause', 10)}초)`);
  }
  if (view('interval').done) parts.push(`약 ${calories(Infinity)}kcal`);
  if (sets) parts.push(`세트 휴식 ${sets}회`);
  if (timers.watch.elapsed >= 1) parts.push(`총 ${mmss(Math.floor(timers.watch.elapsed))}`);
  return parts.join(' · ');
}

// 실제로 저장되는 값은 #detail이고, 목록은 그 값을 채운다
function resetDetail() {
  $('detailPick').querySelector('[data-auto]')?.remove();
  $('detailPick').value = '';
  $('detail').value = '';
  $('detail').hidden = true;
}
$('detailPick').addEventListener('change', () => {
  const picked = $('detailPick').value;
  $('detail').hidden = picked !== 'etc';
  $('detail').value = picked === 'etc' ? '' : picked;
  if (picked === 'etc') $('detail').focus();
});

function openLog() {
  const done = summary().slice(0, 100);
  if (done && !$('detail').value && !$('detailPick').value) {
    $('detailPick').querySelector('[data-auto]')?.remove();
    const option = new Option(`방금 한 운동: ${done}`, done);
    option.dataset.auto = '1';
    $('detailPick').options[0].after(option);
    $('detailPick').value = done;
    $('detail').value = done;
  }
  showPage('community');
}
$('openSettings').addEventListener('click', openSettings);

/* ---------- 옆으로 밀어 타이머·커뮤니티 전환 ---------- */
let page = 'timer';
function showPage(name) {
  if (name === page) return;
  page = name;
  const shown = name === 'timer' ? $('pageTimer') : $('pageCommunity');
  $('pageTimer').hidden = name !== 'timer';
  $('pageCommunity').hidden = name !== 'community';
  document.querySelectorAll('[data-page]').forEach((b) => b.classList.toggle('on', b.dataset.page === name));
  shown.animate?.([{ transform: `translateX(${name === 'timer' ? -40 : 40}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], 180);
  if (name === 'community') document.dispatchEvent(new Event('community-open'));
}
document.querySelectorAll('[data-page]').forEach((button) => {
  button.addEventListener('click', () => {
    if (button.dataset.page === 'community') openLog();
    else showPage('timer');
  });
});
let touch = null;
document.querySelector('main').addEventListener('touchstart', (event) => {
  // 입력칸, 검색 결과, 크게 보는 영상에서는 넘기지 않는다
  const blocked = event.touches.length > 1 || event.target.closest('input, textarea, select, #results, #playerBox');
  touch = blocked ? null : { x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });
document.querySelector('main').addEventListener('touchend', (event) => {
  if (!touch) return;
  const dx = event.changedTouches[0].clientX - touch.x;
  const dy = event.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (dx < 0 && page === 'timer') openLog();
  else if (dx > 0) showPage('timer');
}, { passive: true });
$('logNow').addEventListener('click', openLog);
$('closeSettings').addEventListener('click', () => $('settings').close());
/* 사진은 긴 변 800px JPEG로 줄여 저장한다 */
let photo = '', photoJob = 0;
function setPhoto(data) {
  photo = data;
  $('preview').hidden = !data;
  if (data) $('previewImage').src = data;
  else $('previewImage').removeAttribute('src');
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}
$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  $('photo').value = '';
  if (!file) return;
  const job = ++photoJob;
  $('postMsg').textContent = '';
  try {
    const data = await shrink(file);
    if (job === photoJob) setPhoto(data);
  } catch {
    $('postMsg').textContent = '이 사진은 열 수 없어요. 다른 사진을 골라 주세요.';
  }
});
$('removePhoto').addEventListener('click', () => { photoJob++; setPhoto(''); });

/* ---------- 앱을 닫았다 열어도 타이머 이어가기 ---------- */
let savedState = '';
function saveTimers() {
  const state = JSON.stringify({ mode, sets, timers: Object.fromEntries(Object.entries(timers).map(([name, t]) => [name, { base: t.base, startedAt: t.startedAt }])) });
  if (state !== savedState) store.set('timers', (savedState = state));
}
function restoreTimers() {
  let state;
  try { state = JSON.parse(store.get('timers')); } catch { return; }
  if (!state?.timers) return;
  Object.entries(timers).forEach(([name, t]) => {
    const { base, startedAt } = state.timers[name] || {};
    // 12시간이 넘게 돌던 타이머는 잊고 새로 시작한다
    if (!Number.isFinite(base) || (startedAt && Date.now() - startedAt > 12 * 3600 * 1000)) return;
    t.base = base;
    t.startedAt = startedAt || null;
  });
  sets = Number(state.sets) || 0;
  document.querySelector(`nav button[data-mode="${state.mode}"]`)?.click();
}
restoreTimers();
restored = true;
// 다시 연 뒤 화면을 한 번 누르면 알림음이 살아난다
document.addEventListener('pointerdown', unlockAudio, { once: true });

setInterval(render, 200);
render();
