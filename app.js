// 日記×自己分析 - アプリ本体
// ①日記タブ(天気・月齢つき)。振り返りは review.js、目標は goal.js、分析は analysis.js
const SETTINGS_KEY = "shinkaronDiarySettings";
const BEING_KEY = "sdlBeing"; // ありたい姿(目標タブができるまで、この端末に保存)
const DRAFT_KEY = "sdlDraft"; // 書きかけの日記(この端末だけ)

const CATEGORY_ORDER = [
  "1. 基本の振り返り",
  "2. 自己躾け",
  "3. 理想と現実のギャップ",
  "4. 言語化・構造化",
  "5. コミットメント",
];

// 規格外さんの行動方針(Xの本人の投稿 2026-11-07～11-24 の68件から抜き出した10個)
const POLICIES = [
  "未来の自分に贈り物をする(波及効果の高いものから)",
  "小さく攻める(土台は守る)",
  "すぐに見返りを求めない",
  "くり返すことは仕組みにする・小さな作業を用意する",
  "失敗は、次に変える点だけを読み取る",
  "借り物の目標を持たない",
  "相手に誠実に(断りやすい頼み方・返事をする・褒める・けなさない)",
  "知っているより、やっている",
  "お金と正面から向き合う",
  "言葉にして残す",
];

let hint = null; // 今出している書き始めのヒント { cat, text }
let viewCache = null; // GitHubから読んだ日記ファイル { content }
let currentViewDate = null;
let wx = null; // 天気の部品
let timeTouched = false; // 日時を手で変えたか
let dayAct = ""; // 今日は動けたか "動けた" / "動けなかった" / ""
let trialChecks = {}; // 試すことのチェック 項目のキー → "1"〜"5"(5段階)
let trialNotes = {}; // 試すことのひとこと 項目のキー → 文
let trialItems = []; // チェックする「試すこと」 [{ key, kind: "prev"|"week", date, text }]
let weekTrialCache = {}; // 振り返りのキー → 次の週で試すこと(1行=1項目の配列。何度も読みに行かないように)

// ---------- ユーティリティ ----------

function pad2(n) {
  return String(n).padStart(2, "0");
}

function dateKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayStr() {
  return dateKey(new Date());
}

function timeStr() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// datetime-local の入力欄に入れる形(2026-11-24T21:30)
function localDateTimeValue(d) {
  return `${dateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary);
}

function b64DecodeUnicode(b64) {
  const binary = atob(b64.replace(/\n/g, ""));
  const bytes = new Uint8Array([...binary].map((c) => c.charCodeAt(0)));
  return new TextDecoder("utf-8").decode(bytes);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setStatus(msg) {
  document.getElementById("status").textContent = msg;
}

// 端末への保存(使えないときも止まらないように)
function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    /* 保存できなくても続ける */
  }
}

// ---------- 誕生年と振り返る曜日(この端末だけに保存。GitHubには送らない) ----------
const BIRTH_KEY = "sdlBirthYear"; // 誕生年(西暦)
const WEEKEND_KEY = "sdlWeekEnd"; // 振り返る曜日 = 週の最後の日(0=日 … 6=土)
const WEEK_NAMES = "日月火水木金土";

function birthYear() {
  const n = Number(lsGet(BIRTH_KEY));
  return n >= 1900 && n <= 2100 ? n : 0;
}

// 「2036年・62歳」(誕生年がなければ「2036年」)
function yearAgeText(year) {
  const b = birthYear();
  return b ? `${year}年・${year - b}歳` : `${year}年`;
}

function weekEndDow() {
  const v = lsGet(WEEKEND_KEY);
  const n = v == null || v === "" ? 0 : Number(v);
  return n >= 0 && n <= 6 ? n : 0;
}

// 振り返る曜日を GitHub の analysis/settings.json にも保存する(PCの週の分析 week.py がこれを読む)
// 送った値は端末に覚えておき、変わったときだけ送る(アプリを開いたときにも確かめる)
const WEEKEND_SYNC_KEY = "sdlWeekEndSynced";
async function syncWeekEnd() {
  const dow = weekEndDow();
  if (lsGet(WEEKEND_SYNC_KEY) === String(dow)) return;
  try {
    const s = loadSettings();
    if (!hasSettings(s)) return;
    const path = "analysis/settings.json";
    const cur = await githubGetFile(s, path);
    let data = {};
    try {
      data = cur.content ? JSON.parse(cur.content) : {};
    } catch (e) {
      data = {};
    }
    if (data.weekEnd !== dow) {
      data.weekEnd = dow;
      await githubPutFile(s, path, JSON.stringify(data, null, 2) + "\n", cur.sha, `設定: 振り返る曜日を${WEEK_NAMES[dow]}曜に`);
    }
    lsSet(WEEKEND_SYNC_KEY, String(dow));
  } catch (e) {
    /* 送れなくても、次に開いたときにもう一度 */
  }
}

// 設定画面: 誕生年の欄と、曜日のボタン
function renderProfileSettings() {
  const inp = document.getElementById("birthInput");
  if (inp) inp.value = birthYear() || "";
  document.querySelectorAll("#weekEndSeg .seg-btn").forEach((b) => b.classList.toggle("on", Number(b.dataset.dow) === weekEndDow()));
}

// 誕生年・曜日を変えたら、関係する表示を出し直す
function refreshProfileViews() {
  if (typeof reviewWeek !== "undefined") reviewWeek = null; // 振り返りの週を選び直す
  if (typeof goalData !== "undefined" && goalData && typeof renderGoalTab === "function") renderGoalTab();
  if (typeof renderGoalChain === "function") renderGoalChain();
  if (typeof renderAgeLabels === "function") renderAgeLabels();
  if (typeof refreshNext === "function") refreshNext();
}

function initProfileSettings() {
  const seg = document.getElementById("weekEndSeg");
  if (seg && !seg.children.length) {
    [...WEEK_NAMES].forEach((w, i) => {
      const b = document.createElement("button");
      b.className = "seg-btn";
      b.dataset.dow = i;
      b.textContent = w;
      b.addEventListener("click", () => {
        lsSet(WEEKEND_KEY, String(i));
        renderProfileSettings();
        refreshProfileViews();
        syncWeekEnd(); // PCの週の分析が読めるように、GitHubにも保存する
      });
      seg.appendChild(b);
    });
  }
  const inp = document.getElementById("birthInput");
  if (inp) {
    inp.addEventListener("input", () => {
      const n = Number(inp.value);
      if (n >= 1900 && n <= 2100) lsSet(BIRTH_KEY, String(n));
      else if (!inp.value) lsRemove(BIRTH_KEY);
      else return; // 4けたになるまで待つ
      refreshProfileViews();
    });
  }
  renderProfileSettings();
}

function lsRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (e) {
    /* 何もしない */
  }
}

// ---------- 設定 ----------

function loadSettings() {
  const raw = lsGet(SETTINGS_KEY);
  try {
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function saveSettingsToStorage(s) {
  lsSet(SETTINGS_KEY, JSON.stringify(s));
}

function hasSettings(s) {
  return !!(s && s.pat && s.owner && s.repo);
}

const SETTING_INPUTS = ["patInput", "ownerInput", "repoInput", "branchInput", "pathInput"];
let settingsUnlocked = false; // 「設定を変更する」を押して、書き換えられる状態か

function openSettings() {
  const s = loadSettings() || {};
  document.getElementById("patInput").value = s.pat || "";
  document.getElementById("ownerInput").value = s.owner || "";
  document.getElementById("repoInput").value = s.repo || "";
  document.getElementById("branchInput").value = s.branch || "main";
  document.getElementById("pathInput").value = diaryFilePath(s);
  setPatVisible(false);
  renderThemeList(); // 見た目は、変更ボタンを押さなくても選べる
  // まだ設定がないときだけ、最初から書き換えられる
  setSettingsLock(!hasSettings(s));
  document.getElementById("settingsMsg").textContent = "";
  document.getElementById("settings-panel").classList.add("open");
  document.getElementById("main-panel").classList.add("hidden");
}

// unlocked=true で書き換えられる。false のときは見る・コピーだけ
function setSettingsLock(unlocked) {
  settingsUnlocked = unlocked;
  SETTING_INPUTS.forEach((id) => (document.getElementById(id).readOnly = !unlocked));
  document.getElementById("unlockSettingsBtn").style.display = unlocked ? "none" : "block";
  document.getElementById("unlockConfirm").classList.remove("open");
  document.getElementById("saveSettingsBtn").textContent = unlocked ? "保存して閉じる" : "閉じる";
}

// トークンの表示・非表示(変更ボタンを押さなくても使える)
function setPatVisible(show) {
  document.getElementById("patInput").type = show ? "text" : "password";
  document.getElementById("patShowBtn").textContent = show ? "隠す" : "表示";
}

async function copyPat() {
  const msg = document.getElementById("settingsMsg");
  const v = document.getElementById("patInput").value;
  if (!v) {
    msg.textContent = "トークンが入っていません";
    return;
  }
  try {
    await navigator.clipboard.writeText(v);
  } catch (e) {
    // 古い端末向け: 一時的な欄を選んでコピー
    const t = document.createElement("textarea");
    t.value = v;
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
  msg.textContent = "トークンをコピーしました";
}

function settingsFromForm() {
  return {
    pat: document.getElementById("patInput").value.trim(),
    owner: document.getElementById("ownerInput").value.trim(),
    repo: document.getElementById("repoInput").value.trim(),
    branch: document.getElementById("branchInput").value.trim() || "main",
    path: document.getElementById("pathInput").value.trim() || "diary/日記.md",
  };
}

function closeSettings() {
  document.getElementById("settings-panel").classList.remove("open");
  document.getElementById("main-panel").classList.remove("hidden");
  setPatVisible(false);
  if (!settingsUnlocked) return; // 変更していないときは、保存も読み直しもしない
  saveSettingsToStorage(settingsFromForm());
  setSettingsLock(false);
  viewCache = null;
  weekTrialCache = {};
  loadLookback();
  loadTrialChecks();
  // 新しいトークンで、ありたい姿も読み直す(goal.js)
  if (typeof loadGoals === "function") loadGoals().catch(() => {});
}

// 右上の ✕: 保存しないで閉じる(見た目と効果音は押した時点で変わっている)
function closeSettingsNoSave() {
  document.getElementById("settings-panel").classList.remove("open");
  document.getElementById("main-panel").classList.remove("hidden");
  setPatVisible(false);
  if (settingsUnlocked && hasSettings(loadSettings())) setSettingsLock(false);
}

// ---------- タブ ----------

function showTab(name) {
  // 開いているタブを <html> に書いておく(カラフルの見た目で、タブの色に変えるため)
  document.documentElement.dataset.tab = name;
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === name);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === "tab-" + name);
  });
  // 振り返りタブを開いたら、その週の日記を読み直す(review.js)
  if (name === "review" && typeof openReviewTab === "function") openReviewTab();
  // 目標タブを開いたら、GitHubの目標を読み直す(goal.js)
  if (name === "goal" && typeof openGoalTab === "function") openGoalTab();
  // 分析タブを開いたら、日記を読み直して数える(analysis.js)
  if (name === "analysis" && typeof openAnalysisTab === "function") openAnalysisTab();
  // 分析の確認ボタン(振り返り・目標)を、開いた週・月に合わせる(next.js)
  if (typeof renderAnalysisBoxes === "function") renderAnalysisBoxes();
}

// ---------- ありたい姿と今日の行動方針 ----------

function renderBeing() {
  const text = lsGet(BEING_KEY) || "";
  const el = document.getElementById("beingText");
  el.textContent = text || "(まだありません。✏️ を押して書く)";
  el.classList.toggle("empty", !text);
}

// ✏️ は目標タブを開く(ありたい姿は目標タブで書き、GitHubに保存する)
function startEditBeing() {
  showTab("goal");
  document.getElementById("tab-goal").scrollIntoView({ behavior: "smooth" });
}

// 日付で決まるので、同じ日は同じ方針が出る
function todayPolicy() {
  const d = new Date();
  const dayNo = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  return POLICIES[dayNo % POLICIES.length];
}

// ---------- 書き始めのヒント(質問を1つ) ----------

// 「基本の振り返り」を半分の確率で、残りはほかの4項目から出す
function pickHint() {
  const basic = QUESTIONS.filter((q) => q.cat === CATEGORY_ORDER[0]);
  const others = QUESTIONS.filter((q) => q.cat !== CATEGORY_ORDER[0]);
  for (let i = 0; i < 10; i++) {
    const pool = Math.random() < 0.5 ? basic : others;
    const q = pool[Math.floor(Math.random() * pool.length)];
    if (!hint || q.text !== hint.text) return q;
  }
  return QUESTIONS[0];
}

function renderHint() {
  document.getElementById("hintCat").textContent = hint.cat;
  document.getElementById("hintText").textContent = hint.text;
}

function nextHint() {
  hint = pickHint();
  document.getElementById("hintAnswer").value = "";
  renderHint();
  saveDraft();
}

function openBrowseModal() {
  const listEl = document.getElementById("browseList");
  listEl.innerHTML = "";
  CATEGORY_ORDER.forEach((cat) => {
    const title = document.createElement("div");
    title.className = "browse-cat-title";
    title.textContent = cat;
    listEl.appendChild(title);
    QUESTIONS.filter((q) => q.cat === cat).forEach((q) => {
      const btn = document.createElement("button");
      btn.className = "browse-q-item";
      btn.textContent = q.text;
      btn.addEventListener("click", () => {
        hint = q;
        document.getElementById("hintAnswer").value = "";
        renderHint();
        saveDraft();
        closeBrowseModal();
      });
      listEl.appendChild(btn);
    });
  });
  document.getElementById("browse-modal").classList.add("open");
}

function closeBrowseModal() {
  document.getElementById("browse-modal").classList.remove("open");
}

// ---------- 書きかけの保存(この端末だけ) ----------

function saveDraft() {
  const draft = {
    title: document.getElementById("titleInput").value,
    body: document.getElementById("bodyInput").value,
    answer: document.getElementById("hintAnswer").value,
    trial: document.getElementById("trialInput").value,
    condition: document.getElementById("conditionSelect").value,
    sleep: document.getElementById("sleepInput").value,
    act: dayAct,
    checks: trialChecks,
    notes: trialNotes,
    hint,
  };
  lsSet(DRAFT_KEY, JSON.stringify(draft));
}

function restoreDraft() {
  let d = null;
  try {
    d = JSON.parse(lsGet(DRAFT_KEY) || "null");
  } catch (e) {
    d = null;
  }
  if (!d) return false;
  document.getElementById("titleInput").value = d.title || "";
  document.getElementById("bodyInput").value = d.body || "";
  document.getElementById("hintAnswer").value = d.answer || "";
  document.getElementById("trialInput").value = d.trial || "";
  document.getElementById("conditionSelect").value = d.condition || "";
  document.getElementById("sleepInput").value = d.sleep || "";
  dayAct = d.act || "";
  trialChecks = d.checks || {};
  // 前の形(できた/できなかった)の下書きは、5と1に読みかえる
  Object.keys(trialChecks).forEach((k) => {
    if (trialChecks[k] === "できた") trialChecks[k] = "5";
    if (trialChecks[k] === "できなかった") trialChecks[k] = "1";
  });
  trialNotes = d.notes || {};
  if (d.hint && d.hint.text) hint = d.hint;
  return true;
}

function clearForm() {
  ["titleInput", "bodyInput", "hintAnswer", "trialInput", "sleepInput"].forEach((id) => {
    document.getElementById(id).value = "";
  });
  document.getElementById("conditionSelect").value = "";
  dayAct = "";
  trialChecks = {};
  trialNotes = {};
  renderActButtons();
  lsRemove(DRAFT_KEY);
  timeTouched = false;
  setWhen(new Date());
}

// 日時を入れる(隠した whenInput と、見えている日付・時刻の欄の両方)
function setWhen(d) {
  const v = localDateTimeValue(d); // 2026-11-25T21:30
  document.getElementById("whenInput").value = v;
  document.getElementById("whenDate").value = v.slice(0, 10);
  document.getElementById("whenTime").value = v.slice(11, 16);
}

// ---------- 今日は動けた？ ----------

function renderActButtons() {
  const g = document.getElementById("actGoodBtn");
  const b = document.getElementById("actBadBtn");
  g.className = "rv-mark" + (dayAct === "動けた" ? " on good" : "");
  b.className = "rv-mark" + (dayAct === "動けなかった" ? " on bad" : "");
}

function setAct(v) {
  dayAct = dayAct === v ? "" : v; // もう一度押すと取り消し
  renderActButtons();
  saveDraft();
}

// ---------- 試すことのチェック(前の日の分と、今週の分) ----------

// "2026-11-25" から n 日ずらした日付
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return dateKey(new Date(y, m - 1, d + n));
}

// 入力欄の日時から、日記の日付を出す
function entryDate() {
  const when = new Date(document.getElementById("whenInput").value);
  return isNaN(when.getTime()) ? todayStr() : dateKey(when);
}

// 振り返りの「## 6. 次の週で試すこと」の中身を取り出す
function parseNextTrial(text) {
  const m = (text || "").replace(/\r\n/g, "\n").match(/^## 6\. 次の週で試すこと\n([\s\S]*?)(?=\n## |(?![\s\S]))/m); // 次の見出しか、ファイルの終わりまで
  if (!m) return [];
  // 1行に1つ。「- 」が付いていれば外す
  return m[1].split("\n").map((l) => l.trim().replace(/^[-*]\s+/, "")).filter((l) => l && l !== "(なし)");
}

async function loadTrialChecks() {
  const card = document.getElementById("trialCheckCard");
  const settings = loadSettings();
  if (!hasSettings(settings)) {
    card.style.display = "none";
    return;
  }
  try {
    const content = await loadDiary(false);
    const dateStr = entryDate();
    const blocks = parseDayBlocks(content).blocks;
    const items = [];

    // 前の日の「試すこと」(この日より前で、まだ点を付けていない試すことがある一番新しい日。7日前まで)
    // その日より後・この日より前の日記で一度点を付けたものは出さない(この日に付けた点は出す)
    const recent = blocks
      .filter((b) => b.date < dateStr && b.date >= addDays(dateStr, -7))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    for (const b of recent) {
      const tries = [...b.lines.join("\n").matchAll(/^- \*\*試すこと:\*\*\s*(.+)$/gm)].map((x, i) => ({ i, text: x[1].trim() }));
      if (!tries.length) continue;
      const laterText = recent
        .filter((o) => o.date > b.date)
        .map((o) => o.lines.join("\n"))
        .join("\n");
      const open = tries.filter((t) => !laterText.includes(`(${b.date}「${t.text}」)`)); // 結果の行は「2(2026-12-02「早寝」)」の形
      if (!open.length) continue;
      open.forEach((t) => {
        items.push({ key: `p#${b.date}#${t.i}`, kind: "prev", date: b.date, idx: t.i, text: t.text });
      });
      break;
    }

    // 今週試すこと(前の週の振り返りで決めたもの)
    if (typeof weekKeyOf === "function") {
      const [y, m, d] = dateStr.split("-").map(Number);
      const key = weekKeyOf(new Date(y, m - 1, d - 7)); // 1つ前の週(振り返る曜日で区切る)
      if (!(key in weekTrialCache)) {
        const { content: rv } = await githubGetFile(settings, `analysis/review/${key}.md`);
        weekTrialCache[key] = parseNextTrial(rv);
      }
      // 1行=1項目。1つ目のキーは前と同じ(書きかけの点を引き継ぐ)
      (weekTrialCache[key] || []).forEach((text, i) => {
        items.push({ key: i ? `w#${key}#${i}` : `w#${key}`, kind: "week", date: key, idx: i, text });
      });
    }

    trialItems = items;
    renderTrialChecks(blocks.find((b) => b.date === dateStr));
  } catch (e) {
    console.error(e);
    card.style.display = "none";
  }
}

function renderTrialChecks(todayBlock) {
  const card = document.getElementById("trialCheckCard");
  const list = document.getElementById("trialCheckList");
  list.innerHTML = "";
  card.style.display = trialItems.length ? "block" : "none";
  if (typeof renderGoalLinks === "function") renderGoalLinks();
  renderSavedTrials(todayBlock); // 「明日へ」の保存済みの試すこと
  const todayText = todayBlock ? todayBlock.lines.join("\n") : "";
  trialItems.forEach((it) => {
    const box = document.createElement("div");
    box.className = "rv-trial";
    const label = it.kind === "week" ? "今週試すこと" : `${it.date.slice(5).replace("-", "/")} の試すこと`;
    // この日にもう記録してあれば、それも見せる
    const done = todayText
      .split("\n")
      .find((l) => l.includes("試すことの結果:**") && l.includes(`「${it.text}」`));
    const doneMark = done ? (done.match(/結果:\*\*\s*(できた|できなかった|[1-5])/) || ["", "記録あり"])[1] : "";
    const doneNote = done ? `<div class="snippet">この日は記録済み: ${escapeHtml(doneMark)}</div>` : "";
    box.innerHTML = `<div class="trial-line"><span><span class="cat-label">${escapeHtml(label)}</span> ${escapeHtml(it.text)}</span></div>${doneNote}`;
    if (trialEditKey === it.key) {
      // 直している最中: 1行の入力欄と[保存][やめる]
      box.querySelector(".trial-line").innerHTML = `<span class="cat-label">${escapeHtml(label)}</span>`;
      const ed = document.createElement("div");
      ed.className = "trial-edit-row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = it.text;
      const ok = document.createElement("button");
      ok.className = "reroll";
      ok.textContent = "保存";
      const cancel = document.createElement("button");
      cancel.className = "reroll";
      cancel.textContent = "やめる";
      const msg = document.createElement("div");
      msg.className = "snippet";
      ok.addEventListener("click", async () => {
        const v = inp.value.trim().replace(/\s*\n\s*/g, " ");
        if (!v) {
          msg.textContent = "空にはできません";
          return;
        }
        ok.disabled = cancel.disabled = true;
        msg.textContent = "保存中...";
        try {
          await saveTrialEdit(it, v);
          trialEditKey = null;
          if (typeof playSaveSound === "function") playSaveSound();
          await loadTrialChecks(); // 直した内容で出し直す
        } catch (e) {
          console.error(e);
          msg.textContent = "エラー: " + e.message;
          ok.disabled = cancel.disabled = false;
        }
      });
      cancel.addEventListener("click", () => {
        trialEditKey = null;
        renderTrialChecks(todayBlock);
      });
      ed.append(inp, ok, cancel);
      box.append(ed, msg);
      list.appendChild(box);
      setTimeout(() => inp.focus(), 0);
      return;
    }
    // 行を長押しすると、その場で直せる
    attachLongPress(box.querySelector(".trial-line"), () => {
      trialEditKey = it.key;
      renderTrialChecks(todayBlock);
    });
    // 5段階(1〜5の数字だけ)。もう一度押すと取り消し
    const row = document.createElement("div");
    row.className = "score-row";
    ["1", "2", "3", "4", "5"].forEach((v) => {
      const b = document.createElement("button");
      b.className = "score-btn" + (trialChecks[it.key] === v ? " on" : "");
      b.textContent = v;
      b.addEventListener("click", () => {
        trialChecks[it.key] = trialChecks[it.key] === v ? "" : v;
        saveDraft();
        renderTrialChecks(todayBlock);
      });
      row.appendChild(b);
    });
    box.appendChild(row);
    // ひとこと(書かなくてもよい)
    const note = document.createElement("input");
    note.type = "text";
    note.className = "trial-note";
    note.placeholder = "ひとこと(書かなくてもよい)";
    note.value = trialNotes[it.key] || "";
    note.addEventListener("input", () => {
      trialNotes[it.key] = note.value;
      saveDraft();
    });
    box.appendChild(note);
    list.appendChild(box);
  });
  addLongPressHint(list, trialItems.length > 0 && trialEditKey === null);
}

// 長押し(0.5秒)で onLong を呼ぶ。指が動いたら(スクロール)取りやめる
function attachLongPress(el, onLong) {
  el.classList.add("lp-target");
  let timer = null;
  let sx = 0;
  let sy = 0;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    el.classList.remove("lp-pressing");
  };
  el.addEventListener("pointerdown", (e) => {
    sx = e.clientX;
    sy = e.clientY;
    el.classList.add("lp-pressing");
    timer = setTimeout(() => {
      stop();
      onLong();
    }, 500);
  });
  el.addEventListener("pointermove", (e) => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop();
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((t) => el.addEventListener(t, stop));
  // 長押しで出る右クリックメニュー(コピーなど)を出さない
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

// 「長押しで直せます」の小さな案内を一覧の下に添える
function addLongPressHint(container, show) {
  if (!show) return;
  const hint = document.createElement("div");
  hint.className = "lp-hint";
  hint.textContent = "長押しで直せます";
  container.appendChild(hint);
}

// 「明日へ」: この日にもう保存した「試すこと」を出す(長押しで直せる)
let savedEditIdx = null; // 今直している行の番号

function renderSavedTrials(dayBlock) {
  const out = document.getElementById("savedTrialList");
  out.innerHTML = "";
  if (!dayBlock) return;
  const date = dayBlock.date;
  const texts = [...dayBlock.lines.join("\n").matchAll(/^- \*\*試すこと:\*\*\s*(.+)$/gm)].map((x) => x[1].trim());
  texts.forEach((text, idx) => {
    const box = document.createElement("div");
    box.className = "rv-trial";
    const it = { kind: "prev", date, idx, text };
    if (savedEditIdx === idx) {
      // 直している最中: 1行の入力欄と[保存][やめる]
      const ed = document.createElement("div");
      ed.className = "trial-edit-row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = text;
      const ok = document.createElement("button");
      ok.className = "reroll";
      ok.textContent = "保存";
      const cancel = document.createElement("button");
      cancel.className = "reroll";
      cancel.textContent = "やめる";
      const msg = document.createElement("div");
      msg.className = "snippet";
      ok.addEventListener("click", async () => {
        const v = inp.value.trim().replace(/\s*\n\s*/g, " ");
        if (!v) {
          msg.textContent = "空にはできません";
          return;
        }
        ok.disabled = cancel.disabled = true;
        msg.textContent = "保存中...";
        try {
          await saveTrialEdit(it, v);
          savedEditIdx = null;
          if (typeof playSaveSound === "function") playSaveSound();
          await loadTrialChecks(); // 直した内容で出し直す
        } catch (e) {
          console.error(e);
          msg.textContent = "エラー: " + e.message;
          ok.disabled = cancel.disabled = false;
        }
      });
      cancel.addEventListener("click", () => {
        savedEditIdx = null;
        renderSavedTrials(dayBlock);
      });
      box.innerHTML = `<span class="cat-label">保存済み</span>`;
      ed.append(inp, ok, cancel);
      box.append(ed, msg);
      out.appendChild(box);
      setTimeout(() => inp.focus(), 0);
      return;
    }
    box.innerHTML = `<div class="trial-line"><span><span class="cat-label">保存済み</span> ${escapeHtml(text)}</span></div>`;
    // 行を長押しすると、その場で直せる
    attachLongPress(box.querySelector(".trial-line"), () => {
      savedEditIdx = idx;
      renderSavedTrials(dayBlock);
    });
    out.appendChild(box);
  });
  addLongPressHint(out, texts.length > 0 && savedEditIdx === null);
}

// 答え合わせの「試すこと」を、元のデータ(日記 または 振り返り)ごと書き直す
let trialEditKey = null; // 今直している項目のキー

async function saveTrialEdit(it, newText) {
  const s = loadSettings();
  if (it.kind === "prev") {
    // 前の日の日記の、idx 番目の「- **試すこと:**」の行を書き換える
    const path = diaryFilePath(s);
    const { content, sha } = await githubGetFile(s, path);
    let found = false;
    const next = updateDayBlock(content || "", it.date, (b) => {
      let n = -1;
      return b
        .split("\n")
        .map((l) => {
          if (!/^- \*\*試すこと:\*\*/.test(l)) return l;
          n++;
          if (n !== it.idx) return l;
          found = true;
          return `- **試すこと:** ${newText}`;
        })
        .join("\n");
    });
    if (!found) throw new Error("元の行が見つかりません(ほかで直された可能性があります)");
    await githubPutFile(s, path, next, sha, `diary: ${it.date} 試すことを修正`);
    viewCache = { content: next };
  } else {
    // 前の週の振り返りの「## 6. 次の週で試すこと」の idx 番目の行を書き換える
    const path = `analysis/review/${it.date}.md`;
    const { content, sha } = await githubGetFile(s, path);
    const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
    const h = lines.findIndex((l) => /^## 6\. 次の週で試すこと/.test(l));
    let j = h + 1;
    let n = -1;
    for (; h !== -1 && j < lines.length && !lines[j].startsWith("## "); j++) {
      if (lines[j].trim() && lines[j].trim() !== "(なし)" && ++n === (it.idx || 0)) break;
    }
    if (h === -1 || j >= lines.length || lines[j].startsWith("## ")) {
      throw new Error("振り返りの「次の週で試すこと」が見つかりません");
    }
    const mark = (lines[j].match(/^\s*[-*]\s+/) || [""])[0]; // 「- 」が付いていれば残す
    lines[j] = mark + newText;
    await githubPutFile(s, path, lines.join("\n"), sha, `review: ${it.date} 今週試すことを修正`);
    if (weekTrialCache[it.date]) weekTrialCache[it.date][it.idx || 0] = newText;
  }
}

// 保存する日記に書く、チェックの結果の行
// 形: 「- **試すことの結果:** 4(2026-11-30「試すこと」) ひとこと」。数字かひとことの、どちらかがあれば書く
function trialResultLines() {
  return trialItems
    .filter((it) => trialChecks[it.key] || (trialNotes[it.key] || "").trim())
    .map((it) => {
      const score = trialChecks[it.key] || "";
      const note = (trialNotes[it.key] || "").trim().replace(/\s*\n\s*/g, " ");
      const tail = note ? " " + note : "";
      return it.kind === "week"
        ? `- **今週試すことの結果:** ${score}(「${it.text}」)${tail}`
        : `- **試すことの結果:** ${score}(${it.date}「${it.text}」)${tail}`;
    });
}

// ---------- 天気と月齢 ----------

function mountWeather() {
  if (!window.JmaWeather) return;
  try {
    wx = JmaWeather.mount({
      target: document.getElementById("wxHere"),
      storagePrefix: "sdlWx", // このアプリ用の保存の名前
      defaultPoint: "21323", // 現在地が取れないときは胆振地方(気温は室蘭)
    });
  } catch (e) {
    console.error(e);
    wx = null;
  }
}

// 保存する日記に書く「天気」と「月齢」の行を作る(1行に短くまとめる)
// 例: - 天気: 雪 0℃/-4℃ 40% 石狩 ・ 月齢: 15.3 満月
function weatherLines(dateStr) {
  if (!window.JmaWeather) return [];
  const now = Date.now();
  const isToday = dateStr === todayStr();
  let wxText = "";
  let moonText = "";

  // 天気は、今日の日記のときだけ記録する(予報なので、過去の日には使えない)
  if (isToday && wx) {
    try {
      const d = wx.data();
      if (d && d.weathers && d.weathers.length) {
        const t = JmaWeather.days(d, now)[0];
        const parts = [];
        // 天気は最初の一語だけ(「雪 で ふぶく …」→「雪」)
        if (t.text) parts.push(t.text.trim().split(/[\s　]+/)[0]);
        // 気温は「最高/最低」
        if (t.max != null || t.min != null) {
          const hi = t.max != null ? `${t.max}℃` : "―";
          const lo = t.min != null ? `${t.min}℃` : "―";
          parts.push(`${hi}/${lo}`);
        }
        // 降水確率は % だけ
        const pop = t.popsNow && t.popsNow[0] ? t.popsNow[0].v : null;
        if (pop !== null && pop !== "") parts.push(`${pop}%`);
        // 地方名は短く(「石狩地方」→「石狩」)
        if (d.areaName) parts.push(String(d.areaName).replace(/地方$/, ""));
        const old = now - Date.parse(d.fetchedAt) > 3 * 3600 * 1000;
        if (old) parts.push("※古い予報");
        wxText = parts.join(" ");
      }
    } catch (e) {
      console.error(e);
    }
  }

  // 月齢は計算なので、いつでも出せる(その日の日時で計算)。名前だけ残す
  try {
    const when = new Date(document.getElementById("whenInput").value);
    const ms = isNaN(when.getTime()) ? now : when.getTime();
    const m = JmaWeather.moon(ms);
    moonText = `${m.age} ${m.name}`;
  } catch (e) {
    console.error(e);
  }

  if (wxText && moonText) return [`- 天気: ${wxText} ・ 月齢: ${moonText}`];
  if (wxText) return [`- 天気: ${wxText}`];
  if (moonText) return [`- 月齢: ${moonText}`];
  return [];
}

// ---------- 日記ファイル(1ファイル運用) ----------

function buildSkeleton(dateStr) {
  const year = dateStr.slice(0, 4);
  return `# ${dateStr} の日記\n\n---\nタグ: #日記 #${year} #自己分析\n`;
}

// 設定のpathは「ファイルのパス」。旧設定(フォルダ名のみ)の場合は 日記.md を補う
function diaryFilePath(settings) {
  const p = ((settings && settings.path) || "diary").trim();
  return p.endsWith(".md") ? p : `${p.replace(/\/+$/, "")}/日記.md`;
}

// 「# YYYY-MM-DD の日記」から次の「# 」見出し(=次の日)の手前までを1日分とする
function getDayBlock(lines, dateStr) {
  const heading = `# ${dateStr} の日記`;
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("# ")) {
      end = i;
      break;
    }
  }
  return { start, end };
}

// 指定日のブロックだけを transformFn で書き換えて、ファイル全体を返す。
// その日のブロックが無ければ新しく作り、日付の新しい順になる位置に置く。
function updateDayBlock(fullContent, dateStr, transformFn) {
  const parsed = parseDayBlocks(fullContent || "");
  const idx = parsed.blocks.findIndex((b) => b.date === dateStr);
  if (idx === -1) {
    const text = transformFn(buildSkeleton(dateStr));
    parsed.blocks.push({ date: dateStr, lines: text.replace(/\n+$/, "").split("\n") });
  } else {
    const text = transformFn(parsed.blocks[idx].lines.join("\n").replace(/\n+$/, ""));
    parsed.blocks[idx].lines = text.replace(/\n+$/, "").split("\n");
  }
  return buildDiaryFile(parsed.preamble, parsed.blocks);
}

// 日記ファイルを「日付ブロックの配列」に分解する
function parseDayBlocks(content) {
  const lines =
    content.trim() === "" ? [] : content.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const preamble = [];
  const blocks = [];
  let cur = null;
  for (const l of lines) {
    const m = l.match(/^# (\d{4}-\d{2}-\d{2}) の日記/);
    if (m) {
      cur = { date: m[1], lines: [l] };
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push(l);
    } else {
      preamble.push(l);
    }
  }
  return { preamble, blocks };
}

// 新しい日が上になるよう並べ直して1つの文字列にする
function buildDiaryFile(preamble, blocks) {
  const parts = [];
  if (preamble.join("").trim()) parts.push(preamble.join("\n").replace(/\n+$/, ""));
  blocks
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .forEach((b) => parts.push(b.lines.join("\n").replace(/\n+$/, "")));
  return parts.join("\n\n") + "\n";
}

function listDiaryDates(content) {
  return parseDayBlocks(content)
    .blocks.map((b) => b.date)
    .sort()
    .reverse();
}

function extractDayText(content, dateStr) {
  const lines = content.split("\n");
  const block = getDayBlock(lines, dateStr);
  if (!block) return "";
  return lines.slice(block.start, block.end).join("\n").trim();
}

// その日のブロックの「---(タグの行)」の手前に、見出しと中身を足す
function appendSectionBeforeTags(content, heading, block) {
  const lines = content.split("\n");
  let tagIdx = lines.findIndex((l) => l.startsWith("---"));
  if (tagIdx === -1) tagIdx = lines.length;
  const before = lines.slice(0, tagIdx);
  const after = lines.slice(tagIdx);
  if (before.length && before[before.length - 1].trim() !== "") before.push("");
  before.push(`## ${heading}`, block, "");
  return [...before, ...after].join("\n");
}

// 本文の中の「# 」「---」で始まる行は、日の区切りやタグの行と間違えるので、形を少し変える
function safeText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => {
      if (/^#\s/.test(l)) return "＃" + l.slice(1);
      if (/^---/.test(l)) return "ー" + l.slice(1);
      return l;
    })
    .join("\n")
    .trim();
}

// 日記を開いたまま別の日へ移すときの、見出し合わせ(編集の保存で使う)
function normalizeImportedDay(date, raw) {
  const lines = raw.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const heading = `# ${date} の日記`;
  if (lines[0] && lines[0].trim() === heading) {
    // そのまま
  } else if (lines[0] && lines[0].startsWith("# ")) {
    lines[0] = heading;
  } else {
    lines.unshift(heading, "");
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].startsWith("# ")) lines[i] = "#" + lines[i];
  }
  return lines.join("\n");
}

// ---------- GitHub API ----------

// 401/403 のときに、何をすればよいかを添える
function authHint(status) {
  if (status === 401) return "(トークンの期限切れか入力ミス。「私の日記」を長押しして、新しいトークンを入れてください)";
  if (status === 403) return "(トークンの権限不足。Contents を Read and write にしてください)";
  return "";
}

async function githubGetFile(settings, filePath) {
  const url = `https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/${filePath}?ref=${settings.branch}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${settings.pat}`,
      Accept: "application/vnd.github+json",
    },
    cache: "no-store",
  });
  if (res.status === 404) return { content: null, sha: null };
  if (!res.ok) throw new Error(`GitHub取得エラー: ${res.status}${authHint(res.status)}`);
  const data = await res.json();
  return { content: b64DecodeUnicode(data.content), sha: data.sha };
}

async function githubPutFile(settings, filePath, content, sha, message) {
  const url = `https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/${filePath}`;
  const body = { message, content: b64EncodeUnicode(content), branch: settings.branch };
  if (sha) body.sha = sha;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${settings.pat}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub保存エラー: ${res.status}${authHint(res.status)} ${errText}`);
  }
}

async function githubListFolder(settings, folderPath) {
  const url = `https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/${folderPath}?ref=${settings.branch}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${settings.pat}`,
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok) throw new Error(`一覧取得エラー: ${res.status}${authHint(res.status)}`);
  return res.json();
}

// 日記ファイルを読む(読んだものは覚えておき、検索や1年前の表示に使う)
async function loadDiary(force) {
  if (viewCache && !force) return viewCache.content;
  const settings = loadSettings();
  const { content } = await githubGetFile(settings, diaryFilePath(settings));
  viewCache = { content: content || "" };
  return viewCache.content;
}

// ---------- 保存 ----------

async function handleSave() {
  const settings = loadSettings();
  if (!hasSettings(settings)) {
    setStatus("先に設定(「私の日記」を長押し)を入力してください");
    openSettings();
    return;
  }

  const title = document.getElementById("titleInput").value.trim();
  const body = safeText(document.getElementById("bodyInput").value);
  const answer = safeText(document.getElementById("hintAnswer").value);
  // 試すことは1行に1つ。改行で分けた行が、それぞれ1項目になる
  const trials = document.getElementById("trialInput").value.split("\n").map((l) => l.trim()).filter(Boolean);
  const trial = trials.join(" ");
  const condition = document.getElementById("conditionSelect").value;
  const sleep = document.getElementById("sleepInput").value;

  const results = trialResultLines();
  if (!title && !body && !answer && !trial && !dayAct && !results.length) {
    setStatus("入力がありません");
    return;
  }
  // 試すことは2つまで(多いと一点集中できない)
  if (trials.length > TRIAL_LIMIT) {
    setStatus(`明日試すことは${TRIAL_LIMIT}つまでです。どれかを消してから保存してください`);
    document.getElementById("trialInput").focus();
    return;
  }

  // 日時(手で変えていなければ、保存した時刻)
  let when = new Date(document.getElementById("whenInput").value);
  if (!timeTouched || isNaN(when.getTime())) when = new Date();
  const dateStr = dateKey(when);
  const hm = `${pad2(when.getHours())}:${pad2(when.getMinutes())}`;

  const saveBtn = document.getElementById("saveBtn");
  saveBtn.disabled = true;
  setStatus("保存中...");

  try {
    // 1件分の中身を組み立てる
    const meta = weatherLines(dateStr);
    if (condition || sleep || dayAct) {
      const parts = [];
      if (condition) parts.push(`体調: ${condition}`);
      if (sleep) parts.push(`睡眠: ${sleep}時間`);
      if (dayAct) parts.push(`行動: ${dayAct}`);
      meta.push(`- ${parts.join("　")}`);
    }
    const chunks = [];
    if (meta.length) chunks.push(meta.join("\n"));
    if (body) chunks.push(body);
    if (answer && hint) {
      const a = answer.split("\n").join("\n    ");
      chunks.push(`- **Q:** ${hint.text}\n  - ${a}`);
    }
    if (results.length) chunks.push(results.join("\n"));
    if (trials.length) chunks.push(trials.map((t) => `- **試すこと:** ${t}`).join("\n"));
    const heading = `${hm} ${title || "(タイトルなし)"}`;
    const entry = chunks.join("\n\n");

    // 保存の直前にGitHubの最新を読み、その日のブロックだけを書き換える
    const filePath = diaryFilePath(settings);
    const { content, sha } = await githubGetFile(settings, filePath);
    // その日にもう保存した試すことと合わせて2つを超えるなら、古いほうと入れ替えるか聞く
    // 外したものは「- **外した試すこと:**」として記録に残す(数えない・参照はできる)
    const dayBlock = parseDayBlocks(content || "").blocks.find((b) => b.date === dateStr);
    const saved = dayBlock ? [...dayBlock.lines.join("\n").matchAll(/^- \*\*試すこと:\*\*\s*(.+)$/gm)].map((x) => x[1].trim()) : [];
    const over = trials.length ? saved.length + trials.length - TRIAL_LIMIT : 0;
    if (over > 0) {
      const drop = saved.slice(0, over);
      const ok = confirm(`明日試すことは${TRIAL_LIMIT}つまでです。\n保存済みの「${drop.join("」「")}」を外して、新しいものと入れ替えますか？`);
      if (!ok) {
        setStatus("保存をやめました(書いた内容は残っています)");
        return;
      }
    }
    const newContent = updateDayBlock(content || "", dateStr, (b) => {
      let n = 0;
      const kept = over > 0
        ? b.split("\n").map((l) => (/^- \*\*試すこと:\*\*/.test(l) && n++ < over ? l.replace("**試すこと:**", "**外した試すこと:**") : l)).join("\n")
        : b;
      return appendSectionBeforeTags(kept, heading, entry);
    });
    await githubPutFile(settings, filePath, newContent, sha, `diary: ${dateStr} ${hm}`);

    viewCache = { content: newContent };
    setStatus("保存しました ✓");
    if (typeof playSaveSound === "function") playSaveSound(); // 保存の音(sound.js)
    clearForm();
    nextHint();
    loadTrialChecks();
    // 保存したら「見返す」へ切り替え、画面の上に戻る
    setDiaryMode("read");
    document.getElementById("readSaved").textContent = "保存しました ✓";
    document.getElementById("tab-diary").scrollIntoView({ behavior: "smooth" });
    if (typeof refreshNext === "function") refreshNext(); // 「次にやること」を出し直す(next.js)
  } catch (e) {
    console.error(e);
    setStatus("エラー: " + e.message + "(書いた内容は消えていません)");
  } finally {
    saveBtn.disabled = false;
  }
}

// ---------- これまで(参照用。今取り組むものとは分けて、開いたときだけ見る) ----------
// 期間は 1か月・半年・1年 から選ぶ(この端末に保存。日記・振り返り・目標で共通)

const PAST_RANGE_KEY = "sdlPastRange";
const PAST_RANGES = [["1か月", 1], ["半年", 6], ["1年", 12]];
const TRIAL_LIMIT = 2; // 試すこと(日記・週)と月の目標は、それぞれ2つまで

function pastRangeMonths() {
  const v = Number(lsGet(PAST_RANGE_KEY));
  return PAST_RANGES.some(([, n]) => n === v) ? v : 1;
}

// 日付の文字列から、nか月前の日付の文字列
function monthsBefore(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return dateKey(new Date(y, m - 1 - n, d));
}

// 日記で付けた点を探す。行の形: 「- **試すことの結果:** 4(2026-11-30「試すこと」) ひとこと」
function trialScoreIn(content, date, text) {
  const lines = (content || "").split("\n").filter((l) => l.includes("**試すことの結果:**") && l.includes(`「${text}」`));
  const line = lines.find((l) => l.includes(`(${date}「`)) || lines[0];
  if (!line) return null;
  const m = line.match(/\*\*試すことの結果:\*\*\s*(できた|できなかった|[1-5])?[^)）]*[)）]?\s*(.*)$/);
  return m ? { score: m[1] || "", note: (m[2] || "").trim() } : null;
}

// 期間(from〜to)の日記の試すことと点を、新しい順に
function pastTrialList(content, from, to) {
  const out = [];
  parseDayBlocks(content || "")
    .blocks.filter((b) => b.date >= from && b.date <= to)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .forEach((b) => {
      // 入れ替えで外したものも、参照用に出す
      [...b.lines.join("\n").matchAll(/^- \*\*(外した)?試すこと:\*\*\s*(.+)$/gm)].forEach((x) => {
        const text = x[2].trim();
        out.push({ date: b.date, text, dropped: !!x[1], res: trialScoreIn(content, b.date, text) });
      });
    });
  return out;
}

// 期間を選ぶボタン(押すと onPick を呼ぶ)
function pastRangeButtons(onPick) {
  const seg = document.createElement("div");
  seg.className = "seg past-seg";
  PAST_RANGES.forEach(([label, n]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "seg-btn" + (pastRangeMonths() === n ? " on" : "");
    b.textContent = label;
    b.addEventListener("click", () => {
      lsSet(PAST_RANGE_KEY, String(n));
      onPick();
    });
    seg.appendChild(b);
  });
  return seg;
}

// <details> の中に「期間ボタン＋一覧」を出す。開いたときと期間を変えたときに作り直す
// makeRows(months) は、1行ずつの HTML の配列を返す(async でもよい)
function mountPast(detailsId, makeRows) {
  const box = document.getElementById(detailsId);
  if (!box) return;
  const body = box.querySelector(".past-body");
  const draw = async () => {
    if (!box.open) return;
    body.innerHTML = "";
    body.appendChild(pastRangeButtons(draw));
    const list = document.createElement("div");
    list.className = "past-list";
    list.textContent = "読み込み中...";
    body.appendChild(list);
    try {
      const rows = await makeRows(pastRangeMonths());
      list.innerHTML = rows.length ? rows.map((r) => `<div>${r}</div>`).join("") : "<span class='snippet'>この期間にはありません</span>";
    } catch (e) {
      list.innerHTML = `<span class='snippet'>読み込めませんでした(${escapeHtml(e.message)})</span>`;
    }
  };
  box.addEventListener("toggle", draw);
  box._redraw = draw; // 中身が変わったとき、開いていれば作り直す
}

function redrawPast(detailsId) {
  const box = document.getElementById(detailsId);
  if (box && box._redraw) box._redraw();
}

// 試すことの1行(日付・中身・点)
function pastTrialRow(t) {
  const [, m, d] = t.date.split("-").map(Number);
  const res = t.res && (t.res.score || t.res.note)
    ? `${t.res.score ? `<span class="rv-score">${escapeHtml(t.res.score)}</span> ` : ""}${escapeHtml(t.res.note || "")}`
    : `<span class='snippet'>${t.dropped ? "入れ替えで外した" : "点なし"}</span>`;
  return `<span class="cat-label">${m}/${d}</span> ${escapeHtml(t.text)}<div class="past-res">→ ${res}</div>`;
}

// 日記の答え合わせの下: 今答え合わせしている日より前の試すこと
mountPast("pastDiary", async (months) => {
  if (!hasSettings(loadSettings())) return [];
  const content = await loadDiary(false);
  const prev = trialItems.filter((x) => x.kind === "prev").map((x) => x.date).sort()[0];
  const to = addDays(prev || todayStr(), -1);
  return pastTrialList(content, monthsBefore(to, months), to).map(pastTrialRow);
});

// ---------- 1年前の今日 ----------

function oneYearAgo() {
  const d = new Date();
  const y = d.getFullYear() - 1;
  let m = d.getMonth();
  let day = d.getDate();
  if (m === 1 && day === 29) day = 28; // うるう日は2月28日にする
  return dateKey(new Date(y, m, day));
}

async function loadLookback() {
  const box = document.getElementById("lookbackBody");
  const btn = document.getElementById("lookbackOpenBtn");
  const target = oneYearAgo();
  document.getElementById("lookbackDate").textContent = shortDateJp(target);
  btn.style.display = "none";
  if (!hasSettings(loadSettings())) {
    box.textContent = "設定(「私の日記」を長押し)を入れると表示します";
    return;
  }
  box.textContent = "読み込み中...";
  try {
    const content = await loadDiary(false);
    const text = extractDayText(content, target);
    if (!text) {
      box.textContent = "この日の日記はまだありません";
      return;
    }
    const lines = text.split("\n").slice(1).join("\n").replace(/---[\s\S]*$/, "").replace(/^## /gm, "").trim();
    box.textContent = lines.length > 160 ? lines.slice(0, 160) + "…" : lines || "(空)";
    btn.style.display = "inline-block";
  } catch (e) {
    box.textContent = "読めませんでした: " + e.message;
  }
}

// ---------- 書く／見返す の切り替え ----------

let diaryMode = "write";

// mode: "write"(書く) / "read"(見返す)
function setDiaryMode(mode) {
  diaryMode = mode;
  document.getElementById("diaryWrite").style.display = mode === "write" ? "block" : "none";
  document.getElementById("diaryRead").style.display = mode === "read" ? "block" : "none";
  document.getElementById("modeWriteBtn").classList.toggle("on", mode === "write");
  document.getElementById("modeReadBtn").classList.toggle("on", mode === "read");
  if (mode === "write") document.getElementById("readSaved").textContent = "";
  if (mode === "read") loadReadView();
}

// 見返す画面の中身(1年前の今日・これまでの日記・Claudeのチェック)を読み込む
function loadReadView() {
  if (!hasSettings(loadSettings())) return;
  loadLookback();
  loadRecent();
  loadFeedbackPreview();
}

// 今日の日記(「## 時:分 タイトル」の行)があるか
function hasTodayEntry(content) {
  const block = parseDayBlocks(content || "").blocks.find((b) => b.date === todayStr());
  return !!block && block.lines.some((l) => l.startsWith("## "));
}

// 開いたときの画面を決める: 書きかけがある・今日まだ → 書く／今日書いた → 見返す
async function initDiaryMode(hasDraft) {
  if (hasDraft || !hasSettings(loadSettings())) {
    setDiaryMode("write");
    return;
  }
  try {
    const content = await loadDiary(false);
    setDiaryMode(hasTodayEntry(content) ? "read" : "write");
  } catch (e) {
    setDiaryMode("write");
  }
}

const WEEK_JP = ["日", "月", "火", "水", "木", "金", "土"];

// 「2026-12-01」→「12/01(火)」
function shortDateJp(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const md = `${dateStr.slice(5).replace("-", "/")}(${WEEK_JP[d.getDay()]})`;
  // 今年でなければ年も付ける
  return dateStr.slice(0, 4) === todayStr().slice(0, 4) ? md : `${dateStr.slice(0, 4)}/${md}`;
}

// これまでの日記: 新しい日から7日分。1日1行(日付・行動・タイトル)
async function loadRecent() {
  const out = document.getElementById("recentList");
  out.textContent = "読み込み中...";
  try {
    const content = await loadDiary(false);
    const blocks = parseDayBlocks(content)
      .blocks.slice()
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 7);
    out.innerHTML = "";
    if (!blocks.length) {
      out.textContent = "まだ日記がありません";
      return;
    }
    blocks.forEach((b) => {
      // 「## 21:30 タイトル」から時刻とタイトルを取り出す
      const heads = b.lines.filter((l) => l.startsWith("## ")).map((l) => l.slice(3).trim());
      const first = heads[0] || "";
      const time = (first.match(/^\d{1,2}:\d{2}/) || [""])[0];
      const titles = heads.map((h) => h.replace(/^\d{1,2}:\d{2}\s*/, "")).filter(Boolean);
      const act = (b.lines.join("\n").match(/行動: (動けた|動けなかった)/) || [])[1];
      const meta = [shortDateJp(b.date), time, act].filter(Boolean).join(" ・ ");
      const btn = document.createElement("button");
      btn.className = "recent-item";
      btn.innerHTML =
        `<span class="recent-meta">${escapeHtml(meta)}</span>` +
        `<span class="recent-title">${escapeHtml(titles.join(" / ") || "(タイトルなし)")}</span>`;
      btn.addEventListener("click", () => {
        openViewModalShell();
        showEntry(b.date);
      });
      out.appendChild(btn);
    });
  } catch (e) {
    out.textContent = "読めませんでした: " + e.message;
  }
}

// Claudeのチェック: feedback/ の一番新しいものの最初の数行
let latestFeedback = null;

// ---------- Claudeのチェックの並び順・表示 ----------
// ファイル名は2種類: 毎日「2026-12-02.md」、週の分析「2026-W48c.md」
// 名前のままだと「W」が数字より後ろに並び、週の分析が一番新しく見えてしまうので、日付に直して比べる

const CHECK_PC_FROM = "2026-12-22"; // この日から毎日のチェックはPCが翌朝6時に作る(クラウド版をやめるため)

function isWeeklyFeedback(name) {
  return /^\d{4}-W\d{2}/.test(name);
}

// 並べるための文字: 毎日はその日付、週の分析はその週の日曜の日付(同じ日なら週の分析を後に)
function fbSortKey(name) {
  const d = name.match(/^(\d{4}-\d{2}-\d{2})/);
  if (d) return d[1] + " a";
  const w = name.match(/^(\d{4})-W(\d{2})(.*?)(\.md)?$/);
  if (!w) return name;
  const jan4 = new Date(Number(w[1]), 0, 4);
  const monday = new Date(jan4.getFullYear(), 0, 4 - ((jan4.getDay() + 6) % 7)); // 第1週の月曜
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7 * (Number(w[2]) - 1) + 6);
  return dateKey(sunday) + " b" + w[3];
}

// 新しい順に並べる(元の配列は変えない)
function sortFeedbackFiles(files, nameOf = (f) => f.name) {
  return files.slice().sort((a, b) => (fbSortKey(nameOf(a)) < fbSortKey(nameOf(b)) ? 1 : -1));
}

// 画面に出す中身: 週の分析は「今週の気づき」「更新案」「来週の質問案」だけ(ファイルの中身はそのまま)
const FB_WEEK_KEEP = ["今週の気づき", "更新案", "来週の質問案"];
function feedbackForView(name, content) {
  const text = (content || "").replace(/\r\n/g, "\n");
  if (!isWeeklyFeedback(name)) return text;
  const lines = text.split("\n");
  const out = [];
  let keep = false;
  lines.forEach((l, i) => {
    if (i === 0 && l.startsWith("# ")) return out.push(l, "");
    if (l.startsWith("## ")) keep = FB_WEEK_KEEP.some((k) => l.slice(3).startsWith(k));
    if (keep) out.push(l);
  });
  if (out.length <= 2) return text; // 見出しが見つからない古い形は全部出す
  // チェック行(- [ ] relation: … など)は本文から外し、下のチェック欄に出す
  const body = out.filter((l) => !FB_CHECK_LINE.test(l));
  if (body.length < out.length) body.push("", "↓ 採用するものにチェックを付けて[保存]");
  body.push("", "(作業メモ・記事との関連・タグ案などは省略。ファイルには残っています)");
  return body.join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---------- 週の分析: 更新案・質問案にチェックを付ける ----------
// 保存すると、ファイルの「- [ ]」が「- [x]」になる。
// そのあと GitHub の自動処理(apply_feedback.py)が分析シート・質問プールへ反映し、「- [適用済]」に書き換える

const FB_CHECK_LINE = /^\s*- \[( |x|X|適用済)\] (relation|language|question-remove|question):\s*(.*)$/;

// 1行を、読みやすい文に直す
function fbCheckLabel(kind, rest) {
  const f = {};
  rest.split(" | ").forEach((p) => {
    const i = p.indexOf("=");
    if (i > 0) f[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  if (kind === "relation") return `つながり「${f.type || ""}」` + (f.note ? `\n${f.note}` : "");
  if (kind === "question") return `質問を足す: ${f.q || ""}`;
  if (kind === "question-remove") return `質問を外す: ${f.q || ""}`;
  return "言語化: " + ["a", "b", "c", "d"].map((k) => `${k}=${f[k] || ""}`).join(" / ");
}

function mountFeedbackChecks(f, content) {
  const box = document.getElementById("docChecks");
  if (!box || !isWeeklyFeedback(f.name)) return;
  const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
  const items = [];
  lines.forEach((l, i) => {
    const m = l.match(FB_CHECK_LINE);
    if (m) items.push({ i, state: m[1].toLowerCase(), kind: m[2], label: fbCheckLabel(m[2], m[3]) });
  });
  if (!items.length) return;
  box.innerHTML = '<div class="step-head" style="margin-top:12px;">採用するものにチェック</div>';
  items.forEach((it) => {
    const row = document.createElement("label");
    row.className = "fb-check";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.dataset.line = it.i;
    cb.checked = it.state !== " ";
    cb.disabled = it.state === "適用済"; // 反映済みは変えられない
    const span = document.createElement("span");
    span.textContent = it.label + (it.state === "適用済" ? "\n(反映済み)" : it.state === "x" ? "\n(反映待ち)" : "");
    row.append(cb, span);
    box.appendChild(row);
  });
  const btn = document.createElement("button");
  btn.className = "reroll";
  btn.textContent = "保存";
  const msg = document.createElement("div");
  msg.className = "hint";
  btn.addEventListener("click", () => saveFeedbackChecks(f, box, msg, btn));
  box.append(btn, msg);
}

async function saveFeedbackChecks(f, box, msg, btn) {
  btn.disabled = true;
  msg.textContent = "保存中...";
  try {
    const s = loadSettings();
    // 最新を読み直してから書き換える(自動処理が先に[適用済]にしていても壊さないため)
    const { content, sha } = await githubGetFile(s, f.path);
    const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
    let n = 0;
    box.querySelectorAll("input[data-line]").forEach((cb) => {
      const i = Number(cb.dataset.line);
      const m = (lines[i] || "").match(FB_CHECK_LINE);
      if (!m || m[1] === "適用済") return; // 行がずれていたり反映済みなら触らない
      const want = cb.checked ? "x" : " ";
      if (m[1].toLowerCase() !== want) {
        lines[i] = lines[i].replace(/- \[( |x|X)\]/, `- [${want}]`);
        n++;
      }
    });
    if (!n) {
      msg.textContent = "変更はありません";
      return;
    }
    await githubPutFile(s, f.path, lines.join("\n"), sha, `feedback: ${f.name.replace(/\.md$/, "")} 採用のチェック`);
    if (typeof playSaveSound === "function") playSaveSound();
    msg.textContent = "保存しました ✓(1〜2分で分析シートに反映されます)";
  } catch (e) {
    msg.textContent = "保存できませんでした: " + e.message;
  } finally {
    btn.disabled = false;
  }
}

// 次にいつ届くか(毎日のチェックと週の分析)
function nextCheckText(files, wroteToday) {
  const now = new Date();
  const today = todayStr();
  const names = files.map((f) => f.name);
  const hasToday = names.some((n) => n.startsWith(today));
  const lines = [];
  if (today >= CHECK_PC_FROM) {
    // PC版: 前の日の分を、翌朝6時ごろに作る(PCが切れていたら次に起動したとき)
    lines.push("毎日: " + (wroteToday ? "今日の分は明日の朝6時ごろ" : "日記を書くと、翌朝6時ごろに届きます"));
  } else if (hasToday) {
    lines.push("毎日: 次は明日 22時ごろ");
  } else {
    lines.push("毎日: 次は今日 22時ごろ" + (wroteToday ? "" : "(22時までに日記を書くと読まれます)"));
  }
  // 週の分析: 振り返る曜日の朝7時ごろ(12/19まではクラウド版、12/26からはPC版の1回目の巡回のあと)
  // 今週の分が届いていれば次の週
  const dow = weekEndDow();
  const key = typeof weekKeyOf === "function" ? weekKeyOf(now) : "";
  const got = key && names.some((n) => n.startsWith(key));
  let add = (dow - now.getDay() + 7) % 7;
  if (add === 0 && got) add = 7;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + add);
  lines.push("週の分析: " + (add === 0 ? "今日" : shortDateJp(dateKey(d))) + " 朝7時ごろ(振り返る日の朝に届きます)");
  return lines.join("\n");
}

// 論評を開く(true)・閉じる(false)。ボタンの文字も合わせて変える
function setCommentOpen(open) {
  const el = document.getElementById("fbComment");
  const btn = document.getElementById("fbCommentBtn");
  if (el) el.style.display = open ? "block" : "none";
  if (btn) btn.textContent = open ? "論評を閉じる" : "規格外さんの論評を読む";
}

async function loadFeedbackPreview() {
  const body = document.getElementById("fbBody");
  const btn = document.getElementById("fbOpenBtn");
  const dateEl = document.getElementById("fbDate");
  const nextEl = document.getElementById("fbNext");
  const commentEl = document.getElementById("fbComment");
  btn.style.display = "none";
  const commentBtn = document.getElementById("fbCommentBtn");
  if (commentEl) {
    commentEl.style.display = "none";
    commentEl.textContent = "";
  }
  if (commentBtn) commentBtn.style.display = "none";
  dateEl.textContent = "";
  nextEl.textContent = "";
  body.textContent = "読み込み中...";
  try {
    const s = loadSettings();
    const files = sortFeedbackFiles(
      (await githubListFolder(s, "feedback").catch(() => [])).filter((f) => f.type === "file" && /\.md$/.test(f.name))
    );
    // 次にいつ届くか(今日の日記を書いたかで言い方を変える)
    let wrote = false;
    let diaryText = "";
    try {
      diaryText = (await loadDiary(false)) || "";
      wrote = hasTodayEntry(diaryText);
    } catch (e) {
      /* 読めなくても出す */
    }
    nextEl.textContent = nextCheckText(files, wrote);
    // ここに出すのは毎日のチェック(短い1行)。なければ週の分析
    latestFeedback = files.find((f) => !isWeeklyFeedback(f.name)) || files[0] || null;
    if (!latestFeedback) {
      body.textContent = "まだ届いていません";
      return;
    }
    const m = latestFeedback.name.match(/\d{4}-\d{2}-\d{2}/);
    if (m) dateEl.textContent = shortDateJp(m[0]) + "の分";
    const { content } = await githubGetFile(s, latestFeedback.path);
    // 「## 明日やること」の1行目だけ出す(なければ、見出し・空行をのぞいた最初の1行)
    const text = (content || "").replace(/\r\n/g, "\n");
    const sec = text.match(/^## 明日やること\n([\s\S]*?)(?=\n## |$)/m);
    const pick = (t) =>
      t
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("#") && !l.startsWith("---")) || "";
    let line = pick(sec ? sec[1] : text).replace(/^[-*]\s+/, "");
    // 日記を書く前にチェックが動いた日(「日記がまだです」)で、いまは日記があるとき
    if (m && /日記がまだです/.test(text) && listDiaryDates(diaryText).includes(m[0])) {
      line = "日記を書く前にチェックが動きました(日記は保存されています)";
      if (todayStr() >= CHECK_PC_FROM) line += "。次の朝6時ごろに作り直します";
    }
    if (line.length > 60) line = line.slice(0, 60) + "…";
    body.textContent = line ? (sec ? "明日やること: " : "") + line : "(空)";
    // 「## 規格外さんの考え方から」があれば、その中身(論評＋根拠)を下に出す
    // (m を付けないので $ は文章の最後。見出しの前の改行で探す)
    // 「振り返る曜日」(設定日)は最初から開いておく。ほかの日はボタン1回で開く
    const com = text.match(/\n## 規格外さんの考え方から\n([\s\S]*?)(?=\n## |$)/);
    const isWeekEndDay = new Date().getDay() === weekEndDow();
    if (commentEl && com) {
      const lines = com[1]
        .split("\n")
        .map((l) => l.trim().replace(/^[-*]\s+/, ""))
        .filter((l) => l && !l.startsWith("#"));
      if (lines.length) {
        // 見出しに、どの日の日記への論評かを付ける
        const when = m ? `(${shortDateJp(m[0])}の日記への論評)` : "";
        commentEl.textContent = `規格外さんの考え方から${when}:\n` + lines.join("\n");
        setCommentOpen(isWeekEndDay);
        if (commentBtn) commentBtn.style.display = "inline-block";
      }
    }
    btn.style.display = "inline-block";
  } catch (e) {
    body.textContent = "読めませんでした: " + e.message;
  }
}

// 全部読む: 開いて、「次にやること」の「チェックが届きました」を済みにする
function openLatestFeedback() {
  if (!latestFeedback || typeof openFeedback !== "function") return;
  openFeedback(latestFeedback);
  if (typeof nextState === "function") {
    const st = nextState();
    st.done["fb-" + latestFeedback.name] = todayStr();
    saveNextState(st);
    if (typeof refreshNext === "function") refreshNext();
  }
}

// ---------- 検索 ----------

async function runSearch() {
  const q = document.getElementById("searchInput").value.trim();
  const out = document.getElementById("searchResults");
  out.innerHTML = "";
  if (!q) return;
  if (!hasSettings(loadSettings())) {
    out.textContent = "先に設定(「私の日記」を長押し)を入力してください";
    return;
  }
  out.textContent = "検索中...";
  try {
    const content = await loadDiary(true);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = parseDayBlocks(content).blocks.filter((b) => {
      const t = b.lines.join("\n").toLowerCase();
      return words.every((w) => t.includes(w)); // すべての言葉を含む日
    });
    out.innerHTML = "";
    const count = document.createElement("p");
    count.className = "hint";
    count.textContent = `${hits.length}日分 見つかりました`;
    out.appendChild(count);
    hits
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .forEach((b) => {
        const text = b.lines.slice(1).join(" ").replace(/\s+/g, " ");
        const pos = text.toLowerCase().indexOf(words[0]);
        const from = Math.max(0, pos - 20);
        const snippet = (from > 0 ? "…" : "") + text.slice(from, from + 60) + "…";
        const btn = document.createElement("button");
        btn.className = "browse-q-item";
        btn.innerHTML = `<strong>${escapeHtml(b.date)}</strong><br><span class="snippet">${escapeHtml(snippet)}</span>`;
        btn.addEventListener("click", () => {
          openViewModalShell();
          showEntry(b.date);
        });
        out.appendChild(btn);
      });
  } catch (e) {
    out.textContent = "エラー: " + e.message;
  }
}

// ---------- 過去の日記を見る・直す ----------

function openViewModalShell() {
  document.getElementById("viewModalTitle").textContent = "過去の日記";
  document.getElementById("viewStatus").textContent = "";
  document.getElementById("view-modal").classList.add("open");
}

async function openViewModal() {
  if (!hasSettings(loadSettings())) {
    setStatus("先に設定(「私の日記」を長押し)を入力してください");
    openSettings();
    return;
  }
  openViewModalShell();
  setViewMode("list");
  const listEl = document.getElementById("viewDateList");
  listEl.textContent = "読み込み中...";
  try {
    const content = await loadDiary(true);
    const dates = listDiaryDates(content);
    listEl.innerHTML = "";
    if (dates.length === 0) {
      listEl.textContent = "まだ日記がありません";
      return;
    }
    dates.forEach((d) => {
      const btn = document.createElement("button");
      btn.className = "browse-q-item";
      btn.textContent = d;
      btn.addEventListener("click", () => showEntry(d));
      listEl.appendChild(btn);
    });
  } catch (e) {
    listEl.textContent = "エラー: " + e.message;
  }
}

function setViewMode(mode) {
  // mode: "list"(日付一覧) / "read"(閲覧) / "edit"(編集)
  const $ = (id) => document.getElementById(id);
  $("viewDateList").style.display = mode === "list" ? "block" : "none";
  $("viewContent").style.display = mode === "read" ? "block" : "none";
  $("viewEditArea").style.display = mode === "edit" ? "block" : "none";
  $("viewActions").style.display = mode === "list" ? "none" : "flex";
  $("editEntryBtn").style.display = mode === "read" ? "inline-block" : "none";
  $("cancelEditBtn").style.display = mode === "edit" ? "inline-block" : "none";
  $("saveEditBtn").style.display = mode === "edit" ? "inline-block" : "none";
}

function showEntry(dateStr) {
  currentViewDate = dateStr;
  document.getElementById("viewModalTitle").textContent = dateStr;
  document.getElementById("viewStatus").textContent = "";
  document.getElementById("viewContent").textContent = viewCache
    ? extractDayText(viewCache.content, dateStr) || "(空)"
    : "(読み込みに失敗しました)";
  setViewMode("read");
}

// 編集開始:PC側で更新されている可能性があるので、必ず最新をGitHubから取り直す
async function startEditEntry() {
  const statusEl = document.getElementById("viewStatus");
  statusEl.textContent = "最新を取得中...";
  try {
    const content = await loadDiary(true);
    document.getElementById("viewEditArea").value = extractDayText(content, currentViewDate);
    statusEl.textContent = "";
    setViewMode("edit");
  } catch (e) {
    statusEl.textContent = "エラー: " + e.message;
  }
}

function cancelEditEntry() {
  document.getElementById("viewStatus").textContent = "";
  setViewMode("read");
}

// 保存:その日のブロックだけを差し替える(他の日は触らない)
async function saveEditEntry() {
  const settings = loadSettings();
  const statusEl = document.getElementById("viewStatus");
  const saveBtn = document.getElementById("saveEditBtn");
  const text = document.getElementById("viewEditArea").value;
  if (!text.trim()) {
    statusEl.textContent = "空にはできません";
    return;
  }
  saveBtn.disabled = true;
  statusEl.textContent = "保存中...";
  try {
    const filePath = diaryFilePath(settings);
    const { content, sha } = await githubGetFile(settings, filePath);
    const newContent = updateDayBlock(content || "", currentViewDate, () =>
      normalizeImportedDay(currentViewDate, text)
    );
    await githubPutFile(settings, filePath, newContent, sha, `diary: ${currentViewDate} edit`);
    viewCache = { content: newContent };
    document.getElementById("viewContent").textContent =
      extractDayText(newContent, currentViewDate) || "(空)";
    setViewMode("read");
    statusEl.textContent = "保存しました ✓";
    if (typeof playSaveSound === "function") playSaveSound(); // 保存の音(sound.js)
  } catch (e) {
    statusEl.textContent = "エラー: " + e.message;
  } finally {
    saveBtn.disabled = false;
  }
}

function closeViewModal() {
  document.getElementById("view-modal").classList.remove("open");
  document.getElementById("viewStatus").textContent = "";
  setViewMode("list");
}

// ---------- 初期化 ----------

function on(id, ev, fn) {
  document.getElementById(id).addEventListener(ev, fn);
}

document.querySelectorAll(".tab-btn").forEach((b) => {
  b.addEventListener("click", () => showTab(b.dataset.tab));
});
// 「私の日記」を長押し(0.7秒)すると設定を開く
(function () {
  const t = document.querySelector(".title-box");
  let timer = null;
  const cancel = () => clearTimeout(timer);
  t.addEventListener("pointerdown", () => {
    cancel();
    timer = setTimeout(openSettings, 700);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => t.addEventListener(ev, cancel));
  t.addEventListener("contextmenu", (e) => e.preventDefault()); // 長押しのメニューを出さない
})();
on("saveSettingsBtn", "click", closeSettings);
on("closeSettingsXBtn", "click", closeSettingsNoSave);
on("patShowBtn", "click", () => setPatVisible(document.getElementById("patInput").type === "password"));
on("patCopyBtn", "click", copyPat);
on("unlockSettingsBtn", "click", () => document.getElementById("unlockConfirm").classList.add("open"));
on("unlockNoBtn", "click", () => document.getElementById("unlockConfirm").classList.remove("open"));
on("unlockYesBtn", "click", () => {
  setSettingsLock(true);
  document.getElementById("settingsMsg").textContent = "書き換えられます。終わったら「保存して閉じる」を押してください";
});
on("beingEditBtn", "click", startEditBeing);

on("hintNextBtn", "click", nextHint);
on("browseQuestionsBtn", "click", openBrowseModal);
on("closeBrowseBtn", "click", closeBrowseModal);
on("saveBtn", "click", handleSave);
on("searchBtn", "click", runSearch);
on("searchInput", "keydown", (e) => {
  if (e.key === "Enter") runSearch();
});
on("lookbackOpenBtn", "click", () => {
  openViewModalShell();
  showEntry(oneYearAgo());
});
on("viewPastBtn", "click", openViewModal);
on("modeWriteBtn", "click", () => setDiaryMode("write"));
on("modeReadBtn", "click", () => setDiaryMode("read"));
on("fbOpenBtn", "click", openLatestFeedback);
on("fbCommentBtn", "click", () => {
  const el = document.getElementById("fbComment");
  setCommentOpen(!(el && el.style.display === "block"));
});
on("closeViewBtn", "click", closeViewModal);
on("editEntryBtn", "click", startEditEntry);
on("cancelEditBtn", "click", cancelEditEntry);
on("saveEditBtn", "click", saveEditEntry);
// 日付・時刻の欄を手で変えたら、隠した whenInput にまとめる
["whenDate", "whenTime"].forEach((id) =>
  on(id, "change", () => {
    const d = document.getElementById("whenDate").value;
    const t = document.getElementById("whenTime").value || "00:00";
    if (!d) return;
    document.getElementById("whenInput").value = `${d}T${t}`;
    timeTouched = true;
    loadTrialChecks(); // 日付を変えたら、その日の前の日の「試すこと」に変える
  })
);
on("actGoodBtn", "click", () => setAct("動けた"));
on("actBadBtn", "click", () => setAct("動けなかった"));
["titleInput", "bodyInput", "hintAnswer", "trialInput", "conditionSelect", "sleepInput"].forEach(
  (id) => on(id, "input", saveDraft)
);

// ---------- 見た目(テーマ)の切り替え ----------

const THEME_KEY = "sdlTheme";
// 季節で自動のときの、月ごとの色 [名前, 濃い色, 薄い色, 地の色]
const SEASON_COLORS = [
  ["松の緑", "#24503f", "#cfe1d8", "#b6d3c3"], // 1月 睦月
  ["梅", "#962c4c", "#efd0db", "#e8b4c6"], // 2月 如月
  ["桃", "#b0456c", "#f3d3e0", "#eeb8ce"], // 3月 弥生
  ["桜", "#a64d68", "#f0d5de", "#ecbfcd"], // 4月 卯月
  ["新緑", "#3f6d2b", "#d3e5c6", "#bcdba5"], // 5月 皐月
  ["紫陽花", "#474d9c", "#d2d5ee", "#b6bbe8"], // 6月 水無月
  ["夏の海", "#135a94", "#c9e0f2", "#a6cdee"], // 7月 文月
  ["向日葵", "#9a6206", "#f2dfb6", "#f0cf85"], // 8月 葉月
  ["桔梗", "#594796", "#dbd4ef", "#c3b6e8"], // 9月 長月
  ["柿", "#ab4e1b", "#f1d4c2", "#eebb98"], // 10月 神無月
  ["枯葉", "#784a1f", "#e6d3bd", "#d9bb94"], // 11月 霜月
  ["雪と紺", "#203c6c", "#cfdbec", "#b2c6e6"], // 12月 師走
];
function seasonColor() {
  return SEASON_COLORS[new Date().getMonth()];
}
// [テーマの名前, 表示する名前, 見本の色]
function themeList() {
  const s = seasonColor();
  return [
    ["blue", "深い藍", "#25467a"],
    ["green", "パステルグリーン", "#336b4c"],
    ["wa", "和風(藍・朱)", "linear-gradient(135deg, #264e70 50%, #c0462b 50%)"],
    ["night", "夜", "linear-gradient(135deg, #0e1524 50%, #d9b86a 50%)"],
    ["colorful", "カラフル(タブで色分け)", "conic-gradient(#2f5fc4 0 25%, #b8481a 0 50%, #25793f 0 75%, #7b3d9b 0)"],
    ["season", `季節で自動(今月: ${s[0]})`, s[1]],
  ];
}

function currentTheme() {
  const t = lsGet(THEME_KEY);
  return themeList().some((x) => x[0] === t) ? t : "blue";
}

function applyTheme(name) {
  const root = document.documentElement;
  if (name === "blue") delete root.dataset.theme;
  else root.dataset.theme = name;
  // 季節で自動のときだけ、その月の色を入れる
  const props = ["--accent", "--accent-soft", "--bg"];
  if (name === "season") {
    const s = seasonColor();
    props.forEach((p, i) => root.style.setProperty(p, s[i + 1]));
  } else {
    props.forEach((p) => root.style.removeProperty(p));
  }
}

function renderThemeList() {
  const el = document.getElementById("themeList");
  const cur = currentTheme();
  el.innerHTML = "";
  themeList().forEach(([key, label, sw]) => {
    const b = document.createElement("button");
    b.className = "theme-btn" + (key === cur ? " on" : "");
    b.innerHTML = `<span class="theme-sw" style="background:${sw}"></span><span>${escapeHtml(label)}</span>`;
    b.addEventListener("click", () => {
      lsSet(THEME_KEY, key);
      applyTheme(key);
      renderThemeList();
    });
    el.appendChild(b);
  });
}

applyTheme(currentTheme());

// タイトルの下に「11月[霜月]」(西暦の年月と、和風月名)
const WAFU_MONTHS = ["睦月", "如月", "弥生", "卯月", "皐月", "水無月", "文月", "葉月", "長月", "神無月", "霜月", "師走"];
function renderHeadDate() {
  const d = new Date();
  // 「11月」と「[霜月]」を分けておき、入りきらないときは [霜月] だけ次の行に出す
  document.getElementById("headDate").innerHTML =
    `<span>${d.getMonth() + 1}月</span><span>[${WAFU_MONTHS[d.getMonth()]}]</span>`; // 幅が足りないので年は出さない
}
renderHeadDate();

// 日時は、手で変えていなければ1分ごとに今の時刻に合わせる(月が変わったらタイトルの下も変える)
setWhen(new Date());
setInterval(() => {
  if (!timeTouched) setWhen(new Date());
  renderHeadDate();
  if (currentTheme() === "season") applyTheme("season"); // 月が変わったら色も変える
}, 60000);

document.getElementById("policyText").textContent = todayPolicy();
renderBeing();
const hadDraft = restoreDraft();
if (!hadDraft || !hint) hint = pickHint();
renderHint();
renderActButtons();
mountWeather();
showTab("diary");

// ===== APIが止まったときの知らせ =====
// PC(巡回・日記チェック・週の分析)が analysis/api_status.json に止まった理由を書く。
// 1つでもあれば画面の上に赤い帯を出し、ボタンで Console のページを開く。
// 「閉じる」を押すと、そのときの知らせは出さない(新しく止まったらまた出る)。
const API_ALERT_KEY = "apiAlertClosed";

async function loadApiStatus() {
  const box = document.getElementById("apiAlert");
  if (!box) return;
  let data = {};
  try {
    const f = await githubGetFile(loadSettings(), "analysis/api_status.json");
    data = f.content ? JSON.parse(f.content) : {};
  } catch (e) {
    return; // 読めないときは何も出さない
  }
  const items = Object.entries(data).filter(([, v]) => v && v.title);
  const stamp = items.map(([k, v]) => k + v.at).sort().join("|");
  let closed = "";
  try {
    closed = localStorage.getItem(API_ALERT_KEY) || "";
  } catch (e) {
    /* 保存できない端末でも出す */
  }
  if (!items.length || closed === stamp) {
    box.style.display = "none";
    return;
  }
  box.textContent = "";
  for (const [who, v] of items) {
    const row = document.createElement("div");
    row.className = "aa-row";
    const t = document.createElement("div");
    t.className = "aa-title";
    t.textContent = "⚠ " + who + "が停止中: " + v.title;
    const w = document.createElement("div");
    w.className = "aa-who";
    const at = new Date(v.at);
    w.textContent = isNaN(at) ? "" : `${at.getMonth() + 1}/${at.getDate()} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")} から`;
    const d = document.createElement("div");
    d.className = "aa-detail";
    d.textContent = v.detail || "";
    row.append(t, w, d);
    if (v.url && v.button) {
      const go = document.createElement("button");
      go.className = "aa-go";
      go.textContent = v.button + " ›";
      go.addEventListener("click", () => window.open(v.url, "_blank", "noopener"));
      row.append(go);
    }
    box.append(row);
  }
  const close = document.createElement("button");
  close.className = "aa-close";
  close.textContent = "閉じる";
  close.addEventListener("click", () => {
    try {
      localStorage.setItem(API_ALERT_KEY, stamp);
    } catch (e) {
      /* 保存できなくても今は閉じる */
    }
    box.style.display = "none";
  });
  box.append(close);
  box.style.display = "";
}

initProfileSettings(); // 誕生年・振り返る曜日
syncWeekEnd(); // 振り返る曜日を GitHub にも(まだ送っていなければ)

if (!hasSettings(loadSettings())) {
  openSettings();
} else {
  initDiaryMode(hadDraft); // 書く／見返す のどちらで開くか決める
  loadApiStatus(); // APIが止まっていたら、上に知らせを出す
  // 振り返りの週の計算(review.js)を読み込んでから出す
  window.addEventListener("load", loadTrialChecks);
}
