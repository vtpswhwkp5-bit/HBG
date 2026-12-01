import { db, anon, configured, esc, fail, SHAPES, doc, getDoc, setDoc, updateDoc, onSnapshot, serverTimestamp } from "./fb.js";
import { ecgSVG } from "./ecg.js";

const v = document.getElementById("v");
let pin = new URLSearchParams(location.search).get("pin") || "", uid, game = {}, me = null, sent = -1, err = "", shownEcg = "";

try {
  if (!configured) throw new Error("firebase-config.js 還沒填入你的 Firebase 設定");
  uid = (await anon()).uid;
  joinForm();
} catch (e) { fail(v, e); }

function joinForm() {
  let name = ""; try { name = localStorage.getItem("hb_name") || ""; } catch (e) { }
  v.innerHTML = `<form class="card" id="f"><h2>我要參賽</h2>
    ${pin ? `<p class="mute">遊戲 PIN：${esc(pin)}</p>` : `<label>遊戲 PIN（看大螢幕）<input id="pn" inputmode="numeric" maxlength="6" required></label>`}
    <label>你的名字<input id="nm" maxlength="12" required autocomplete="nickname" value="${esc(name)}"></label>
    <button class="go" style="width:100%">加入</button><p class="err" id="er"></p>
    <p class="hint" style="margin-top:18px">主持人請由此進入：<a href="admin.html">管理員登入</a></p></form>`;
  document.getElementById("f").onsubmit = async e => {
    e.preventDefault();
    const nm = document.getElementById("nm").value.trim().slice(0, 12), er = document.getElementById("er");
    const p = pin || document.getElementById("pn").value.trim();
    if (!nm) return;
    er.textContent = "加入中…";
    try {
      const g = await getDoc(doc(db, "games", p));
      if (!g.exists()) { er.textContent = "找不到這場遊戲，請確認 PIN"; return; }
      if (g.data().state === "end") { er.textContent = "這場遊戲已經結束了"; return; }
      pin = p;
      const ref = doc(db, "games", pin, "players", uid);
      const s = await getDoc(ref);
      if (s.exists()) await updateDoc(ref, { name: nm });
      else await setDoc(ref, { name: nm, score: 0, correct: 0, answered: 0, totalMs: 0, rank: 0 });
      try { localStorage.setItem("hb_name", nm); sent = +(sessionStorage.getItem("hb_sent_" + pin) ?? -1); } catch (e) { }
      document.getElementById("me").textContent = nm;
      onSnapshot(doc(db, "games", pin), d => { game = d.data() || {}; render(); });
      onSnapshot(ref, d => { me = d.data(); render(); });
    } catch (x) { er.textContent = "加入失敗：" + x.message; }
  };
}

function render() {
  document.body.className = "";
  const st = game.state, tag = `<div class="ptag">${esc(me?.name || "")}</div>`;
  if (st === "lobby") {
    v.innerHTML = `<div class="card">${tag}<h2>加入成功！</h2><p class="mute">看大螢幕，等主持人按「開始遊戲」</p></div>`;
  } else if (st === "question") {
    if (sent === game.q) { v.innerHTML = `<div class="card">${tag}<h2>已送出</h2><p class="mute">等待時間到、公布答案…</p></div>`; return; }
    v.innerHTML = `<div class="phead">${tag}<span class="mute">第 ${game.q + 1} / ${game.total} 題</span></div>${game.ecg ? `<div class="pecg">${ecgSVG(game.ecg)}</div>` : ""}<p class="pq">${esc(game.text)}</p>
      <div class="pbtns">${(game.opts || []).map((o, k) => `<button class="c${k}" data-k="${k}"><i>${SHAPES[k]}</i>${esc(o)}</button>`).join("")}</div><p class="err">${esc(err)}</p>`;
    v.querySelectorAll("[data-k]").forEach(b => b.onclick = () => answer(+b.dataset.k));
  } else if (st === "reveal") {
    const l = me?.last;
    if (!l || l.q !== game.q) { v.innerHTML = `<div class="card">${tag}<p class="mute">計分中…</p></div>`; return; }
    document.body.className = l.ok ? "ok" : "no";
    v.innerHTML = `<div class="card" style="background:transparent;border:0">${tag}<h2>${l.ok ? "答對了！" : l.choice == null ? "沒有作答" : "答錯了"}</h2>
      <p class="big">+${l.pts}</p>${l.ok ? `<p>${(l.ms / 1000).toFixed(2)} 秒答對</p>` : ""}<p>目前第 <b>${me.rank}</b> 名・總分 ${me.score}</p></div>`;
  } else if (st === "announce") {
    v.innerHTML = `<div class="card">${tag}<h2>成績揭曉中！</h2><p class="mute">請看大螢幕</p></div>`;
  } else if (st === "end") {
    v.innerHTML = `<div class="card">${tag}<h2>遊戲結束</h2><p class="big">第 ${me?.rank || "-"} 名</p>
      <p>總分 ${me?.score || 0}・答對 ${me?.correct || 0} / ${game.total}（${Math.round((me?.correct || 0) / (game.total || 1) * 100)}%）</p>
      <p class="mute">平均作答 ${me?.answered ? (me.totalMs / me.answered / 1000).toFixed(2) : "-"} 秒</p></div>`;
  }
}

async function answer(k) {
  const q = game.q; sent = q; err = "";
  try { sessionStorage.setItem("hb_sent_" + pin, q); } catch (e) { }
  render();
  try {
    await setDoc(doc(db, "games", pin, "answers", q + "_" + uid), { q, uid, choice: k, at: serverTimestamp() });
  } catch (e) {
    if (game.state === "question" && game.q === q) { sent = -1; err = "送出失敗，可能已經超時，請再試一次"; render(); }
  }
}
