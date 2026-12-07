// 120일 회화 코치 - 화면 로직
const STAGES = [
  { n: 1, from: 1, to: 30, label: "1단계", level: "초급" },
  { n: 2, from: 31, to: 60, label: "2단계", level: "중급" },
  { n: 3, from: 61, to: 90, label: "3단계", level: "고급" },
  { n: 4, from: 91, to: 120, label: "4단계", level: "원어민 실전" },
];
const LANG_INFO = {
  en: { name: "영어", voice: "en-US", mic: ["en-US", "ko-KR"] },
  ja: { name: "일본어", voice: "ja-JP", mic: ["ja-JP", "ko-KR"] },
};
const TTS_RATE = { 1: 0.9, 2: 1.0, 3: 1.0, 4: 1.05 };
const SUMMARY_WORD = "정리해줘";
const KEY = "coach:v1";

const $ = (id) => document.getElementById(id);
const stageOf = (day) => STAGES[Math.ceil(day / 30) - 1];

// ---------- 저장 ----------
const DEFAULT_MODEL = "gpt-5.5";
const store = Object.assign(
  { lang: "en", profile: {}, sessions: {}, speak: true, apiKey: "", model: "", voices: {} },
  JSON.parse(localStorage.getItem(KEY) || "{}"),
);
const save = () => localStorage.setItem(KEY, JSON.stringify(store));
// "내 정보"는 언어마다 따로 둔다(영어는 일, 일본어는 게임). 예전 공통 정보는 영어 것으로 옮긴다.
if (!store.profiles) store.profiles = { en: store.profile || {}, ja: {} };
const PROFILE_HINT = {
  en: { job: "예: 창호 시공 회사 운영", reason: "예: 해외 거래처 미팅", situation: "예: 화상 미팅, 이메일 후 통화" },
  ja: { job: "예: 회사원, 발로란트 다이아 랭크", reason: "예: 발로란트에서 일본인 팀원과 소통", situation: "예: 랭크 게임 보이스챗, 디스코드" },
};
const sessionKey = (lang, day) => `${lang}:${day}`;

let courses = { en: true, ja: false };

// ---------- 수업 지침 (단계 파일) ----------
// 1~30일 → stage1, 31~60일 → stage2, 61~90일 → stage3, 91~120일 → stage4
const promptCache = {};
async function loadStageFile(lang, stage) {
  const url = `prompts/${lang}/stage${stage}.txt`;
  if (!promptCache[url]) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`단계 파일을 못 찾았어요: ${url}`);
    promptCache[url] = (await r.text()).replace(/^﻿/, "");
  }
  return promptCache[url];
}
async function systemPrompt(lang, day) {
  let text = await loadStageFile(lang, stageOf(day).n);
  // 설정에 적은 "내 정보"가 있으면 예시 괄호 줄만 그 내용으로 바꾼다. 나머지는 파일 그대로.
  const fields = { job: "하는 일", reason: "배우는 이유", situation: "자주 마주칠 상황" };
  for (const [k, label] of Object.entries(fields)) {
    const v = store.profiles[lang]?.[k]?.trim();
    if (v) text = text.replace(new RegExp(`^(- [^\\n]*${label}: ).*$`, "m"), (_, head) => head + v);
  }
  // 가장 최근에 정리한 수업 내용을 붙여서, 코치가 지난번 실수를 복습에 넣게 한다.
  for (let d = day - 1; d >= 1; d--) {
    const prev = store.sessions[sessionKey(lang, d)]?.summary;
    if (prev) {
      text += `\n\n[지난 수업 정리 - ${d}일차]\n${prev}`;
      break;
    }
  }
  return text;
}
async function detectCourses() {
  for (const lang of Object.keys(LANG_INFO)) {
    try {
      const ok = await Promise.all([1, 2, 3, 4].map((s) => fetch(`prompts/${lang}/stage${s}.txt`, { method: "HEAD" }).then((r) => r.ok)));
      courses[lang] = ok.every(Boolean);
    } catch {
      courses[lang] = lang === "en";
    }
  }
}

// ---------- OpenAI 호출 (휴대폰에서 직접) ----------
async function* streamChat(system, messages) {
  const model = store.model.trim() || DEFAULT_MODEL;
  const body = {
    model,
    stream: true,
    messages: [{ role: "system", content: system }, ...messages],
  };
  // gpt-5 계열은 생각 깊이를 낮춰서 대화가 빨리 오가게 한다.
  if (/^(gpt-5|o\d)/.test(model)) body.reasoning_effort = "low";

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${store.apiKey.trim()}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.error?.message || "";
    const msg = {
      401: "API 키가 맞지 않아요. 설정에서 키를 다시 확인하세요.",
      404: `모델 "${model}"을 쓸 수 없어요. 설정에서 모델 이름을 확인하세요.`,
      429: "요청이 너무 많거나 크레딧이 부족해요. OpenAI 결제(Billing) 상태를 확인하세요.",
    }[res.status];
    throw new Error(msg || `OpenAI 오류 (${res.status}) ${detail}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      const delta = JSON.parse(data).choices?.[0]?.delta;
      if (delta?.content) yield delta.content;
    }
  }
}
let current = null; // { day, messages, summary }
let busy = false;

// ---------- 홈 ----------
function nextDay(lang) {
  let last = 0;
  for (let d = 1; d <= 120; d++) if (store.sessions[sessionKey(lang, d)]?.summary) last = d;
  return Math.min(last + 1, 120);
}

function renderHome() {
  const lang = store.lang;
  document.querySelectorAll(".lang").forEach((b) => b.classList.toggle("on", b.dataset.lang === lang));
  const next = nextDay(lang);
  const st = stageOf(next);
  $("nextTitle").textContent = `오늘은 ${next}일차`;
  $("nextSub").textContent = `${LANG_INFO[lang].name} · ${st.label} · ${st.level}`;
  $("dayInput").value = next;

  const available = courses[lang];
  $("langNote").hidden = available;
  $("langNote").textContent = available
    ? ""
    : `${LANG_INFO[lang].name} 단계 파일이 아직 없어요. prompts/${lang}/stage1.txt ~ stage4.txt 를 넣으면 바로 쓸 수 있어요.`;
  $("dayForm").querySelector("button").disabled = !available;

  const wrap = $("stages");
  wrap.replaceChildren();
  for (const s of STAGES) {
    const sec = document.createElement("section");
    sec.className = "stage";
    sec.dataset.s = s.n;
    sec.innerHTML = `<h3>${s.label}<span>${s.from}~${s.to}일 · ${s.level}</span></h3><div class="days"></div>`;
    const grid = sec.querySelector(".days");
    for (let d = s.from; d <= s.to; d++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "day";
      b.textContent = d;
      const sess = store.sessions[sessionKey(lang, d)];
      if (sess?.summary) b.classList.add("done");
      else if (sess?.messages?.length) b.classList.add("progress");
      if (d === next) b.classList.add("next");
      b.disabled = !available;
      b.addEventListener("click", () => openDay(d));
      grid.append(b);
    }
    wrap.append(sec);
  }
}

// ---------- 수업 ----------
function kickoffText(day) {
  // 1·2단계는 "오늘 N일차", 3·4단계는 "Day N" 으로 시작하라고 파일에 적혀 있다.
  return stageOf(day).n <= 2 ? `오늘 ${day}일차` : `Day ${day}`;
}

function openDay(day) {
  if (!store.apiKey.trim()) {
    openSettings("수업을 시작하려면 먼저 OpenAI API 키를 넣어 주세요.");
    return;
  }
  const key = sessionKey(store.lang, day);
  if (!store.sessions[key]) store.sessions[key] = { messages: [], summary: null };
  current = { day, ...store.sessions[key] };
  store.sessions[key] = current;
  showLesson();
  if (current.messages.length === 0) send(kickoffText(day));
}

function showLesson() {
  const st = stageOf(current.day);
  $("home").hidden = true;
  $("lesson").hidden = false;
  $("lessonTitle").textContent = `${current.day}일차`;
  $("lessonSub").textContent = `${LANG_INFO[store.lang].name} · ${st.label} · ${st.level}`;
  $("summaryView").hidden = !current.summary;
  micLangIndex = 0;
  updateMicLang();
  renderLog();
  $("input").focus();
}

function showHome() {
  setTalk(false);
  stopSpeaking();
  stopMic(false);
  $("lesson").hidden = true;
  $("home").hidden = false;
  current = null;
  renderHome();
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const formatText = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

function bubble(role, text, { error = false } = {}) {
  const div = document.createElement("div");
  div.className = `msg ${role}${error ? " error" : ""}`;
  div.innerHTML = formatText(text);
  if (role === "assistant" && !error) {
    const r = document.createElement("button");
    r.type = "button";
    r.className = "replay";
    r.textContent = "다시 듣기";
    r.addEventListener("click", () => speak(text, true));
    div.append(r);
  }
  $("log").append(div);
  $("log").scrollTop = $("log").scrollHeight;
  return div;
}

function renderLog() {
  $("log").replaceChildren();
  for (const m of current.messages) bubble(m.role, m.content);
}

async function send(text) {
  text = text.trim();
  if (!text || busy || !current) return;
  busy = true;
  stopSpeaking();
  setTalkStatus();
  const wantsSummary = text.replace(/\s/g, "").includes(SUMMARY_WORD);
  current.messages.push({ role: "user", content: text });
  save();
  bubble("user", text);

  const out = bubble("assistant", "");
  out.classList.add("typing");
  out.textContent = "…";
  let reply = "";
  let failed = null;

  try {
    const system = await systemPrompt(store.lang, current.day);
    const history = current.messages.map((m) => ({ role: m.role, content: m.content }));
    for await (const piece of streamChat(system, history)) {
      reply += piece;
      out.classList.remove("typing");
      out.innerHTML = formatText(reply);
      $("log").scrollTop = $("log").scrollHeight;
    }
    if (!reply.trim()) failed = "[오류] 빈 응답을 받았어요. 다시 보내 주세요.";
  } catch (e) {
    const offline = e instanceof TypeError || !navigator.onLine;
    failed = `[오류] ${offline ? "인터넷 연결을 확인하세요." : e.message}`;
  }

  out.remove();
  if (failed) {
    // 실패한 말은 대화에서 빼고 입력칸으로 돌려놓는다.
    current.messages.pop();
    save();
    $("log").lastElementChild?.remove();
    bubble("assistant", failed, { error: true });
    setInput(text);
    setTalk(false); // 오류가 나면 대화 모드를 멈춰서 같은 오류가 반복되지 않게 한다.
  } else {
    current.messages.push({ role: "assistant", content: reply });
    if (wantsSummary) {
      current.summary = reply;
      $("summaryView").hidden = false;
    }
    save();
    bubble("assistant", reply);
  }
  busy = false;
  setTalkStatus();
  if (!failed) {
    await speak(reply);
    afterReply();
  }
}

// ---------- 읽어주기 (TTS, 휴대폰 무료 목소리) ----------
const VOICE_LANGS = { "ko-KR": "한국어", "en-US": "영어", "ja-JP": "일본어" };
const GOOD_VOICE = /Neural|Natural|Online|Enhanced|Premium|Wavenet|Siri|Samsung/i;

function voicesFor(lang) {
  const pre = lang.slice(0, 2);
  return speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith(pre));
}
function voiceFor(lang) {
  const list = voicesFor(lang);
  const picked = store.voices[lang] && list.find((v) => v.name === store.voices[lang]);
  if (picked) return picked;
  // 고른 게 없으면 품질 좋은 목소리 → 구글 → 정확한 지역 → 아무거나 순서로.
  const score = (v) => (GOOD_VOICE.test(v.name) ? 4 : 0) + (/Google/i.test(v.name) ? 2 : 0) + (v.lang.replace("_", "-") === lang ? 1 : 0);
  return list.sort((a, b) => score(b) - score(a))[0] || null;
}

// 소리 내 읽기 좋게 글을 다듬는다: 기호, 이모지, 일본어 뒤 괄호 속 한글 발음은 읽지 않는다.
function speakable(text) {
  let t = text
    .replace(/\*\*|__|`|#+ /g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/^\s*[-•*]\s+/gm, "")
    .replace(/\s*(→|->|=>|\/)\s*/g, ", ")
    .replace(/~/g, " ");
  if (store.lang === "ja") t = t.replace(/[(（][^()（）]*[가-힣][^()（）]*[)）]/g, "");
  return t.replace(/\n+/g, "\n");
}

// 글을 한국어 구간과 배우는 언어 구간으로 나눈다. 숫자·기호·띄어쓰기는 앞 구간에 붙인다.
function splitRuns(text) {
  const target = store.lang === "ja" ? /[぀-ヿ㐀-鿿々ー]/ : /[A-Za-z]/;
  const runs = [];
  for (const ch of text) {
    const kind = /[가-힣]/.test(ch) ? "ko" : target.test(ch) ? "t" : null;
    const last = runs[runs.length - 1];
    if (!last || (kind && last.kind && kind !== last.kind)) runs.push({ kind, text: ch });
    else {
      last.text += ch;
      if (!last.kind) last.kind = kind;
    }
  }
  return runs;
}
// 너무 긴 덩어리는 문장 경계에서 나눈다(크롬은 긴 문장을 중간에 끊는 일이 있다).
function chunks(s, max = 180) {
  if (s.length <= max) return [s];
  const out = [];
  let cur = "";
  for (const p of s.match(/[^.!?。！？\n]+[.!?。！？\n]*/g) || [s]) {
    if (cur && (cur + p).length > max) { out.push(cur); cur = ""; }
    cur += p;
  }
  if (cur) out.push(cur);
  return out;
}

let speakGen = 0;
// 다 읽으면 끝나는 Promise. 중간에 멈추면 false.
function speak(text, force = false) {
  if (!("speechSynthesis" in window) || (!store.speak && !force) || !current) return Promise.resolve(false);
  stopSpeaking();
  const gen = ++speakGen;
  const target = LANG_INFO[store.lang].voice;
  const rate = TTS_RATE[stageOf(current.day).n];
  let queued = 0;
  for (const r of splitRuns(speakable(text))) {
    for (const piece of chunks(r.text)) {
      const t = piece.replace(/\s+/g, " ").trim();
      if (!/[\p{L}\p{N}]/u.test(t)) continue; // 기호뿐인 조각은 건너뜀
      const u = new SpeechSynthesisUtterance(t);
      u.lang = r.kind === "ko" ? "ko-KR" : target;
      u.voice = voiceFor(u.lang);
      u.rate = r.kind === "ko" ? 1.0 : rate;
      speechSynthesis.speak(u);
      queued++;
    }
  }
  if (!queued) return Promise.resolve(true);
  setTalkStatus("speaking");
  // 안드로이드 크롬은 onend 가 빠질 때가 있어서, 말하는 중인지 직접 확인한다.
  return new Promise((resolve) => {
    let quiet = 0;
    const timer = setInterval(() => {
      if (gen !== speakGen) { clearInterval(timer); resolve(false); return; }
      quiet = speechSynthesis.speaking || speechSynthesis.pending ? 0 : quiet + 1;
      if (quiet >= 2) { clearInterval(timer); setTalkStatus(); resolve(true); }
    }, 250);
  });
}
function stopSpeaking() {
  speakGen++;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  setTalkStatus();
}

// ---------- 말하기 (음성 인식) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const SILENCE_MS = 1500; // 대화 모드: 이만큼 조용하면 자동으로 보낸다
let rec = null;
let micGen = 0; // 마이크를 켤 때마다 올린다. 지난 번 인식이 늦게 보낸 결과는 버린다.
let micLangIndex = 0;
let silenceTimer = null;
let talkMode = false;

function micLang() {
  return LANG_INFO[store.lang].mic[micLangIndex];
}
function updateMicLang() {
  $("micLang").textContent = micLang().slice(0, 2).toUpperCase();
}
function setInput(v) {
  const el = $("input");
  el.value = v;
  el.style.height = "auto";
  if (v) el.style.height = el.scrollHeight + "px";
}

function startMic() {
  if (!SR) {
    alert("이 브라우저는 음성 인식을 지원하지 않아요. Chrome 에서 열어 주세요.");
    setTalk(false);
    return;
  }
  stopSpeaking();
  if (rec) return;
  const gen = ++micGen;
  rec = new SR();
  rec.lang = micLang();
  // PC는 계속 듣기 모드. 안드로이드는 이 모드에서 같은 말이 겹쳐 나와서,
  // 한 문장씩 받고 끝나면 자동으로 다시 듣는다(아래 onend).
  rec.continuous = !/Android/i.test(navigator.userAgent);
  rec.interimResults = true;
  let base = $("input").value ? $("input").value + " " : "";
  let finalText = "";
  rec.onresult = (e) => {
    if (gen !== micGen) return;
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t + " ";
      else interim += t;
    }
    setInput((base + finalText + interim).trimStart());
    if (talkMode) {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => gen === micGen && $("input").value.trim() && stopMic(true), SILENCE_MS);
    }
  };
  rec.onerror = (e) => {
    if (gen !== micGen) return;
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      alert("마이크 권한을 허용해 주세요.");
      setTalk(false);
      stopMic(false);
    }
  };
  rec.onend = () => {
    // 브라우저가 침묵으로 끊었으면 계속 듣는다. 버튼으로 멈춘 경우만 종료.
    if (gen !== micGen || !rec) return;
    base = $("input").value ? $("input").value + " " : "";
    finalText = "";
    try { rec.start(); } catch { /* 이미 시작됨 */ }
  };
  rec.start();
  $("micBtn").classList.add("on");
  setTalkStatus();
}

function stopMic(andSend) {
  clearTimeout(silenceTimer);
  if (!rec) return;
  const r = rec;
  rec = null;
  $("micBtn").classList.remove("on");
  if (!andSend) {
    micGen++;
    r.abort();
    setTalkStatus();
    return;
  }
  r.stop();
  // 마지막 결과가 들어올 시간을 조금 준 뒤, 그 뒤로 오는 결과는 버리고 입력칸을 비운다.
  setTimeout(() => {
    micGen++;
    if (busy) return; // 코치가 아직 대답 중이면 말한 내용은 입력칸에 남겨 둔다.
    const t = $("input").value;
    setInput("");
    send(t);
  }, 400);
}

// ---------- 대화 모드 (손 안 대고 말하기) ----------
function setTalk(on) {
  talkMode = on;
  $("talkBtn").classList.toggle("on", on);
  $("talkBtn").setAttribute("aria-pressed", String(on));
  if (!on) setTalkStatus();
}
function setTalkStatus(state) {
  const el = $("talkStatus");
  if (!talkMode) { el.hidden = true; return; }
  el.hidden = false;
  if (state === "speaking") el.textContent = "코치가 말하는 중이에요. 마이크를 누르면 끊고 바로 말할 수 있어요.";
  else if (busy) el.textContent = "생각하는 중…";
  else if (rec) el.textContent = "듣고 있어요. 말을 멈추면 자동으로 보내요.";
  else el.textContent = "대화 모드 켜짐";
}
// 코치 대답이 끝난 뒤: 대화 모드면 다시 듣는다.
function afterReply() {
  if (talkMode && current && !busy && !rec) startMic();
}

// ---------- 이벤트 ----------
$("homeBtn").addEventListener("click", showHome);
document.querySelectorAll(".lang").forEach((b) =>
  b.addEventListener("click", () => {
    store.lang = b.dataset.lang;
    save();
    showHome();
  }),
);
$("dayForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const d = Number($("dayInput").value);
  if (Number.isInteger(d) && d >= 1 && d <= 120) openDay(d);
});
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) return;
  stopMic(false);
  const t = $("input").value;
  setInput("");
  send(t);
});
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});
$("input").addEventListener("input", (e) => {
  e.target.style.height = "auto";
  e.target.style.height = e.target.scrollHeight + "px";
});
$("summaryBtn").addEventListener("click", () => send(SUMMARY_WORD));
$("micBtn").addEventListener("click", () => (rec ? stopMic(true) : startMic()));
$("talkBtn").addEventListener("click", () => {
  setTalk(!talkMode);
  if (!talkMode) { stopMic(false); return; }
  if (!busy && !speechSynthesis.speaking) startMic();
  else setTalkStatus();
});
$("micLang").addEventListener("click", () => {
  micLangIndex = (micLangIndex + 1) % LANG_INFO[store.lang].mic.length;
  updateMicLang();
  if (rec) { stopMic(false); startMic(); }
});
$("speakToggle").addEventListener("click", () => {
  store.speak = !store.speak;
  save();
  if (!store.speak) stopSpeaking();
  updateSpeakToggle();
});
function updateSpeakToggle() {
  $("speakToggle").textContent = store.speak ? "읽어주기 켬" : "읽어주기 끔";
  $("speakToggle").setAttribute("aria-pressed", String(store.speak));
}
$("restartBtn").addEventListener("click", () => {
  if (!current || busy) return;
  if (!confirm(`${current.day}일차 대화를 지우고 처음부터 다시 할까요? (정리 내용도 지워져요)`)) return;
  const day = current.day;
  delete store.sessions[sessionKey(store.lang, day)];
  save();
  openDay(day);
});
$("summaryView").addEventListener("click", () => {
  $("summaryTitle").textContent = `${current.day}일차 정리`;
  $("summaryBody").innerHTML = formatText(current.summary || "");
  $("summaryDlg").showModal();
});
function openSettings(notice) {
  const f = $("settingsForm");
  f.elements.apiKey.value = store.apiKey;
  f.elements.model.value = store.model;
  const prof = store.profiles[store.lang] || {};
  for (const k of ["job", "reason", "situation"]) {
    f.elements[k].value = prof[k] || "";
    f.elements[k].placeholder = PROFILE_HINT[store.lang][k];
  }
  $("profileTitle").textContent = `내 정보 (${LANG_INFO[store.lang].name})`;
  f.querySelector(".muted").textContent = notice || "API 키는 이 휴대폰 안에만 저장되고, OpenAI 말고는 어디로도 보내지 않아요.";
  renderVoicePickers();
  $("settingsDlg").showModal();
}
$("settingsBtn").addEventListener("click", () => openSettings());
$("settingsForm").addEventListener("submit", () => {
  const f = $("settingsForm");
  store.apiKey = f.elements.apiKey.value.trim();
  store.model = f.elements.model.value.trim();
  store.profiles[store.lang] = { job: f.elements.job.value, reason: f.elements.reason.value, situation: f.elements.situation.value };
  for (const sel of $("voicePickers").querySelectorAll("select")) store.voices[sel.dataset.lang] = sel.value;
  save();
});

// 설정: 언어별 목소리 고르기 + 들어보기
const VOICE_SAMPLE = {
  "ko-KR": "안녕하세요. 오늘도 같이 연습해 봐요.",
  "en-US": "Hey, nice to see you again. How was your day?",
  "ja-JP": "ナイス！今のめっちゃ良かったよ。",
};
function renderVoicePickers() {
  const wrap = $("voicePickers");
  wrap.replaceChildren();
  if (!("speechSynthesis" in window)) {
    wrap.textContent = "이 브라우저는 읽어주기를 지원하지 않아요.";
    return;
  }
  for (const [lang, name] of Object.entries(VOICE_LANGS)) {
    const row = document.createElement("div");
    row.className = "voice-row";
    const label = document.createElement("label");
    label.textContent = `${name} 목소리`;
    const sel = document.createElement("select");
    sel.dataset.lang = lang;
    sel.add(new Option("자동 (추천)", ""));
    for (const v of voicesFor(lang)) sel.add(new Option(v.name, v.name));
    sel.value = store.voices[lang] || "";
    if (sel.value !== (store.voices[lang] || "")) sel.value = "";
    label.append(sel);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ghost";
    btn.textContent = "들어보기";
    btn.addEventListener("click", () => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(VOICE_SAMPLE[lang]);
      u.lang = lang;
      const list = voicesFor(lang);
      u.voice = (sel.value && list.find((v) => v.name === sel.value)) || voiceFor(lang);
      speechSynthesis.speak(u);
    });
    row.append(label, btn);
    wrap.append(row);
  }
}

// ---------- 시작 ----------
if ("speechSynthesis" in window) {
  speechSynthesis.getVoices(); // 목소리 목록 미리 불러오기
  // 목록이 늦게 오는 휴대폰이 있어서, 설정 창이 열려 있으면 다시 그린다.
  speechSynthesis.addEventListener?.("voiceschanged", () => $("settingsDlg").open && renderVoicePickers());
}
updateSpeakToggle();
detectCourses().finally(renderHome);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
