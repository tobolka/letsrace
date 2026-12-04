import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const run = (seconds: string, code: string, timeout = 7000) => spawnSync(process.execPath,
  ["scripts/bounded-pipeline-step.cjs",seconds,process.execPath,"-e",code], { encoding: "utf8", timeout });

/** Alive means running: a killed process that nobody has reaped yet (a zombie) is gone for our purposes. */
const isRunning = (pid: number) => {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; }
};
const endsWithin = async (pid: number, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end && isRunning(pid);) await new Promise((r) => setTimeout(r, 50));
  return !isRunning(pid);
};

it("preserves success and failures and ends an overlong phase as deferred work", () => {
  expect(run("1","process.exit(0)").status).toBe(0);
  expect(run("1","process.exit(7)").status).toBe(7);
  const interrupted = run("0.1","require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);setInterval(()=>{},1000)");
  expect(interrupted.status).toBe(2);
  expect(interrupted.stdout).toContain("phase_time_budget");
  expect(interrupted.error).toBeUndefined();
});

it("ends a worker that outlives its wrapper and ignores the request to stop", async () => {
  // The wrapper dies at once; the worker it started keeps our output open and ignores SIGTERM.
  const worker = "process.on('SIGTERM',()=>{});console.log('worker '+process.pid);setInterval(()=>{},1000)";
  const wrapper = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(worker)}],{stdio:'inherit'});setInterval(()=>{},1000)`;
  const started = Date.now();
  const result = run("0.3", wrapper, 15000);
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(2);
  expect(Date.now() - started).toBeLessThan(9000);
  const pid = Number(/worker (\d+)/.exec(result.stdout)?.[1]);
  expect(pid).toBeGreaterThan(0);
  expect(await endsWithin(pid, 3000)).toBe(true);
}, 20000);
