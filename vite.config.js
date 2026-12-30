import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { publishFrontend, sourceVersion } from "./backend/frontend-assets.js";

let version;
export default defineConfig({
  root: fileURLToPath(new URL("./frontend/", import.meta.url)),
  publicDir: false,
  envDir: false,
  build: {
    outDir: "../dist",
    // Older hashed chunks remain available if a watch build fails.
    emptyOutDir: false,
    assetsInlineLimit: 0,
    manifest: true,
    // Changing a view should not invalidate every translation and math parser.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "rendering",
              test: /node_modules\/(markdown-it|katex)\/.*\.m?js$/,
            },
            { name: "translations", test: /shared\/i18n\/catalog\.json$/ },
          ],
        },
      },
    },
  },
  plugins: [
    {
      name: "workspace-brand",
      transformIndexHtml(html) {
        // A watch build can reuse this config after the brand file changes.
        const { name } = JSON.parse(
          readFileSync(new URL("./shared/brand.json", import.meta.url), "utf8"),
        );
        if (typeof name !== "string" || !name.trim() || /[<>\r\n]/.test(name))
          throw Error("Invalid display name in shared/brand.json");
        return html.replaceAll("__APP_NAME__", () =>
          name.replaceAll("&", "&amp;"),
        );
      },
    },
    {
      name: "manystride-publish",
      apply: "build",
      buildStart() {
        version = sourceVersion();
      },
      writeBundle: {
        order: "post",
        handler() {
          publishFrontend(version);
        },
      },
    },
  ],
});
