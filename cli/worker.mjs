import { spawn } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// venv layout differs: bin/python on macOS and Linux, Scripts\python.exe on Windows
export const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");

export function startWorker() {
  const proc = spawn(python, ["-I", path.join(root, "engine/worker.py")], {
    cwd: root,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const pending = new Map();
  let nextId = 1;
  readline.createInterface({ input: proc.stdout }).on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
  });
  proc.on("exit", () => {
    for (const p of pending.values()) p.reject(new Error("worker exited"));
  });
  return {
    call(cmd, args = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        proc.stdin.write(JSON.stringify({ id, cmd, ...args }) + "\n");
      });
    },
    close() { proc.stdin.end(); },
  };
}
