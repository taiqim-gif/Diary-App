// ③ 目標タブ(人生のあり方・10年後・5年後・1年の目標・月の目標)
// app.js の関数(loadSettings, githubGetFile, githubPutFile, lsGet, lsSet など)を使う
const GOAL_PATH = "analysis/goals.json"; // 目標の保存先(1ファイル)
const GOAL_DRAFT_KEY = "sdlGoalDraft"; // 書きかけ(この端末だけ)
const GOAL_STATES = ["未着手", "途中", "達成", "やめた"];

let goalData = null; // GitHubから読んだ目標 { being, whys, years, months }
let goalSha = null; // 保存されている版
let goalYearOffset = 0; // 0=今年、1=来年
let goalMonthOffset = 0; // -1=先月、0=今月、1=来月
let goalDirty = false; // 保存していない変更があるか

// ---------- データの形 ----------

// being=人生のあり方、goal30/goal20/goal10=30・20・10年後の目標、goal5=5年後の目標(1行に1つ)
// years[年].for = { 1年の目標: 5年後の目標 }、months[月].goals[].for = 1年の目標
function emptyGoalData() {
  return { being: "", goal30: "", goal20: "", goal10: "", goal5: "", whys: ["", "", ""], beingUpdated: "", years: {}, months: {} };
}

// 「N年後」の欄の名前の後ろに「(2036年・62歳)」を出す
function renderAgeLabels() {
  const y = new Date().getFullYear();
  document.querySelectorAll(".age[data-after]").forEach((el) => {
    el.textContent = `(${yearAgeText(y + Number(el.dataset.after))})`;
  });
}

// 文字を1行ずつに分ける(空の行は捨てる)
function linesOf(text) {
  return String(text || "").split("\n").map((x) => x.trim()).filter(Boolean);
}

function normalizeGoalData(d) {
  const g = Object.assign(emptyGoalData(), d || {});
  while (g.whys.length < 3) g.whys.push("");
  g.years = g.years || {};
  g.months = g.months || {};
  return g;
}

function goalYearKey() {
  return String(new Date().getFullYear() + goalYearOffset);
}

function goalMonthKey(offset) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + (offset === undefined ? goalMonthOffset : offset), 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function prevMonthKey(key) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function yearOf(key) {
  if (!goalData.years[key]) goalData.years[key] = { goals: "", discard: "" };
  return goalData.years[key];
}

function monthOf(key) {
  if (!goalData.months[key]) goalData.months[key] = { goals: [], memo: "" };
  return goalData.months[key];
}

// ---------- 書きかけ(この端末だけ) ----------

function saveGoalDraft() {
  goalDirty = true;
  lsSet(GOAL_DRAFT_KEY, JSON.stringify({ sha: goalSha, data: goalData }));
  document.getElementById("glStatus").textContent = "まだ保存していません";
}

function loadGoalDraft() {
  try {
    return JSON.parse(lsGet(GOAL_DRAFT_KEY) || "null");
  } catch (e) {
    return null;
  }
}

// ---------- 読み込み ----------

// GitHubから目標を読む(ありたい姿は上のカードにも出す)
async function loadGoals() {
  const s = loadSettings();
  if (!hasSettings(s)) return false;
  const { content, sha } = await githubGetFile(s, GOAL_PATH);
  let data = null;
  try {
    data = content ? JSON.parse(content) : null;
  } catch (e) {
    throw new Error("goals.json の形が壊れています");
  }
  goalSha = sha;
  goalData = normalizeGoalData(data);
  // まだGitHubにない時は、この端末に保存していたありたい姿を引き継ぐ
  if (!goalData.being && lsGet(BEING_KEY)) goalData.being = lsGet(BEING_KEY);
  // 保存していない書きかけがあれば、そちらを使う(同じ版から書いたものだけ)
  const draft = loadGoalDraft();
  if (draft && draft.data && draft.sha === goalSha) {
    goalData = normalizeGoalData(draft.data);
    goalDirty = true;
  } else {
    goalDirty = false;
  }
  lsSet(BEING_KEY, goalData.being || "");
  renderBeing();
  renderGoalLinks();
  return true;
}

async function openGoalTab() {
  const status = document.getElementById("glStatus");
  status.textContent = "読み込み中...";
  try {
    if (!(await loadGoals())) {
      status.textContent = "先に設定(「私の日記」を長押し)を入力してください";
      return;
    }
    renderGoalTab();
    status.textContent = goalDirty ? "まだ保存していません" : "";
  } catch (e) {
    status.textContent = "エラー: " + e.message;
  }
}

// ---------- つながり(ひとつ上の目標を、決める欄の上に出す) ----------
// ありたい姿 → 年 → 月 → 週(次の週で試すこと) → 翌日(試すこと)

function linkRow(label, text, emptyMsg) {
  const body = text
    ? `<span>${escapeHtml(text)}</span>`
    : `<span class="gl-empty">${escapeHtml(emptyMsg)} <button type="button" data-open-goal="1">目標タブで決める</button></span>`;
  return `<div class="gl-row"><span class="gl-k">${label}</span>${body}</div>`;
}

function monthGoalsText(key) {
  const m = goalData && goalData.months[key];
  const list = ((m && m.goals) || []).map((x) => String(x.text || "").trim()).filter(Boolean);
  return list.join(" ／ ");
}

function yearGoalsText(key) {
  const y = goalData && goalData.years[key];
  return String((y && y.goals) || "").split("\n").map((x) => x.trim()).filter(Boolean).join(" ／ ");
}

function setLink(id, html) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = html;
  el.querySelectorAll("[data-open-goal]").forEach((b) => b.addEventListener("click", () => showTab("goal")));
}

function renderGoalLinks() {
  if (!goalData) return;
  const nowKey = goalMonthKey(0);
  const monthText = monthGoalsText(nowKey);
  const head = (t) => `<div class="gl-h">${t}</div>`;

  // 日記「明日へ」: 今月の目標と、今週試すこと
  const week = (typeof trialItems !== "undefined" ? trialItems : []).find((x) => x.kind === "week");
  let html = head("つながり(ここから決める)") + linkRow("今月", monthText, "今月の目標がまだありません。");
  if (week) html += linkRow("今週", week.text, "");
  setLink("linkDiary", html);

  // 振り返り「次へ」: 今月の目標
  setLink("linkReview", head("つながり(ここから決める)") + linkRow("今月", monthText, "今月の目標がまだありません。"));

  // 目標タブの中は、上の「つながり」の図(renderGoalTree)にまとめた
  renderGoalTree();
  renderGoalChain(); // タブの下の「目標の鎖」
}

// ---------- つながりの図(10年後 → 5年後 → 1年 → 月 → 今週) ----------

// その月の目標のうち、ある1年の目標のためのもの
function monthGoalsFor(mKey, yGoal) {
  const m = goalData.months[mKey];
  return ((m && m.goals) || []).filter((g) => String(g.text || "").trim() && (g.for || "") === yGoal);
}

// ある1年の目標について、その年の全部の月の目標の数と達成の数
function yearProgress(yKey, yGoal) {
  let all = 0;
  let done = 0;
  Object.keys(goalData.months).forEach((k) => {
    if (!k.startsWith(yKey + "-")) return;
    monthGoalsFor(k, yGoal).forEach((g) => {
      if (g.state === "やめた") return;
      all++;
      if (g.state === "達成") done++;
    });
  });
  return { all, done };
}

// 縦の線でつなぐ1段。key=左の見出し、sub=その下の小さな字(年・年齢)、items=右に並べる行(HTML)
// items が空なら「まだ」と薄く出す
function treeRow(key, sub, items) {
  const empty = !items.length;
  const body = empty ? `<div class="tl-i tr-empty">まだ</div>` : items.map((h) => `<div class="tl-i">${h}</div>`).join("");
  const small = sub ? `<small>${escapeHtml(sub)}</small>` : "";
  return `<div class="tl${empty ? " empty" : ""}"><div class="tl-k">${key}${small}</div><div class="tl-v">${body}</div></div>`;
}

function renderGoalTree() {
  const el = document.getElementById("glTree");
  if (!el || !goalData) return;
  const mKey = goalMonthKey();
  const yKey = mKey.slice(0, 4);
  const mm = Number(mKey.slice(5));
  const yFor = (yearOf(yKey).for = yearOf(yKey).for || {});
  let html = "";
  html += treeRow("あり方", "", linesOf(goalData.being).map(escapeHtml));

  // 30年後〜5年後(まだの段が続くときは「10〜30年後」のように1段にまとめる)
  const nowY = new Date().getFullYear();
  const ageOf = (n) => {
    const t = yearAgeText(nowY + n);
    return t.includes("・") ? t.split("・")[1] : String(nowY + n); // 誕生年があれば「62歳」、なければ「2036」
  };
  const spans = [30, 20, 10, 5].map((n) => ({ n, lines: linesOf(goalData["goal" + n]) }));
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].lines.length) {
      html += treeRow(`${spans[i].n}年後`, ageOf(spans[i].n), spans[i].lines.map(escapeHtml));
      continue;
    }
    let j = i;
    while (j + 1 < spans.length && !spans[j + 1].lines.length) j++;
    html += i === j ? treeRow(`${spans[i].n}年後`, ageOf(spans[i].n), []) : treeRow(`${spans[j].n}〜${spans[i].n}年後`, "", []);
    i = j;
  }

  // 1年の目標(→どの5年後のためか・その年の達成数)
  const yAge = birthYear() ? `・${Number(yKey) - birthYear()}歳` : "";
  const yGoals = linesOf(goalData.years[yKey] && goalData.years[yKey].goals);
  const yItems = yGoals.map((yg) => {
    const p = yearProgress(yKey, yg);
    const to5 = yFor[yg] ? `→${escapeHtml(yFor[yg])}` : "";
    const prog = p.all ? `年 ${p.done}/${p.all}` : "";
    const note = [to5, prog].filter(Boolean).join("　");
    return escapeHtml(yg) + (note ? `<span class="tr-sub">${note}</span>` : "");
  });
  html += treeRow(Number(yKey) === nowY ? "今年" : `${yKey}年`, `${yKey}${yAge}`, yItems);

  // 月の目標(状態と、どの1年の目標のためか)
  const m = goalData.months[mKey];
  const mItems = ((m && m.goals) || [])
    .filter((g) => String(g.text || "").trim())
    .map((g) => {
      const st = ` <span class="tr-prog">[${escapeHtml(g.state || "未着手")}]</span>`;
      const to = `<span class="tr-sub">${yGoals.includes(g.for || "") ? "→" + escapeHtml(g.for) : "つながり未選択"}</span>`;
      return escapeHtml(g.text) + st + to;
    });
  html += treeRow(["先月", "今月", "来月"][goalMonthOffset + 1] || `${mm}月`, `${mm}月`, mItems);

  // 今週試すこと(今月を見ているときだけ)
  const week = (typeof trialItems !== "undefined" ? trialItems : []).find((x) => x.kind === "week");
  if (goalMonthOffset === 0 && week) html += treeRow("今週", "試すこと", [escapeHtml(week.text)]);
  el.innerHTML = html;
}

// 月末の振り返り: 1年の目標ごとに、その月の目標の結果を並べる
function renderMonthRollup() {
  const el = document.getElementById("glMonthRollup");
  if (!el || !goalData) return;
  const mKey = goalMonthKey();
  const yKey = mKey.slice(0, 4);
  const yGoals = linesOf(goalData.years[yKey] && goalData.years[yKey].goals);
  const m = goalData.months[mKey];
  const goals = ((m && m.goals) || []).filter((g) => String(g.text || "").trim());
  if (!goals.length) {
    el.innerHTML = "<p class='snippet' style='margin:0;'>この月の目標はまだありません</p>";
    return;
  }
  const item = (g) => `<div class="gl-ri">・${escapeHtml(g.text)} [${escapeHtml(g.state || "未着手")}]</div>`;
  let html = "";
  yGoals.forEach((yg) => {
    const list = goals.filter((g) => (g.for || "") === yg);
    const done = list.filter((g) => g.state === "達成").length;
    html += `<div class="gl-rg"><div class="gl-rh">${escapeHtml(yg)} <span class="snippet">達成 ${done}/${list.length}</span></div>`;
    html += list.length ? list.map(item).join("") : `<div class="gl-ri snippet">この月は取り組みなし</div>`;
    html += "</div>";
  });
  const other = goals.filter((g) => !yGoals.includes(g.for || ""));
  if (other.length) html += `<div class="gl-rg"><div class="gl-rh">つながり未選択</div>${other.map(item).join("")}</div>`;
  el.innerHTML = html;
}

// 1年の目標の行ごとに「どの5年後の目標のためか」を選ぶ欄と、進み具合を出す
function renderYearRows() {
  const box = document.getElementById("glYearRows");
  if (!box || !goalData) return;
  const yKey = goalYearKey();
  const y = yearOf(yKey);
  y.for = y.for || {};
  const g5 = linesOf(goalData.goal5);
  box.innerHTML = "";
  linesOf(y.goals).forEach((yg) => {
    const row = document.createElement("div");
    row.className = "gl-yrow";
    const name = document.createElement("div");
    name.className = "gl-yname";
    name.textContent = yg;
    const sel = document.createElement("select");
    sel.className = "gl-for";
    sel.innerHTML = `<option value="">5年後のどの目標のため？</option>` + g5.map((t) => `<option>${escapeHtml(t)}</option>`).join("");
    sel.value = g5.includes(y.for[yg]) ? y.for[yg] : "";
    sel.addEventListener("change", () => {
      y.for[yg] = sel.value;
      saveGoalDraft();
      renderGoalTree();
    });
    const p = yearProgress(yKey, yg);
    const nowKey = goalMonthKey(0);
    const nowList = nowKey.startsWith(yKey + "-") ? monthGoalsFor(nowKey, yg) : [];
    const nowDone = nowList.filter((g) => g.state === "達成").length;
    const prog = document.createElement("div");
    prog.className = "gl-yprog";
    prog.textContent = `今月 ${nowList.length}件・達成${nowDone} ／ 今年 達成 ${p.done}/${p.all}`;
    row.appendChild(name);
    row.appendChild(prog);
    row.appendChild(sel);
    box.appendChild(row);
  });
}

// ---------- 目標の鎖(タブの下: 年 → 月 → 週 → 今日) ----------

function setChain(id, text, emptyMsg) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text || emptyMsg;
  el.classList.toggle("empty", !text);
}

function renderGoalChain() {
  if (!goalData) return;
  const items = typeof trialItems !== "undefined" ? trialItems : [];
  const nowKey = goalMonthKey(0);
  setChain("chainYear", yearGoalsText(nowKey.slice(0, 4)), "未定");
  // 「年」の札: 誕生年があれば「2026年・52歳」
  const yk = document.getElementById("chainYearK");
  if (yk) {
    const t = yearAgeText(nowKey.slice(0, 4));
    yk.innerHTML = t.includes("・") ? `${escapeHtml(t.split("・")[0])}<small>・${escapeHtml(t.split("・")[1])}</small>` : "年";
  }
  setChain("chainMonth", monthGoalsText(nowKey), "未定");
  const week = items.find((x) => x.kind === "week");
  setChain("chainWeek", week && week.text, "未定");
  const day = items.filter((x) => x.kind === "prev").map((x) => x.text).join(" ／ ");
  setChain("chainDay", day, "未定");
  renderChainNote();
}

// 開いているタブが、鎖のどこを決めるか
const CHAIN_NOTES = {
  diary: "日記タブで決める:今日(明日へ)の試すこと",
  review: "振り返りタブで決める:次の週で試すこと",
  goal: "目標タブで決める:月・1年・5年後・10年後の目標",
  analysis: "分析タブは材料さがし。見つけたことは振り返りの「見つける」へ",
};

function renderChainNote() {
  const el = document.getElementById("chainNote");
  if (el) el.textContent = CHAIN_NOTES[document.documentElement.dataset.tab] || "";
}

document.querySelectorAll("#goalChain [data-go]").forEach((b) =>
  b.addEventListener("click", () => {
    const go = b.dataset.go;
    if (go === "year") openGoalAt(0, 0);
    else if (go === "month") openGoalAt(0, 0);
    else if (go === "week") openReviewAt(0);
    else openTabTop("diary");
  })
);

// ---------- 各タブの最後の「次は →」 ----------

function renderNextHops() {
  const now = new Date();
  // 振り返る曜日(設定)まであと何日か
  const endDow = weekEndDow();
  const toEnd = (endDow - now.getDay() + 7) % 7;
  const r = document.getElementById("hopReview");
  if (r) r.textContent = toEnd === 0 ? `今日は${WEEK_NAMES[endDow]}曜日(振り返る日)` : `${WEEK_NAMES[endDow]}曜日まであと${toEnd}日`;
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const g = document.getElementById("hopGoal");
  if (g) g.textContent = last === now.getDate() ? "今日は月末" : `月末まであと${last - now.getDate()}日`;
}

document.querySelectorAll("[data-hop-go]").forEach((b) =>
  b.addEventListener("click", () => {
    const t = b.dataset.hopGo;
    if (t === "review") openReviewAt(0);
    else if (t === "goal") openGoalAt(0, 0);
    else openTabTop(t);
  })
);
renderNextHops();

// ---------- 画面を作る ----------

function renderGoalTab() {
  if (!goalData) return;
  // ありたい姿となぜ
  document.getElementById("glBeing").value = goalData.being || "";
  document.getElementById("glGoal5").value = goalData.goal5 || "";
  document.getElementById("glGoal10").value = goalData.goal10 || "";
  document.getElementById("glGoal20").value = goalData.goal20 || "";
  document.getElementById("glGoal30").value = goalData.goal30 || "";
  renderAgeLabels();
  ["glWhy1", "glWhy2", "glWhy3"].forEach((id, i) => (document.getElementById(id).value = goalData.whys[i] || ""));
  document.getElementById("glBeingUpdated").textContent = goalData.beingUpdated
    ? `最後に書き直した日: ${goalData.beingUpdated}`
    : "";
  renderGoalYear();
  renderGoalMonth();
  renderGoalLinks();
}

function renderGoalYear() {
  if (!goalData) return;
  const key = goalYearKey();
  document.getElementById("glThisYearBtn").classList.toggle("on", goalYearOffset === 0);
  document.getElementById("glNextYearBtn").classList.toggle("on", goalYearOffset === 1);
  document.getElementById("glYearLabel").textContent = yearAgeText(key);
  const y = goalData.years[key] || { goals: "", discard: "" };
  document.getElementById("glYearGoals").value = y.goals || "";
  document.getElementById("glYearDiscard").value = y.discard || "";
  renderYearRows();
}

function renderGoalMonth() {
  if (!goalData) return;
  queueMicrotask(renderGoalLinks); // 月を切り替えたら、上の「つながり」(その年の目標)も直す
  const key = goalMonthKey();
  [-1, 0, 1].forEach((o, i) =>
    document.getElementById(["glPrevMonthBtn", "glThisMonthBtn", "glNextMonthBtn"][i]).classList.toggle("on", goalMonthOffset === o)
  );
  const [yy, mm] = key.split("-").map(Number);
  document.getElementById("glMonthLabel").textContent = `${yy}年${mm}月`;

  // その月が入る年の「1年の目標」(月の目標ごとに、どれのためかを選ぶ)
  const yGoals = linesOf((goalData.years[String(yy)] || {}).goals);

  const m = goalData.months[key] || { goals: [], memo: "" };
  const list = document.getElementById("glMonthGoals");
  list.innerHTML = "";
  if (!m.goals.length) {
    list.innerHTML = "<p class='snippet' style='margin:0 0 8px;'>まだありません。下の「＋ 目標を足す」で追加</p>";
  }
  m.goals.forEach((g, i) => {
    const row = document.createElement("div");
    row.className = "gl-goal";
    const input = document.createElement("input");
    input.type = "text";
    input.value = g.text || "";
    input.placeholder = "月の目標(1つ)";
    input.addEventListener("input", () => {
      monthOf(key).goals[i].text = input.value;
      saveGoalDraft();
      renderGoalTree();
      renderMonthRollup();
    });
    // どの1年の目標のためか
    const sel = document.createElement("select");
    sel.className = "gl-for";
    sel.innerHTML =
      `<option value="">${yGoals.length ? `${yy}年のどの目標のため？` : `${yy}年の目標がまだありません`}</option>` +
      yGoals.map((t) => `<option>${escapeHtml(t)}</option>`).join("");
    sel.value = yGoals.includes(g.for) ? g.for : "";
    sel.addEventListener("change", () => {
      monthOf(key).goals[i].for = sel.value;
      saveGoalDraft();
      renderGoalMonth();
      renderYearRows();
    });
    const states = document.createElement("div");
    states.className = "gl-states";
    GOAL_STATES.forEach((st) => {
      const b = document.createElement("button");
      b.className = "gl-state" + (g.state === st ? " on s" + GOAL_STATES.indexOf(st) : "");
      b.textContent = st;
      b.addEventListener("click", () => {
        monthOf(key).goals[i].state = st;
        saveGoalDraft();
        renderGoalMonth();
      });
      states.appendChild(b);
    });
    const del = document.createElement("button");
    del.className = "small-btn gl-del";
    del.textContent = "✕";
    del.setAttribute("aria-label", "この目標を消す");
    del.addEventListener("click", () => {
      monthOf(key).goals.splice(i, 1);
      saveGoalDraft();
      renderGoalMonth();
    });
    states.appendChild(del);
    row.appendChild(input);
    row.appendChild(sel);
    row.appendChild(states);
    list.appendChild(row);
  });

  // 前の月で「未着手・途中」のものがあれば、持ち越しボタンを出す
  const prev = goalData.months[prevMonthKey(key)];
  const left = prev ? prev.goals.filter((g) => g.text && (g.state === "未着手" || g.state === "途中" || !g.state)) : [];
  const carry = document.getElementById("glCarryBtn");
  carry.style.display = left.length ? "inline-block" : "none";
  carry.textContent = `前の月の残り(${left.length}件)を持ち越す`;

  document.getElementById("glMonthMemo").value = m.memo || "";
  // 取り組んでいることの4つの分け方
  const sort = m.sort || {};
  SORT_FIELDS.forEach(([id, k]) => (document.getElementById(id).value = sort[k] || ""));
  renderGoalSummary(key, m);
  renderMonthRollup();
}

// 進み具合(達成の数)
function renderGoalSummary(key, m) {
  const goals = m.goals.filter((g) => g.text);
  const done = goals.filter((g) => g.state === "達成").length;
  document.getElementById("glMonthSummary").textContent = goals.length
    ? `達成 ${done} / ${goals.length}件`
    : "";
}

// ---------- 操作 ----------

function addMonthGoal() {
  monthOf(goalMonthKey()).goals.push({ text: "", state: "未着手" });
  saveGoalDraft();
  renderGoalMonth();
  const inputs = document.querySelectorAll("#glMonthGoals input");
  if (inputs.length) inputs[inputs.length - 1].focus();
}

function carryOverGoals() {
  const key = goalMonthKey();
  const prev = goalData.months[prevMonthKey(key)];
  if (!prev) return;
  const now = monthOf(key);
  prev.goals
    .filter((g) => g.text && (g.state === "未着手" || g.state === "途中" || !g.state))
    .forEach((g) => {
      // 同じ目標がすでにあれば足さない
      if (!now.goals.some((x) => x.text === g.text)) now.goals.push({ text: g.text, state: "途中", for: g.for || "" });
    });
  saveGoalDraft();
  renderGoalMonth();
}

// 入力欄の内容を goalData に入れる
function bindGoalInputs() {
  on("glBeing", "input", (e) => {
    goalData.being = e.target.value;
    saveGoalDraft();
    renderGoalTree();
  });
  ["glWhy1", "glWhy2", "glWhy3"].forEach((id, i) =>
    on(id, "input", (e) => {
      goalData.whys[i] = e.target.value;
      saveGoalDraft();
    })
  );
  // 5年後・10年後(変えたら、つながりの図と選ぶ欄を出し直す)
  on("glGoal5", "input", (e) => {
    goalData.goal5 = e.target.value;
    saveGoalDraft();
    renderYearRows();
    renderGoalTree();
  });
  ["glGoal10", "glGoal20", "glGoal30"].forEach((id) =>
    on(id, "input", (e) => {
      goalData["goal" + id.slice(6)] = e.target.value; // "glGoal20" → goal20
      saveGoalDraft();
      renderGoalTree();
    })
  );
  on("glYearGoals", "input", (e) => {
    yearOf(goalYearKey()).goals = e.target.value;
    saveGoalDraft();
    renderYearRows();
    renderGoalMonth(); // 月の目標の「どの1年の目標のため？」の選び肢も直す
  });
  on("glYearDiscard", "input", (e) => {
    yearOf(goalYearKey()).discard = e.target.value;
    saveGoalDraft();
  });
  on("glMonthMemo", "input", (e) => {
    monthOf(goalMonthKey()).memo = e.target.value;
    saveGoalDraft();
  });
  // 伸ばす・維持・捨てる・今ではない(goals.json の months[月].sort に入れる)
  SORT_FIELDS.forEach(([id, k]) =>
    on(id, "input", (e) => {
      const m = monthOf(goalMonthKey());
      m.sort = m.sort || {};
      m.sort[k] = e.target.value;
      saveGoalDraft();
    })
  );
}

// 書く欄の id と、保存するときの名前
const SORT_FIELDS = [
  ["glSortGrow", "grow"],
  ["glSortKeep", "keep"],
  ["glSortDrop", "drop"],
  ["glSortLater", "later"],
];

// 4つの欄のどれかに書いてあるか
function sortFilled(m) {
  return SORT_FIELDS.some(([, k]) => ((m.sort || {})[k] || "").trim());
}

// ---------- 保存 ----------

async function saveGoals() {
  const s = loadSettings();
  const status = document.getElementById("glStatus");
  if (!hasSettings(s) || !goalData) {
    status.textContent = "先に設定(「私の日記」を長押し)を入力してください";
    return;
  }
  const btn = document.getElementById("glSaveBtn");
  btn.disabled = true;
  status.textContent = "保存中...";
  try {
    // ありたい姿が変わっていたら、書き直した日を残す
    const { content, sha } = await githubGetFile(s, GOAL_PATH);
    let old = null;
    try {
      old = content ? JSON.parse(content) : null;
    } catch (e) {
      old = null;
    }
    if (!old || (old.being || "") !== (goalData.being || "")) goalData.beingUpdated = todayStr();
    // 空の月・年は残さない(ファイルを見やすくするため)
    Object.keys(goalData.months).forEach((k) => {
      const m = goalData.months[k];
      m.goals = m.goals.filter((g) => (g.text || "").trim());
      if (m.sort && !sortFilled(m)) delete m.sort; // 空の分け方は残さない
      if (!m.goals.length && !(m.memo || "").trim() && !m.sort) delete goalData.months[k];
    });
    Object.keys(goalData.years).forEach((k) => {
      const y = goalData.years[k];
      // 消した・書き換えた1年の目標の「つながり」は残さない
      if (y.for) {
        const keep = linesOf(y.goals);
        Object.keys(y.for).forEach((g) => {
          if (!keep.includes(g) || !y.for[g]) delete y.for[g];
        });
        if (!Object.keys(y.for).length) delete y.for;
      }
      if (!(y.goals || "").trim() && !(y.discard || "").trim()) delete goalData.years[k];
    });
    const text = JSON.stringify(goalData, null, 2) + "\n";
    await githubPutFile(s, GOAL_PATH, text, sha, `goal: ${todayStr()}`);
    lsRemove(GOAL_DRAFT_KEY);
    goalDirty = false;
    lsSet(BEING_KEY, goalData.being || "");
    renderBeing();
    await loadGoals();
    renderGoalTab();
    status.textContent = "保存しました ✓";
    if (typeof playSaveSound === "function") playSaveSound(); // 保存の音(sound.js)
    if (typeof refreshNext === "function") refreshNext(); // 「次にやること」を出し直す(next.js)
  } catch (e) {
    status.textContent = "エラー: " + e.message + "(書いた内容は消えていません)";
  } finally {
    btn.disabled = false;
  }
}

// ---------- 初期化 ----------

bindGoalInputs();
on("glThisYearBtn", "click", () => {
  goalYearOffset = 0;
  renderGoalYear();
});
on("glNextYearBtn", "click", () => {
  goalYearOffset = 1;
  renderGoalYear();
});
on("glPrevMonthBtn", "click", () => {
  goalMonthOffset = -1;
  renderGoalMonth();
});
on("glThisMonthBtn", "click", () => {
  goalMonthOffset = 0;
  renderGoalMonth();
});
on("glNextMonthBtn", "click", () => {
  goalMonthOffset = 1;
  renderGoalMonth();
});
on("glAddGoalBtn", "click", addMonthGoal);
on("glCarryBtn", "click", carryOverGoals);
on("glSaveBtn", "click", saveGoals);

// 起動時に読んで、上のカードのありたい姿をGitHubの内容に合わせる(失敗しても止めない)
if (hasSettings(loadSettings())) loadGoals().catch(() => {});
