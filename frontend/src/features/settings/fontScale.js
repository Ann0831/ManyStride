import { $ } from "../../shared/dom.js";

const key = "fontScale";

export function createFontScale(preferences) {
  const slider = $("#fontScale");
  const output = $("#fontScaleValue");

  function apply(value) {
    const valid =
      Number(value) >= Number(slider.min) &&
      Number(value) <= Number(slider.max);
    slider.value = valid ? value : slider.defaultValue;
    document.documentElement.style.setProperty(
      "--font-scale",
      String(slider.valueAsNumber / 100),
    );
    output.value = slider.value + "%";
    slider.setAttribute("aria-valuetext", output.value);
  }

  apply(preferences.get(key));
  preferences.listen((name, value) => {
    if (name === key) apply(value);
  });
  return function changeFontScale(percent) {
    apply(percent);
    preferences.set(key, slider.valueAsNumber).then((saved) => {
      if (!saved) apply(preferences.get(key));
    });
  };
}
