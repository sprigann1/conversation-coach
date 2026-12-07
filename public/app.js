// 120일 회화 코치 - 화면 로직
import { dayStr, addDays, streakOf, quizXp, cleanQuestions, isCorrect, targetSentence, joinTokens, mistakeKey, shuffle } from "./game.js";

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
// 매일 학습 기록: 날짜별 경험치, 하루 목표, 최장 연속 기록. 퀴즈 문제와 결과, 틀린 문제는 언어·일차별로.
store.game = Object.assign({ days: {}, goal: 30, best: 0 }, store.game);
store.quizzes ||= {};
store.quizDone ||= {};
store.mistakes ||= {};
store.course ||= "basic"; // "basic" = 기초 과정, "daily" = 120일 과정
store.basicDone ||= {}; // { en: { "1-1": { best, total } } }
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
async function throwApiError(res, model) {
  const detail = (await res.json().catch(() => null))?.error?.message || "";
  const msg = {
    401: "API 키가 맞지 않아요. 설정에서 키를 다시 확인하세요.",
    404: `모델 "${model}"을 쓸 수 없어요. 설정에서 모델 이름을 확인하세요.`,
    429: "요청이 너무 많거나 크레딧이 부족해요. OpenAI 결제(Billing) 상태를 확인하세요.",
  }[res.status];
  throw new Error(msg || `OpenAI 오류 (${res.status}) ${detail}`);
}

// 한 번에 JSON 으로 받는 호출(퀴즈 문제 만들기)
async function chatJSON(system, user) {
  const model = store.model.trim() || DEFAULT_MODEL;
  const body = {
    model,
    response_format: { type: "json_object" },
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  };
  if (/^(gpt-5|o\d)/.test(model)) body.reasoning_effort = "low";
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${store.apiKey.trim()}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) await throwApiError(res, model);
  const text = (await res.json()).choices?.[0]?.message?.content || "";
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("문제를 제대로 받지 못했어요. 다시 해 주세요.");
  }
}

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
  if (!res.ok) await throwApiError(res, model);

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

// ---------- 매일 학습 기록 (연속 학습일, 경험치, 하루 목표) ----------
const todayXp = () => store.game.days[dayStr()] || 0;

function renderToday() {
  const streak = streakOf(store.game.days);
  $("streakNum").textContent = streak;
  $("streakLabel").textContent = todayXp() > 0 ? "일 연속" : streak ? "일 연속 · 오늘 아직" : "일 연속";
  document.querySelector(".today").classList.toggle("lit", todayXp() > 0);
  fillGoal($("goalText"), $("goalBar"));
  // 최근 7일: 공부한 날은 채운 동그라미, 오늘은 테두리
  const week = $("week");
  week.replaceChildren();
  const today = dayStr();
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    const [y, m, dd] = d.split("-").map(Number);
    const li = document.createElement("li");
    li.className = (store.game.days[d] > 0 ? "on" : "") + (i === 0 ? " now" : "");
    li.innerHTML = `<span>${"일월화수목금토"[new Date(y, m - 1, dd).getDay()]}</span><i></i>`;
    li.title = d;
    week.append(li);
  }
}
function fillGoal(textEl, barEl) {
  const xp = todayXp();
  const goal = store.game.goal;
  textEl.textContent = xp >= goal ? `${xp} XP · 목표 달성` : `${xp} / ${goal} XP`;
  barEl.style.width = `${Math.min(100, (xp / goal) * 100)}%`;
  barEl.classList.toggle("met", xp >= goal);
}

// 경험치를 주고 축하 화면을 띄운다. 축하 화면이 닫히면 끝나는 Promise.
function awardXp(xp, title) {
  const today = dayStr();
  const before = streakOf(store.game.days);
  const goalBefore = todayXp() >= store.game.goal;
  const firstToday = todayXp() === 0;
  store.game.days[today] = todayXp() + xp;
  const streak = streakOf(store.game.days);
  const record = streak > store.game.best;
  store.game.best = Math.max(store.game.best, streak);
  save();

  $("celXp").textContent = `+${xp} XP`;
  $("celTitle").textContent = title;
  $("celStreak").textContent = firstToday
    ? record && streak > 1
      ? `연속 ${streak}일, 최고 기록이에요.`
      : before && streak > before
        ? `연속 ${streak}일째예요. 오늘도 이어졌어요.`
        : `연속 학습 ${streak}일째 시작이에요.`
    : !goalBefore && todayXp() >= store.game.goal
      ? `오늘 목표 달성. 연속 ${streak}일째예요.`
      : `연속 ${streak}일째예요.`;
  fillGoal($("celGoalText"), $("celGoalBar"));
  const dlg = $("celebrateDlg");
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", resolve, { once: true }));
}

// ---------- 홈: 진도 길 ----------
let pathStage = null; // 지금 보고 있는 단계 탭
let openNode = null; // 팝업이 열린 일차

const mistakesOf = (lang) => (store.mistakes[lang] ||= []);

function renderHome() {
  const lang = store.lang;
  document.querySelectorAll(".lang").forEach((b) => b.classList.toggle("on", b.dataset.lang === lang));
  document.querySelectorAll("#courseTabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.course === store.course)));
  renderToday();
  const wrong = mistakesOf(lang).length;
  $("reviewBtn").hidden = !wrong;
  $("reviewBtn").textContent = `틀린 문제 복습 · ${wrong}개`;
  $("stageTabs").hidden = store.course === "basic";
  if (store.course === "basic") {
    renderBasicHome();
    return;
  }
  $("legend").innerHTML = `<span><i class="dot done"></i>수업 정리 완료</span><span><i class="dot quizzed"></i>퀴즈 완료</span><span><i class="dot progress"></i>진행 중</span>`;
  $("lessonBtn").textContent = "대화 수업";
  $("quizBtn").textContent = "5분 퀴즈";
  const next = nextDay(lang);
  const st = stageOf(next);
  $("nextTitle").innerHTML = `오늘은 <span class="hl">${next}일차</span>`;
  $("nextSub").textContent = `${LANG_INFO[lang].name} · ${st.label} · ${st.level}`;

  const available = courses[lang];
  $("langNote").hidden = available;
  $("langNote").textContent = available
    ? ""
    : `${LANG_INFO[lang].name} 단계 파일이 아직 없어요. prompts/${lang}/stage1.txt ~ stage4.txt 를 넣으면 바로 쓸 수 있어요.`;
  $("lessonBtn").disabled = $("quizBtn").disabled = !available;
  $("lessonBtn").onclick = () => openDay(next);
  $("quizBtn").onclick = () => startQuiz(next);

  if (!pathStage) pathStage = st.n;
  const tabs = $("stageTabs");
  tabs.replaceChildren();
  for (const s of STAGES) {
    const t = document.createElement("button");
    t.type = "button";
    t.className = "stage-tab";
    t.dataset.s = s.n;
    t.setAttribute("role", "tab");
    t.setAttribute("aria-selected", String(s.n === pathStage));
    t.textContent = s.label;
    t.addEventListener("click", () => {
      pathStage = s.n;
      openNode = null;
      renderHome();
    });
    tabs.append(t);
  }
  renderPath(next, available);
}

// 일차를 길처럼 지그재그로 놓는다. 누르면 그 자리에서 수업/퀴즈를 고른다.
const SWAY = [0, 44, 72, 44, 0, -44, -72, -44];
function renderPath(next, available) {
  const lang = store.lang;
  const s = STAGES[pathStage - 1];
  const path = $("path");
  path.replaceChildren();
  path.dataset.s = s.n;
  const head = document.createElement("div");
  head.className = "unit";
  const doneCount = Array.from({ length: 30 }, (_, k) => s.from + k).filter((d) => store.sessions[sessionKey(lang, d)]?.summary).length;
  head.innerHTML = `<span class="unit-no">${s.n}</span><div><b>${s.level}</b><span>${s.from}~${s.to}일차 · ${doneCount}/30 완료</span></div>`;
  path.append(head);

  for (let d = s.from; d <= s.to; d++) {
    const row = document.createElement("div");
    row.className = "node-row";
    row.style.setProperty("--x", `${SWAY[(d - s.from) % SWAY.length]}px`);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "node";
    b.textContent = d;
    const key = sessionKey(lang, d);
    const sess = store.sessions[key];
    if (sess?.summary) b.classList.add("done");
    else if (sess?.messages?.length) b.classList.add("progress");
    if (store.quizDone[key]) b.classList.add("quizzed");
    if (d === next) {
      b.classList.add("next");
      if (openNode !== d) row.insertAdjacentHTML("afterbegin", `<span class="next-tag">오늘</span>`);
    }
    b.disabled = !available;
    b.setAttribute("aria-label", `${d}일차`);
    b.addEventListener("click", () => {
      openNode = openNode === d ? null : d;
      renderPath(next, available);
    });
    row.append(b);
    if (openNode === d) row.append(nodePop(d));
    path.append(row);
  }
}
function nodePop(d) {
  const key = sessionKey(store.lang, d);
  const pop = document.createElement("div");
  pop.className = "node-pop";
  const best = store.quizDone[key];
  const sess = store.sessions[key];
  const state = sess?.summary ? "수업 정리 완료" : sess?.messages?.length ? "수업 진행 중" : "아직 안 함";
  pop.innerHTML = `<b>${d}일차</b><span>${state}${best ? ` · 퀴즈 최고 ${best.best}/${best.total}` : ""}</span>`;
  const a = document.createElement("button");
  a.type = "button";
  a.className = "primary";
  a.textContent = sess?.messages?.length ? "수업 이어하기" : "대화 수업";
  a.addEventListener("click", () => openDay(d));
  const q = document.createElement("button");
  q.type = "button";
  q.className = "secondary";
  q.textContent = "5분 퀴즈";
  q.addEventListener("click", () => startQuiz(d));
  const btns = document.createElement("div");
  btns.className = "pop-actions";
  btns.append(a, q);
  pop.append(btns);
  return pop;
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
  current = { ...store.sessions[key], day, key, label: `${day}일차` };
  store.sessions[key] = current;
  showLesson();
  if (current.messages.length === 0) send(kickoffText(day));
}

function showLesson() {
  $("home").hidden = true;
  $("quiz").hidden = true;
  $("lesson").hidden = false;
  $("lessonTitle").textContent = current.label;
  if (current.lessonId) {
    const { lesson, unit } = basicLesson(current.lessonId);
    $("lessonTitle").textContent = lesson.title;
    $("lessonSub").textContent = `말하기 연습 · ${LANG_INFO[store.lang].name} · 유닛 ${unit.id}`;
  } else {
    const st = stageOf(current.day);
    $("lessonSub").textContent = `${LANG_INFO[store.lang].name} · ${st.label} · ${st.level}`;
  }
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
  $("quiz").hidden = true;
  $("home").hidden = false;
  current = null;
  quiz = null;
  quizGen++;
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
    const system = current.lessonId ? basicPrompt(store.lang, current.lessonId) : await systemPrompt(store.lang, current.day);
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
    // 수업을 처음 정리하면 경험치 20. 같은 일차는 한 번만.
    if (wantsSummary && !current.xp) {
      current.xp = true;
      save();
      setTalk(false);
      speak(reply);
      awardXp(current.lessonId ? 10 : 20, `${current.label} 말하기 완료`);
      return;
    }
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
  if (!("speechSynthesis" in window) || (!store.speak && !force) || (!current && !quiz)) return Promise.resolve(false);
  const day = current?.day ?? quiz?.day ?? 1;
  stopSpeaking();
  const gen = ++speakGen;
  const target = LANG_INFO[store.lang].voice;
  const rate = TTS_RATE[stageOf(day).n];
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

// ---------- 5분 퀴즈 ----------
// quiz: { day, key(복습이면 null), items:[{q, day}], i, pick, correct, checked }
let quiz = null;
let quizGen = 0; // 문제를 만드는 중에 닫으면, 늦게 온 문제는 버린다.

function quizPrompt(lang, day) {
  const ja = lang === "ja";
  const reading = ja && stageOf(day).n <= 2;
  return `[지금 할 일: 5분 퀴즈 만들기]
위는 대화 수업 지침이야. 지금은 대화하지 말고, 커리큘럼의 ${day}일차에 적힌 표현과 예문으로 퀴즈 8문제를 만들어. 앞선 일차 표현은 1~2문제만 섞어도 돼. 커리큘럼에 없는 표현은 쓰지 마.
JSON 하나만 출력해. 형식은 {"questions":[...]} 이고, 문제 종류 3가지를 섞어서 choose 3개, listen 2개, order 3개를 만들어.
1. choose: {"type":"choose","prompt":"한국어로 상황이나 뜻을 묻는 질문","choices":["${ja ? "일본어" : "영어"} 문장 4개"],"answer":정답 번호(0부터),"explain":"왜 이게 맞는지 한국어 한 문장"}
2. listen: {"type":"listen","audio":"${ja ? "일본어" : "영어"} 문장 하나","prompt":"방금 들은 말의 뜻은?","choices":["한국어 뜻 4개"],"answer":정답 번호,"explain":"한국어 한 문장"}
3. order: {"type":"order","prompt":"만들 문장의 한국어 뜻","tokens":["정답 문장을 순서대로 자른 조각"],"extra":["헷갈리게 할 조각 2개"],"explain":"한국어 한 문장"${reading ? ',"reading":"정답 문장의 한글 발음"' : ""}}
규칙:
- 오답 보기는 그럴듯하지만 분명히 틀려야 해. 정답이 두 개가 되면 안 돼.
- order 조각은 3~7개. ${ja ? "일본어는 자연스러운 덩어리 단위로 잘라." : "영어는 단어 단위로 잘라."} 문장부호는 조각에 넣지 마.
- explain은 짧고 친구처럼 편한 해요체로.${reading ? "\n- choose 보기의 일본어 뒤에는 반각 괄호로 한글 발음을 붙여. 예: ナイス (나이스). listen의 audio와 order의 tokens, extra에는 붙이지 마." : ""}`;
}

function showQuizView() {
  stopSpeaking();
  $("home").hidden = true;
  $("lesson").hidden = true;
  $("quiz").hidden = false;
  window.scrollTo(0, 0);
}

async function startQuiz(day) {
  if (!store.apiKey.trim()) {
    openSettings("퀴즈를 만들려면 먼저 OpenAI API 키를 넣어 주세요.");
    return;
  }
  const lang = store.lang;
  const key = sessionKey(lang, day);
  const gen = ++quizGen;
  quiz = { day, key, items: [], i: 0, correct: 0 };
  showQuizView();
  setQuizBar(0, 1, "");
  $("quizFeedback").hidden = true;
  $("quizCheck").hidden = true;
  $("quizBody").innerHTML = `<p class="quiz-wait">${day}일차 문제를 만들고 있어요. 10초쯤 걸려요.</p>`;

  let list = store.quizzes[key];
  if (!list) {
    try {
      const raw = await chatJSON(await systemPrompt(lang, day), quizPrompt(lang, day));
      list = cleanQuestions(raw.questions).slice(0, 10);
      if (list.length < 3) throw new Error("문제를 제대로 받지 못했어요. 다시 해 주세요.");
    } catch (e) {
      if (gen !== quizGen) return;
      const offline = e instanceof TypeError || !navigator.onLine;
      $("quizBody").innerHTML = `<p class="quiz-wait error">${escapeHtml(offline ? "인터넷 연결을 확인하세요." : e.message)}</p>`;
      return;
    }
    if (gen !== quizGen) return;
    store.quizzes[key] = list; // 같은 일차를 다시 풀 때는 돈 안 들게 저장해 둔 문제를 쓴다.
    save();
  }
  quiz.items = shuffle(list).map((q) => ({ q, day }));
  renderQuestion();
}

function startReview() {
  const lang = store.lang;
  const picked = [...mistakesOf(lang)].sort((a, b) => b.wrong - a.wrong || a.at - b.at).slice(0, 10);
  if (!picked.length) return;
  quizGen++;
  quiz = { day: picked[0].day || 1, key: null, items: shuffle(picked).map((m) => ({ q: m.q, day: m.day || 1, label: m.label || `${m.day}일차` })), i: 0, correct: 0 };
  showQuizView();
  renderQuestion();
}

function setQuizBar(i, n, label) {
  $("quizBar").style.width = `${(i / n) * 100}%`;
  $("quizCount").textContent = label;
}

function renderQuestion() {
  const { q, day, label } = quiz.items[quiz.i];
  quiz.day = day;
  quiz.pick = q.type === "order" ? [] : null;
  quiz.checked = false;
  setQuizBar(quiz.i, quiz.items.length, `${quiz.i + 1} / ${quiz.items.length}`);
  $("quizFeedback").hidden = true;
  const check = $("quizCheck");
  check.hidden = false;
  check.disabled = true;
  check.textContent = "확인";

  const body = $("quizBody");
  body.replaceChildren();
  const kind = q.kind || { choose: "알맞은 말을 고르세요", listen: "듣고 뜻을 고르세요", order: "조각을 눌러 문장을 만드세요" }[q.type];
  body.insertAdjacentHTML("beforeend", `<p class="q-kind">${kind}${quiz.key ? "" : ` · ${escapeHtml(label)} 복습`}</p><h2 class="q-prompt">${escapeHtml(q.prompt)}</h2>`);

  if (q.type === "listen") {
    const play = document.createElement("button");
    play.type = "button";
    play.className = "play";
    play.textContent = "다시 듣기";
    play.addEventListener("click", () => speak(q.audio, true));
    body.append(play);
    speak(q.audio, true);
  }

  if (q.type === "order") {
    const line = document.createElement("div");
    line.className = "answer-line";
    const bank = document.createElement("div");
    bank.className = "bank";
    const tiles = shuffle([...q.tokens, ...q.extra]);
    const draw = () => {
      line.replaceChildren();
      quiz.pick.forEach((idx, at) => {
        const t = tile(tiles[idx], q.tokenReadings?.[tiles[idx]], () => {
          if (quiz.checked) return;
          quiz.pick.splice(at, 1);
          draw();
        });
        line.append(t);
      });
      bank.replaceChildren();
      tiles.forEach((text, idx) => {
        const used = quiz.pick.includes(idx);
        const t = tile(text, q.tokenReadings?.[text], () => {
          if (quiz.checked || used) return;
          quiz.pick.push(idx);
          draw();
        });
        t.classList.toggle("used", used);
        t.disabled = used || quiz.checked;
        bank.append(t);
      });
      check.disabled = quiz.checked || !quiz.pick.length;
    };
    quiz.tiles = tiles;
    draw();
    body.append(line, bank);
  } else {
    const list = document.createElement("div");
    list.className = "choices";
    q.choices.forEach((c, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "choice";
      b.textContent = c;
      if (q.readings?.[idx]) b.insertAdjacentHTML("beforeend", `<small>${escapeHtml(q.readings[idx])}</small>`);
      b.addEventListener("click", () => {
        if (quiz.checked) return;
        quiz.pick = idx;
        list.querySelectorAll(".choice").forEach((x, j) => x.setAttribute("aria-pressed", String(j === idx)));
        check.disabled = false;
      });
      list.append(b);
    });
    body.append(list);
  }
}
function tile(text, reading, onClick) {
  const t = document.createElement("button");
  t.type = "button";
  t.className = "tile";
  t.textContent = text;
  if (reading) t.insertAdjacentHTML("beforeend", `<small>${escapeHtml(reading)}</small>`);
  t.addEventListener("click", onClick);
  return t;
}

function checkAnswer() {
  const { q, day } = quiz.items[quiz.i];
  const lang = store.lang;
  const pick = q.type === "order" ? quiz.pick.map((i) => quiz.tiles[i]) : quiz.pick;
  const ok = isCorrect(q, pick, lang);
  quiz.checked = true;
  if (ok) quiz.correct++;
  recordMistake(q, day, ok, quiz.items[quiz.i].label);

  const body = $("quizBody");
  body.querySelectorAll(".choice").forEach((b, j) => {
    b.disabled = true;
    if (j === q.answer) b.classList.add("right");
    else if (j === quiz.pick && !ok) b.classList.add("wrong");
  });
  body.querySelectorAll(".tile").forEach((t) => (t.disabled = true));
  body.querySelector(".answer-line")?.classList.add(ok ? "right" : "wrong");

  const target = targetSentence(q, lang);
  const answerText = q.type === "listen" ? `${q.audio} · ${q.choices[q.answer]}` : q.type === "order" ? joinTokens(q.tokens, lang) : q.choices[q.answer];
  const fb = $("quizFeedback");
  fb.className = `feedback ${ok ? "ok" : "bad"}`;
  fb.innerHTML =
    `<b>${ok ? "정답이에요" : "아쉬워요. 정답은"}</b>` +
    (ok ? "" : `<p class="fb-answer">${escapeHtml(answerText)}</p>`) +
    (q.reading ? `<p class="fb-reading">${escapeHtml(q.reading)}</p>` : "") +
    (q.explain ? `<p>${escapeHtml(q.explain)}</p>` : "");
  fb.hidden = false;
  $("quizCheck").disabled = false;
  $("quizCheck").textContent = "계속";
  if (q.type !== "listen") speak(target);
}

// 틀린 문제 모음: 일반 퀴즈에서 틀리면 넣고, 복습에서 맞히면 뺀다.
function recordMistake(q, day, ok, label) {
  const list = mistakesOf(store.lang);
  const k = mistakeKey(q);
  const at = list.findIndex((m) => mistakeKey(m.q) === k);
  if (ok) {
    if (!quiz.key && at >= 0) list.splice(at, 1);
  } else if (at >= 0) {
    list[at].wrong++;
    list[at].at = Date.now();
  } else {
    list.push({ q, day, label, wrong: 1, at: Date.now() });
    if (list.length > 200) list.shift(); // 너무 많이 쌓이면 오래된 것부터 버린다
  }
  save();
}

async function nextQuestion() {
  if (quiz.i + 1 < quiz.items.length) {
    quiz.i++;
    renderQuestion();
    return;
  }
  const total = quiz.items.length;
  const { correct, key } = quiz;
  if (quiz.lessonId) {
    const done = (store.basicDone[store.lang] ||= {});
    done[quiz.lessonId] = { best: Math.max(done[quiz.lessonId]?.best || 0, correct), total };
    save();
  } else if (key) {
    const prev = store.quizDone[key];
    store.quizDone[key] = { best: Math.max(prev?.best || 0, correct), total };
    save();
  }
  setQuizBar(1, 1, "");
  $("quizCheck").hidden = true;
  $("quizFeedback").hidden = true;
  const left = mistakesOf(store.lang).length;
  $("quizBody").innerHTML =
    `<div class="quiz-done"><h2>${correct === total ? "다 맞혔어요" : "다 풀었어요"}</h2><p>${total}문제 중 ${correct}개 맞혔어요.</p>` +
    (key ? "" : `<p class="muted">남은 틀린 문제 ${left}개</p>`) +
    `</div>`;
  await awardXp(quizXp(correct, total), quiz.lessonId ? `${quiz.title} 완료` : key ? `${quiz.day}일차 퀴즈 완료` : "복습 완료");
  showHome();
}

// ---------- 기초 과정 (완전 기초 → 일상회화, 12유닛 60레슨) ----------
// 내용은 courses/{lang}/basic.json. 레슨 문제는 휴대폰에서 바로 만들어서 AI 비용이 들지 않는다.
const courseCache = {};
async function loadCourse(lang) {
  if (!courseCache[lang]) {
    const r = await fetch(`courses/${lang}/basic.json`);
    if (!r.ok) throw new Error("기초 과정 파일을 못 찾았어요.");
    courseCache[lang] = await r.json();
  }
  return courseCache[lang];
}
function basicLesson(id, lang = store.lang) {
  for (const unit of courseCache[lang]?.units || []) {
    const lesson = unit.lessons.find((l) => l.id === id);
    if (lesson) return { lesson, unit };
  }
  return null;
}
const basicDoneOf = (lang) => (store.basicDone[lang] ||= {});
const talkKey = (lang, id) => `${lang}:b:${id}`;

function nextBasic(course, lang) {
  const done = basicDoneOf(lang);
  for (const unit of course.units) for (const lesson of unit.lessons) if (!done[lesson.id]) return { lesson, unit };
  const unit = course.units[course.units.length - 1];
  return { lesson: unit.lessons[unit.lessons.length - 1], unit };
}

async function renderBasicHome() {
  const lang = store.lang;
  $("legend").innerHTML = `<span><i class="dot done"></i>레슨 완료</span><span><i class="dot progress"></i>말하기 연습함</span>`;
  $("lessonBtn").textContent = "레슨 시작";
  $("quizBtn").textContent = "말하기 연습";
  let course;
  try {
    course = await loadCourse(lang);
  } catch (e) {
    $("nextTitle").textContent = "기초 과정";
    $("nextSub").textContent = LANG_INFO[lang].name;
    $("langNote").hidden = false;
    $("langNote").textContent = e instanceof TypeError ? "인터넷 연결을 확인하세요." : e.message;
    $("lessonBtn").disabled = $("quizBtn").disabled = true;
    $("path").replaceChildren();
    return;
  }
  if (store.lang !== lang || store.course !== "basic") return; // 기다리는 사이 다른 걸 골랐으면 그리지 않는다
  $("langNote").hidden = true;
  $("lessonBtn").disabled = $("quizBtn").disabled = false;
  const { lesson, unit } = nextBasic(course, lang);
  $("nextTitle").innerHTML = `<span class="hl">${escapeHtml(lesson.title)}</span>`;
  $("nextSub").textContent = `${LANG_INFO[lang].name} · 유닛 ${unit.id} ${unit.title} · 레슨 ${lesson.id.split("-")[1]} · ${unit.level}`;
  $("lessonBtn").onclick = () => startBasicLesson(lesson.id);
  $("quizBtn").onclick = () => openBasicTalk(lesson.id);
  renderBasicPath(course, lesson.id);
}

function renderBasicPath(course, nextId) {
  const lang = store.lang;
  const done = basicDoneOf(lang);
  const path = $("path");
  path.replaceChildren();
  delete path.dataset.s;
  for (const unit of course.units) {
    const tint = ((unit.id - 1) % 4) + 1;
    const head = document.createElement("div");
    head.className = "unit";
    head.dataset.s = tint;
    const n = unit.lessons.filter((l) => done[l.id]).length;
    head.innerHTML = `<span class="unit-no">${unit.id}</span><div><b>${escapeHtml(unit.title)}</b><span>${unit.level} · ${n}/${unit.lessons.length} 완료</span></div>`;
    path.append(head);
    unit.lessons.forEach((lesson, i) => {
      const row = document.createElement("div");
      row.className = "node-row";
      row.style.setProperty("--x", `${SWAY[(unit.id * 3 + i) % SWAY.length]}px`);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "node";
      b.textContent = i + 1;
      b.setAttribute("aria-label", `유닛 ${unit.id} 레슨 ${i + 1} ${lesson.title}`);
      if (done[lesson.id]) b.classList.add("done");
      else if (store.sessions[talkKey(lang, lesson.id)]?.messages?.length) b.classList.add("progress");
      if (lesson.id === nextId) {
        b.classList.add("next");
        if (openNode !== lesson.id) row.insertAdjacentHTML("afterbegin", `<span class="next-tag">다음</span>`);
      }
      b.addEventListener("click", () => {
        openNode = openNode === lesson.id ? null : lesson.id;
        renderBasicPath(course, nextId);
      });
      row.append(b);
      if (openNode === lesson.id) row.append(basicPop(lesson, unit));
      path.append(row);
    });
  }
}
function basicPop(lesson, unit) {
  const best = basicDoneOf(store.lang)[lesson.id];
  const pop = document.createElement("div");
  pop.className = "node-pop";
  pop.innerHTML = `<b>${escapeHtml(lesson.title)}</b><span>${escapeHtml(lesson.goal || unit.title)}${best ? ` · 최고 ${best.best}/${best.total}` : ""}</span>`;
  const a = document.createElement("button");
  a.type = "button";
  a.className = "primary";
  a.textContent = best ? "다시 하기" : "레슨 시작";
  a.addEventListener("click", () => startBasicLesson(lesson.id));
  const t = document.createElement("button");
  t.type = "button";
  t.className = "secondary";
  t.textContent = "말하기 연습";
  t.addEventListener("click", () => openBasicTalk(lesson.id));
  const btns = document.createElement("div");
  btns.className = "pop-actions";
  btns.append(a, t);
  pop.append(btns);
  return pop;
}

// 레슨 문제 만들기: 단어 6개(뜻 보고 고르기·듣고 뜻 고르기 번갈아) + 문장 4개(순서 맞추기 3, 듣고 뜻 고르기 1)
function buildLessonQuiz(lesson, unit, lang) {
  const ja = lang === "ja";
  const langName = LANG_INFO[lang].name;
  const wordPool = unit.lessons.flatMap((l) => l.words);
  const sentPool = unit.lessons.flatMap((l) => l.sentences);
  const readingOf = {};
  for (const s of sentPool) s.w.forEach((t, i) => s.wr?.[i] && (readingOf[t] = s.wr[i]));
  const pickOthers = (pool, x, n, same) => shuffle(pool.filter((o) => !same(o, x))).slice(0, n);
  const qs = [];
  lesson.words.forEach((w, i) => {
    const opts = shuffle([w, ...pickOthers(wordPool, w, 3, (o, x) => o.t === x.t || o.ko === x.ko)]);
    if (i % 2 === 0) {
      qs.push({ type: "choose", kind: `${langName}로 뭐라고 할까요`, prompt: w.ko, choices: opts.map((o) => o.t), readings: ja ? opts.map((o) => o.r || "") : null, answer: opts.indexOf(w), reading: w.r || "", explain: "" });
    } else {
      qs.push({ type: "listen", prompt: "방금 들은 말의 뜻은?", audio: w.t, choices: opts.map((o) => o.ko), answer: opts.indexOf(w), reading: ja ? `${w.t} · ${w.r}` : w.t, explain: "" });
    }
  });
  shuffle(lesson.sentences).forEach((s, i) => {
    if (i < 3) {
      const extra = [...new Set(shuffle(sentPool.filter((o) => o !== s).flatMap((o) => o.w)).filter((t) => !s.w.includes(t)))].slice(0, 2);
      const tokenReadings = ja ? Object.fromEntries([...s.w.map((t, k) => [t, s.wr?.[k] ?? ""]), ...extra.map((t) => [t, readingOf[t] ?? ""])]) : null;
      qs.push({ type: "order", prompt: s.ko, tokens: s.w, extra, tokenReadings, reading: ja ? s.r || "" : "", explain: "" });
    } else {
      const opts = shuffle([s, ...pickOthers(sentPool, s, 3, (o, x) => o.ko === x.ko)]);
      qs.push({ type: "listen", prompt: "방금 들은 문장의 뜻은?", audio: s.t, choices: opts.map((o) => o.ko), answer: opts.indexOf(s), reading: ja ? `${s.t} · ${s.r}` : s.t, explain: "" });
    }
  });
  return qs;
}

async function startBasicLesson(id) {
  const lang = store.lang;
  await loadCourse(lang);
  const found = basicLesson(id, lang);
  if (!found) return;
  const { lesson, unit } = found;
  quizGen++;
  const label = `레슨 ${id}`;
  quiz = {
    day: 1, key: `b:${id}`, lessonId: id, title: lesson.title, intro: true, i: 0, correct: 0,
    items: buildLessonQuiz(lesson, unit, lang).map((q) => ({ q, day: 1, label })),
  };
  showQuizView();
  // 첫 화면: 오늘 배울 표현. 누르면 들어볼 수 있다.
  setQuizBar(0, 1, "");
  $("quizFeedback").hidden = true;
  const check = $("quizCheck");
  check.hidden = false;
  check.disabled = false;
  check.textContent = "문제 풀기";
  const body = $("quizBody");
  body.replaceChildren();
  body.insertAdjacentHTML(
    "beforeend",
    `<p class="q-kind">유닛 ${unit.id} ${escapeHtml(unit.title)} · 새 표현</p><h2 class="q-prompt">${escapeHtml(lesson.title)}</h2>` +
      (lesson.tip ? `<p class="intro-tip">${escapeHtml(lesson.tip)}</p>` : ""),
  );
  const list = document.createElement("div");
  list.className = "word-list";
  for (const w of lesson.words) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "word";
    b.innerHTML = `<b>${escapeHtml(w.t)}</b>${w.r ? `<small class="w-read">${escapeHtml(w.r)}</small>` : ""}<small>${escapeHtml(w.ko)}</small>`;
    b.addEventListener("click", () => speak(w.t, true));
    list.append(b);
  }
  body.append(list);
}

async function openBasicTalk(id) {
  if (!store.apiKey.trim()) {
    openSettings("말하기 연습을 하려면 먼저 OpenAI API 키를 넣어 주세요.");
    return;
  }
  await loadCourse(store.lang);
  const key = talkKey(store.lang, id);
  if (!store.sessions[key]) store.sessions[key] = { messages: [], summary: null };
  current = { ...store.sessions[key], key, lessonId: id, label: `레슨 ${id}` };
  delete current.day;
  store.sessions[key] = current;
  showLesson();
  if (current.messages.length === 0) send("시작");
}

function basicPrompt(lang, id) {
  const { lesson, unit } = basicLesson(id, lang);
  const ja = lang === "ja";
  const name = LANG_INFO[lang].name;
  const line = (x) => `- ${x.t}${x.r ? ` (${x.r})` : ""} = ${x.ko}`;
  const earlier = [];
  for (const u of courseCache[lang].units) {
    for (const l of u.lessons) {
      if (l.id === id) break;
      earlier.push(...l.words.map((w) => w.t));
    }
    if (u === unit) break;
  }
  return `너는 ${name}를 완전히 처음 배우는 한국인 성인의 회화 코치야. 지금은 기초 과정 유닛 ${unit.id} "${unit.title}"(${unit.level})의 레슨 ${lesson.id} "${lesson.title}" 말하기 연습이야.
이 레슨 목표: ${lesson.goal || lesson.title}

[오늘 표현]
${lesson.words.map(line).join("\n")}

[오늘 문장]
${lesson.sentences.map(line).join("\n")}

[앞에서 배운 말 (이것과 오늘 표현만 써)]
${earlier.slice(-60).join(", ") || "없음"}

[진행 순서]
1. 내가 "시작"이라고 하면 오늘 무엇을 연습하는지 한 문장으로 말하고 바로 첫 번째 표현으로 들어가.
2. 오늘 표현 6개를 하나씩: 한국어로 상황이나 뜻을 주고 내가 ${name}로 말해 보게 해.
3. 오늘 문장 4개로 짧은 역할극을 해. 네가 상대 역할을 맡고, 내가 대답할 차례를 줘.
4. 끝나면 잘한 점 하나와 다음에 더 연습할 표현 하나를 짧게 말해 줘. 그리고 "정리해줘"를 누르면 오늘 내용을 정리해 준다고 알려줘.

[규칙]
- 설명과 진행은 한국어로, 친한 친구 같은 편한 해요체로. ${name}는 내가 배울 말과 역할극 대사에만 써.
- 이 앱은 네 답을 소리 내 읽어줘. 한 번에 3~4문장으로 짧게. 표, 번호 목록, 별표, 이모지, 화살표 같은 기호는 쓰지 마.
- 매번 마지막 문장은 내가 지금 무엇을 말하면 되는지 알려주는 한 문장이어야 해.
- 내 말은 음성 인식으로 들어와. 철자, 띄어쓰기, 문장부호는 지적하지 말고 뜻이 통하면 맞은 걸로 쳐.
- 틀리면 지적하지 말고 "이렇게 말하면 돼요"라고 맞는 문장을 알려준 뒤 한 번만 따라 말하게 해.
- 내가 한국어로 말하면 그걸 쉬운 ${name}로 바꿔 알려주고 따라 말하게 해.
- 내가 "힌트", "모르겠어", "패스"라고 하면 정답을 알려주고 넘어가. "다시"라고 하면 방금 문장을 한 번 더 말해 줘.
- 문법 용어는 쓰지 마. 완전 초보라는 걸 잊지 마.${ja ? "\n- 일본어를 쓸 때는 항상 바로 뒤 반각 괄호 안에 한글 발음을 붙여. 예: ありがとう (아리가토-)" : ""}
- 내가 "정리해줘"라고 하면 오늘 배운 표현, 내가 틀렸거나 어려워한 표현, 다음에 할 연습을 짧게 정리해 줘.`;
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
$("reviewBtn").addEventListener("click", startReview);
document.querySelectorAll("#courseTabs button").forEach((b) =>
  b.addEventListener("click", () => {
    store.course = b.dataset.course;
    openNode = null;
    save();
    renderHome();
  }),
);
$("quizCheck").addEventListener("click", () => {
  if (!quiz) return;
  if (quiz.intro) {
    quiz.intro = false;
    renderQuestion();
  } else if (quiz.checked) nextQuestion();
  else checkAnswer();
});
$("quizClose").addEventListener("click", () => {
  // 한 문제라도 풀었고 아직 안 끝났을 때만 물어본다.
  const midway = quiz && !$("quizCheck").hidden && (quiz.i > 0 || quiz.checked);
  if (midway && !confirm("퀴즈를 그만둘까요? 지금까지 푼 건 경험치를 받지 못해요.")) return;
  showHome();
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
  $("speakToggle").setAttribute("aria-label", store.speak ? "읽어주기 켜짐" : "읽어주기 꺼짐");
  $("speakToggle").setAttribute("aria-pressed", String(store.speak));
}
$("restartBtn").addEventListener("click", () => {
  if (!current || busy) return;
  if (!confirm(`${current.label} 대화를 지우고 처음부터 다시 할까요? (정리 내용도 지워져요)`)) return;
  const { day, lessonId, key } = current;
  delete store.sessions[key];
  save();
  if (lessonId) openBasicTalk(lessonId);
  else openDay(day);
});
$("summaryView").addEventListener("click", () => {
  $("summaryTitle").textContent = `${current.label} 정리`;
  $("summaryBody").innerHTML = formatText(current.summary || "");
  $("summaryDlg").showModal();
});
function openSettings(notice) {
  const f = $("settingsForm");
  f.elements.apiKey.value = store.apiKey;
  f.elements.model.value = store.model;
  f.elements.goal.value = String(store.game.goal);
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
  store.game.goal = Number(f.elements.goal.value) || 30;
  store.profiles[store.lang] = { job: f.elements.job.value, reason: f.elements.reason.value, situation: f.elements.situation.value };
  for (const sel of $("voicePickers").querySelectorAll("select")) store.voices[sel.dataset.lang] = sel.value;
  save();
  if (!$("home").hidden) renderHome();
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
