// bun run add-preset <folder>  — copy a preset folder (template json + cards) into public/presets/<slug>/.
import fs from "node:fs";
import path from "node:path";
import { readPreset, PUBLIC_PRESETS, writeIndex } from "./presets-lib.mjs";

const src = process.argv[2];
if (!src) { console.error("Usage: bun run add-preset <preset folder>"); process.exit(1); }
const p = readPreset(path.resolve(src));
if (!p) { console.error(`No *.rmtemplate.json found in ${src}`); process.exit(1); }
const slug = (process.argv[3] || path.basename(p.template).replace(/\.rmtemplate\.json$/i, "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "preset";
const dst = path.join(PUBLIC_PRESETS, slug);
fs.rmSync(dst, { recursive: true, force: true });
for (const rel of [p.template, ...p.cards]) { fs.mkdirSync(path.dirname(path.join(dst, rel)), { recursive: true }); fs.copyFileSync(path.join(p.dir, rel), path.join(dst, rel)); }
writeIndex();
console.log(`Added preset "${p.name}" → public/presets/${slug} (${p.cards.length} card images). Reload redactedLive and pick it under 🎁 Presets.`);
