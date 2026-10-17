import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };
import { presetsPlugin } from "./scripts/presets-lib.mjs";

export default defineConfig({ plugins: [presetsPlugin()], optimizeDeps: { include: ["mp4-muxer"] }, define: { __APP_VERSION__: JSON.stringify(pkg.version) } });
