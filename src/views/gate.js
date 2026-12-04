// The sign-in wall: nothing in the app opens without a signed-in account, and there is no way to make
// an account here (sign-ups are closed). A device that was signed in last time (`xz-in`) opens straight
// away, so the owner's app still works offline; the wall comes back as soon as Firebase says nobody is
// signed in (signed out, or the account was switched off). Off in `npm run dev`, so local checks still run.
import { $, esc } from "../lib/util.js";
import { syncAvailable, onSync, signIn, resetPassword } from "../sync/sync.js";

const KEY = "xz-in";
const ON = syncAvailable && !import.meta.env.DEV;
let el = null, busy = false, msg = "", shown = false;

function show() {
  if (shown) return;
  shown = true;
  document.documentElement.dataset.gate = "";
  $(".wrap")?.setAttribute("inert", "");
  $(".side")?.setAttribute("inert", "");
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  render();
}
function hide() {
  if (!shown) return;
  shown = false;
  delete document.documentElement.dataset.gate;
  $(".wrap")?.removeAttribute("inert");
  $(".side")?.removeAttribute("inert");
  el?.remove(); el = null;
}

function render() {
  if (!el) { el = document.createElement("main"); el.className = "gate"; document.body.append(el); }
  const email = el.querySelector("[name=email]")?.value || "";
  el.innerHTML = `<div class="gate-card">
      <h1 class="gate-title">写字本</h1>
      <p class="gate-sub">Sign in to continue.</p>
      <form class="auth" autocomplete="on">
        <label>Email<input name="email" type="email" autocomplete="username" inputmode="email" required value="${esc(email)}"></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <div class="controls">
          <button class="btn primary" type="submit" ${busy ? "disabled" : ""}>Sign in</button>
          <button class="btn link" type="button" data-forgot>Forgot password?</button>
        </div>
        ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ""}
      </form>
    </div>`;
  const form = el.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(form));
    busy = true; msg = ""; render();
    msg = (await signIn(email, password)) || "";
    busy = false;
    if (shown) render();
  });
  el.querySelector("[data-forgot]").addEventListener("click", async () => {
    const email = form.email.value;
    msg = email ? (await resetPassword(email)) || `A reset link was sent to ${email}.` : "Type your email first, then tap Forgot password.";
    render();
  });
}

export function initGate() {
  if (!ON) return;
  if (!localStorage.getItem(KEY)) show();
  onSync((s) => {
    if (s.email) { localStorage.setItem(KEY, "1"); hide(); }
    else if (s.status === "signed-out") { localStorage.removeItem(KEY); show(); }
  });
}
