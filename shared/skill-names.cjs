// Shared by the editor and publishing API, including first-use publishing.
const skillNames = (() => {
  const templates = new Map([
    ["article", "write-articles"],
    ["science", "explain-science"],
    ["polish", "polish-writing"],
  ]);
  const valid = (value) =>
    typeof value === "string" &&
    [...value].length <= 63 &&
    value === value.toLowerCase() &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(
      value,
    ) &&
    /\p{L}/u.test(value) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/.test(value) &&
    !/^(?:parallel-)?(?:[a-f0-9-]{36}|[a-f0-9]{32})$/.test(value) &&
    !/^parallel-(article|science|polish)$/.test(value);
  function suggest(id, title) {
    if (templates.has(id)) return templates.get(id);
    const slug = title
      .normalize("NFC")
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "");
    return valid(slug) ? slug : "";
  }
  return { valid, suggest };
})();
if (typeof module !== "undefined") module.exports = skillNames;
