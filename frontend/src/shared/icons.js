import { $$ } from "./dom.js";

const paths = {
  inbox: "M3 13l4-9h10l4 9v7H3zM3 13h5l2 3h4l2-3h5",
  type: "M4 8V4h16v4M12 4v16M8 20h8",
  settings:
    "M10 2h4l.5 2.4 1.6.7 2.1-1.3 2.8 2.8-1.3 2.1.7 1.6L23 11v3l-2.6.6-.7 1.6 1.3 2.1-2.8 2.8-2.1-1.3-1.6.7L14 23h-4l-.5-2.5-1.6-.7-2.1 1.3L3 18.3l1.3-2.1-.7-1.6L1 14v-3l2.6-.7.7-1.6L3 6.6l2.8-2.8 2.1 1.3 1.6-.7zM16 12.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  sound: "M3 9h4l5-4v14l-5-4H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14",
  pen: "M15 5l4 4M4 16L17 3a2.83 2.83 0 0 1 4 4L8 20l-5 1zM13 21h8",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  globe:
    "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M6 18L18 6",
  right: "M9 6l6 6-6 6",
  back: "M20 12H4m7-7-7 7 7 7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  side: "M3 4h18v16H3zM9 4v16",
  split: "M3 4h18v16H3zM12 4v16",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6",
  bell: "M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3l-1 2m0 3h.01",
  reload: "M20 10a8 8 0 1 0 0 5M20 4v6h-6",
  folder: "M3 6V4h7l3 3h8v12H3z",
  move: "M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4",
  play: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M10 8v8l6-4z",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  check: "M4 12l5 5L20 6",
  copy: "M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3M11 8h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z",
  chat: "M21 12a9 9 0 0 1-12 8L3 21l1-6a9 9 0 1 1 17-3z",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  infinity:
    "M12 12C9 8 8 6 5.5 6S1 8.5 1 12s2 6 4.5 6S9 16 12 12s4-6 6.5-6 4.5 2.5 4.5 6-2 6-4.5 6S15 16 12 12Z",
  sliders: "M3 6h4m4 0h10M3 18h10m4 0h4M7 4h4v4H7zM13 16h4v4h-4z",
  external: "M10 5H4v15h15v-6M13 4h7v7M20 4 10 14",
  up: "M12 19V5m-6 6 6-6 6 6",
  stop: "M6 6h12v12H6z",
  expand: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
};

export const icon = (k) =>
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[k] +
  '"/></svg>';

export function icons() {
  for (const el of $$("i[data-i]")) el.innerHTML = icon(el.dataset.i);
}
