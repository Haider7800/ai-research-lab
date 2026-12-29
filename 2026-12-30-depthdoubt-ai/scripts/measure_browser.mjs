#!/usr/bin/env node
/** Measure live-mode FPS and per-frame latency in headless Chrome. */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

async function loadPuppeteer() {
  try {
    return require("puppeteer-core");
  } catch {
    return null;
  }
}

const url = process.argv[2] || "http://127.0.0.1:4173/";
const chrome = process.env.CHROME || "/usr/bin/google-chrome";

const puppeteer = await loadPuppeteer();
if (!puppeteer) {
  console.error("puppeteer-core is required for the browser measurement");
  process.exit(2);
}

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--use-gl=swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForFunction(() => {
  const el = document.querySelector(".telemetry");
  return el && /FPS/.test(el.textContent || "") && !/^0\.0 FPS/.test(el.textContent || "");
}, { timeout: 120000 });
await new Promise((r) => setTimeout(r, 8000));
const sample = await page.evaluate(() => {
  const text = document.querySelector(".telemetry")?.textContent || "";
  const status = document.body.innerText;
  return { text, statusHasPrivacy: status.includes("Nothing is uploaded") };
});
await browser.close();
const fps = Number((sample.text.match(/([0-9.]+) FPS/) || [])[1]);
const ms = Number((sample.text.match(/([0-9.]+) ms\/frame/) || [])[1]);
const provider = (sample.text.match(/· ([^·]+) ·/) || [])[1] || "";
const out = {
  url,
  telemetry: sample.text.trim(),
  fps,
  ms_per_frame: ms,
  provider: provider.trim(),
  privacy_note_visible: sample.statusHasPrivacy,
  hardware_note: "Measured in headless Google Chrome on this VM. See benchmark-results.json hardware block for CPU.",
};
writeFileSync(new URL("../browser-latency.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
