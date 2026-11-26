// Shared code for shop.html, account.html and shop-admin.html.
// Pages import Firebase only through this file, so the SDK version is pinned in one place.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {
    getAuth, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup,
    signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

export * from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
export { onAuthStateChanged, signOut };

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const inr = paise => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
// Only http(s) links may become hrefs; blocks javascript: URLs stored in Firestore.
export const safeUrl = u => /^https?:\/\//i.test(String(u ?? '')) ? u : '';

// Resolves with the first auth state, so pages can wait for it before querying.
export const ready = new Promise(r => { const off = onAuthStateChanged(auth, u => { off(); r(u); }); });

document.head.insertAdjacentHTML('beforeend', `<style>
    .sh-dlg { border: 0; padding: 2.4rem; width: min(42rem, calc(100vw - 2rem)); max-height: calc(100svh - 2rem); margin: auto; background: #fff; color: #000; }
    .sh-dlg::backdrop { background: rgba(0,0,0,.4); }
    .sh-dlg h2 { font-size: 2rem; letter-spacing: -.02em; margin-bottom: 2rem; padding-right: 5rem; }
    .sh-dlg p { color: #666; line-height: 1.45; }
    .sh-x { position: absolute; top: 2.4rem; right: 2.4rem; color: #666; }
    .sh-x:hover, .sh-link:hover { color: #000; }
    .sh-stack { display: flex; flex-direction: column; gap: 1.6rem; }
    .sh-f { display: flex; flex-direction: column; gap: 1.2rem; }
    .sh-f label { display: flex; flex-direction: column; gap: .4rem; color: #666; font-size: .9rem; }
    .sh-f label.sh-check { flex-direction: row; align-items: center; gap: .8rem; color: #000; font-size: 1.1rem; }
    .sh-f input:not([type=checkbox]), .sh-f textarea, .sh-f select { color: #000; font-size: max(16px, 1.1rem); line-height: 1.3; padding: .5rem 0; border: 0; border-bottom: 1px solid rgba(0,0,0,.18); background: none; border-radius: 0; width: 100%; }
    .sh-f textarea { resize: vertical; min-height: 5rem; }
    .sh-f :is(input, textarea, select):focus-visible { outline: none; border-bottom-color: #000; }
    .sh-row { display: flex; gap: 1.6rem; align-items: center; flex-wrap: wrap; }
    .sh-link { color: #666; text-decoration: underline; text-underline-offset: .2em; }
    .sh-msg { min-height: 1.2em; line-height: 1.45; }
    .sh-msg:empty { display: none; }
    .sh-dl { display: grid; grid-template-columns: auto 1fr; gap: .8rem 1.6rem; }
    .sh-dl dt { color: #666; }
    .sh-dl dd { white-space: pre-line; overflow-wrap: anywhere; }
    .sh-buy:disabled { opacity: .5; cursor: default; }
</style>`);

// Opens a modal <dialog> with the given (already escaped) HTML; removed from the DOM on close.
export function openModal(html, label) {
    const d = document.createElement('dialog');
    d.className = 'sh-dlg';
    d.setAttribute('aria-label', label);
    d.innerHTML = `<button type="button" class="sh-x">Close</button>${html}`;
    d.querySelector('.sh-x').onclick = () => d.close();
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
}

const AUTH_ERR = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/invalid-email': 'Enter a valid email.',
    'auth/missing-email': 'Enter your email first.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Use at least 6 characters for the password.',
    'auth/too-many-requests': 'Too many attempts. Try again in a few minutes.',
    'auth/network-request-failed': 'Network error. Check your connection.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups and try again.',
};

// Resolves with the signed-in user, or null if the dialog is closed first.
export function openSignIn() {
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    return new Promise(resolve => {
        const d = openModal(`
            <h2>Sign in</h2>
            <div class="sh-stack">
                <button type="button" class="sh-buy" data-google>Continue with Google</button>
                <form class="sh-f" novalidate>
                    <label>Email<input type="email" name="email" required autocomplete="email"></label>
                    <label>Password<input type="password" name="password" required minlength="6" autocomplete="current-password"></label>
                    <div class="sh-row">
                        <button class="sh-buy">Sign in</button>
                        <button type="button" class="sh-link" data-create>Create account</button>
                        <button type="button" class="sh-link" data-reset>Forgot password?</button>
                    </div>
                </form>
                <p class="sh-msg" role="status" aria-live="polite"></p>
            </div>`, 'Sign in');
        const f = d.querySelector('form'), msg = d.querySelector('.sh-msg');
        const say = t => { msg.textContent = t; msg.style.color = '#000'; };
        const run = async fn => {
            say('');
            try { await fn(); } catch (e) { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') say(AUTH_ERR[e.code] ?? 'Something went wrong. Try again.'); }
        };
        const valid = () => f.reportValidity();
        d.querySelector('[data-google]').onclick = () => run(() => signInWithPopup(auth, new GoogleAuthProvider()));
        f.onsubmit = e => { e.preventDefault(); if (valid()) run(() => signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value)); };
        d.querySelector('[data-create]').onclick = () => { if (valid()) run(() => createUserWithEmailAndPassword(auth, f.email.value.trim(), f.password.value)); };
        d.querySelector('[data-reset]').onclick = () => {
            if (!f.email.reportValidity()) return;
            run(async () => { await sendPasswordResetEmail(auth, f.email.value.trim()); say('If an account exists for that email, a reset link is on its way.'); });
        };
        let done = false;
        const off = onAuthStateChanged(auth, u => { if (u) { done = true; off(); d.close(); resolve(u); } });
        d.addEventListener('close', () => { if (!done) { off(); resolve(null); } });
    });
}

// Header "Sign in" / "Account" link (#sh-acct in the page markup).
const acct = document.getElementById('sh-acct');
if (acct) {
    onAuthStateChanged(auth, u => { acct.querySelector('span').textContent = u ? 'Account' : 'Sign in'; });
    acct.addEventListener('click', e => { if (!auth.currentUser) { e.preventDefault(); openSignIn(); } });
}

// IST clock, same as the header on other pages.
const clock = document.querySelector('#header-time span');
if (clock) {
    const tick = () => clock.textContent = 'IST ' + new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
    tick(); setInterval(tick, 30000);
}
