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
const TTS_RATE = { 1: 0.8, 2: 0.9, 3: 1.0, 4: 1.05 };
const SUMMARY_WORD = "정리해줘";
const KEY = "coach:v1";

const $ = (id) => document.getElementById(id);
const stageOf = (day) => STAGES[Math.ceil(day / 30) - 1];

// ---------- 저장 ----------
const DEFAULT_MODEL = "gpt-5.5";
const store = Object.assign(
  { lang: "en", profile: {}, sessions: {}, speak: true, apiKey: "", model: "" },
  JSON.parse(localStorage.getItem(KEY) || "{}"),
);
const save = () => localStorage.setItem(KEY, JSON.stringify(store));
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
    const v = store.profile[k]?.trim();
    if (v) text = text.replace(new RegExp(`^(- [^\\n]*${label}: ).*$`, "m"), (_, head) => head + v);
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
    $("input").value = text;
  } else {
    current.messages.push({ role: "assistant", content: reply });
    if (wantsSummary) {
      current.summary = reply;
      $("summaryView").hidden = false;
    }
    save();
    bubble("assistant", reply);
    speak(reply);
  }
  busy = false;
}

// ---------- 읽어주기 (TTS) ----------
function voiceFor(lang) {
  const voices = speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang === lang && /Natural|Online|Google/i.test(v.name)) ||
    voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang.startsWith(lang.slice(0, 2)))
  );
}

function speak(text, force = false) {
  if (!("speechSynthesis" in window) || (!store.speak && !force) || !current) return;
  stopSpeaking();
  const target = LANG_INFO[store.lang].voice;
  const rate = TTS_RATE[stageOf(current.day).n];
  let clean = text.replace(/\*\*|__|#+ |`/g, "").replace(/~/g, " ... ");
  const isJa = store.lang === "ja";
  // 일본어: 괄호 속 한글 발음은 읽지 않는다 (일본어 목소리가 직접 읽으므로).
  if (isJa) clean = clean.replace(/[(（][^()（）]*[가-힣][^()（）]*[)）]/g, "");
  // 문장 단위로 나눠서 한글이 있으면 한국어 목소리, 없으면 배우는 언어 목소리로 읽는다.
  const parts = clean.match(/[^.!?。！？\n]+[.!?。！？]*/g) || [];
  for (const p of parts) {
    // 일본어는 한 문장 안에서도 일본어/한국어 구간을 나눠 각각의 목소리로 읽는다.
    const runs = isJa ? splitScripts(p) : [{ ko: /[가-힣]/.test(p), text: p }];
    for (const r of runs) {
      const t = r.text.trim();
      if (!/[\p{L}\p{N}]/u.test(t)) continue; // 문장부호만 있는 조각은 건너뜀
      const u = new SpeechSynthesisUtterance(t);
      u.lang = r.ko ? "ko-KR" : target;
      u.voice = voiceFor(u.lang) || null;
      u.rate = r.ko ? 1.0 : rate;
      speechSynthesis.speak(u);
    }
  }
}
// 한 문장을 일본어 글자(가나·한자) 구간과 한글 구간으로 나눈다. 그 밖의 글자는 앞 구간에 붙인다.
function splitScripts(s) {
  const runs = [];
  for (const ch of s) {
    const kind = /[가-힣]/.test(ch) ? "ko" : /[぀-ヿ㐀-鿿々ー]/.test(ch) ? "ja" : null;
    const last = runs[runs.length - 1];
    if (!last || (kind && last.kind && kind !== last.kind)) runs.push({ kind, text: ch });
    else {
      last.text += ch;
      if (!last.kind) last.kind = kind;
    }
  }
  return runs.map((r) => ({ ko: r.kind === "ko", text: r.text }));
}
function stopSpeaking() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

// ---------- 말하기 (음성 인식) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let micLangIndex = 0;
let micBase = "";

function micLang() {
  return LANG_INFO[store.lang].mic[micLangIndex];
}
function updateMicLang() {
  $("micLang").textContent = micLang().slice(0, 2).toUpperCase();
}

function startMic() {
  if (!SR) {
    alert("이 브라우저는 음성 인식을 지원하지 않아요. Chrome 이나 Edge 에서 열어 주세요.");
    return;
  }
  stopSpeaking();
  rec = new SR();
  rec.lang = micLang();
  // PC는 계속 듣기 모드로 길게 받는다. 안드로이드는 이 모드에서 같은 말이 겹쳐 나와서,
  // 한 문장씩 받고 끝나면 자동으로 다시 듣는다(아래 onend).
  rec.continuous = !/Android/i.test(navigator.userAgent);
  rec.interimResults = true;
  micBase = $("input").value ? $("input").value + " " : "";
  let finalText = "";
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t + " ";
      else interim += t;
    }
    $("input").value = (micBase + finalText + interim).trimStart();
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed") alert("마이크 권한을 허용해 주세요.");
  };
  rec.onend = () => {
    // 브라우저가 침묵으로 끊었으면 계속 듣는다. 사용자가 버튼을 눌러 멈춘 경우만 종료.
    if (rec && rec._keep) {
      micBase = $("input").value ? $("input").value + " " : "";
      finalText = "";
      try { rec.start(); } catch { /* 이미 시작됨 */ }
    }
  };
  rec._keep = true;
  rec.start();
  $("micBtn").classList.add("on");
}

function stopMic(andSend) {
  if (!rec) return;
  rec._keep = false;
  rec.stop();
  rec = null;
  $("micBtn").classList.remove("on");
  if (andSend) {
    // 마지막 결과가 들어올 시간을 조금 준다.
    setTimeout(() => {
      const t = $("input").value;
      $("input").value = "";
      send(t);
    }, 400);
  }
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
  stopMic(false);
  const t = $("input").value;
  $("input").value = "";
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
  for (const k of ["job", "reason", "situation"]) f.elements[k].value = store.profile[k] || "";
  f.querySelector(".muted").textContent = notice || "API 키는 이 휴대폰 안에만 저장되고, OpenAI 말고는 어디로도 보내지 않아요.";
  $("settingsDlg").showModal();
}
$("settingsBtn").addEventListener("click", () => openSettings());
$("settingsForm").addEventListener("submit", () => {
  const f = $("settingsForm");
  store.apiKey = f.elements.apiKey.value.trim();
  store.model = f.elements.model.value.trim();
  store.profile = { job: f.elements.job.value, reason: f.elements.reason.value, situation: f.elements.situation.value };
  save();
});

// ---------- 시작 ----------
if ("speechSynthesis" in window) speechSynthesis.getVoices(); // 목소리 목록 미리 불러오기
updateSpeakToggle();
detectCourses().finally(renderHome);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
