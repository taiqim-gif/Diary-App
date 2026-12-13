// ② 振り返りタブ(週1回)
// app.js の関数(loadSettings, githubGetFile, githubPutFile, loadDiary, parseDayBlocks など)を使う
const REVIEW_DRAFT_PREFIX = "sdlReviewDraft-"; // 書きかけ(週ごと・この端末だけ)
const REVIEW_FOLDER = "analysis/review"; // 振り返りの保存先
const FEEDBACK_FOLDER = "feedback"; // Claudeのチェックの置き場

let reviewWeek = null; // { key: "2026-W48", start, end }
let reviewDays = []; // その週の日記(1日1件)
let reviewDiaryText = ""; // 日記.md の全文(答え合わせの点を探す)
let reviewWordScope = "week"; // 頻出言葉の範囲 "week" / "all"
let reviewExistingSha = null; // その週の振り返りが保存済みなら、その版

// ---------- 週の計算 ----------

function dayAdd(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

// ISO週番号(月曜はじまり。年の最初の木曜を含む週が第1週)
function isoWeekKey(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${pad2(w)}`;
}

// その日が入る週の最後の日(= 設定の「振り返る曜日」。app.js の weekEndDow)
function weekEndOf(d) {
  return dayAdd(d, (weekEndDow() - d.getDay() + 7) % 7);
}

// 週の名前(ファイル名)は今までどおり「2026-W48」。振り返る日が入るISO週の番号を使う
function weekKeyOf(d) {
  return isoWeekKey(weekEndOf(d));
}

// offset: 0=今週、-1=先週
function weekInfo(offset) {
  const end = dayAdd(weekEndOf(new Date()), offset * 7);
  const start = dayAdd(end, -6);
  return { offset, key: isoWeekKey(end), start, end };
}

function md(dateStr) {
  // "2026-11-24" → "11/24(火)"
  const [y, m, d] = dateStr.split("-").map(Number);
  const w = "日月火水木金土"[new Date(y, m - 1, d).getDay()];
  return `${m}/${d}(${w})`;
}

// ---------- 日記から読み取る ----------

function dayInfo(block) {
  const text = block.lines.join("\n");
  const pick = (re) => {
    const x = text.match(re);
    return x ? x[1].trim() : "";
  };
  // 新しい形(## 21:30 タイトル)の見出し
  const titles = block.lines.filter((l) => /^## \d{1,2}:\d{2} /.test(l)).map((l) => l.slice(3));
  // 古い形は、自由記述の最初の1行を代わりに使う
  const free = pick(/^- \(\d{1,2}:\d{2}\)(?: \[タグ:[^\]]*\])? (.+)$/m);
  // 1日に何件も書いたときは、最後(一番新しい)の記録を使う
  const last = (re) => {
    const all = [...text.matchAll(re)];
    return all.length ? all[all.length - 1][1].trim() : "";
  };
  return {
    date: block.date,
    text,
    titles,
    free,
    cond: pick(/体調:\s*([^\s　]+)/),
    sleep: pick(/睡眠(?:時間)?:\s*([\d.]+)/),
    weather: pick(/^- 天気:\s*([^\s(（]+)/m),
    // 月齢は行の頭(昔の形)でも、天気の行の後ろ(新しい形)でも読む
    moon: pick(/月齢:\s*([\d.]+ [^(（\s]+)/),
    trials: [...text.matchAll(/^- \*\*試すこと:\*\*\s*(.+)$/gm)].map((x) => x[1].trim()),
    act: last(/行動:\s*(動けた|動けなかった)/g), // 日記の「今日は動けた？」
    // 前の日の試すこと。5段階は 4・5 →できた、1・2 →できなかった、3 →数えない
    trialResult: doneWord(last(/^- \*\*試すことの結果:\*\*\s*(できた|できなかった|[1-5])/gm)),
    weekTrialResult: doneWord(last(/^- \*\*今週試すことの結果:\*\*\s*(できた|できなかった|[1-5])/gm)),
    // 最高気温は「最高0℃」(昔の形)か「0℃/-4℃」の前の数字(新しい形)
    maxTemp: pick(/^- 天気:.*?最高(-?[\d.]+)℃/m) || pick(/^- 天気:[^\n]*?(-?[\d.]+)℃\//m),
  };
}

function daysInRange(content, start, end) {
  const from = dateKey(start);
  const to = dateKey(end);
  return parseDayBlocks(content)
    .blocks.filter((b) => b.date >= from && b.date <= to)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map(dayInfo);
}

function daySummary(d) {
  const parts = [];
  if (d.cond) parts.push(d.cond);
  if (d.sleep) parts.push(`睡眠${d.sleep}h`);
  if (d.weather) parts.push(d.weather);
  if (d.moon) parts.push(`月齢${d.moon}`);
  return parts.join("・");
}

// ---------- 頻出言葉 ----------

// 漢字・カタカナ・英字のまとまりを言葉として数える(ひらがなだけの言葉は数えない)
const STOP_WORDS = new Set([
  "今日", "明日", "昨日", "自分", "時間", "日記", "自己分析", "体調", "睡眠", "睡眠時間",
  "自由記述", "タグ", "天気", "月齢", "試", "基本", "振", "返", "質問", "感", "思",
  "良", "普通", "不調", "絶好調", "最高", "最低", "降水", "満月", "新月",
]);

// 36問の質問文(昔の日記では「- 質問文」の形で残っているので、数えない)
const QUESTION_TEXTS = new Set(typeof QUESTIONS !== "undefined" ? QUESTIONS.map((q) => q.text) : []);

// 1日分の日記から、言葉の集まり(同じ言葉は1つ)を取り出す
function dayWordSet(t) {
  // 書いた中身だけを数える(項目名・質問文・天気などの記録は除く)
  const body = t
      .split("\n")
      .filter((l) => !/^\s*(# |---|タグ:|date:|links:|tags:|condition:|sleep:|- 天気:|- 月齢:|- 体調:|- 睡眠:|- 行動:|体調:)/.test(l))
      .filter((l) => !l.includes("**Q:**") && !l.includes("**試すこと:**") && !l.includes("試すことの結果:**"))
      .filter((l) => !QUESTION_TEXTS.has(l.replace(/^\s*-\s*/, "").replace(/\s*\(\d{1,2}:\d{2}\)\s*$/, "").trim()))
      .map((l) => {
        if (!l.startsWith("## ")) return l;
        const m = l.match(/^## \d{1,2}:\d{2} (.*)$/); // 新しい形の見出しは、タイトルだけ使う
        return m ? m[1] : "";
      })
      .map((l) => l.replace(/\[タグ:[^\]]*\]/g, "").replace(/\{#[^}]*\}/g, ""))
      .join("\n");
  // 同じ日に何度出ても1つ(何日に出たかを数えるため)
  return new Set(
    (body.match(/[一-龠々〆ヵヶ]{2,}|[ァ-ヴー]{2,}|[A-Za-z]{3,}/g) || []).filter((w) => !STOP_WORDS.has(w) && !/^ー+$/.test(w))
  );
}

// 言葉ごとに、出た日数を数える { 言葉: 日数 }
function wordDayCounts(texts) {
  const counts = {};
  texts.forEach((t) => dayWordSet(t).forEach((w) => (counts[w] = (counts[w] || 0) + 1)));
  return counts;
}

function countWords(texts) {
  return Object.entries(wordDayCounts(texts))
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 20);
}

// 「この週」の頻出言葉: この週に1日でも出た言葉を、全期間で出た日数が多い順に(口ぐせ)
// 全期間で1日しか出ていない言葉は出さない。戻り値 [[言葉, この週の日数, 全期間の日数], ...]
function weekHabitWords() {
  const week = wordDayCounts(reviewDays.map((d) => d.text));
  const all = wordDayCounts(parseDayBlocks(reviewDiaryText || "").blocks.map((b) => b.lines.join("\n")));
  return Object.keys(week)
    .map((w) => [w, week[w], all[w] || week[w]])
    .filter(([, , a]) => a >= 2)
    .sort((a, b) => b[2] - a[2] || b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 20);
}

// 答え合わせとつなぐ: 試すことの点が高い日(4〜5)だけ・低い日(1〜2)だけに出た言葉
// 同じ日に高い点と低い点の両方があるときは、どちらにも入れない
function scoreSplitWords() {
  const high = [];
  const low = [];
  reviewDays.forEach((d) => {
    const words = d.trials.map((t) => doneWord((trialScoreIn(reviewDiaryText, d.date, t) || {}).score || ""));
    const hasHigh = words.includes("できた");
    const hasLow = words.includes("できなかった");
    if (hasHigh && !hasLow) high.push(d.text);
    if (hasLow && !hasHigh) low.push(d.text);
  });
  const h = wordDayCounts(high);
  const l = wordDayCounts(low);
  const only = (a, b) =>
    Object.entries(a)
      .filter(([w]) => !b[w])
      .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
      .slice(0, 12);
  return { highDays: high.length, lowDays: low.length, high: only(h, l), low: only(l, h) };
}

// ---------- 書きかけ(この端末だけ) ----------

const REVIEW_FIELDS = ["rvEvent", "rvA", "rvB", "rvC", "rvD", "rvDiff", "rvRules", "rvNextTrial"];

function reviewDraftKey() {
  return REVIEW_DRAFT_PREFIX + reviewWeek.key;
}

function saveReviewDraft() {
  if (!reviewWeek) return;
  const d = {};
  REVIEW_FIELDS.forEach((id) => (d[id] = document.getElementById(id).value));
  lsSet(reviewDraftKey(), JSON.stringify(d));
}

function loadReviewDraft() {
  let d = null;
  try {
    d = JSON.parse(lsGet(reviewDraftKey()) || "null");
  } catch (e) {
    d = null;
  }
  REVIEW_FIELDS.forEach((id) => (document.getElementById(id).value = (d && d[id]) || ""));
  return (d && d.trials) || {};
}

// ---------- 画面を作る ----------

async function openReviewTab(offset) {
  if (offset === undefined) {
    // 週の最初の2日は先週、それ以外は今週を出す(週の終わりにふり返る前提)
    const startDow = (weekEndDow() + 1) % 7;
    const dow = new Date().getDay();
    offset = reviewWeek ? reviewWeek.offset : dow === startDow || dow === (startDow + 1) % 7 ? -1 : 0;
  }
  reviewWeek = weekInfo(offset);
  document.getElementById("rvWeekLabel").textContent =
    `${md(dateKey(reviewWeek.start))}〜${md(dateKey(reviewWeek.end))}`; // 1行に収める(週番号は出さない)
  document.getElementById("rvPrevWeekBtn").classList.toggle("on", offset === -1);
  document.getElementById("rvThisWeekBtn").classList.toggle("on", offset === 0);
  document.getElementById("rvStatus").textContent = "";
  if (typeof renderAnalysisBoxes === "function") renderAnalysisBoxes(); // 週の[確認した ✓]をこの週に合わせる
  document.getElementById("rvNextWeekLabel").textContent =
    `${md(dateKey(dayAdd(reviewWeek.start, 7)))}〜${md(dateKey(dayAdd(reviewWeek.start, 13)))}`;

  loadReviewDraft();
  const daysEl = document.getElementById("rvDays");

  if (!hasSettings(loadSettings())) {
    daysEl.textContent = "先に設定(「私の日記」を長押し)を入力してください";
    return;
  }
  daysEl.textContent = "読み込み中...";
  try {
    const content = await loadDiary(true);
    reviewDiaryText = content;
    reviewDays = daysInRange(content, reviewWeek.start, reviewWeek.end);
    renderReviewDays();
    renderWords();
    renderTrials();
    renderDiffWords();
    redrawPast("pastReview"); // 週を変えたら「これまで」も出し直す
    checkSavedReview();
    loadFeedbackList();
  } catch (e) {
    daysEl.textContent = "エラー: " + e.message;
  }
}

// 1. その週の日記(出来事を1つ選ぶ)
function renderReviewDays() {
  const el = document.getElementById("rvDays");
  el.innerHTML = "";
  if (!reviewDays.length) {
    el.textContent = "この週の日記はありません";
    return;
  }
  reviewDays.forEach((d) => {
    const row = document.createElement("div");
    row.className = "rv-day";
    const items = d.titles.length ? d.titles : [d.free || "(見出しなし)"];
    row.innerHTML =
      `<div class="rv-day-head"><strong>${escapeHtml(md(d.date))}</strong>` +
      `<button class="small-btn rv-read">読む</button>` +
      `<span class="snippet">${escapeHtml(daySummary(d))}</span></div>`;
    items.forEach((t) => {
      const b = document.createElement("button");
      b.className = "rv-pick";
      b.textContent = t;
      b.dataset.pick = `${md(d.date)} ${t}`; // 選んだ出来事の欄に入る文字
      b.addEventListener("click", () => {
        document.getElementById("rvEvent").value = b.dataset.pick;
        saveReviewDraft();
        markPicked();
      });
      row.appendChild(b);
    });
    row.querySelector(".rv-read").addEventListener("click", () => {
      openViewModalShell();
      showEntry(d.date);
    });
    el.appendChild(row);
  });
  markPicked();
}

// 深める: 選んだ出来事の欄と同じ文字のボタンに色を付ける
function markPicked() {
  const v = document.getElementById("rvEvent").value.trim();
  document.querySelectorAll("#rvDays .rv-pick").forEach((b) => b.classList.toggle("on", b.dataset.pick === v));
}

// 5段階の数字を「できた/できなかった」に読みかえる(前の形はそのまま)
function doneWord(v) {
  if (v === "4" || v === "5") return "できた";
  if (v === "1" || v === "2") return "できなかった";
  if (v === "3") return "";
  return v;
}

// 4. 頻出言葉
function renderWords() {
  const el = document.getElementById("rvWords");
  document.getElementById("rvWordWeekBtn").classList.toggle("on", reviewWordScope === "week");
  document.getElementById("rvWordAllBtn").classList.toggle("on", reviewWordScope === "all");
  // この週: 今週出た言葉を、全期間の日数順に。全期間: 2日以上出た言葉
  const words =
    reviewWordScope === "week"
      ? weekHabitWords().map(([w, n, a]) => [w, `${w} 今週${n}日・全部${a}日`])
      : countWords(parseDayBlocks((viewCache && viewCache.content) || "").blocks.map((b) => b.lines.join("\n")))
          .map(([w, n]) => [w, `${w} ${n}日`]);
  el.innerHTML = "";
  if (!words.length) {
    el.innerHTML = reviewWordScope === "week"
      ? "<span class='snippet'>この週の言葉で、ほかの日にも出てくるものはまだありません</span>"
      : "<span class='snippet'>2日以上に出てくる言葉はまだありません</span>";
    return;
  }
  words.forEach(([w, label]) => {
    const b = document.createElement("button");
    b.className = "tag-pill";
    b.textContent = label;
    b.addEventListener("click", () => {
      const area = document.getElementById("rvRules");
      area.value = (area.value ? area.value.replace(/\n*$/, "\n") : "") + `・${w}: `;
      area.focus();
      saveReviewDraft();
    });
    el.appendChild(b);
  });
}

// 答え合わせの「気づいた違い」の上: 点が高い日だけ・低い日だけの言葉(押すと気づいた違いに入る)
function renderDiffWords() {
  const el = document.getElementById("rvDiffWords");
  el.innerHTML = "";
  const s = scoreSplitWords();
  if (!s.highDays && !s.lowDays) {
    el.innerHTML = "<span class='snippet'>点を付けた日がまだありません</span>";
    return;
  }
  const row = (title, days, list, kind) => {
    const box = document.createElement("div");
    box.className = "rv-diff-row";
    box.innerHTML = `<div class="snippet">${title}(${days}日)</div>`;
    const wrap = document.createElement("div");
    wrap.className = "word-list";
    if (!days) wrap.innerHTML = "<span class='snippet'>この週にはありません</span>";
    else if (!list.length) wrap.innerHTML = "<span class='snippet'>その日だけの言葉はありません</span>";
    list.forEach(([w]) => {
      const b = document.createElement("button");
      b.className = "tag-pill " + kind;
      b.textContent = w;
      b.addEventListener("click", () => {
        const area = document.getElementById("rvDiff");
        const head = kind === "rv-hi" ? "高い日" : "低い日";
        area.value = (area.value ? area.value.replace(/\n*$/, "\n") : "") + `・${head}に「${w}」: `;
        area.focus();
        saveReviewDraft();
      });
      wrap.appendChild(b);
    });
    box.appendChild(wrap);
    el.appendChild(box);
  };
  row("点が高い日(4〜5)だけの言葉", s.highDays, s.high, "rv-hi");
  row("点が低い日(1〜2)だけの言葉", s.lowDays, s.low, "rv-lo");
}

// 5. 試すことの答え合わせ(日記で付けた5段階の点を並べて見るだけ。ここでは書かない)
// 出すのはこの週の分だけ。前の週より古い分は、下の「これまで」(参照用)で見る

// 画面と保存で使う、答え合わせの一覧(この週だけ)
function trialList() {
  const all = [];
  reviewDays.forEach((d) => d.trials.forEach((t) => all.push({ date: d.date, text: t, when: "今週" })));
  return all.map((t) => ({ ...t, res: trialScoreIn(reviewDiaryText, t.date, t.text) }));
}

// 振り返りの答え合わせの下: この週より前の試すこと(app.js mountPast)
mountPast("pastReview", async (months) => {
  if (!reviewWeek || !reviewDiaryText) return [];
  const to = dateKey(dayAdd(reviewWeek.start, -1));
  return pastTrialList(reviewDiaryText, monthsBefore(to, months), to).map(pastTrialRow);
});

function trialResultText(res) {
  if (!res || (!res.score && !res.note)) return "まだ付けていません";
  return [res.score, res.note].filter(Boolean).join(" ");
}

function renderTrials() {
  const el = document.getElementById("rvTrials");
  el.innerHTML = "";
  const all = trialList();
  if (!all.length) {
    el.innerHTML = "<span class='snippet'>この週に「試すこと」はありません</span>";
    return;
  }
  all.forEach((t) => {
    const box = document.createElement("div");
    box.className = "rv-trial";
    const done = t.res && (t.res.score || t.res.note);
    const score = t.res && t.res.score
      ? `<span class="rv-score">${escapeHtml(t.res.score)}</span>`
      : "";
    const note = done
      ? escapeHtml(t.res.note || "")
      : "<span class='snippet'>まだ付けていません(日記の答え合わせで付けます)</span>";
    // その日の睡眠・体調・天気(点が高い日と低い日を見比べるため)
    const day = reviewDays.find((d) => d.date === t.date);
    const cond = day && daySummary(day);
    box.innerHTML =
      `<div><span class="cat-label">${escapeHtml(md(t.date))}</span> ${escapeHtml(t.text)}` +
      (cond ? `<span class="rv-cond">${escapeHtml(cond)}</span>` : "") + `</div>` +
      `<div class="rv-trial-res">→ ${score} ${note}</div>`;
    el.appendChild(box);
  });
}

// ---------- 保存 ----------

function reviewPath() {
  return `${REVIEW_FOLDER}/${reviewWeek.key}.md`;
}

async function checkSavedReview() {
  const s = loadSettings();
  const info = document.getElementById("rvSavedInfo");
  info.textContent = "";
  reviewExistingSha = null;
  document.getElementById("rvSaveBtn").textContent = "振り返りを保存";
  try {
    const { content, sha } = await githubGetFile(s, reviewPath());
    if (content !== null) {
      reviewExistingSha = sha;
      info.textContent = "この週の振り返りは保存済みです(保存し直すと上書きします)";
      document.getElementById("rvSaveBtn").textContent = "振り返りを上書き保存";
      const btn = document.getElementById("rvSavedReadBtn");
      btn.style.display = "inline-block";
      // 書きかけがなく、欄が全部空なら、保存した中身を欄に戻す(そのまま直して上書き保存できる)
      const empty = REVIEW_FIELDS.every((id) => !document.getElementById(id).value.trim());
      if (empty && !lsGet(reviewDraftKey())) fillReviewFields(content);
      btn.onclick = () => {
        if (!confirm("書きかけを消して、保存した中身に戻しますか？")) return;
        lsRemove(reviewDraftKey());
        fillReviewFields(content);
      };
    } else {
      document.getElementById("rvSavedReadBtn").style.display = "none";
    }
  } catch (e) {
    /* 読めなくても保存はできる */
  }
}

// 保存した振り返り(buildReviewMarkdown の形)を、欄ごとの文字に戻す
function parseSavedReview(content) {
  const sec = {}; // 見出しの番号 → その下の行
  let cur = null;
  content.split("\n").forEach((l) => {
    const m = l.match(/^## (\d)\. /);
    if (m) cur = sec[m[1]] = [];
    else if (cur) cur.push(l);
  });
  const none = (t) => (t.trim() === "(なし)" ? "" : t.trim());
  // 「- 見出し: 中身」と、その続きの行(先頭が空白2つ)
  const item = (lines, label) => {
    const i = (lines || []).findIndex((l) => l.startsWith(`- ${label}:`));
    if (i < 0) return "";
    const out = [lines[i].slice(label.length + 3).trim()];
    for (let j = i + 1; j < lines.length && /^  /.test(lines[j]); j++) out.push(lines[j].slice(2));
    return none(out.join("\n"));
  };
  const plain = (lines) => none((lines || []).join("\n"));
  return {
    rvEvent: plain(sec["1"]),
    rvA: item(sec["2"], "具体的な経験・出来事"),
    rvB: item(sec["2"], "そこから抽出した本質・法則"),
    rvC: item(sec["2"], "他の分野への応用"),
    rvD: item(sec["2"], "自分への教訓・躾け"),
    rvDiff: item(sec["3"], "気づいた違い"),
    rvRules: item(sec["4"], "自分ルールの候補"),
    rvNextTrial: plain(sec["6"]),
  };
}

function fillReviewFields(content) {
  const v = parseSavedReview(content);
  REVIEW_FIELDS.forEach((id) => (document.getElementById(id).value = v[id] || ""));
  markPicked();
  document.getElementById("rvStatus").textContent = "保存した中身を出しました(直したら[上書き保存])";
}

function buildReviewMarkdown() {
  const v = (id) => document.getElementById(id).value.trim();
  const line = (label, text) => `- ${label}: ${text ? text.replace(/\n/g, "\n  ") : "(なし)"}`;
  const words = weekHabitWords()
    .map(([w, n, a]) => `${w}(今週${n}日・全部${a}日)`)
    .join("、");
  const trials = trialList().map((t) => `- ${md(t.date)} ${t.text} → 結果: ${trialResultText(t.res)}`);
  const now = new Date();
  return [
    `# ${reviewWeek.key} の振り返り`,
    "",
    `期間: ${dateKey(reviewWeek.start)} 〜 ${dateKey(reviewWeek.end)}　書いた日時: ${dateKey(now)} ${timeStr()}`,
    `日記: ${reviewDays.length}日分(${reviewDays.map((d) => md(d.date)).join("、") || "なし"})`,
    "",
    "## 1. 選んだ出来事",
    v("rvEvent") || "(なし)",
    "",
    "## 2. 具体→本質→応用→教訓",
    line("具体的な経験・出来事", v("rvA")),
    line("そこから抽出した本質・法則", v("rvB")),
    line("他の分野への応用", v("rvC")),
    line("自分への教訓・躾け", v("rvD")),
    "",
    "## 3. 点が高い日と低い日の違い",
    line("気づいた違い", v("rvDiff")),
    "",
    "## 4. 頻出言葉と自分ルールの候補",
    `- 今週の頻出言葉: ${words || "(なし)"}`,
    "- 自分ルールの候補:",
    ...(v("rvRules") ? v("rvRules").split("\n").map((l) => "  " + l) : ["  (なし)"]),
    "",
    "## 5. 試すことの結果",
    ...(trials.length ? trials : ["(なし)"]),
    "",
    // 日記タブはこの見出しを探して「今週試すこと」を出す(見出しの文字は変えない)
    "## 6. 次の週で試すこと",
    ...(v("rvNextTrial") ? v("rvNextTrial").split("\n").map((l) => l.trim()).filter(Boolean) : ["(なし)"]), // 1行に1つ
    "",
  ].join("\n");
}

async function saveReview() {
  const s = loadSettings();
  const status = document.getElementById("rvStatus");
  if (!hasSettings(s)) {
    status.textContent = "先に設定(「私の日記」を長押し)を入力してください";
    return;
  }
  const filled = REVIEW_FIELDS.some((id) => document.getElementById(id).value.trim());
  if (!filled) {
    status.textContent = "入力がありません";
    return;
  }
  // 次の週で試すことは2つまで(多いと一点集中できない)
  const nextTrials = document.getElementById("rvNextTrial").value.split("\n").filter((l) => l.trim());
  if (nextTrials.length > TRIAL_LIMIT) {
    status.textContent = `次の週で試すことは${TRIAL_LIMIT}つまでです。どれかを消してから保存してください`;
    document.getElementById("rvNextTrial").focus();
    return;
  }
  const btn = document.getElementById("rvSaveBtn");
  btn.disabled = true;
  status.textContent = "保存中...";
  try {
    const text = buildReviewMarkdown();
    // 保存の直前に最新の版を取り直す(ほかの端末で保存されていても上書きできるように)
    const { sha } = await githubGetFile(s, reviewPath());
    await githubPutFile(s, reviewPath(), text, sha, `review: ${reviewWeek.key}`);
    lsRemove(reviewDraftKey());
    status.textContent = "保存しました ✓(22時のClaudeのチェックで読まれます)";
    if (typeof playSaveSound === "function") playSaveSound(); // 保存の音(sound.js)
    if (typeof weekTrialCache !== "undefined") weekTrialCache = {}; // 日記タブの「今週試すこと」を読み直す
    if (typeof loadTrialChecks === "function") loadTrialChecks();
    if (typeof refreshNext === "function") refreshNext(); // 「次にやること」を出し直す(next.js)
    checkSavedReview();
  } catch (e) {
    status.textContent = "エラー: " + e.message + "(書いた内容は消えていません)";
  } finally {
    btn.disabled = false;
  }
}

// ---------- Claudeのチェック・過去の振り返りを読む ----------

async function loadFeedbackList() {
  const s = loadSettings();
  const el = document.getElementById("rvFeedback");
  el.textContent = "読み込み中...";
  try {
    const lists = await Promise.all(
      [FEEDBACK_FOLDER, REVIEW_FOLDER].map((f) =>
        githubListFolder(s, f).catch(() => [])
      )
    );
    const items = [];
    lists[0].forEach((f) => f.type === "file" && /\.md$/.test(f.name) && items.push({ kind: "Claudeのチェック", f }));
    lists[1].forEach((f) => f.type === "file" && /\.md$/.test(f.name) && items.push({ kind: "自分の振り返り", f }));
    // 日付に直して新しい順(名前のままだと週の分析が毎日のチェックより前に来るため)
    items.splice(0, items.length, ...sortFeedbackFiles(items, (x) => x.f.name));
    el.innerHTML = "";
    if (!items.length) {
      el.textContent = "まだありません";
      return;
    }
    items.slice(0, 12).forEach(({ kind, f }) => {
      const b = document.createElement("button");
      b.className = "browse-q-item";
      b.innerHTML = `<strong>${escapeHtml(f.name.replace(/\.md$/, ""))}</strong> <span class="snippet">${kind}</span>`;
      b.addEventListener("click", async () => {
        openDocModal(f.name, "読み込み中...");
        try {
          const { content } = await githubGetFile(s, f.path);
          const view = kind === "Claudeのチェック" ? feedbackForView(f.name, content) : content;
          openDocModal(f.name.replace(/\.md$/, "") + "(" + kind + ")", view || "(空)");
          if (kind === "Claudeのチェック") mountFeedbackChecks(f, content);
        } catch (e) {
          openDocModal(f.name, "エラー: " + e.message);
        }
      });
      el.appendChild(b);
    });
  } catch (e) {
    el.textContent = "エラー: " + e.message;
  }
}

function openDocModal(title, text) {
  document.getElementById("docModalTitle").textContent = title;
  document.getElementById("docContent").textContent = text;
  const checks = document.getElementById("docChecks");
  if (checks) checks.innerHTML = ""; // チェック欄は週の分析のときだけ、あとから出す(mountFeedbackChecks)
  document.getElementById("doc-modal").classList.add("open");
}

function closeDocModal() {
  document.getElementById("doc-modal").classList.remove("open");
}

// ---------- 初期化 ----------

on("rvPrevWeekBtn", "click", () => openReviewTab(-1));
on("rvThisWeekBtn", "click", () => openReviewTab(0));
on("rvWordWeekBtn", "click", () => {
  reviewWordScope = "week";
  renderWords();
});
on("rvWordAllBtn", "click", () => {
  reviewWordScope = "all";
  renderWords();
});
on("rvSaveBtn", "click", saveReview);
on("closeDocBtn", "click", closeDocModal);
REVIEW_FIELDS.forEach((id) => on(id, "input", saveReviewDraft));
on("rvEvent", "input", markPicked); // 手で書きかえたら、ボタンの色も合わせる
