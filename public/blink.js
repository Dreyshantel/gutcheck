"use strict";
// A minimal Solana Actions (Blink) client: GET the action, render it, POST
// linked actions with the user's input, and follow chained "next" actions.
// It only follows GutCheck's own Actions API (same origin).

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// A read-only Blink still sends an account; GutCheck never asks it to sign anything.
const VIEWER_ACCOUNT = "11111111111111111111111111111111";

function log(line, body) {
  const el = $("#log");
  el.textContent += `${line}\n${body ? JSON.stringify(body, null, 2).slice(0, 1500) + "\n" : ""}\n`;
}

function sameOrigin(url) {
  const u = new URL(url, location.origin);
  if (u.origin !== location.origin) throw new Error("This viewer only opens GutCheck's own Blink.");
  return u;
}

function render(action, msg) {
  const linked = action.links?.actions ?? [];
  const parts = linked
    .map((a, i) => {
      const p = a.parameters?.[0];
      if (p) {
        return `<form class="blink-row" data-i="${i}"><input name="${esc(p.name)}" placeholder="${esc(p.label || p.name)}" ${p.required ? "required" : ""} ${p.pattern ? `pattern="${esc(p.pattern)}" title="${esc(p.patternDescription || "")}"` : ""} spellcheck="false" /><button class="primary">${esc(a.label)}</button></form>`;
      }
      return `<button class="ghost full" data-i="${i}">${esc(a.label)}</button>`;
    })
    .join("");
  $("#blink").innerHTML = `
    <div class="blink-head"><span class="dot"></span>${esc(location.host)} · Solana Action</div>
    <img class="icon" src="${esc(action.icon)}" alt="" />
    <div class="blink-body">
      <h2>${esc(action.title)}</h2>
      <p>${esc(action.description)}</p>
      ${parts}
      ${action.error?.message ? `<div class="blink-msg err">${esc(action.error.message)}</div>` : ""}
      ${msg ? `<div class="blink-msg ${msg.kind}">${esc(msg.text)}</div>` : ""}
    </div>`;
  $("#blink").querySelectorAll("form[data-i]").forEach((f) =>
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const a = linked[Number(f.dataset.i)];
      const name = a.parameters[0].name;
      const value = new FormData(f).get(name).toString().trim();
      run(action, a, { [name]: value });
    }),
  );
  $("#blink").querySelectorAll("button.full[data-i]").forEach((b) => b.addEventListener("click", () => run(action, linked[Number(b.dataset.i)], {})));
}

async function run(current, linked, data) {
  let href = linked.href;
  for (const [k, v] of Object.entries(data)) href = href.replaceAll(`{${k}}`, encodeURIComponent(v));
  const busy = $("#blink").querySelectorAll("button");
  busy.forEach((b) => (b.disabled = true));
  try {
    const url = sameOrigin(href);
    const body = { account: VIEWER_ACCOUNT, type: linked.type, data };
    log(`POST ${url.pathname}${url.search}`, body);
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    log(`← ${res.status}`, out);
    if (!res.ok) return render(current, { kind: "err", text: out.message || `Request failed (${res.status})` });
    if (out.type === "external-link" && out.externalLink) {
      window.open(out.externalLink, "_blank", "noopener");
      return render(current, { kind: "ok", text: "Opened the full report in a new tab." });
    }
    const next = out.links?.next;
    if (next?.type === "inline") return render(next.action);
    if (next?.type === "post") {
      const n = sameOrigin(next.href);
      const r2 = await fetch(n, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: VIEWER_ACCOUNT }) });
      return render(await r2.json());
    }
    render(current, out.message ? { kind: "ok", text: out.message } : undefined);
  } catch (e) {
    render(current, { kind: "err", text: e.message });
  }
}

async function start() {
  const p = new URLSearchParams(location.search);
  const mint = p.get("t");
  const path = mint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) ? `/api/actions/check/${mint}` : "/api/actions/check";
  try {
    const rules = await (await fetch("/actions.json")).json();
    log("GET /actions.json", rules);
    log(`GET ${path}`);
    const res = await fetch(path);
    log(`← ${res.status}  X-Action-Version: ${res.headers.get("x-action-version")}  X-Blockchain-Ids: ${res.headers.get("x-blockchain-ids")}`);
    const action = await res.json();
    log("", action);
    render(action);
  } catch (e) {
    $("#blink").innerHTML = `<div class="err">Couldn't load the Blink: ${esc(e.message)}</div>`;
  }
}
start();
