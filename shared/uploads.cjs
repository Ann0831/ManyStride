// Images use Codex's native image input. Other attachments travel as files.
const maxBytes = 250_000_000;
const videoTypes = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
};
const extensions = new Set([
  ...Object.keys(videoTypes),
  ..."pdf doc docx ppt pptx xls xlsx odt ods odp rtf epub pages numbers key".split(
    " ",
  ),
  ..."txt md markdown csv tsv log tex bib srt vtt json jsonl xml yaml yml toml html css sql ipynb py js ts java cpp c h rs go".split(
    " ",
  ),
]);
const accept = [
  "image/png",
  "image/jpeg",
  "image/webp",
  ...Array.from(extensions, (ext) => "." + ext),
].join(",");
function videoType(name) {
  const ext = name.split(".").pop().toLowerCase();
  return Object.hasOwn(videoTypes, ext) ? videoTypes[ext] : null;
}
function validName(name) {
  return (
    typeof name === "string" &&
    name === name.trim() &&
    !/[\x00-\x1f\x7f<>:"/\\|?*\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(
      name,
    ) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*\./i.test(name) &&
    new TextEncoder().encode(name).length <= 255 &&
    name.lastIndexOf(".") > 0 &&
    extensions.has(name.split(".").pop().toLowerCase())
  );
}
const inputName = "input.txt";
const inputNotice =
  "The first attachment (input.txt) is my complete message. Read it as my request before responding. Other attachments are reference material. Here is an excerpt from the end:";
const inputLimit = 2000;
function isLongInput(text) {
  // Count Unicode code points, not UTF-16 units. Only inspect the boundary.
  return (
    text.length > inputLimit &&
    (text.length > inputLimit * 2 || Array.from(text).length > inputLimit) &&
    /\S/.test(text)
  );
}
function isLongPaste(text) {
  // Count only the clipboard chunk, independent of draft text or panel width.
  return isLongInput(text) || text.trimEnd().split(/\r\n?|\n/, 16).length > 15;
}
function inputPreview(text) {
  // Only split a bounded suffix, even for a single huge line or a pasted log.
  const end = text.trimEnd().slice(-600);
  const lines = end
    .split(/\r\n?|\n/)
    .slice(-3)
    .join("\n");
  const chars = Array.from(lines);
  return (chars.length > 300 ? "…" : "") + chars.slice(-300).join("");
}
function messageFields(text, applyRules) {
  const long = isLongInput(text);
  const message = long ? "" : text;
  return {
    text: applyRules ? applyRules(message) : message,
    ...(long && { longInput: text }),
  };
}
module.exports = {
  maxBytes,
  accept,
  validName,
  videoType,
  inputName,
  inputNotice,
  isLongInput,
  isLongPaste,
  inputPreview,
  messageFields,
};
