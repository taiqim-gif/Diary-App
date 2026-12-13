// 「次にやること」欄(いつも上に1つだけ出す)
// app.js / review.js / goal.js の関数(loadSettings, githubGetFile, githubListFolder, loadDiary,
// listDiaryDates, isoWeekKey, weekInfo, showTab など)を使う
const NEXT_KEY = "sdlNext"; // 手順の進み具合と、終わった作業(この端末だけ)

let nextTasks = []; // 今やるべき作業(古い順)
let nextOpen = false; // 手順を開いているか

// ---------- 進み具合の保存(この端末だけ) ----------

// 手順の文の最後の( )は、2行目に小さく出す(1行を短くして読みやすくする)
function stepHtml(text) {
  const m = String(text).match(/^(.+?)\(([^()]*)\)$/);
  if (!m) return escapeHtml(text);
  return `${escapeHtml(m[1])}<small class="lbl-sub">${escapeHtml(m[2])}</small>`;
}

function nextState() {
  try {
    const s = JSON.parse(lsGet(NEXT_KEY) || "null") || {};
    s.step = s.step || {}; // 作業ID → 終わった手順の数
    s.done = s.done || {}; // 作業ID → 終わった日
    return s;
  } catch (e) {
    return { step: {}, done: {} };
  }
}

function saveNextState(s) {
  // 古い記録は60日でけずる(端末の保存がふくらまないように)
  const limit = addDays(todayStr(), -60);
  Object.keys(s.done).forEach((k) => s.done[k] < limit && delete s.done[k]);
  lsSet(NEXT_KEY, JSON.stringify(s));
}

// ---------- 作業の手順 ----------

// act: 手順に付けるボタン [表示, 押したときの動き]
function diarySteps(dateStr) {
  const steps = [];
  const today = dateStr === todayStr();
  steps.push({ text: "「日記」タブを開く", act: ["日記を開く", () => {
    openTabTop("diary");
    if (typeof setDiaryMode === "function") setDiaryMode("write"); // 「書く」画面で開く
  }] });
  if (!today) steps.push({ text: `日付を ${dateStr} に変える(翌朝に前日分を書いてよい)` });
  if (trialItems.length) steps.push({ text: "前の日の「試すこと」に1〜5を付ける" });
  steps.push({ text: "「今日は動けた？」を選ぶ" });
  steps.push({ text: "タイトルと本文を書く(書き始めのヒントの質問を使ってもよい)" });
  steps.push({ text: "「試すこと」を1行書く(人に試すこと)" });
  steps.push({ text: "「保存」を押す" });
  return steps;
}

function reviewSteps(offset) {
  return [
    { text: `「振り返り」タブを開く(${offset < 0 ? "先週" : "今週"})`, act: ["振り返りを開く", () => openReviewAt(offset)] },
    { text: "動けた日・動けなかった日の印を確かめる" },
    { text: "出来事を1つ選び「具体→本質→別の分野への応用→自分への教訓」の順に書く" },
    { text: "動けた日と動けなかった日の違い(誰に会い、何を読み、どんな予定だったか)を書く" },
    { text: "頻出言葉を見て、自分ルールの候補を書く" },
    { text: "先週の「試すこと」の結果を書く" },
    { text: "「次の週で試すこと」を書く" },
    { text: "「保存」を押す(22時のClaudeのチェックで読まれる)" },
  ];
}

function monthSteps(offset) {
  return [
    { text: "「目標」の「この1か月の分析」を見て[確認した ✓]を押す", act: ["分析を開く", openMonthAnalysis] },
    { text: "今月の目標の状態(未着手・途中・達成・やめた)を付ける" },
    { text: "取り組んでいることを「伸ばす/維持/捨てる/今ではない」に分ける(1年の目標に照らす)", act: ["分ける欄を開く", openSortField] },
    { text: `${offset > 0 ? "来月" : "今月"}の目標を書き、どの1年の目標のためかを選ぶ`, act: [offset > 0 ? "来月を開く" : "今月を開く", () => openGoalAt(offset, 0)] },
    { text: "「保存」を押す" },
  ];
}

function yearSteps(offset) {
  return [
    { text: "「目標」タブを開く", act: ["目標を開く", () => openGoalAt(0, offset)] },
    { text: "人生のあり方・10年後・5年後の目標を見直す" },
    { text: "「なぜそうなりたいか」を3回掘り下げる(借り物の目標にしないため)" },
    { text: "その年に捨てるものを書く" },
    { text: "1年の目標を書き、どの5年後の目標のためかを選ぶ" },
    { text: "「保存」を押す" },
  ];
}

function anaWeekSteps(offset) {
  return [
    { text: `「振り返り」の「答え合わせ」「見つける」を見る(${offset < 0 ? "先週" : "今週"})`, act: ["分析を開く", () => openWeekAnalysis(offset)] },
    { text: "点が高い日の条件や、頻出言葉に気づいたら書いておく" },
    { text: "「見つける」の下の[確認した ✓]を押す" },
  ];
}

function anaMonthSteps() {
  return [
    { text: "「目標」の「この1か月の分析」を見る", act: ["分析を開く", openMonthAnalysis] },
    { text: "くわしく見たいときは[期間を変えてくわしく]を押す" },
    { text: "[確認した ✓]を押す" },
  ];
}

function patrolSteps() {
  return [
    { text: "PCで Claude を起動する" },
    { text: "「規格外さん巡回」と頼む(noteの新しい記事を読み、毎朝のXのメモ x-patrol/ と合わせて要点集に足す)" },
    { text: "要点集が更新されたのを確かめる" },
  ];
}

// ---------- 画面の移動 ----------

function openTabTop(name) {
  showTab(name);
  document.getElementById("tab-" + name).scrollIntoView({ behavior: "smooth" });
}

function openReviewAt(offset) {
  openTabTop("review");
  if (typeof openReviewTab === "function") openReviewTab(offset);
}

function openGoalAt(monthOffset, yearOffset) {
  if (typeof goalMonthOffset !== "undefined") goalMonthOffset = monthOffset;
  if (typeof goalYearOffset !== "undefined") goalYearOffset = yearOffset;
  openTabTop("goal");
}

// 目標タブの今月を開き、「取り組んでいることを分ける」欄までずらす
function openSortField() {
  openGoalAt(0, 0);
  setTimeout(() => {
    const el = document.getElementById("glSort");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 100);
}

// ---------- 分析(週・月)を見せる・確認する ----------

// 作業の役割 → 一番上の1行に付ける名前 と 光らせる木の段
const ROLE_LABEL = { diary: "今日・日記", review: "週・振り返り", goal: "月・目標", year: "年・目標", other: "お知らせ" };
const ROLE_ROW = { diary: "day", review: "week", goal: "month", year: "year" };

function scrollToEl(id) {
  setTimeout(() => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 150);
}

// 振り返りの「答え合わせ」まで移る
function openWeekAnalysis(offset) {
  openReviewAt(offset);
  scrollToEl("rvTrials");
}

// 目標の「この1か月の分析」まで移る
function openMonthAnalysis() {
  openGoalAt(0, 0);
  scrollToEl("glAnMonth");
}

// [確認した ✓] を押した: その作業を終わりにする(光が止まり、一番上の1行も次へ)
function confirmAnalysis(id) {
  const s = nextState();
  s.done[id] = todayStr();
  delete s.step[id];
  saveNextState(s);
  nextTasks = nextTasks.filter((x) => x.id !== id);
  if (typeof playSaveSound === "function") playSaveSound();
  renderNext();
}

// [確認済み ✓] を押した: 確認を取り消す(木がまた光り、「次にやること」にも戻る。見直してから押し直す)
function unconfirmAnalysis(id) {
  if (!confirm("確認を取り消しますか？")) return;
  const s = nextState();
  delete s.done[id];
  saveNextState(s);
  refreshNext(); // 作業の一覧を作り直す(ボタンも「確認した ✓」に戻る)
}

function confirmButtonHtml(id) {
  const doneDay = nextState().done[id];
  return doneDay
    ? `<button type="button" class="an-ok done" data-an-undo="${escapeHtml(id)}">確認済み ✓(${Number(doneDay.slice(5, 7))}/${Number(doneDay.slice(8))})</button>`
    : `<button type="button" class="an-ok" data-an-ok="${escapeHtml(id)}">確認した ✓</button>`;
}

function bindConfirm(box) {
  box.querySelectorAll("[data-an-ok]").forEach((b) => b.addEventListener("click", () => confirmAnalysis(b.dataset.anOk)));
  box.querySelectorAll("[data-an-undo]").forEach((b) => b.addEventListener("click", () => unconfirmAnalysis(b.dataset.anUndo)));
}

// 月の分析の対象: 25日からはその月、それより前は先月(1日〜月末。今月なら今日まで)
function analysisMonthKey() {
  const now = new Date();
  return now.getDate() >= 25 ? monthKeyOf(now) : monthKeyOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

// 動けた日・動けなかった日の平均の睡眠と、多い体調
function actSummary(days, act) {
  const list = days.filter((d) => d.act === act);
  if (!list.length) return null;
  const sl = list.map((d) => Number(d.sleep)).filter((n) => n > 0);
  const avg = sl.length ? (sl.reduce((a, b) => a + b, 0) / sl.length).toFixed(1) + "h" : "記録なし";
  const conds = {};
  list.forEach((d) => d.cond && (conds[d.cond] = (conds[d.cond] || 0) + 1));
  const top = Object.entries(conds).sort((a, b) => b[1] - a[1])[0];
  return { n: list.length, sleep: avg, cond: top ? top[0] : "" };
}

// 振り返り(週)と目標(月)の確認ボタン・月の分析の中身を出す
async function renderAnalysisBoxes() {
  // 週: 振り返りで開いている週
  const wBox = document.getElementById("rvAnConfirm");
  if (wBox && typeof reviewWeek !== "undefined" && reviewWeek) {
    wBox.innerHTML = `<span class="snippet">「答え合わせ」「見つける」を見たら押す</span>` + confirmButtonHtml("anaw-" + reviewWeek.key);
    bindConfirm(wBox);
  }
  // 月: この1か月の分析
  const mBox = document.getElementById("glAnMonth");
  if (!mBox || !hasSettings(loadSettings())) return;
  const mk = analysisMonthKey();
  const [y, m] = mk.split("-").map(Number);
  const start = new Date(y, m - 1, 1);
  const end = new Date(Math.min(new Date(y, m, 0), new Date()));
  let html = `<div class="an-h">この1か月の分析(${m}/1〜${end.getMonth() + 1}/${end.getDate()})</div>`;
  try {
    const content = await loadDiary(false);
    const days = daysInRange(content, start, end);
    if (!days.length) {
      html += `<div class="snippet">この期間の日記はありません</div>`;
    } else {
      const words = countWords(days.map((d) => d.text)).slice(0, 5);
      html += `<div>日記 ${days.length}日分</div>`;
      html += `<div>頻出言葉: ${words.length ? words.map(([w, n]) => `${escapeHtml(w)} ${n}日`).join("・") : "まだありません"}</div>`;
      const g = actSummary(days, "動けた");
      const b = actSummary(days, "動けなかった");
      if (g || b) {
        const t = (x, label) => (x ? `${label} ${x.n}日(睡眠 ${x.sleep}${x.cond ? "・体調 " + escapeHtml(x.cond) : ""})` : `${label} 0日`);
        html += `<div>${t(g, "動けた")} ／ ${t(b, "動けなかった")}</div>`;
      } else {
        html += `<div class="snippet">「今日は動けた？」の記録がまだありません</div>`;
      }
    }
  } catch (e) {
    html += `<div class="snippet">読み込めませんでした(${escapeHtml(e.message)})</div>`;
  }
  html += `<div class="an-confirm"><button type="button" class="reroll" id="anMoreBtn">期間を変えてくわしく</button>${confirmButtonHtml("anam-" + mk)}</div>`;
  mBox.innerHTML = html;
  bindConfirm(mBox);
  document.getElementById("anMoreBtn").addEventListener("click", () => openTabTop("analysis"));
}

// 今日やること(やり忘れも)がある段を光らせ、右に「今日やる」の札を出す
function renderTreePulse() {
  const today = todayStr();
  document.querySelectorAll("#goalChain .chain-node[data-go]").forEach((b) => {
    const due = nextTasks.filter((t) => ROLE_ROW[t.role] === b.dataset.go && t.due <= today);
    b.classList.toggle("pulse", due.length > 0);
    let tag = b.querySelector(".tree-tag");
    if (due.length) {
      if (!tag) {
        tag = document.createElement("span");
        tag.className = "tree-tag";
        b.appendChild(tag);
      }
      tag.textContent = due.some((t) => t.due < today) ? "やり忘れ" : "今日やる";
    } else if (tag) {
      tag.remove();
    }
  });
}

// ---------- 今やるべき作業を集める ----------

function monthKeyOf(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function goalsFilled(list) {
  return (list || []).some((g) => g && String(g.text || "").trim());
}

async function collectNextTasks() {
  const s = loadSettings();
  if (!hasSettings(s)) return [];
  const st = nextState();
  const now = new Date();
  const today = todayStr();
  const tasks = [];
  // due: その作業をやる日(古いものから出す)  prio: 同じ日のときの順番
  const add = (t) => {
    if (!st.done[t.id]) tasks.push(t);
  };

  // GitHubの記録をまとめて読む(読めないものは「ない」として扱う)
  const thisWeek = weekInfo(0);
  const lastWeek = weekInfo(-1);
  const [diary, goalsRaw, rvThis, rvLast, feedback, xRaw] = await Promise.all([
    loadDiary(true).catch(() => null),
    githubGetFile(s, "analysis/goals.json").catch(() => ({ content: null })),
    githubGetFile(s, `analysis/review/${thisWeek.key}.md`).catch(() => ({ content: "x" })),
    githubGetFile(s, `analysis/review/${lastWeek.key}.md`).catch(() => ({ content: "x" })),
    githubListFolder(s, "feedback").catch(() => []),
    githubGetFile(s, "x-patrol/state.json").catch(() => ({ content: null })),
  ]);
  try {
    xPatrol = xRaw.content ? JSON.parse(xRaw.content) : null;
  } catch (e) {
    xPatrol = null;
  }
  // note巡回の状態(読めなければ表示しない)
  try {
    const nRaw = await githubGetFile(s, "x-patrol/note/state.json");
    notePatrol = nRaw.content ? JSON.parse(nRaw.content) : null;
  } catch (e) {
    notePatrol = null;
  }

  // 1. 日記(昨日と今日。書いていない日)
  if (diary !== null) {
    const dates = listDiaryDates(diary);
    const yest = addDays(today, -1);
    // 昨日の分は、日記を書きはじめた後だけ出す(はじめて使う日に出さない)
    if (dates.length && !dates.includes(yest) && dates.some((d) => d < yest)) {
      add({ id: "diary-" + yest, due: yest, prio: 3, role: "diary", when: "毎日", title: "昨日の日記を書く", steps: diarySteps(yest) });
    }
    if (!dates.includes(today)) {
      add({ id: "diary-" + today, due: today, prio: 3, role: "diary", when: "毎日", title: "今日の日記を書く", steps: diarySteps(today) });
    }
  }

  // 2. 週の振り返り(先週の分がない／今週は振り返る曜日の前日から)
  const endDow = weekEndDow(); // 振り返る曜日(設定)
  const preDow = (endDow + 6) % 7;
  const rvWhen = `毎週 ${WEEK_JA[preDow]}${WEEK_JA[endDow]}`;
  // 実行日(due)は「振り返る曜日」の日。その日は「今日すること」として出る
  if (!rvLast.content) {
    add({ id: "review-" + lastWeek.key, due: dateKey(lastWeek.end), prio: 2, role: "review", when: rvWhen, title: `先週の振り返り(${md2(lastWeek.start)}〜${md2(lastWeek.end)})`, steps: reviewSteps(-1) });
  }
  const dow = now.getDay(); // 0=日 6=土
  if (!rvThis.content && (dow === endDow || dow === preDow)) {
    add({ id: "review-" + thisWeek.key, due: dateKey(thisWeek.end), prio: 2, role: "review", when: rvWhen, title: "今週の振り返り", steps: reviewSteps(0) });
  }

  // 2b. 週の分析: 振り返る曜日から出す。先週の分も、確認するまで残す
  add({ id: "anaw-" + lastWeek.key, due: dateKey(lastWeek.end), prio: 2, role: "review", when: rvWhen, title: `先週の分析を見る(${md2(lastWeek.start)}〜${md2(lastWeek.end)})`, steps: anaWeekSteps(-1) });
  if (dow === endDow) {
    add({ id: "anaw-" + thisWeek.key, due: dateKey(thisWeek.end), prio: 2, role: "review", when: rvWhen, title: "週の分析を見る(答え合わせ・見つける)", steps: anaWeekSteps(0) });
  }

  // 2c. 月の分析: 25日から出す。過ぎた月の分も、確認するまで残す
  {
    const day = now.getDate();
    const mk = day >= 25 ? monthKeyOf(now) : monthKeyOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    add({ id: "anam-" + mk, due: `${mk}-25`, prio: 0, role: "goal", when: "毎月 25日〜", title: `この1か月の分析を見る(${Number(mk.slice(5))}月)`, steps: anaMonthSteps() });
  }

  // 3. 月の見直し・4. 年の書き直し(目標が読めたときだけ)
  let goals = null;
  try {
    goals = goalsRaw.content ? JSON.parse(goalsRaw.content) : {};
  } catch (e) {
    goals = null;
  }
  if (goals) {
    const months = goals.months || {};
    const years = goals.years || {};
    const y = now.getFullYear();
    const m = now.getMonth();
    const day = now.getDate();
    const thisM = monthKeyOf(now);
    const nextM = monthKeyOf(new Date(y, m + 1, 1));
    if (day >= 25) {
      add({ id: "month-" + nextM, due: `${thisM}-25`, prio: 1, role: "goal", when: "毎月 25日〜", title: "今月の見直し(来月の目標を決める)", steps: monthSteps(1) });
    } else if (day <= 7 && !goalsFilled((months[thisM] || {}).goals)) {
      add({ id: "month-" + thisM, due: `${thisM}-01`, prio: 1, role: "goal", when: "毎月 1〜7日", title: "今月の目標を決める", steps: monthSteps(0) });
    }
    const hasYear = (k) => years[k] && String(years[k].goals || "").trim();
    if (m === 11 && day >= 20 && !hasYear(String(y + 1))) {
      add({ id: "year-" + (y + 1), due: `${y}-12-20`, prio: 0, role: "year", when: "毎年 12/20〜", title: "目標の見直し(5年後・10年後)(来年の目標)", steps: yearSteps(1) });
    } else if (m === 0 && !hasYear(String(y))) {
      add({ id: "year-" + y, due: `${y}-01-01`, prio: 0, role: "year", when: "毎年 1月", title: "目標の見直し(5年後・10年後)(今年の目標)", steps: yearSteps(0) });
    }
  }

  // 5. 規格外さん巡回(毎月1日から7日まで)
  if (now.getDate() <= 7) {
    const k = monthKeyOf(now);
    add({ id: "patrol-" + k, due: `${k}-01`, prio: 4, role: "other", when: "毎月 1〜7日", title: "規格外さん巡回", steps: patrolSteps() });
  }

  // 5b. 毎朝の巡回(X・note)が、今日まだ動いていない(朝の3回が終わる 7:45 を過ぎたら出す)
  const miss = patrolMissing(now, today);
  if (miss) {
    add({
      id: "patrolmiss-" + today,
      due: today,
      prio: -1,
      role: "other",
      when: "毎朝 6〜7時",
      title: `今日の巡回がまだです(${miss})`,
      steps: [
        { text: "自宅のパソコンの電源を入れる(スリープなら解除する)" },
        { text: "5分ほど待つ(逃した分が自動で動きます)" },
        { text: "このアプリを開き直し、下の「X巡回」「note巡回」の最終が今日になったか見る(なれば、この表示は自然に消えます)" },
      ],
    });
  }

  // 6. Claudeのチェックが届いた(まだ読んでいないもの)
  const fbFiles = sortFeedbackFiles((feedback || []).filter((f) => f.type === "file" && /\.md$/.test(f.name)));
  const unread = fbFiles.find((f) => !st.done["fb-" + f.name]);
  if (unread) {
    const m = unread.name.match(/\d{4}-\d{2}-\d{2}/);
    add({
      id: "fb-" + unread.name,
      due: m ? m[0] : today,
      prio: 5,
      role: "other",
      when: "毎晩 22時",
      title: isWeeklyFeedback(unread.name) ? "Claudeの週の分析が届きました" : "Claudeのチェックが届きました",
      steps: [
        { text: `「${unread.name.replace(/\.md$/, "")}」を読む`, act: ["読む", () => openFeedback(unread)] },
        { text: "次に試すことを、日記の「試すこと」に書くか決める" },
      ],
    });
  }

  tasks.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.prio - b.prio));
  return tasks;
}

// 今日の巡回が動いていなければ「最終 11/27」のような文字を返す。動いていれば ""
// X と note の新しいほうの最終実行で見る。記録が読めないときは出さない
function patrolMissing(now, today) {
  if (!xPatrol && !notePatrol) return "";
  if (now.getHours() * 60 + now.getMinutes() < 7 * 60 + 45) return "";
  const times = [xPatrol, notePatrol]
    .map((p) => (p && p.last_run ? new Date(p.last_run) : null))
    .filter((d) => d && !isNaN(d));
  if (!times.length) return "最終は不明";
  const last = new Date(Math.max(...times));
  if (dateKey(last) === today) return "";
  return `最終 ${last.getMonth() + 1}/${last.getDate()}`;
}

function addDaysDate(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

async function openFeedback(f) {
  const s = loadSettings();
  openDocModal(f.name, "読み込み中...");
  try {
    const { content } = await githubGetFile(s, f.path);
    openDocModal(f.name.replace(/\.md$/, "") + "(Claudeのチェック)", feedbackForView(f.name, content) || "(空)");
    mountFeedbackChecks(f, content);
  } catch (e) {
    openDocModal(f.name, "エラー: " + e.message);
  }
}

// ---------- 次の予定(定期作業のうち、一番近いもの) ----------

const WEEK_JA = ["日", "月", "火", "水", "木", "金", "土"];

// 日付 → 「11/23」
function md2(d) {
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// 明日以降で、一番近い定期作業を1つ返す { date, title }
function nextScheduled(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const list = [];
  // 振り返り: 次の振り返る曜日(今日がその曜日なら来週。今日の分は「今日すること」に出る)
  const toEnd = ((weekEndDow() - now.getDay() + 7) % 7) || 7;
  list.push({ date: new Date(y, m, d + toEnd), title: "週の振り返り", prio: 2 });
  // 月の見直し: 25日(今日が25日以降なら来月の25日)
  list.push({ date: d < 25 ? new Date(y, m, 25) : new Date(y, m + 1, 25), title: "月の見直し", prio: 1 });
  // 規格外さん巡回: 来月の1日
  list.push({ date: new Date(y, m + 1, 1), title: "規格外さん巡回", prio: 4 });
  // 目標の見直し(5年後・10年後): 12/20(過ぎていれば来年の12/20)
  list.push({ date: m === 11 && d >= 20 ? new Date(y + 1, 11, 20) : new Date(y, 11, 20), title: "目標の見直し(5年後・10年後)", prio: 0 });
  list.sort((a, b) => a.date - b.date || a.prio - b.prio);
  return list[0];
}

// X巡回(毎朝5件)の状態: 「X巡回(毎朝): 残り約6件以上・最終 11/27 6:52 ✓」
let xPatrol = null;
function xPatrolText() {
  if (!xPatrol) return "";
  const r = xPatrol.remaining_estimate;
  const rest = r === null || r === undefined ? "残りは未確認" : r === 0 && !xPatrol.remaining_more ? "読み終わり" : `残り約${r}件${xPatrol.remaining_more ? "以上" : ""}`;
  let last = "";
  if (xPatrol.last_run) {
    const d = new Date(xPatrol.last_run);
    if (!isNaN(d)) last = `・最終 ${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad2(d.getMinutes())}`;
  }
  const st = String(xPatrol.last_status || "");
  const mark = st.startsWith("ok") ? " ✓" : st ? ` ⚠ ${st}` : "";
  return `X巡回(毎朝3回): ${rest}${last}${mark}`;
}

// note巡回の状態: 「note巡回(1日3記事): 残り331記事・最終 11/27 7:12 ✓」
let notePatrol = null;
function notePatrolText() {
  if (!notePatrol) return "";
  const r = notePatrol.remaining;
  const rest = r === 0 ? "読み終わり" : `残り${r}記事`;
  let last = "";
  if (notePatrol.last_run) {
    const d = new Date(notePatrol.last_run);
    if (!isNaN(d)) last = `・最終 ${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad2(d.getMinutes())}`;
  }
  const st = String(notePatrol.last_status || "");
  const mark = st.startsWith("ok") ? " ✓" : st ? ` ⚠ ${st}` : "";
  return `note巡回(1日3記事): ${rest}${last}${mark}`;
}

// X・note の行(右に「読む」ボタン)を作る
function patrolRowsHtml(extraClass) {
  let h = "";
  if (xPatrolText()) h += `<div class="next-xp ${extraClass}"><span>${escapeHtml(xPatrolText())}</span><button type="button" class="xp-read" data-kind="x">読む</button></div>`;
  if (notePatrolText()) h += `<div class="next-xp ${extraClass}"><span>${escapeHtml(notePatrolText())}</span><button type="button" class="xp-read" data-kind="note">読む</button></div>`;
  return h;
}

function bindPatrolButtons(box) {
  box.querySelectorAll(".xp-read").forEach((b) => b.addEventListener("click", () => openPatrolReader(b.dataset.kind)));
}

// ---------- 巡回の記録を読む画面 ----------
// x-patrol/posts/YYYY-MM.json(X) と x-patrol/note/YYYY-MM.json(note) を、新しい順に出す
async function openPatrolReader(kind) {
  const s = loadSettings();
  const ov = document.createElement("div");
  ov.className = "xp-overlay";
  ov.innerHTML = `<div class="xp-panel"><div class="xp-top"><b>${kind === "x" ? "X巡回の記録" : "note巡回の記録"}</b><button type="button" class="xp-close">✕ 閉じる</button></div><div class="xp-body">読み込み中…</div></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.querySelector(".xp-close").addEventListener("click", close);
  ov.addEventListener("click", (e) => { if (e.target === ov) close(); });

  // 今月と先月の分を読む
  const now = new Date();
  const months = [monthKeyOf(now), monthKeyOf(new Date(now.getFullYear(), now.getMonth() - 1, 1))];
  const folder = kind === "x" ? "x-patrol/posts" : "x-patrol/note";
  let list = [];
  for (const m of months) {
    try {
      const f = await githubGetFile(s, `${folder}/${m}.json`);
      if (f.content) list = list.concat(JSON.parse(f.content));
    } catch (e) { /* その月の記録がなければ飛ばす */ }
  }
  list.sort((a, b) => String(b.read_at || b.date).localeCompare(String(a.read_at || a.date)));
  const body = ov.querySelector(".xp-body");
  if (!list.length) {
    body.textContent = "まだ記録がありません";
    return;
  }
  const fmt = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? "" : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad2(d.getMinutes())}`;
  };
  const para = (t) => escapeHtml(t).replace(/\n/g, "<br>");
  let h = "";
  list.forEach((r) => {
    h += `<div class="xp-item"><div class="xp-date">${fmt(r.date)}${r.paid ? " ・有料記事(一部のみ)" : ""}</div>`;
    if (r.title) h += `<div class="xp-title">${escapeHtml(r.title)}</div>`;
    if (r.summary) {
      // 長い文章: 要約を出し、全文は「全文を開く」で
      h += `<div class="xp-sum">${para(r.summary)}</div>`;
      if (r.point) h += `<div class="xp-meta">要点: ${escapeHtml(r.point)}</div>`;
      if (r.policy) h += `<div class="xp-meta">行動方針: ${escapeHtml(r.policy)}</div>`;
      if (r.quote) h += `<div class="xp-meta">言葉: 「${escapeHtml(r.quote)}」</div>`;
      h += `<details class="xp-full"><summary>全文を開く</summary><div>${para(r.text)}</div></details>`;
    } else {
      // 短い文章は本文そのまま(長いのに要約がまだのものは「要約待ち」)
      h += `<div class="xp-text">${para(r.text)}</div>`;
      if (r.long) h += `<div class="xp-meta">(要約待ち)</div>`;
    }
    h += `<a class="xp-link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${kind === "x" ? "Xで開く" : "noteで開く(スキはここで)"}</a></div>`;
  });
  body.innerHTML = h;
}

// 下の1行「次 12/5(土) 振り返り ・ 朝の巡回 ✓」の文字を作る
function nextScheduleText() {
  const n = nextScheduled();
  const md = `${n.date.getMonth() + 1}/${n.date.getDate()}(${WEEK_JA[n.date.getDay()]})`;
  const title = n.title.replace(/^週の/, "").replace(/\(.*\)$/, "").replace("規格外さん巡回", "月の巡回");
  const mark = patrolMark();
  return `次 ${md} ${title}${mark ? ` ・ 朝の巡回 ${mark}` : ""}`;
}

// 巡回の印: 動いていれば ✓、止まった・抜けたら ⚠。記録が読めなければ ""
function patrolMark() {
  const list = [xPatrol, notePatrol].filter((p) => p);
  if (!list.length) return "";
  const bad = list.some((p) => p.last_status && !String(p.last_status).startsWith("ok"));
  if (bad || patrolMissing(new Date(), todayStr())) return "⚠";
  return "✓";
}

// ---------- 画面 ----------

// 下の1行(押すと開く／閉じる)と、開いているときだけ出す巡回のくわしい行
function nextFootHtml() {
  let h =
    `<button type="button" class="next-foot" id="nextFootBtn">` +
    `<span>${escapeHtml(nextScheduleText())}</span><span class="next-close">${nextOpen ? "▲" : "▼"}</span></button>`;
  if (nextOpen) h += patrolRowsHtml("next-xp-in");
  return h;
}

function bindNextFoot(box) {
  bindPatrolButtons(box);
  document.getElementById("nextFootBtn").addEventListener("click", () => {
    nextOpen = !nextOpen;
    renderNext();
  });
}

function renderNext() {
  const box = document.getElementById("nextCard");
  if (!box) return;
  renderTreePulse();
  renderAnalysisBoxes();
  const t = nextTasks[0];
  if (!t) {
    box.className = "card next-card none";
    box.innerHTML =
      `<div class="next-none-row"><span class="next-label">次にやること</span><span class="next-none">今はありません ✓</span></div>` +
      nextFootHtml();
    bindNextFoot(box);
    return;
  }
  const st = nextState();
  const doneCount = Math.min(st.step[t.id] || 0, t.steps.length);
  const rest = nextTasks.length - 1;
  const today = todayStr();
  const when = t.due === today ? "今日すること" : t.due < today ? "やり忘れ" : "次にやること";
  const label = `${ROLE_LABEL[t.role] || "お知らせ"} / ${when}`;
  let html =
    `<button class="next-head" id="nextHeadBtn" aria-expanded="${nextOpen}">` +
    `<span class="next-label"><span>${label}</span>${rest ? `<span class="next-rest">ほか${rest}つ</span>` : ""}</span>` +
    `<span class="next-row"><span class="next-title">${escapeHtml(t.title)}</span>` +
    `<span class="next-prog">${doneCount}/${t.steps.length} ${nextOpen ? "▲" : "▼"}</span></span>` +
    `</button>`;
  if (nextOpen) {
    html += `<ol class="next-steps">`;
    t.steps.forEach((step, i) => {
      if (i < doneCount) {
        html += `<li class="done">✓ ${stepHtml(step.text)}</li>`;
      } else if (i === doneCount) {
        html += `<li class="cur"><div>${stepHtml(step.text)}</div><div class="next-btns">`;
        if (step.act) html += `<button class="next-act" id="nextActBtn">${escapeHtml(step.act[0])}</button>`;
        html += `<button class="next-ok" id="nextOkBtn">できた ✓</button></div></li>`;
      }
    });
    const left = t.steps.length - doneCount - 1;
    html += `</ol>`;
    if (left > 0) html += `<div class="next-left">このあと ${left} 手順</div>`;
    if (doneCount > 0) html += `<button class="next-back" id="nextBackBtn">1つ戻す</button>`;
    // ほかにやること(待っている作業の一覧)。実行日が今日のものは頭に「今日」
    if (rest) {
      html += `<div class="next-queue"><div class="next-queue-h">ほかにやること(${rest}つ)</div><ul>`;
      nextTasks.slice(1).forEach((q) => {
        html += `<li>${q.due === today ? `<b class="next-q-today">今日</b>` : ""}${escapeHtml(q.title)}</li>`;
      });
      html += `</ul></div>`;
    }
  }
  html += nextFootHtml();
  box.className = "card next-card";
  box.innerHTML = html;
  bindNextFoot(box);

  document.getElementById("nextHeadBtn").addEventListener("click", () => {
    nextOpen = !nextOpen;
    renderNext();
  });
  const cur = t.steps[doneCount];
  const actBtn = document.getElementById("nextActBtn");
  if (actBtn && cur && cur.act) actBtn.addEventListener("click", cur.act[1]);
  const okBtn = document.getElementById("nextOkBtn");
  if (okBtn) okBtn.addEventListener("click", () => stepDone(t));
  const backBtn = document.getElementById("nextBackBtn");
  if (backBtn) backBtn.addEventListener("click", () => {
    const s = nextState();
    s.step[t.id] = Math.max(0, (s.step[t.id] || 0) - 1);
    saveNextState(s);
    renderNext();
  });
}

// 手順を1つ終えた。全部終えたら、その作業を「終わった」にして次の作業へ
function stepDone(t) {
  const s = nextState();
  const n = (s.step[t.id] || 0) + 1;
  if (n >= t.steps.length) {
    s.done[t.id] = todayStr();
    delete s.step[t.id];
    nextTasks = nextTasks.filter((x) => x.id !== t.id);
    nextOpen = false;
  } else {
    s.step[t.id] = n;
  }
  saveNextState(s);
  renderNext();
}

// GitHubを読み直して出し直す(保存のあとにも呼ぶ)
async function refreshNext() {
  try {
    nextTasks = await collectNextTasks();
  } catch (e) {
    console.error(e);
  }
  renderNext();
}

// 開いたとき・アプリに戻ってきたときに読み直す
window.addEventListener("load", refreshNext);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshNext();
});
