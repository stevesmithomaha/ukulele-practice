// Copy the static site into dist/ for Tauri and Capacitor.
// The GitHub Pages site keeps using the files at the repo root.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const items = [
  "index.html",
  "favicon.svg",
  "manifest.webmanifest",
  "sw.js",
  "css",
  "js",
  "data",
  "media"
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const item of items) {
  cpSync(join(root, item), join(dist, item), { recursive: true });
}
console.log(`Bundled ${items.length} site paths into dist/`);
