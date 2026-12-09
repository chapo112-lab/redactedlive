import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "./package.json" with { type: "json" };
import { presetsPlugin } from "./scripts/presets-lib.mjs";
import { nextHelperPlugin } from "./scripts/next-helper.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [presetsPlugin(), nextHelperPlugin()],
  optimizeDeps: { include: ["mp4-muxer"] },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { rollupOptions: { input: { classic: path.resolve(root, "index.html"), next: path.resolve(root, "next.html") } } },
});
