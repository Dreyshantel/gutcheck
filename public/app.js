"use strict";

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const usd = (n) =>
  n === null || n === undefined
    ? "–"
    : n >= 1e9
      ? `$${(n / 1e9).toFixed(2)}B`
      : n >= 1e6
        ? `$${(n / 1e6).toFixed(2)}M`
        : n >= 1e3
          ? `$${(n / 1e3).toFixed(1)}K`
          : n >= 1
            ? `$${n.toFixed(2)}`
            : n > 0
              ? `$${n.toPrecision(3)}`
              : "$0";
const ICON = { ok: "✓", warn: "!", bad: "✕", unknown: "?" };
const CG_LINK = "https://www.coingecko.com/en/api?utm_source=gutcheck&utm_medium=referral";
const ATTRIB = `<p class="attrib">Data provided by <a href="${CG_LINK}" target="_blank" rel="noopener">CoinGecko</a></p>`;

async function api(path) {
  const res = await fetch(path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function tokenImg(url, name, cls = "tok-img") {
  // The letter sits underneath, so a slow, broken or transparent image still shows something.
  const letter = esc((name || "?").replace(/^[^A-Za-z0-9]+/, "")[0] || "?");
  return `<div class="${cls} blank">${letter}${url ? `<img src="${esc(url)}" alt="" onerror="this.remove()" />` : ""}</div>`;
}

function show(id) {
  for (const s of ["#report", "#wallet"]) $(s).classList.toggle("hidden", s !== id);
}

function loading(el, text) {
  el.innerHTML = `<div class="loading"><div class="spinner"></div>${esc(text)}</div>`;
}

/* ---------- Search ---------- */

$("#search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#q").value.trim();
  if (!q) return;
  $("#matches").classList.add("hidden");
  try {
    const r = await api(`/api/resolve?q=${encodeURIComponent(q)}`);
    if (r.mint) return checkToken(r.mint);
    if (!r.matches.length) {
      $("#matches").innerHTML = `<div class="err">No Solana token called “${esc(q)}” found. Try pasting its address instead.</div>`;
    } else {
      const warn = r.sameName
        ? `<div class="same-name">Several tokens share this name. Anyone can copy a name, so copycats are common. The one listed on CoinGecko is usually the original: check its address.</div>`
        : "";
      $("#matches").innerHTML =
        warn +
        r.matches
          .map(
            (m) =>
              `<button data-mint="${esc(m.address)}"><span><b>${esc(m.symbol)}</b> ${esc(m.name)} <span class="fine mono">${short(m.address)}</span>${m.listed ? ' <span class="listed">Listed on CoinGecko</span>' : ""}</span><span class="fine">${m.holders !== null ? `${m.holders.toLocaleString("en-US")} holders · ` : ""}${usd(m.reserveUsd)} in pools</span></button>`,
          )
          .join("");
    }
    $("#matches").classList.remove("hidden");
  } catch (err) {
    $("#matches").innerHTML = `<div class="err">${esc(err.message)}</div>`;
    $("#matches").classList.remove("hidden");
  }
});

$("#matches").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mint]");
  if (!b) return;
  $("#matches").classList.add("hidden");
  checkToken(b.dataset.mint);
});

document.addEventListener("click", (e) => {
  const c = e.target.closest(".chip[data-mint]");
  if (c) checkToken(c.dataset.mint);
});

async function loadSuggestions() {
  try {
    const s = await api("/api/suggestions");
    const chip = (t) => `<button class="chip" data-mint="${esc(t.address)}">${esc(t.symbol || short(t.address))}</button>`;
    $("#try-trending").innerHTML = s.trending.map(chip).join("") || '<span class="fine">–</span>';
    $("#try-fresh").innerHTML = s.fresh.map(chip).join("") || '<span class="fine">–</span>';
  } catch {
    $(".try").classList.add("hidden");
  }
}

/* ---------- Token report ---------- */

async function checkToken(mint, push = true) {
  const el = $("#report");
  show("#report");
  loading(el, "Checking CoinGecko, the Solana chain and Jupiter…");
  if (push) history.pushState({ mint }, "", `/t/${mint}`);
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const r = await api(`/api/check/${mint}`);
    renderReport(r);
    document.title = `${r.verdict.title}: ${r.symbol || r.name} | GutCheck`;
  } catch (err) {
    el.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  }
}

function renderReport(r) {
  const counts = { ok: 0, warn: 0, bad: 0, unknown: 0 };
  for (const c of r.checks) counts[c.status]++;
  const sources = (c) => c.sources.map((s) => `<span>${esc(s)}</span>`).join("");
  const checks = r.checks
    .map(
      (c) => `<li><details${c.status === "bad" ? " open" : ""}>
        <summary><span class="ico ${c.status}">${ICON[c.status]}</span>
          <span><div class="q">${esc(c.question)}</div><div class="a ${c.status === "bad" ? "bad" : ""}">${esc(c.answer)}</div></span>
          <span class="src">${sources(c)}</span></summary>
        ${c.detail ? `<div class="detail">${esc(c.detail)}</div>` : ""}
      </details></li>`,
    )
    .join("");
  const pools = r.topPools.length
    ? `<table class="rows">${r.topPools
        .map((p) => `<tr><td>${esc(p.name)}<div class="fine">${esc(p.dex)}</div></td><td class="r">${usd(p.reserveUsd)}<div class="fine">${usd(p.volume24hUsd)} traded today</div></td></tr>`)
        .join("")}</table>`
    : '<p class="fine">Nowhere to trade it.</p>';
  const holders = r.topHolders.length
    ? `<table class="rows">${r.topHolders
        .slice(0, 6)
        .map(
          (h, i) =>
            `<tr><td>${i + 1}. <a class="mono" href="https://solscan.io/account/${esc(h.address)}" target="_blank" rel="noopener">${short(h.address)}</a>${h.label ? ` <span class="fine">${esc(h.label)}</span>` : ""}</td><td class="r">${h.pct.toFixed(2)}%</td></tr>`,
        )
        .join("")}</table>`
    : '<p class="fine">Not available for this token.</p>';

  $("#report").innerHTML = `
    <div class="verdict ${r.verdict.level}">
      ${tokenImg(r.imageUrl, r.name)}
      <div>
        <div class="v-label">GutCheck verdict</div>
        <div class="v-title">${esc(r.verdict.title)}</div>
        <div class="v-summary">${esc(r.verdict.summary)}</div>
        <div class="v-advice">${esc(r.verdict.advice)}</div>
        <div class="v-name"><b>${esc(r.name)}</b> ${esc(r.symbol)} · <span class="mono">${short(r.mint)}</span></div>
      </div>
      <div class="v-score"><b>${counts.ok}/${r.checks.length}</b><span>checks passed</span></div>
    </div>
    <div class="facts">
      <div class="fact"><span>Price</span><b>${usd(r.priceUsd)}</b></div>
      <div class="fact" title="Money in the markets where this token trades. More means steadier prices."><span>Money behind it</span><b>${usd(r.liquidityUsd)}</b></div>
      <div class="fact"><span>Warnings</span><b>${counts.bad} serious · ${counts.warn} minor</b></div>
      ${r.gtScore !== null ? `<div class="fact" title="CoinGecko's own score for this token, based on its trading, age, holders and information."><span>CoinGecko score</span><b>${Math.round(r.gtScore)} out of 100</b></div>` : ""}
    </div>
    ${r.missing.length ? `<p class="fine">Couldn't reach: ${esc(r.missing.join(", "))}. Those checks show “?”.</p>` : ""}
    <ul class="checks">${checks}</ul>
    <div class="cols">
      <div class="panel"><h3>Where it trades</h3>${pools}${ATTRIB}</div>
      <div class="panel"><h3>Biggest holders</h3>${holders}${ATTRIB}</div>
    </div>
    <div class="report-foot">
      <span>Checked ${new Date(r.checkedAt).toLocaleString()} · <a href="${esc(r.coingeckoUrl)}" target="_blank" rel="noopener">View on GeckoTerminal</a> · <a href="https://solscan.io/token/${esc(r.mint)}" target="_blank" rel="noopener">Solscan</a></span>
      <span><a href="https://dial.to/?action=solana-action:${encodeURIComponent(`${location.origin}/api/actions/check/${r.mint}`)}" target="_blank" rel="noopener">Open as a Blink</a> <button class="ghost share" id="share">Copy share link</button></span>
    </div>`;
  $("#share").addEventListener("click", async () => {
    await navigator.clipboard?.writeText(`${location.origin}/t/${r.mint}`).catch(() => {});
    $("#share").textContent = "Link copied";
  });
}

/* ---------- Wallet scan ---------- */

function walletProvider() {
  const w = window;
  return w.phantom?.solana ?? w.solflare ?? w.backpack?.solana ?? (w.solana?.connect ? w.solana : null);
}

$("#scan-btn").addEventListener("click", async () => {
  const p = walletProvider();
  if (!p) {
    $("#addr-input").value = "";
    $("#addr-dialog").showModal();
    return;
  }
  try {
    const res = await p.connect();
    const key = (res?.publicKey ?? p.publicKey)?.toString();
    if (key) scanWallet(key);
  } catch (e) {
    alert(`Wallet connection cancelled: ${e.message ?? e}`);
  }
});

$("#addr-dialog form").addEventListener("submit", (e) => {
  const v = $("#addr-input").value.trim();
  if (e.submitter?.value === "ok" && v) scanWallet(v);
});

async function scanWallet(owner, push = true) {
  const el = $("#wallet");
  show("#wallet");
  loading(el, "Reading your tokens from Solana and checking each one… (up to 30 seconds)");
  if (push) history.pushState({ owner }, "", `/?w=${owner}`);
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const w = await api(`/api/wallet/${owner}`);
    const count = (lvl) => w.tokens.filter((t) => t.verdict?.level === lvl).length;
    const rows = w.tokens
      .map(
        (t) => `<li data-mint="${esc(t.mint)}">
          ${tokenImg(t.imageUrl, t.name, "w-img")}
          <div><b>${t.symbol ? esc(t.symbol) : `<span class="mono">${short(t.mint)}</span>`}</b> <span class="fine">${esc(t.name)}</span>
            <div class="w-flags">${t.flags.length ? esc(t.flags.map((f) => f.flag).slice(0, 3).join(" · ")) : t.verdict ? "No warnings" : "Couldn't check"}</div></div>
          <div class="w-val fine">${t.valueUsd !== null ? usd(t.valueUsd) : ""}</div>
          ${t.verdict ? `<span class="pill ${t.verdict.level}">${esc(t.verdict.title)}</span>` : '<span class="pill not-enough-data">Unknown</span>'}
        </li>`,
      )
      .join("");
    el.innerHTML = `
      <div class="w-head">
        <div><div class="fine">Wallet <span class="mono">${short(w.owner)}</span> · read-only</div><h2>${w.scanned} token${w.scanned === 1 ? "" : "s"} checked</h2></div>
        <div class="w-sum">
          <span class="pill high-risk">${count("high-risk")} high risk</span>
          <span class="pill caution">${count("caution")} be careful</span>
          <span class="pill no-red-flags">${count("no-red-flags")} no red flags</span>
        </div>
      </div>
      ${w.tokens.length ? `<ul class="w-list">${rows}</ul>` : '<p class="fine">No tokens to check in this wallet. (SOL and dollar stablecoins like USDC are skipped.)</p>'}
      <p class="fine">Riskiest first. Tap a token to see why. Got tokens you never bought? Those are often scam airdrops: don't open their links or try to sell them. Values are shown only where the price can be trusted.${w.notScanned > 0 ? ` This wallet holds ${w.notScanned} more token${w.notScanned === 1 ? "" : "s"}; GutCheck checks the ${w.scanned} most valuable.` : ""}</p>
      ${ATTRIB}`;
  } catch (err) {
    el.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  }
}

$("#wallet").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-mint]");
  if (li) checkToken(li.dataset.mint);
});

/* ---------- Routing ---------- */

function route() {
  const p = new URLSearchParams(location.search);
  const path = location.pathname.match(/^\/t\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  const mint = path?.[1] ?? p.get("t");
  if (mint) {
    $("#q").value = mint;
    checkToken(mint, false);
  } else if (p.get("w")) scanWallet(p.get("w"), false);
  else {
    $("#report").classList.add("hidden");
    $("#wallet").classList.add("hidden");
  }
}
window.addEventListener("popstate", route);
loadSuggestions();
route();
