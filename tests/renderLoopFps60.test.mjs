import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const moduleUrl = source => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
};
const readTs = relPath => readFileSync(new URL(relPath, import.meta.url), "utf8");

const gradientSettingsUrl = moduleUrl(readTs("../shared/constants/gradientSettings.ts"));
const themeLockUrl = moduleUrl(
  readTs("../shared/constants/themeLock.ts").replace("./gradientSettings", gradientSettingsUrl)
);
const videoSettingsUrl = moduleUrl(readTs("../shared/utils/videoSettings.ts"));
const { shouldRenderFrameAt, MAX_RENDER_FPS, hasFiniteFrameRateCap } = await import(videoSettingsUrl);
const { DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const { applyThemeLock } = await import(themeLockUrl);

test("60 fps cap holds on a 120 Hz display (8.33 ms rAF ticks)", () => {
  assert.equal(MAX_RENDER_FPS, 60);
  assert.equal(hasFiniteFrameRateCap(MAX_RENDER_FPS), true);
  let lastRenderAt = Number.NEGATIVE_INFINITY;
  const renderTimes = [];
  for (let frame = 0; frame < 1200; frame++) {
    const now = frame * 8.33;
    if (shouldRenderFrameAt(now, lastRenderAt, MAX_RENDER_FPS)) {
      lastRenderAt = now;
      renderTimes.push(now);
    }
  }
  // 1200 rAF ticks at 120 Hz = ~10 s; at 60 fps that is ~600 renders.
  assert.ok(renderTimes.length >= 595 && renderTimes.length <= 605, `got ${renderTimes.length} renders`);
  const elapsedS = (renderTimes.at(-1) - renderTimes[0]) / 1000;
  const avgFps = (renderTimes.length - 1) / elapsedS;
  assert.ok(avgFps > 58 && avgFps < 62, `expected ~60 fps, got ${avgFps}`);
});

test("60 fps cap keeps drawing on every vsync on a 60 Hz display (16.67 ms rAF ticks)", () => {
  let lastRenderAt = Number.NEGATIVE_INFINITY;
  const renderTimes = [];
  for (let frame = 0; frame < 600; frame++) {
    const now = frame * 16.67;
    if (shouldRenderFrameAt(now, lastRenderAt, MAX_RENDER_FPS)) {
      lastRenderAt = now;
      renderTimes.push(now);
    }
  }
  assert.equal(renderTimes.length, 600);
  for (let i = 1; i < renderTimes.length; i++) {
    assert.ok(renderTimes[i] - renderTimes[i - 1] <= 17, "every 60 Hz vsync renders");
  }
});

test("videoEnabled defaults to false and theme lock keeps it false", () => {
  assert.equal(DEFAULT_GRADIENT_SETTINGS.videoEnabled, false);
  const locked = applyThemeLock({ ...DEFAULT_GRADIENT_SETTINGS, videoEnabled: true, kawarpOpacity: 0.1 });
  assert.equal(locked.videoEnabled, false);
  assert.equal(locked.kawarpOpacity, DEFAULT_GRADIENT_SETTINGS.kawarpOpacity);
});
