// Preset discovery shared by the Vite dev server and `bun run add-preset`.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const IMG = /\.(png|jpe?g|webp)$/i;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PUBLIC_PRESETS = path.join(ROOT, "public", "presets");

/** Extra folders scanned for presets: REDACTED_PRESETS (":"-separated), ~/redacted-presets, /Volumes/REDACTED SSD/Projects/<x>/preset. */
export function userRoots() {
  const roots = [];
  for (const p of (process.env.REDACTED_PRESETS || "").split(":").filter(Boolean)) roots.push(p);
  roots.push(path.join(os.homedir(), "redacted-presets"));
  const ssd = "/Volumes/REDACTED SSD/Projects";
  try { for (const d of fs.readdirSync(ssd)) roots.push(path.join(ssd, d, "preset")); } catch { /* no SSD */ }
  return roots.filter((r) => { try { return fs.statSync(r).isDirectory(); } catch { return false; } });
}

function walk(dir, depth, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith(".") || e.name === "__MACOSX") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1, out); } else out.push(p);
  }
  return out;
}

/** A preset = a folder with one *.rmtemplate.json; its images (any subfolder) are the cards. */
export function readPreset(dir) {
  const files = walk(dir, 2, []);
  const tpl = files.find((f) => f.toLowerCase().endsWith(".rmtemplate.json"));
  const kitFile = files.find((f) => path.basename(f).toLowerCase() === "kit.json");
  if (!tpl && kitFile) {
    // Song-agnostic picture kit: no template, just a picture pool that cycles on any song's beats.
    let name = path.basename(dir); try { name = JSON.parse(fs.readFileSync(kitFile, "utf8")).name || name; } catch { /* default name */ }
    return { dir, name, kind: "kit", template: "", cards: files.filter((f) => IMG.test(f)).map((f) => path.relative(dir, f)).sort() };
  }
  if (!tpl) return null;
  let name = path.basename(dir);
  try { const j = JSON.parse(fs.readFileSync(tpl, "utf8")); name = j.song?.name || j.take?.name || name; } catch { return null; }
  return { dir, name, template: path.relative(dir, tpl), cards: files.filter((f) => IMG.test(f)).map((f) => path.relative(dir, f)).sort() };
}

/** Preset folders directly under a root (or the root itself if it is one). */
export function presetsUnder(root) {
  const self = readPreset(root); if (self && fs.readdirSync(root).some((f) => f.endsWith(".rmtemplate.json") || f === "kit.json")) return [self];
  const out = [];
  let ents = []; try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { /* */ }
  for (const e of ents) if (e.isDirectory() && !e.name.startsWith(".")) { const p = readPreset(path.join(root, e.name)); if (p) out.push(p); }
  return out;
}

const enc = (rel) => rel.split(path.sep).map(encodeURIComponent).join("/");
/** Everything the browser needs, with URLs. */
export function listAll() {
  const list = [];
  for (const p of presetsUnder(PUBLIC_PRESETS)) {
    const base = "/presets/" + encodeURIComponent(path.basename(p.dir)) + "/";
    list.push({ id: "bundled:" + path.basename(p.dir), name: p.name, kind: p.kind || "template", source: "bundled", template: p.template ? base + enc(p.template) : "", cards: p.cards.map((c) => base + enc(c)) });
  }
  userRoots().forEach((root, ri) => {
    for (const p of presetsUnder(root)) {
      const rel = path.relative(root, p.dir);
      const base = `/__presets/file/${ri}/` + (rel ? enc(rel) + "/" : "");
      list.push({ id: "user:" + p.dir, name: p.name, kind: p.kind || "template", source: p.dir, template: p.template ? base + enc(p.template) : "", cards: p.cards.map((c) => base + enc(c)) });
    }
  });
  return list;
}

/** public/presets/index.json for builds without the dev server. */
export function writeIndex() {
  const list = listAll().filter((p) => p.source === "bundled");
  fs.mkdirSync(PUBLIC_PRESETS, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC_PRESETS, "index.json"), JSON.stringify(list, null, 1) + "\n");
  return list;
}

/** Vite plugin: GET /__presets (list) and /__presets/file/<root>/<path> (files from user folders). */
export function presetsPlugin() {
  return {
    name: "redacted-presets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURI((req.url || "").split("?")[0]);
        if (url === "/__presets") { res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(listAll())); return; }
        const m = url.match(/^\/__presets\/file\/(\d+)\/(.+)$/);
        if (!m) return next();
        const root = userRoots()[+m[1]]; if (!root) { res.statusCode = 404; res.end(); return; }
        const f = path.resolve(root, m[2]);
        if (!f.startsWith(path.resolve(root) + path.sep) || !(IMG.test(f) || f.endsWith(".json"))) { res.statusCode = 403; res.end(); return; }
        fs.readFile(f, (err, buf) => {
          if (err) { res.statusCode = 404; res.end(); return; }
          res.setHeader("Content-Type", f.endsWith(".json") ? "application/json" : /\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg");
          res.end(buf);
        });
      });
    },
  };
}
