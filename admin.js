import { auth, db, anon, configured, esc, fail, SHAPES, points, signOut,
  doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, collection, query, where, serverTimestamp, writeBatch } from "./fb.js";
import { DEFAULT_QUESTIONS } from "./defaults.js";
import { ecgSVG, RHYTHMS } from "./ecg.js";

const $ = id => document.getElementById(id);
const L = $("login"), H = $("host"), E = $("edit");
let questions = DEFAULT_QUESTIONS, booted = false;

let uid = null;
if (!configured) fail(L, "firebase-config.js 還沒填入你的 Firebase 設定");
else start();
async function start() {
  try {
    uid = (await anon()).uid;
    // 這台裝置之前登入過就直接進入
    const a = await getDoc(doc(db, "admins", uid)).catch(() => null);
    if (a && a.exists()) boot(); else loginView();
  } catch (e) { fail(L, e); }
}

/* ---------- 登入（在網頁上輸入帳號密碼，不需要 Firebase 帳號） ---------- */
function loginView(msg = "") {
  $("nav").hidden = true; H.hidden = E.hidden = true; L.hidden = false; $("pinbox").textContent = "";
  L.innerHTML = `<form class="card" id="lf"><h2>管理員登入</h2><p class="mute">只有管理員可以主持遊戲、修改題目</p>
    <label>帳號<input id="ac" autocomplete="username" autocapitalize="characters" required></label>
    <label>密碼<input id="pw" type="password" inputmode="numeric" autocomplete="current-password" required></label>
    <button class="go" style="width:100%">登入</button><p class="err" id="er">${esc(msg)}</p>
    <p class="hint"><a href="./">← 回參賽頁面</a></p></form>`;
  $("lf").onsubmit = async e => {
    e.preventDefault();
    const er = $("er"), account = $("ac").value.trim().toUpperCase(), key = $("pw").value.trim();
    if (!account || !key) return;
    er.textContent = "登入中…";
    try {
      // 帳號密碼由 Firestore 規則比對，錯誤會被拒絕
      await setDoc(doc(db, "admins", uid), { account, key, at: serverTimestamp() });
      boot();
    } catch (x) { er.textContent = x.code === "permission-denied" ? "帳號或密碼錯誤" : "登入失敗：" + x.message; }
  };
}

async function boot() {
  if (booted) return; booted = true;
  L.hidden = true; $("nav").hidden = false;
  try { const s = await getDoc(doc(db, "config", "quiz")); if (s.exists() && s.data().questions?.length) questions = s.data().questions; }
  catch (e) { fail(L, e); L.hidden = false; return; }
  tab("host"); hostHome();
}
function tab(t) {
  H.hidden = t !== "host"; E.hidden = t !== "edit";
  document.querySelectorAll(".tab[data-t]").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  if (t === "edit") editView();
}
document.querySelectorAll(".tab[data-t]").forEach(b => b.onclick = () => tab(b.dataset.t));
$("out").onclick = async () => { if (gstate === "question" || gstate === "reveal") { if (!$("out").dataset.sure) { $("out").dataset.sure = 1; $("out").textContent = "遊戲進行中，再按一次登出"; return; } } $("out").dataset.sure = ""; $("out").textContent = "登出";
  try { await deleteDoc(doc(db, "admins", uid)); } catch (e) { }
  sessionStorage.removeItem("hb_pin"); location.reload(); };

/* ---------- 主持遊戲 ---------- */
let pin, gref, qs = [], players = {}, qi = -1, answers = {}, offAns = null, offPl = null, offG = null, tick = 0, revealed = true, gstate = "none", asking = false, qAtMs = null;
const count = () => Object.keys(players).length;
const lim = i => Math.max(5, +qs[i].t || 20) * 1000;

async function hostHome() {
  const saved = sessionStorage.getItem("hb_pin");
  if (saved) {
    try {
      const s = await getDoc(doc(db, "games", saved)), sq = JSON.parse(sessionStorage.getItem("hb_qs_" + saved) || "null");
      if (s.exists() && sq && s.data().state !== "end") { pin = saved; qs = sq; gref = doc(db, "games", pin); qi = s.data().q ?? -1; gstate = s.data().state; listenPlayers(); return gstate === "announce" ? setTimeout(announce, 600) : resume(); }
    } catch (e) { }
  }
  gstate = "none"; $("pinbox").textContent = "";
  const sec = questions.reduce((a, q) => a + (+q.t || 20) + 12, 0);
  H.innerHTML = `<div class="home"><h2 style="font-size:40px;margin:0 0 6px">準備好了嗎？</h2>
    <p class="mute">共 ${questions.length} 題，預估約 ${Math.ceil(sec / 60)} 分鐘。題目可在「題目管理」修改。</p>
    <div class="ctl" style="justify-content:center"><button class="go" id="open" style="font-size:26px;min-height:72px;padding:0 48px">參賽</button></div>
    <p class="hint">按「參賽」後大螢幕會出現 QR code，讓大家集合掃描加入；人到齊後再按「開始遊戲」。</p></div>`;
  $("open").onclick = openRoom;
}

async function openRoom() {
  $("open").disabled = true;
  qs = JSON.parse(JSON.stringify(questions));
  try {
    for (let i = 0; i < 5; i++) {
      const p = String(100000 + Math.floor(Math.random() * 900000));
      if ((await getDoc(doc(db, "games", p))).exists()) continue;
      await setDoc(doc(db, "games", p), { host: uid, state: "lobby", q: -1, total: qs.length, createdAt: serverTimestamp() });
      pin = p; break;
    }
  } catch (e) { return fail(H, e); }
  sessionStorage.setItem("hb_pin", pin); sessionStorage.setItem("hb_qs_" + pin, JSON.stringify(qs));
  gref = doc(db, "games", pin); qi = -1; players = {};
  listenPlayers(); lobby();
}
function listenPlayers() {
  $("pinbox").innerHTML = `PIN <b>${pin}</b>`;
  offPl && offPl();
  offG && offG();
  offG = onSnapshot(gref, d => { const g = d.data(); if (g && g.q === qi && g.qAt) qAtMs = g.qAt.toMillis(); }, () => { });
  offPl = onSnapshot(collection(gref, "players"), s => {
    players = {}; s.forEach(d => players[d.id] = d.data());
    if (gstate === "lobby") renderNames();
    const a = $("acnt"); if (a) a.textContent = `${Object.keys(answers).length} / ${count()} 人已作答`;
  });
}
const siteUrl = () => new URL("./", location.href).href;

function lobby() {
  gstate = "lobby";
  H.innerHTML = `<section class="lobby2">
    <div class="qrs">
      <figure><div class="step">步驟 1</div><div class="qr" id="qr1"></div><figcaption>用手機相機掃描，打開遊戲網站</figcaption></figure>
      <figure><div class="step">步驟 2</div><div class="qr" id="qr2"></div><figcaption>在網站按「掃描 PIN」掃這個<br>或輸入 PIN <b class="bigpin">${pin}</b></figcaption></figure>
    </div>
    <p class="url">${esc(siteUrl())}</p>
    <h2><span id="cnt">0</span> 人已加入</h2><div class="names" id="names"></div>
    <div class="ctl"><button class="go" id="start">開始遊戲</button><span class="hint">建議 50 人以內</span></div></section>`;
  const sz = Math.min(280, Math.floor((innerWidth - 120) / 2));
  new QRCode($("qr1"), { text: siteUrl(), width: sz, height: sz });
  new QRCode($("qr2"), { text: pin, width: sz, height: sz });
  $("start").onclick = () => {
    if (!count() && !$("start").dataset.sure) { $("start").dataset.sure = 1; $("start").textContent = "還沒有人加入，再按一次強制開始"; return; }
    ask(0);
  };
  renderNames();
}
function renderNames() {
  const c = $("cnt"); if (!c) return;
  c.textContent = count();
  $("names").innerHTML = Object.values(players).map(p => `<span>${esc(p.name)}</span>`).join("");
}

/* ---------- 心跳背景音：時間越少，心跳越快 ---------- */
let ac = null, muted = false, hbTimer = 0, hbEnd = 0, hbTotal = 1;
function audio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") ac.resume(); } catch (e) { } return ac; }
function tone(f, d = .08, v = .1) { if (muted || !audio()) return; try { const o = ac.createOscillator(), g = ac.createGain(), n = ac.currentTime; o.frequency.value = f; g.gain.setValueAtTime(v, n); g.gain.exponentialRampToValueAtTime(.0001, n + d); o.connect(g).connect(ac.destination); o.start(n); o.stop(n + d + .02); } catch (e) { } }
function thump(at, vol) {
  // 一聲低沉的「咚」：低頻正弦波，音高快速下降
  const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
  f.type = "lowpass"; f.frequency.value = 180;
  o.frequency.setValueAtTime(95, at); o.frequency.exponentialRampToValueAtTime(42, at + .16);
  g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + .012); g.gain.exponentialRampToValueAtTime(.0001, at + .2);
  o.connect(f).connect(g).connect(ac.destination); o.start(at); o.stop(at + .22);
}
function heartStart(sec) {
  heartStop(); hbEnd = Date.now() + sec * 1000; hbTotal = sec * 1000;
  const beat = () => {
    const left = hbEnd - Date.now(); if (left <= 0) return;
    const k = 1 - left / hbTotal;                      // 0 → 1
    const bpm = 66 + 104 * k * k + (left < 5000 ? 20 : 0); // 66 → 約 190 bpm
    if (!muted && audio()) { const t = ac.currentTime + .02, v = .55 + .35 * k; thump(t, v); thump(t + Math.min(.2, 22 / bpm), v * .7); }
    const hd = document.querySelector("header h1 span"), tm = $("tm");
    hd && hd.animate([{ transform: "scale(1.35)" }, { transform: "scale(1)" }], 220);
    tm && tm.animate([{ transform: "scale(1.12)" }, { transform: "scale(1)" }], 200);
    hbTimer = setTimeout(beat, 60000 / bpm);
  };
  beat();
}
function heartStop() { clearTimeout(hbTimer); hbTimer = 0; }
function flatline() { if (muted || !audio()) return; const o = ac.createOscillator(), g = ac.createGain(), n = ac.currentTime; o.frequency.value = 880; g.gain.setValueAtTime(.12, n); g.gain.setValueAtTime(.12, n + .9); g.gain.linearRampToValueAtTime(0, n + 1); o.connect(g).connect(ac.destination); o.start(n); o.stop(n + 1.05); }
const mb = document.createElement("button"); mb.className = "tab"; mb.textContent = "音效 開";
mb.onclick = () => { muted = !muted; mb.textContent = muted ? "音效 關" : "音效 開"; if (!muted) audio(); };
$("nav").insertBefore(mb, $("out"));

/* 螢幕不要自動變暗／休眠（避免計時中斷） */
let lock = null;
async function keepAwake() { try { if (navigator.wakeLock && !lock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => lock = null); } } catch (e) { } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") keepAwake(); });

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function ask(i) {
  if (asking) return; asking = true;            // 防止連按「下一題」跳題
  audio(); keepAwake();
  qi = i; revealed = false; answers = {}; gstate = "question"; qAtMs = null;
  const q = qs[i], sec = lim(i) / 1000;
  H.innerHTML = `<div class="qhead"><span>第 ${i + 1} / ${qs.length} 題</span><span id="acnt">0 / ${count()} 人已作答</span><span class="timer" id="tm">${sec}</span></div>
    ${q.ecg ? ecgSVG(q.ecg) : ""}<div class="qt">${esc(q.q)}</div>
    <div class="opts">${q.o.map((o, k) => `<div class="opt c${k}"><i>${SHAPES[k]}</i>${esc(o)}</div>`).join("")}</div>
    <div class="ctl"><button class="ghost" id="rv" disabled>提早公布答案</button><span class="hint" id="net">送出題目中…</span></div>`;
  // 送出題目，網路慢時自動重試
  for (let tries = 0; ; tries++) {
    try { await withTimeout(updateDoc(gref, { state: "question", q: i, text: q.q, opts: q.o, ecg: q.ecg || null, limit: sec, qAt: serverTimestamp(), ans: null, counts: null }), 8000); break; }
    catch (e) {
      if (e.message !== "timeout" && tries >= 2) { asking = false; return fail(H, e); }
      const n = $("net"); if (n) n.textContent = "網路較慢，重新送出中…";
      if (e.message === "timeout") break;         // 寫入已排隊，Firestore 會自動送達
    }
  }
  asking = false;
  const n = $("net"); if (n) n.textContent = "";
  $("rv").disabled = false; $("rv").onclick = reveal;
  offAns && offAns();
  offAns = onSnapshot(query(collection(gref, "answers"), where("q", "==", i)), s => {
    s.forEach(d => answers[d.id] = d.data());
    const a = $("acnt"); if (a) a.textContent = `${Object.keys(answers).length} / ${count()} 人已作答`;
    if (count() && Object.keys(answers).length >= count()) setTimeout(reveal, 800);
  }, () => { });
  const end = Date.now() + sec * 1000; clearInterval(tick);
  heartStart(sec);
  tick = setInterval(() => {
    const left = Math.ceil((end - Date.now()) / 1000), t = $("tm");
    if (t) { t.textContent = Math.max(0, left); t.style.color = left <= 5 ? "var(--heart)" : ""; }
    if (left <= 0) { flatline(); reveal(); }
  }, 200);
}

async function reveal() {
  if (revealed) return; revealed = true; clearInterval(tick); heartStop(); offAns && offAns(); offAns = null;
  const t = $("tm"); if (t) t.textContent = "0";
  const rv = $("rv"); if (rv) { rv.disabled = true; rv.textContent = "計分中…"; }
  const q = qs[qi], L = lim(qi);
  // 題目開始的伺服器時間：優先用即時監聽到的值，拿不到才查一次，再不行用最早作答時間推估
  let qAt = qAtMs;
  if (qAt == null) { try { const g = await withTimeout(getDoc(gref), 4000); qAt = g.data().qAt?.toMillis?.() ?? null; } catch (e) { } }
  if (qAt == null) { const ts = Object.values(answers).filter(a => a.at).map(a => a.at.toMillis()); qAt = ts.length ? Math.min(...ts) - 300 : 0; }
  const counts = q.o.map(() => 0), res = {};
  for (const a of Object.values(answers)) {
    if (!a.at || !(a.choice >= 0 && a.choice < q.o.length)) continue;
    const ms = Math.max(0, a.at.toMillis() - qAt);
    if (ms > L + 1500) continue;
    counts[a.choice]++;
    const ok = a.choice === q.a;
    res[a.uid] = { ok, ms, choice: a.choice, pts: ok ? points(ms, L) : 0 };
  }
  // 排名：總分高者在前；同分時，累計作答時間較短者在前
  const list = Object.entries(players).map(([id, p]) => {
    const r = res[id];
    return { id, name: p.name, r, score: (p.score || 0) + (r?.pts || 0), correct: (p.correct || 0) + (r?.ok ? 1 : 0), answered: (p.answered || 0) + (r ? 1 : 0), totalMs: (p.totalMs || 0) + (r ? r.ms : 0) };
  }).sort((a, b) => b.score - a.score || a.totalMs - b.totalMs);
  // 寫入分數（網路慢時不會卡住畫面：寫入會排隊，Firestore 連上後自動送出）
  const writes = [];
  for (let s = 0; s < list.length; s += 400) {
    const b = writeBatch(db);
    list.slice(s, s + 400).forEach((p, j) => b.update(doc(gref, "players", p.id), { score: p.score, correct: p.correct, answered: p.answered, totalMs: p.totalMs, rank: s + j + 1, last: { q: qi, ok: !!p.r?.ok, pts: p.r?.pts || 0, ms: p.r?.ms ?? null, choice: p.r ? p.r.choice : null } }));
    b.update(gref, { state: "reveal", ans: q.a, counts });
    writes.push(b.commit());
  }
  if (!list.length) writes.push(updateDoc(gref, { state: "reveal", ans: q.a, counts }));
  // 先在本機更新分數，畫面不用等網路
  list.forEach((p, j) => { if (players[p.id]) Object.assign(players[p.id], { score: p.score, correct: p.correct, answered: p.answered, totalMs: p.totalMs, rank: j + 1 }); });
  try { await withTimeout(Promise.all(writes), 6000); }
  catch (e) {
    if (e.message !== "timeout") { revealed = false; const r = $("rv"); if (r) { r.disabled = false; r.textContent = "計分失敗，按這裡重試"; } return; }
  }
  gstate = "reveal";
  const last = qi >= qs.length - 1, top = list.slice(0, 3), n = count();
  const nOk = Object.values(res).filter(r => r.ok).length, rate = n ? Math.round(nOk / n * 100) : 0;
  H.innerHTML = `<div class="qhead"><span>第 ${qi + 1} / ${qs.length} 題・答案揭曉</span></div><div class="qt">${esc(q.q)}</div>
  <div class="split"><div class="opts" style="grid-template-columns:minmax(0,1fr)">${q.o.map((o, k) => `<div class="opt c${k} ${k === q.a ? "right" : "dim"}"><i>${SHAPES[k]}</i>${esc(o)}${k === q.a ? " ✓" : ""}<span class="n">${counts[k]} 人</span></div>`).join("")}</div>
  <div class="board"><div class="rate"><span>這題答對率</span><b>${rate}%</b><small>${nOk} / ${n} 人答對</small></div>
  <h3>目前前三名</h3>${top.map((p, i) => `<div class="row top${i + 1}"><span class="r">${i + 1}</span>${esc(p.name)}<span class="s">${p.score}</span></div>`).join("") || '<p class="mute">還沒有玩家</p>'}</div></div>
  <div class="ctl"><button class="go" id="nx">${last ? "公布成績" : "下一題"}</button></div>`;
  $("nx").onclick = e => { e.currentTarget.disabled = true; last ? announce() : ask(qi + 1); };
}

function resume() {
  H.innerHTML = `<div class="card"><h2>已恢復遊戲</h2><p class="mute">PIN ${pin}，目前在第 ${qi + 1} 題，分數都還在。</p>
    <div class="ctl" style="justify-content:center"><button class="go" id="nx">${qi < 0 ? "回到集合畫面" : qi + 1 >= qs.length ? "公布成績" : "繼續下一題"}</button><button class="ghost" id="ab">結束這場</button></div></div>`;
  $("nx").onclick = () => qi < 0 ? lobby() : qi + 1 >= qs.length ? announce() : ask(qi + 1);
  $("ab").onclick = finish;
}

const ranked = () => Object.values(players).sort((a, b) => (b.score || 0) - (a.score || 0) || (a.totalMs || 0) - (b.totalMs || 0));

/* ---------- 公布成績動畫 ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

async function announce() {
  gstate = "announce"; clearInterval(tick);
  try { await updateDoc(gref, { state: "announce" }); } catch (e) { }
  const list = ranked(), steps = [];
  if (list.length > 3) steps.push({ label: list.length > 4 ? `揭曉第 4–${Math.min(10, list.length)} 名` : "揭曉第 4 名", run: () => showRest(list) });
  [3, 2, 1].forEach(r => { if (list[r - 1]) steps.push({ label: `揭曉第 ${r} 名`, run: () => revealSlot(r, list) }); });
  steps.push({ label: "看完整成績表", run: finish });
  H.innerHTML = `<div class="stage"><h2 class="st-title">成績揭曉</h2>
    <div class="pod">${[2, 1, 3].map(r => `<div class="slot s${r}" id="s${r}"><div class="nm">${list[r - 1] ? "？" : ""}</div><div class="sc"></div><div class="bar"><b>${r}</b></div></div>`).join("")}</div>
    <div class="rest" id="rest"></div>
    <div class="ctl" style="justify-content:center"><button class="go" id="step" style="font-size:24px;min-height:64px">${steps[0].label}</button></div></div><canvas id="fx"></canvas>`;
  let si = 0; const btn = $("step");
  btn.onclick = async () => {
    btn.disabled = true; const st = steps[si++]; await st.run();
    if (si < steps.length && $("step")) { btn.textContent = steps[si].label; btn.disabled = false; }
  };
}
async function showRest(list) {
  const box = $("rest"), end = Math.min(10, list.length);
  for (let r = end; r >= 4; r--) {
    const p = list[r - 1], d = document.createElement("div");
    d.className = "row"; d.innerHTML = `<span class="r">${r}</span>${esc(p.name)}<span class="s">${p.score || 0}</span>`;
    box.prepend(d); tone(440 + (10 - r) * 40, .1, .08); await sleep(calm ? 50 : 420);
  }
}
async function revealSlot(r, list) {
  const p = list[r - 1], el = $("s" + r), nm = el.querySelector(".nm"), sc = el.querySelector(".sc"), names = list.map(x => x.name);
  el.classList.add("spin");
  let delay = 45, t = 0, total = calm ? 300 : r === 1 ? 3600 : 2600;
  while (t < total) { nm.textContent = names[Math.floor(Math.random() * names.length)]; tone(260 + Math.random() * 260, .04, .05); await sleep(delay); t += delay; delay *= 1.08; }
  el.classList.remove("spin"); nm.textContent = p.name; el.classList.add("up", "win");
  [523, 659, 784, r === 1 ? 1046 : 0].forEach((f, i) => f && setTimeout(() => tone(f, i === 3 ? .5 : .18, .13), i * 140));
  const target = p.score || 0, t0 = performance.now();
  (function cnt(n) { const k = Math.min(1, (n - t0) / 1000); sc.textContent = Math.round(target * k) + " 分"; if (k < 1) requestAnimationFrame(cnt); })(t0);
  if (r === 1 && !calm) confetti();
  await sleep(900);
}
function confetti() {
  const c = $("fx"); if (!c) return; const x = c.getContext("2d"); c.width = innerWidth; c.height = innerHeight;
  const cols = ["#ff3b5c", "#ffd34d", "#46e68a", "#5cc8ff", "#ffffff"];
  const P = Array.from({ length: 240 }, () => ({ x: c.width / 2 + (Math.random() - .5) * 240, y: c.height * .5, vx: (Math.random() - .5) * 18, vy: -Math.random() * 20 - 6, s: 7 + Math.random() * 7, r: Math.random() * 6, c: cols[Math.random() * 5 | 0] }));
  const t0 = performance.now();
  (function f(n) {
    x.clearRect(0, 0, c.width, c.height);
    for (const p of P) { p.vy += .42; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += .18; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); x.restore(); }
    if (n - t0 < 5500 && $("fx")) requestAnimationFrame(f); else x.clearRect(0, 0, c.width, c.height);
  })(t0);
}

async function finish() {
  gstate = "end"; clearInterval(tick);
  try { await updateDoc(gref, { state: "end" }); } catch (e) { }
  sessionStorage.removeItem("hb_pin");
  const N = qs.length, list = ranked();
  H.innerHTML = `<h2 style="text-align:center;font-size:40px;margin:0 0 16px">完整成績</h2>
  <div class="tw"><table><thead><tr><th>名次</th><th>名字</th><th class="n">分數</th><th class="n">答對</th><th class="n">正確率</th><th class="n">平均作答秒數</th></tr></thead><tbody>
  ${list.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td class="n">${p.score || 0}</td><td class="n">${p.correct || 0}/${N}</td><td class="n">${Math.round((p.correct || 0) / N * 100)}%</td><td class="n">${p.answered ? (p.totalMs / p.answered / 1000).toFixed(2) : "-"}</td></tr>`).join("")}
  </tbody></table></div>
  <div class="ctl"><button class="go" id="nw">回到主持首頁</button></div>`;
  $("nw").onclick = () => { offPl && offPl(); offG && offG(); hostHome(); };
}

/* ---------- 題目管理 ---------- */
let draft = [], dirty = false;
function editView() { if (!dirty) draft = JSON.parse(JSON.stringify(questions)).map(q => ({ ...q, o: [0, 1, 2, 3].map(k => q.o[k] || "") })); renderEdit(); }
function renderEdit(msg = "") {
  const opts = Object.entries(RHYTHMS).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join("");
  E.innerHTML = `<div class="ebar"><h2>題目管理（${draft.length} 題）</h2>
    <div class="ctl" style="margin-top:8px"><button class="go" id="sv">儲存</button><button class="ghost" id="add">＋ 新增題目</button><button class="ghost" id="rs">還原預設題目</button><span id="sm" class="${msg.startsWith("✓") ? "" : "err"}">${esc(msg || (dirty ? "有修改尚未儲存" : ""))}</span></div>
    <p class="hint" style="margin:8px 0 0">點選項左邊的圓圈設定正確答案。選項 3、4 可以留空（變成二選一或三選一）。遊戲開始後才修改的題目，下一場才會生效。</p></div>
  ${draft.map((q, i) => `<div class="qc" data-i="${i}"><div class="qch"><b>第 ${i + 1} 題</b>
    <button class="mini" data-act="up" ${i ? "" : "disabled"}>↑</button><button class="mini" data-act="down" ${i < draft.length - 1 ? "" : "disabled"}>↓</button><button class="mini del" data-act="del">刪除</button></div>
    <label>題目<textarea data-f="q" rows="2" maxlength="160">${esc(q.q)}</textarea></label>
    <div class="oe">${[0, 1, 2, 3].map(k => `<label class="oi c${k}"><input type="radio" name="a${i}" data-f="a" value="${k}" ${q.a === k ? "checked" : ""} aria-label="選項 ${k + 1} 為正確答案"><span>${SHAPES[k]}</span><input data-f="o${k}" value="${esc(q.o[k])}" maxlength="60" placeholder="選項 ${k + 1}${k > 1 ? "（可留空）" : ""}"></label>`).join("")}</div>
    <div class="row2"><label>作答秒數<input type="number" data-f="t" min="5" max="120" value="${+q.t || 20}"></label>
    <label>心電圖（選了會顯示在題目上方）<select data-f="ecg"><option value="">不顯示</option>${opts}</select></label></div>
    <div class="prev">${q.ecg ? ecgSVG(q.ecg) : ""}</div></div>`).join("")}
  <button class="ghost" id="add2" style="width:100%;min-height:56px">＋ 新增題目</button>`;
  E.querySelectorAll("select[data-f=ecg]").forEach((s, i) => s.value = draft[i].ecg || "");
  $("sv").onclick = save; $("add").onclick = $("add2").onclick = addQ;
  $("rs").onclick = () => { if (!$("rs").dataset.sure) { $("rs").dataset.sure = 1; $("rs").textContent = "確定要清掉現在的題目？再按一次"; return; } draft = JSON.parse(JSON.stringify(DEFAULT_QUESTIONS)).map(q => ({ ...q, o: [0, 1, 2, 3].map(k => q.o[k] || "") })); dirty = true; renderEdit("已載入預設題目，按「儲存」才會生效"); };
}
function addQ() { draft.push({ q: "", o: ["", "", "", ""], a: 0, t: 20, ecg: "" }); dirty = true; renderEdit(); E.querySelector(".qc:last-of-type textarea")?.focus(); }
E.addEventListener("input", e => {
  const c = e.target.closest(".qc"), f = e.target.dataset.f; if (!c || !f) return;
  const q = draft[+c.dataset.i];
  if (f === "q") q.q = e.target.value; else if (f === "a") q.a = +e.target.value; else if (f === "t") q.t = +e.target.value;
  else if (f === "ecg") { q.ecg = e.target.value; c.querySelector(".prev").innerHTML = q.ecg ? ecgSVG(q.ecg) : ""; }
  else if (f[0] === "o") q.o[+f[1]] = e.target.value;
  dirty = true; const sm = $("sm"); if (sm) { sm.className = "err"; sm.textContent = "有修改尚未儲存"; }
});
E.addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const i = +b.closest(".qc").dataset.i, a = b.dataset.act;
  if (a === "del") { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "確定刪除？"; return; } draft.splice(i, 1); }
  if (a === "up") [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]];
  if (a === "down") [draft[i + 1], draft[i]] = [draft[i], draft[i + 1]];
  dirty = true; renderEdit();
});
async function save() {
  const clean = [];
  for (let i = 0; i < draft.length; i++) {
    const q = draft[i], keep = [0, 1, 2, 3].filter(k => q.o[k].trim());
    if (!q.q.trim()) return renderEdit(`第 ${i + 1} 題沒有題目`);
    if (keep.length < 2) return renderEdit(`第 ${i + 1} 題至少要有 2 個選項`);
    if (!q.o[q.a]?.trim()) return renderEdit(`第 ${i + 1} 題的正確答案是空白選項`);
    const o = q.o.filter(s => s.trim()).map(s => s.trim()), a = keep.indexOf(q.a);
    const item = { q: q.q.trim(), o, a, t: Math.min(120, Math.max(5, Math.round(+q.t) || 20)) };
    if (q.ecg) item.ecg = q.ecg;
    clean.push(item);
  }
  if (!clean.length) return renderEdit("至少要有 1 題");
  try { await setDoc(doc(db, "config", "quiz"), { questions: clean, updatedAt: serverTimestamp() }); }
  catch (e) { return renderEdit("儲存失敗：" + e.message); }
  questions = clean; dirty = false; draft = clean.map(q => ({ ...q, o: [0, 1, 2, 3].map(k => q.o[k] || "") }));
  renderEdit("✓ 已儲存");
  if (gstate === "none") hostHome();
}
