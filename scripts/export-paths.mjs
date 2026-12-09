// Where Next writes MP4s, and how it turns Opus into AAC. No Classic files are touched.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export function exportFolder(platform = process.platform, home = os.homedir(), env = process.env) {
  if (env.REDACTED_EXPORT_DIR) return path.resolve(env.REDACTED_EXPORT_DIR);
  if (platform === "darwin") return path.join(home, "Movies", "redactedLive");
  return path.join(home, "Videos", "redactedLive");
}

export function safeFileName(name) {
  const base = String(name || "export").split(/[/\\]/).pop() || "export";
  const clean = base.replace(/[^\w.\- ()[\]]+/g, "").replace(/^\.+/, "").slice(0, 120);
  const stem = clean || "export";
  return stem.toLowerCase().endsWith(".mp4") ? stem : stem + ".mp4";
}

export function assertInside(root, file) {
  const r = path.resolve(root);
  const f = path.resolve(file);
  if (f !== r && !f.startsWith(r + path.sep)) throw new Error("Refusing to write outside the export folder.");
  return f;
}

export function uniquePath(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  let file = assertInside(folder, path.join(folder, safeFileName(name)));
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file);
  const stem = file.slice(0, -ext.length);
  for (let n = 2; n < 1000; n++) {
    const next = `${stem}-${n}${ext}`;
    if (!fs.existsSync(next)) return assertInside(folder, next);
  }
  throw new Error("Too many files with that name.");
}

export function saveExport(bytes, name, env = process.env) {
  const folder = exportFolder(process.platform, os.homedir(), env);
  const file = uniquePath(folder, name);
  fs.writeFileSync(file, Buffer.from(bytes));
  return { path: file, folder };
}

export function ffmpegBin() {
  const candidates = ["ffmpeg", "/usr/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];
  for (const c of candidates) {
    if (c.includes(path.sep)) { if (fs.existsSync(c)) return c; continue; }
    return c;
  }
  return "ffmpeg";
}

function run(cmd, args, input) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", (e) => resolve({ code: 127, err: String(e.message || e) }));
    child.on("close", (code) => resolve({ code: code ?? 1, err }));
    if (input) child.stdin.end(input); else child.stdin.end();
  });
}

/** If the MP4 audio is not AAC, transcode the audio and copy the picture. The source file is the export, never the user's media. */
export async function ensureAac(file, codec) {
  if (codec === "aac") return { path: file, audio: "aac", converted: false, warning: "" };
  const tmp = file.replace(/\.mp4$/i, "") + ".aac-tmp.mp4";
  const ff = ffmpegBin();
  const r = await run(ff, ["-y", "-i", file, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", tmp]);
  if (r.code !== 0 || !fs.existsSync(tmp)) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* none */ }
    const why = codec === "none" ? "This file has no audio." : `This file's audio is ${codec || "not AAC"}.`;
    return { path: file, audio: codec || "none", converted: false, warning: `${why} ffmpeg could not convert it to AAC, so TikTok may reject it. Install ffmpeg and export again.` };
  }
  fs.renameSync(tmp, file);
  return { path: file, audio: "aac", converted: true, warning: "" };
}

export function openFolder(folder) {
  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(cmd, [folder], { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
  return { ok: true, folder };
}
