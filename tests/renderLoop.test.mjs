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
const mediaElementsUrl = moduleUrl(readTs("../shared/constants/mediaElements.ts"));
const loggerUrl = moduleUrl(readTs("../shared/utils/logger.ts"));
const pageFetchUrl = moduleUrl(readTs("../shared/utils/pageFetch.ts"));
const videoSettingsUrl = moduleUrl(readTs("../shared/utils/videoSettings.ts"));
const adStateUrl = moduleUrl(readTs("../contents/lib/adState.ts"));
const artworkBrightnessUrl = moduleUrl(
  readTs("../contents/lib/artworkBrightness.ts")
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("@/shared/utils/pageFetch", pageFetchUrl)
);
const kawarpStubUrl = moduleUrl(`export default class Kawarp {}`);
const kawarpManagerUrl = moduleUrl(
  readTs("../contents/lib/kawarpManager.ts")
    .replace("@/shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("@/shared/utils/pageFetch", pageFetchUrl)
    .replace("@/shared/utils/videoSettings", videoSettingsUrl)
    .replace("@kawarp/core", kawarpStubUrl)
    .replace("./adState", adStateUrl)
    .replace("./artworkBrightness", artworkBrightnessUrl)
);

const { DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const { applyThemeLock } = await import(themeLockUrl);
const kawarpManager = await import(kawarpManagerUrl);
const { shouldRenderFrameAt, shouldRunRenderLoop } = kawarpManager;

test("frame limiter defaults to 60 fps and caps a 30 fps loop on a 60 Hz display", () => {
  assert.equal(kawarpManager.MAX_RENDER_FPS, 60);
  assert.equal(shouldRenderFrameAt(16.67, Number.NEGATIVE_INFINITY, 60), true);

  let lastRenderAt = Number.NEGATIVE_INFINITY;
  let renders = 0;
  for (let frame = 0; frame < 600; frame++) {
    const now = frame * (1000 / 60);
    if (shouldRenderFrameAt(now, lastRenderAt, 30)) {
      lastRenderAt = now;
      renders++;
    }
  }
  // 600 rAF ticks at 60 Hz = 10 s -> at most 300 renders at 30 fps.
  assert.ok(renders > 295 && renders <= 300, `expected ~300 renders, got ${renders}`);

  lastRenderAt = Number.NEGATIVE_INFINITY;
  renders = 0;
  for (let frame = 0; frame < 600; frame++) {
    const now = frame * (1000 / 60);
    if (shouldRenderFrameAt(now, lastRenderAt, 60)) {
      lastRenderAt = now;
      renders++;
    }
  }
  assert.equal(renders, 600);

  assert.equal(shouldRenderFrameAt(10, 0, 0), true);
  assert.equal(shouldRenderFrameAt(10, 0, Number.POSITIVE_INFINITY), true);
});

test("render loop decision pauses on hidden/detached/offscreen/paused states", () => {
  const running = {
    isIntersecting: true,
    hostSurfaceDetached: false,
    documentVisible: true,
    userPaused: false,
    playbackPaused: false,
    pauseWhenPlaybackPaused: false,
  };
  assert.equal(shouldRunRenderLoop(running), true);
  assert.equal(shouldRunRenderLoop({ ...running, isIntersecting: false }), false);
  assert.equal(shouldRunRenderLoop({ ...running, hostSurfaceDetached: true }), false);
  assert.equal(shouldRunRenderLoop({ ...running, documentVisible: false }), false);
  assert.equal(shouldRunRenderLoop({ ...running, userPaused: true }), false);

  // Playback pause is opt-in: ignored by default, honored when enabled.
  assert.equal(shouldRunRenderLoop({ ...running, playbackPaused: true }), true);
  assert.equal(shouldRunRenderLoop({ ...running, playbackPaused: true, pauseWhenPlaybackPaused: true }), false);
  assert.equal(shouldRunRenderLoop({ ...running, playbackPaused: false, pauseWhenPlaybackPaused: true }), true);
});

test("returning to visible reactivates the render loop after an occlusion pause", () => {
  const hidden = {
    isIntersecting: true,
    hostSurfaceDetached: false,
    documentVisible: false,
    userPaused: false,
    playbackPaused: false,
    pauseWhenPlaybackPaused: false,
  };
  assert.equal(shouldRunRenderLoop(hidden), false);
  assert.equal(shouldRunRenderLoop({ ...hidden, documentVisible: true }), true);
});

test("render loop constants expose the A/B switch and opt-in playback pause", () => {
  assert.equal(kawarpManager.PAUSE_WHEN_PLAYBACK_PAUSED, false);
  assert.ok(kawarpManager.VIDEO_WATCH_FALLBACK_MS <= 500);
  assert.equal(kawarpManager.VIDEO_WATCH_FALLBACK_MS, 500);
});

test("perf defaults are on and theme lock never forces them back to false", () => {
  assert.equal(DEFAULT_GRADIENT_SETTINGS.perfSkipRedundantFilter, true);
  assert.equal(DEFAULT_GRADIENT_SETTINGS.perfThrottleVideoBrightness, true);
  assert.equal(DEFAULT_GRADIENT_SETTINGS.perfCapVideoFrameRate, true);

  const unlockedOff = applyThemeLock({
    ...DEFAULT_GRADIENT_SETTINGS,
    perfSkipRedundantFilter: false,
    perfThrottleVideoBrightness: false,
    perfCapVideoFrameRate: false,
    kawarpOpacity: 0.1,
  });
  assert.equal(unlockedOff.perfSkipRedundantFilter, false);
  assert.equal(unlockedOff.perfThrottleVideoBrightness, false);
  assert.equal(unlockedOff.perfCapVideoFrameRate, false);
  assert.equal(unlockedOff.kawarpOpacity, DEFAULT_GRADIENT_SETTINGS.kawarpOpacity);

  const lockedDefault = applyThemeLock({ ...DEFAULT_GRADIENT_SETTINGS, kawarpOpacity: 0.1 });
  assert.equal(lockedDefault.perfSkipRedundantFilter, true);
  assert.equal(lockedDefault.perfThrottleVideoBrightness, true);
  assert.equal(lockedDefault.perfCapVideoFrameRate, true);
});
