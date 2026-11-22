import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "..");
const outFile = path.join(rootDir, "build", "chrome-mv3-prod", "assets", "fullscreenShaders.js");

const req = createRequire(import.meta.url);
const plasmoReq = createRequire(req.resolve("plasmo/package.json"));
const esbuildReq = createRequire(plasmoReq.resolve("bundle-require"));
const esbuild = esbuildReq("esbuild");

if (!existsSync(path.dirname(outFile))) {
  mkdirSync(path.dirname(outFile), { recursive: true });
}

await esbuild.build({
  entryPoints: [path.join(rootDir, "fullscreen", "fullscreenShaders.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120"],
  minify: true,
  outfile: outFile,
  tsconfig: path.join(rootDir, "tsconfig.json"),
});

console.log(`Built ${path.relative(rootDir, outFile)}`);
