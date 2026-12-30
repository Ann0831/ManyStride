import brand from "../../../../shared/brand.json" with { type: "json" };
import catalog from "./catalog.json" with { type: "json" };

export const appName = brand.name;
export let language = "en";
let pluralRules = new Intl.PluralRules(language);

export function resolveLanguage(
  preference,
  languages = globalThis.navigator?.languages ?? [],
) {
  if (preference !== "auto") return preference;
  for (const tag of languages) {
    const locale = new Intl.Locale(tag);
    if (locale.language === "zh")
      return locale.maximize().script === "Hant" ? "zh-Hant" : "zh-Hans";
    if (locale.language === "pt") return "pt-BR";
    if (Object.hasOwn(catalog, locale.language)) return locale.language;
  }
  return "en";
}

export function setLanguage(preference, languages) {
  const next = resolveLanguage(preference, languages);
  pluralRules = new Intl.PluralRules(next);
  language = next;
  return language;
}

// The original Traditional Chinese strings are also the fallback keys.
export function tr(key, values = {}) {
  const messages = catalog[language];
  if (messages && Object.hasOwn(messages, key)) {
    const phrase = messages[key];
    key =
      typeof phrase === "string"
        ? phrase
        : (phrase[pluralRules.select(values.n)] ?? phrase.other);
  }
  return key.replace(/\{(\w+)\}/g, (token, k) =>
    k === "appName" ? appName : (values[k] ?? token),
  );
}

export function localError(text) {
  if (text?.includes(appName)) {
    const key = text.replace(appName, "{appName}");
    if (Object.hasOwn(catalog.en, key)) return tr(key);
  }
  const file = text?.match(/\b(HTML|MP4|WEBM|MOV|TXT|PPTX|Markdown)\b/)?.[0];
  if (file) {
    const key = text.replace(file, "{file}");
    if (Object.hasOwn(catalog.en, key)) return tr(key, { file });
  }
  return text && Object.hasOwn(catalog.en, text) ? tr(text) : text;
}

export function localizeStatic(root) {
  for (const el of root.querySelectorAll("[data-i18n]"))
    el.textContent = tr(el.dataset.i18n);
  for (const attr of ["title", "placeholder", "aria-label", "alt"]) {
    for (const el of root.querySelectorAll("[data-i18n-" + attr + "]"))
      el.setAttribute(attr, tr(el.getAttribute("data-i18n-" + attr)));
  }
}
