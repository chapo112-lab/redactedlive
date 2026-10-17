#!/usr/bin/env node
// Free a dev port before starting (macOS + Linux). Only kills the process LISTENING on the port —
// never browsers/clients that merely have a connection open to it — then waits until it's bindable.
// Usage: node scripts/free-port.mjs 4701
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
const port = Number(process.argv[2]);
if (!port) { console.error("usage: free-port.mjs PORT"); process.exit(0); }
const lsof = ["/usr/sbin/lsof", "/usr/bin/lsof", "/bin/lsof"].find(existsSync) ?? "lsof";
function listeners() {
  try { return execFileSync(lsof, ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\s+/).filter(Boolean).map(Number).filter((p) => p && p !== process.pid); }
  catch { // lsof missing or nothing listening; try fuser on Linux
    try { execFileSync("fuser", ["-k", "-TERM", `${port}/tcp`], { stdio: "ignore" }); } catch { /* none */ }
    return [];
  }
}
const free = () => new Promise((ok) => { const s = net.createServer(); s.once("error", () => ok(false)); s.listen({ port, host: "localhost" }, () => s.close(() => ok(true))); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pids = listeners();
if (pids.length) {
  console.log(`  freeing port ${port} (pid ${pids.join(", ")})`);
  for (const p of pids) { try { process.kill(p, "SIGTERM"); } catch { /* gone */ } }
  for (let i = 0; i < 20 && !(await free()); i++) await sleep(100);
  pids = listeners();
  for (const p of pids) { try { process.kill(p, "SIGKILL"); } catch { /* gone */ } }
}
for (let i = 0; i < 30 && !(await free()); i++) await sleep(100);
if (!(await free())) { console.error(`\n  Port ${port} is still busy. Close the other app using it, then run again.\n`); process.exit(1); }
console.log(`\n  ==> Open http://localhost:${port}\n`);
