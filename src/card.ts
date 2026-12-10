// Verdict cards as PNG images: the picture on a GutCheck Blink, and the
// preview image when a GutCheck link is shared on X, Telegram or Discord.
// Drawn as SVG and rendered with resvg, using the bundled Inter font so it
// looks the same on any server.

import { Resvg } from "@resvg/resvg-js";
import { createRequire } from "node:module";
import type { Status, VerdictLevel } from "./core/checks.ts";
import type { Report } from "./service.ts";

const require = createRequire(import.meta.url);
const FONTS = [
  require.resolve("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf"),
  require.resolve("@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf"),
  require.resolve("@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf"),
];

export type CardShape = "wide" | "square";
const SIZE: Record<CardShape, { w: number; h: number }> = { wide: { w: 1200, h: 630 }, square: { w: 1000, h: 1000 } };

const THEME: Record<VerdictLevel, { bg: string; ink: string; band: string }> = {
  "high-risk": { bg: "#fdecec", ink: "#c42b2b", band: "#f3c4c4" },
  caution: { bg: "#fdf3e3", ink: "#b45309", band: "#f2d7a6" },
  "no-red-flags": { bg: "#e9f7ee", ink: "#15803d", band: "#bfe5cc" },
  "not-enough-data": { bg: "#f0f1f3", ink: "#4b5563", band: "#d9dbe0" },
};
const DOT: Record<Status, { fill: string; ink: string }> = {
  ok: { fill: "#e9f7ee", ink: "#15803d" },
  warn: { fill: "#fdf3e3", ink: "#b45309" },
  bad: { fill: "#fdecec", ink: "#c42b2b" },
  unknown: { fill: "#f0f1f3", ink: "#6b7280" },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Keep characters the bundled font can draw (Latin, Greek, Cyrillic, common punctuation). */
export function drawable(s: string, max: number): string {
  const kept = [...s].filter((ch) => /[ -ɏͰ-ӿ‐-‧$€£%]/u.test(ch)).join("").replace(/\s+/g, " ").trim();
  return kept.length > max ? `${kept.slice(0, max - 1).trimEnd()}…` : kept;
}

/** Greedy word wrap by an approximate character budget per line. */
export function wrap(text: string, perLine: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (!line) line = w;
    else if ((line + " " + w).length <= perLine) line += " " + w;
    else {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  const used = lines.join(" ").split(/\s+/).length;
  if (used < words.length && lines.length) lines[lines.length - 1] = `${lines[lines.length - 1]!.replace(/[.,;:]?$/, "")}…`;
  return lines;
}

/** A small status dot: tick, exclamation, cross or question mark, drawn as shapes. */
function dot(cx: number, cy: number, r: number, status: Status): string {
  const c = DOT[status];
  const k = r / 14;
  const stroke = `stroke="${c.ink}" stroke-width="${3.2 * k}" stroke-linecap="round" stroke-linejoin="round" fill="none"`;
  const mark =
    status === "ok"
      ? `<path d="M${cx - 6 * k} ${cy + 0.5 * k} l${4.5 * k} ${4.5 * k} l${8 * k} ${-9 * k}" ${stroke}/>`
      : status === "bad"
        ? `<path d="M${cx - 5 * k} ${cy - 5 * k} l${10 * k} ${10 * k} M${cx + 5 * k} ${cy - 5 * k} l${-10 * k} ${10 * k}" ${stroke}/>`
        : status === "warn"
          ? `<path d="M${cx} ${cy - 6 * k} v${7.5 * k}" ${stroke}/><circle cx="${cx}" cy="${cy + 6 * k}" r="${1.9 * k}" fill="${c.ink}"/>`
          : `<path d="M${cx - 4 * k} ${cy - 3.5 * k} a${4 * k} ${4 * k} 0 1 1 ${5.5 * k} ${3.7 * k} c${-1.3 * k} ${0.6 * k} ${-1.5 * k} ${1.4 * k} ${-1.5 * k} ${2.6 * k}" ${stroke}/><circle cx="${cx}" cy="${cy + 7 * k}" r="${1.9 * k}" fill="${c.ink}"/>`;
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.fill}" stroke="${c.ink}" stroke-opacity="0.25"/>${mark}`;
}

function logo(x: number, y: number, s: number): string {
  const k = s / 32;
  return `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${8 * k}" fill="#0f766e"/><path d="M${x + 9 * k} ${y + 16.5 * k} l${4.5 * k} ${4.5 * k} L${x + 23 * k} ${y + 11 * k}" stroke="#fff" stroke-width="${3.5 * k}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export function reportSvg(r: Pick<Report, "name" | "symbol" | "mint" | "verdict" | "checks">, shape: CardShape): string {
  const { w, h } = SIZE[shape];
  const t = THEME[r.verdict.level];
  const name = drawable(r.symbol || r.name, 16) || `${r.mint.slice(0, 4)}…${r.mint.slice(-4)}`;
  const full = drawable(r.name, 34);
  const passed = r.checks.filter((c) => c.status === "ok").length;
  const pad = 64;
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="${t.bg}"/>`);
  parts.push(`<rect y="${h - 84}" width="${w}" height="84" fill="${t.band}" opacity="0.55"/>`);
  parts.push(logo(pad, h - 66, 48));
  parts.push(`<text x="${pad + 64}" y="${h - 32}" font-family="Inter" font-weight="800" font-size="30" fill="#17201d">GutCheck</text>`);
  parts.push(`<text x="${w - pad}" y="${h - 32}" text-anchor="end" font-family="Inter" font-size="24" fill="#5f6b66">Data: CoinGecko · Solana · Jupiter</text>`);

  parts.push(`<text x="${pad}" y="${pad + 26}" font-family="Inter" font-weight="600" font-size="26" letter-spacing="2" fill="${t.ink}">GUTCHECK VERDICT · ${esc(name.toUpperCase())}</text>`);
  // On the wide card the title must stop before the ten dots (which start ~380px from the right edge).
  const maxTitle = shape === "wide" ? 92 : 104;
  const room = shape === "wide" ? w - pad - 380 - pad : w - 2 * pad;
  const titleSize = Math.min(maxTitle, Math.floor(room / (r.verdict.title.length * 0.6)));
  parts.push(`<text x="${pad}" y="${pad + 118}" font-family="Inter" font-weight="800" font-size="${titleSize}" fill="#17201d">${esc(r.verdict.title)}</text>`);
  parts.push(`<text x="${pad}" y="${pad + 168}" font-family="Inter" font-size="30" fill="#5f6b66">${esc(full)}${full ? " · " : ""}${passed} of ${r.checks.length} checks passed</text>`);

  if (shape === "wide") {
    const lines = wrap(r.verdict.summary, 52, 3);
    lines.forEach((l, i) => parts.push(`<text x="${pad}" y="${pad + 238 + i * 44}" font-family="Inter" font-size="34" fill="#17201d">${esc(l)}</text>`));
    const advice = wrap(r.verdict.advice, 62, 2);
    advice.forEach((l, i) => parts.push(`<text x="${pad}" y="${pad + 262 + lines.length * 44 + i * 38}" font-family="Inter" font-weight="600" font-size="28" fill="${t.ink}">${esc(l)}</text>`));
    // Ten dots, right side.
    r.checks.slice(0, 10).forEach((c, i) => {
      const col = i % 5;
      const row = Math.floor(i / 5);
      parts.push(dot(w - pad - 26 - (4 - col) * 66, pad + 40 + row * 66, 26, c.status));
    });
  } else {
    const flagged = r.checks.filter((c) => c.status !== "ok").slice(0, 6);
    const shown = flagged.length ? flagged : r.checks.slice(0, 6);
    shown.forEach((c, i) => {
      const y = pad + 250 + i * 92;
      parts.push(dot(pad + 28, y, 28, c.status));
      parts.push(`<text x="${pad + 78}" y="${y + 11}" font-family="Inter" font-weight="600" font-size="34" fill="#17201d">${esc(c.question)}</text>`);
    });
    const more = r.checks.length - shown.length;
    if (more > 0) {
      parts.push(`<text x="${pad}" y="${pad + 250 + shown.length * 92}" font-family="Inter" font-size="28" fill="#5f6b66">+ ${more} more check${more === 1 ? "" : "s"}${flagged.length ? ", all passed" : ""}</text>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
}

/** The card for the Blink's first screen and the home page preview. */
export function introSvg(shape: CardShape): string {
  const { w, h } = SIZE[shape];
  const pad = 64;
  const qs = ["Can anyone create more of it?", "Can your tokens be frozen?", "Can you sell it back?", "Is there real money behind it?", "Do a few wallets own most of it?"];
  const parts: string[] = [`<rect width="${w}" height="${h}" fill="#f6f5f1"/>`, logo(pad, pad, 72)];
  parts.push(`<text x="${pad + 92}" y="${pad + 52}" font-family="Inter" font-weight="800" font-size="46" fill="#17201d">GutCheck</text>`);
  const head = shape === "wide" ? ["Check a Solana token", "before you buy it."] : ["Check a Solana", "token before", "you buy it."];
  head.forEach((l, i) => parts.push(`<text x="${pad}" y="${pad + 190 + i * 84}" font-family="Inter" font-weight="800" font-size="76" fill="#17201d">${l}</text>`));
  const top = pad + 190 + head.length * 84 + (shape === "wide" ? 0 : 20);
  const list = shape === "wide" ? qs.slice(0, 3) : qs;
  list.forEach((q, i) => {
    const y = top + i * 64;
    parts.push(dot(pad + 22, y - 10, 22, "ok"));
    parts.push(`<text x="${pad + 62}" y="${y}" font-family="Inter" font-size="32" fill="#17201d">${q}</text>`);
  });
  parts.push(`<text x="${w - pad}" y="${h - 40}" text-anchor="end" font-family="Inter" font-size="24" fill="#5f6b66">Data: CoinGecko · Solana · Jupiter</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
}

export function toPng(svg: string): Buffer {
  return new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: FONTS, defaultFontFamily: "Inter" } }).render().asPng();
}
