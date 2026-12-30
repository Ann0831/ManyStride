import { tr } from "./i18n/index.js";
export const threadName = (t) => (t.untitled ? tr("新對話") : t.name);
export const folder = (t) => t.cwd?.split("/").pop() || tr("未分類");
export function projectKey(cwd) {
  return cwd ? cwd.replace(/\/+$/, "") || "/" : "";
}
export const projectName = (dir) => dir.split("/").pop() || dir || tr("未分類");
export const newestFirst = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);
