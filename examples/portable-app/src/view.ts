import { randomUUID } from "node:crypto";
import { escapeHtml } from "@ever-zero/kit-html";
import type { NativeConversation } from "@ever-zero/runtime-native";
import { walks, summary } from "./walks.js";

export interface Notebook {
  csrf: string;
  conversation: NativeConversation;
}

function shell(title: string, content: string, privatePage = false) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Lake field guide</title><link rel="stylesheet" href="/guide.css"></head>
<body><nav aria-label="Main"><a href="/">Lake field guide</a>
<a href="${privatePage ? "/" : "/start"}">${privatePage ? "Browse walks" : "Private notebook"}</a></nav>
${content}
<footer><span>Ever Zero · Local example</span><span>Fictional routes for practice</span></footer>
</body></html>`;
}

const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;

export function start(csrf: string) {
  return shell("Open a notebook", `<main><h1>Open a private notebook</h1>
<p>Try the offline guide without an account. This browser gets a new guest session for 15 minutes. Signing out clears your notes.</p>
<form action="/start" method="post">${hidden("csrf", csrf)}
<button>Start as a guest</button></form></main>`, true);
}

function notebook({ csrf, conversation }: Notebook) {
  const turns = conversation.transcript().turns;
  return `<ol aria-label="Conversation">${turns.map(turn => `<li>
<p><strong>You</strong> · ${escapeHtml(turn.message)}</p>
<p><strong>Guide</strong> · ${escapeHtml(turn.text ?? "No answer available")}</p></li>`).join("")}</ol>
<form action="/ask" method="post" id="question" enctype="multipart/form-data">${hidden("csrf", csrf)}${hidden("key", randomUUID())}
<label for="message">Ask the guide</label>
<textarea id="message" name="message" rows="3" maxlength="1600" placeholder="Which walk is shorter?" required></textarea>
<label for="notes">Trail notes <span id="note-hint">Optional · .txt files, 64 KiB total</span></label>
<input id="notes" type="file" name="file" multiple accept=".txt,text/plain" aria-describedby="note-hint">
<button>Send question</button></form>
<div class="actions"><span>Guest session · 15 minutes</span>
<form action="/logout" method="post">${hidden("csrf", csrf)}<button>Sign out</button></form></div>`;
}

function profile(walk: typeof walks[number]) {
  const { heights, name, km } = walk;
  const peak = Math.max(...heights);
  const x = (index: number) => (index / (heights.length - 1) * 960).toFixed(1);
  const points = heights.map((height, i) => `${x(i)},${(180 - 156 * height / peak).toFixed(1)}`);
  return `<figure><svg viewBox="0 0 960 180" role="img" aria-label="${escapeHtml(name)} elevation in metres">
<path d="M0 180 L${points.join(" ")} L960 180 Z" fill="currentColor" fill-opacity="0.12"/>
<polyline points="${points.join(" ")}" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
<circle cx="${x(heights.indexOf(peak))}" cy="24" r="7" fill="currentColor"/>
</svg><figcaption>${escapeHtml(name)} · Elevation over ${km} km · Peak ${peak} m</figcaption></figure>`;
}

export function page(title: string, html: string, path: string, visitor?: Notebook) {
  if (path === "/app") {
    if (!visitor) throw new Error("Missing guest");
    return shell(title, html + notebook(visitor), true);
  }
  const walk = walks.find(w => w.path === path);
  const links = walks.filter(w => w !== walk).map(w =>
    `<a class="trail" href="${w.path}"><strong>${escapeHtml(w.name)}</strong><span>${summary(w)}</span></a>`).join("");
  return shell(title, html + profile(walk ?? walks[1]!) + links +
    `<div class="actions"><a class="button" href="/start">Ask the guide</a><span>No sign-up required</span></div>`);
}
