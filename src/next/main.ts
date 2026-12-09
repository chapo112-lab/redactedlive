import { start } from "./app";

const boot = document.getElementById("status");
start().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : "Next could not start.";
  if (boot) boot.textContent = msg;
  else document.body.insertAdjacentHTML("beforeend", `<p class="boot-error"></p>`);
  const p = document.querySelector(".boot-error");
  if (p) p.textContent = msg;
});
