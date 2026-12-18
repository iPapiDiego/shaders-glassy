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

const videoSettings = await import(videoSettingsUrl);
const kawarpManager = await import(kawarpManagerUrl);
const { shouldRenderFrameAt, MAX_RENDER_FPS, PAUSED_RENDER_FPS, effectiveRenderFps } = kawarpManager;

test("paused playback lowers the render cap to 30 fps and playing restores 60", () => {
  assert.equal(PAUSED_RENDER_FPS, 30);
  assert.equal(videoSettings.PAUSED_RENDER_FPS, 30);
  assert.equal(MAX_RENDER_FPS, 60);
  assert.equal(kawarpManager.PAUSE_WHEN_PLAYBACK_PAUSED, false);

  assert.equal(effectiveRenderFps(false), 60);
  assert.equal(effectiveRenderFps(true), 30);
  // The paused cap is min(MAX_RENDER_FPS, PAUSED_RENDER_FPS): a lower global cap wins.
  assert.equal(effectiveRenderFps(true, 24), 24);
  assert.equal(effectiveRenderFps(true, 120), 30);
  assert.equal(effectiveRenderFps(false, 120), 120);
});

test("paused ticks render ~30 fps instead of 60 fps on a 60 Hz display", () => {
  for (const [playbackPaused, expected] of [
    [true, 300],
    [false, 600],
  ]) {
    let lastRenderAt = Number.NEGATIVE_INFINITY;
    let renders = 0;
    for (let frame = 0; frame < 600; frame++) {
      const now = frame * (1000 / 60);
      const fps = effectiveRenderFps(playbackPaused);
      if (shouldRenderFrameAt(now, lastRenderAt, fps)) {
        lastRenderAt = now;
        renders++;
      }
    }
    if (playbackPaused) {
      assert.ok(renders > 295 && renders <= expected, `expected ~${expected} paused renders, got ${renders}`);
    } else {
      assert.equal(renders, expected);
    }
  }
});

test("pause lowers the cap and resume raises it on the same running loop without a gap reset", () => {
  let lastRenderAt = Number.NEGATIVE_INFINITY;
  const renderTimes = [];
  let paused = false;
  for (let frame = 0; frame < 600; frame++) {
    if (frame === 200) paused = true;
    if (frame === 500) paused = false;
    const now = frame * (1000 / 60);
    if (shouldRenderFrameAt(now, lastRenderAt, effectiveRenderFps(paused))) {
      lastRenderAt = now;
      renderTimes.push(now);
    }
  }
  const playingStart = renderTimes.filter(t => t < 200 * (1000 / 60));
  const pausedWindow = renderTimes.filter(t => t >= 200 * (1000 / 60) && t < 500 * (1000 / 60));
  const playingEnd = renderTimes.filter(t => t >= 500 * (1000 / 60));
  assert.ok(playingStart.length > 190 && playingStart.length <= 200, `start renders ${playingStart.length}`);
  assert.ok(pausedWindow.length > 145 && pausedWindow.length <= 150, `paused renders ${pausedWindow.length}`);
  assert.ok(playingEnd.length > 95 && playingEnd.length <= 100, `resumed renders ${playingEnd.length}`);
  // Once playing again, the frame after resume renders immediately (last frame within ~33 ms).
  const firstAfterResume = playingEnd[0];
  const lastPaused = pausedWindow.at(-1);
  assert.ok(firstAfterResume - lastPaused <= 34, `resume gap ${firstAfterResume - lastPaused} ms`);
});

test("setPlaybackPaused toggles without throwing and the loop decision stays independent", () => {
  kawarpManager.setPlaybackPaused(false);
  kawarpManager.setPlaybackPaused(true);
  kawarpManager.setPlaybackPaused(true);
  assert.equal(
    kawarpManager.shouldRunRenderLoop({
      isIntersecting: true,
      hostSurfaceDetached: false,
      documentVisible: true,
      userPaused: false,
      playbackPaused: true,
      pauseWhenPlaybackPaused: kawarpManager.PAUSE_WHEN_PLAYBACK_PAUSED,
    }),
    true
  );
  kawarpManager.setPlaybackPaused(false);
});
