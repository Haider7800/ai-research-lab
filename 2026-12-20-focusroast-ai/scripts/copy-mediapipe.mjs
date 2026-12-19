import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const dest = join(root, "public", "mediapipe", "wasm");

if (!existsSync(src)) {
  console.warn("MediaPipe wasm bundle not found; the app will fall back to the CDN.");
  process.exit(0);
}

mkdirSync(dest, { recursive: true });
cpSync(src, dest, {
  recursive: true,
  filter: (from) => !from.includes("mask_tracker"),
});
console.log("Copied MediaPipe wasm assets to public/mediapipe/wasm");
