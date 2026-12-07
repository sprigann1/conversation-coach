// 매일 학습 장치(연속 학습일·경험치)와 퀴즈 채점. 화면과 저장소에 손대지 않는 순수 함수만 둔다.

// 휴대폰 시간 기준 날짜 "YYYY-MM-DD"
export function dayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(s, n) {
  const [y, m, d] = s.split("-").map(Number);
  return dayStr(new Date(y, m - 1, d + n));
}

// 연속 학습일: 오늘(아직 안 했으면 어제)부터 거꾸로, 경험치를 얻은 날이 끊김 없이 이어진 수.
export function streakOf(days, today = dayStr()) {
  let d = days[today] > 0 ? today : addDays(today, -1);
  let n = 0;
  while (days[d] > 0) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

// 퀴즈 경험치: 맞힌 문제당 2, 끝까지 풀면 5, 다 맞히면 5 더.
export function quizXp(correct, total) {
  if (!total) return 0;
  return correct * 2 + 5 + (correct === total ? 5 : 0);
}

export function shuffle(a) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

// 순서 맞추기 채점: 띄어쓰기·문장부호·대소문자는 보지 않는다.
export const normalize = (s) => s.toLowerCase().replace(/[\s.,!?'"’。、！？「」…・~-]/g, "");

const str = (v) => typeof v === "string" && v.trim() !== "";

// AI가 만든 문제 중 형식이 맞는 것만 남긴다. 보기 순서는 다시 섞는다(정답이 늘 첫 번째에 오지 않게).
export function cleanQuestions(raw) {
  const out = [];
  for (const q of Array.isArray(raw) ? raw : []) {
    if (!q || !str(q.prompt)) continue;
    const explain = str(q.explain) ? q.explain.trim() : "";
    if (q.type === "choose" || q.type === "listen") {
      const choices = Array.isArray(q.choices) ? q.choices.filter(str).map((c) => c.trim()) : [];
      if (choices.length < 2 || choices.length !== q.choices.length) continue;
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= choices.length) continue;
      if (new Set(choices).size !== choices.length) continue;
      if (q.type === "listen" && !str(q.audio)) continue;
      const right = choices[q.answer];
      const mixed = shuffle(choices);
      out.push({ type: q.type, prompt: q.prompt.trim(), audio: q.audio?.trim(), choices: mixed, answer: mixed.indexOf(right), explain });
    } else if (q.type === "order") {
      const tokens = Array.isArray(q.tokens) ? q.tokens.filter(str).map((t) => t.trim()) : [];
      if (tokens.length < 2 || tokens.length > 10) continue;
      const extra = (Array.isArray(q.extra) ? q.extra.filter(str).map((t) => t.trim()) : []).filter((t) => !tokens.includes(t)).slice(0, 3);
      out.push({ type: "order", prompt: q.prompt.trim(), tokens, extra, reading: str(q.reading) ? q.reading.trim() : "", explain });
    }
  }
  return out;
}

// 순서 맞추기 정답 문장. 영어는 띄어 쓰고, 일본어는 붙여 쓴다.
export const joinTokens = (tokens, lang) => tokens.join(lang === "ja" ? "" : " ");

// 이 문제의 정답을 배우는 언어로 말한 문장(소리 내 읽어줄 것)
export function targetSentence(q, lang) {
  if (q.type === "listen") return q.audio;
  if (q.type === "choose") return q.choices[q.answer];
  return joinTokens(q.tokens, lang);
}

export function isCorrect(q, pick, lang) {
  if (q.type === "order") return normalize(joinTokens(pick, lang)) === normalize(joinTokens(q.tokens, lang));
  return pick === q.answer;
}

// 틀린 문제 모음에서 같은 문제를 알아보는 열쇠
export const mistakeKey = (q) => `${q.type}|${q.prompt}|${q.audio || ""}|${q.type === "order" ? q.tokens.join(" ") : q.choices.join("|")}`;
