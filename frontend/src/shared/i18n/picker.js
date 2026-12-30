import { setLanguage } from "./index.js";

export const languagePicker = document.getElementById("language");
export function initLanguage(preference) {
  languagePicker.value = preference ?? "en";
  if (!languagePicker.value) languagePicker.value = "en";
  setLanguage(languagePicker.value);
}
