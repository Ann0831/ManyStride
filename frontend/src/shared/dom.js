export const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];

export const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const btn = (a, label, content, cls = "") =>
  '<button class="' +
  cls +
  '" data-action="' +
  a +
  '" title="' +
  esc(label) +
  '" aria-label="' +
  esc(label) +
  '">' +
  content +
  "</button>";
