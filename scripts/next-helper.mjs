import { saveExport, ensureAac, openFolder, exportFolder } from "./export-paths.mjs";
import { spawnSync } from "node:child_process";

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > 512 * 1024 * 1024) { reject(new Error("That export is too large.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
}

function hasFfmpeg() {
  try { return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0; } catch { return false; }
}

function attach(server) {
  server.middlewares.use((req, res, next) => {
    const url = (req.url || "").split("?")[0];
    if (url === "/__next/health" && req.method === "GET") {
      send(res, 200, { folder: exportFolder(), ffmpeg: hasFfmpeg() });
      return;
    }
    if (url === "/__next/open" && req.method === "POST") {
      const folder = exportFolder();
      openFolder(folder);
      send(res, 200, { ok: true, folder });
      return;
    }
    if (url === "/__next/save" && req.method === "POST") {
      readBody(req).then(async (buf) => {
        const name = req.headers["x-filename"] || "export.mp4";
        const codec = String(req.headers["x-audio"] || "");
        const saved = saveExport(buf, String(name));
        const audio = await ensureAac(saved.path, codec);
        send(res, 200, { path: audio.path, folder: saved.folder, audio: audio.audio, converted: audio.converted, warning: audio.warning });
      }).catch((e) => send(res, 500, { error: String(e?.message || e) }));
      return;
    }
    next();
  });
}

export function nextHelperPlugin() {
  return { name: "redactedlive-next-helper", configureServer: attach, configurePreviewServer: attach };
}
