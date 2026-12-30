import { btn, esc } from "../dom.js";
import { tr } from "../i18n/index.js";

export const imageData =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i;

// SVG is accepted only from the local file preview API and displayed in <img>.
export function isPreviewImage(url) {
  return (
    imageData.test(url) ||
    /^data:image\/svg\+xml;base64,[a-zA-Z0-9+/=]+$/.test(url)
  );
}

export function imageButton(url, name = tr("圖片附件")) {
  return btn(
    "enlarge",
    tr("放大圖片"),
    '<img alt="' + esc(name) + '" src="' + esc(url) + '">',
    "imagePreview",
  );
}

export function localMediaKind(url) {
  if (
    !url ||
    url.startsWith("//") ||
    (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^file:\/\/\//i.test(url))
  )
    return;
  const file = url.split(/[?#]/, 1)[0];
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(file)) return "image";
  if (/\.(mp4|mov|webm)$/i.test(file)) return "video";
}

export function mediaLinkOpen(kind, url, inline = false) {
  return (
    '<a href="#" ' +
    (inline ? "data-inline " : "") +
    "data-" +
    kind +
    '="' +
    esc(url) +
    '" title="' +
    esc(kind === "image" ? tr("放大圖片") : tr("影片預覽")) +
    '">'
  );
}
