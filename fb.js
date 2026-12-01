import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
export * from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
export { onAuthStateChanged, signOut };

// 管理員帳號密碼都由 Firestore 規則驗證，不寫在網頁程式碼裡

export const configured = !String(firebaseConfig.apiKey).startsWith("YOUR");
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const firstUser = new Promise(r => { const off = onAuthStateChanged(auth, u => { off(); r(u); }); });
// 玩家：匿名登入，不需要帳號密碼
export async function anon() { const u = await firstUser; return u || (await signInAnonymously(auth)).user; }

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const SHAPES = ["▲", "◆", "●", "■"];
// 計分：答對才有分，0 秒 = 1000 分，時間到 = 500 分，中間依毫秒連續遞減
export const points = (ms, limitMs) => Math.round(1000 - 500 * Math.min(1, Math.max(0, ms) / limitMs));
export function fail(el, e) {
  el.innerHTML = `<div class="card"><h2>連線失敗</h2><p>${esc(e && e.message || e)}</p><p class="mute">請確認 firebase-config.js 已填好、Authentication 已啟用「匿名」、Firestore 規則已發布。</p></div>`;
}
