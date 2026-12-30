import { tr, language } from "../../shared/i18n/index.js";
import { esc } from "../../shared/dom.js";
import { skillAvailable } from "./catalog.js";
export const skillSources = new Map([
  ["user", "個人"],
  ["repo", "專案 Skill"],
  ["plugin", "外掛"],
  ["system", "Codex 內建"],
  ["other", "其他來源"],
]);
export const skillSource = (s) =>
  s.category === "native" ? s.source || "other" : "user";
const skillSourceLabel = (s) =>
  tr(skillSources.get(skillSource(s)) ?? "其他來源");

export function createSkillLabels({ workspace, catalog }) {
  const { canManageSkills } = catalog;
  function skillTime(updatedAt) {
    const date = new Date(updatedAt);
    if (!Number.isFinite(updatedAt) || !Number.isFinite(date.getTime()))
      return '<span class="skillTime">' + tr("最後更新") + " —</span>";
    return (
      '<time class="skillTime" datetime="' +
      date.toISOString() +
      '" title="' +
      esc(date.toLocaleString(language)) +
      '">' +
      tr("最後更新") +
      " " +
      workspace.threadDate.format(date) +
      "</time>"
    );
  }
  function skillLabel(s, cwd) {
    if (!skillAvailable(s, cwd)) return tr("無法使用");
    if (!canManageSkills()) return skillSourceLabel(s);
    const scope = s.allowedProjects
      ? tr("限 {n} 個專案", { n: s.allowedProjects.length })
      : s.allowedSessions
        ? tr("指定 {n} 個對話", { n: s.allowedSessions.length })
        : tr("全部專案");
    return scope + " · " + skillSourceLabel(s);
  }
  return { skillTime, skillLabel };
}
