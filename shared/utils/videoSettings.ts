import type { DynamicMultipliers, GradientSettings } from "../constants/gradientSettings";

// Upper bound for Kawarp render loops (frames per second). Lower it to 30 for the A/B.
export const MAX_RENDER_FPS = 60;
// Lower cap while playback is paused so the background keeps animating at half the cost.
export const PAUSED_RENDER_FPS = 30;
// Hidden window: release the background WebGL context after this long hidden.
export const HIDDEN_RELEASE_MS = 30000;

/**
 * Small allowance for vsync timestamp jitter so a 60 fps cap on a 60 Hz display
 * does not drop every other frame, while a 30 fps cap on a 60/120 Hz display
 * still renders at most once per two vsync intervals.
 */
const FRAME_INTERVAL_SLACK = 0.9;

export const hasFiniteFrameRateCap = (maxFps: number): boolean => Number.isFinite(maxFps) && maxFps > 0;

/** Effective render cap: paused playback drops to min(MAX_RENDER_FPS, PAUSED_RENDER_FPS); playing restores MAX_RENDER_FPS. */
export const effectiveRenderFps = (playbackPaused: boolean, maxFps: number = MAX_RENDER_FPS): number =>
  playbackPaused ? Math.min(maxFps, PAUSED_RENDER_FPS) : maxFps;

/** True when a frame is due for a loop capped at `maxFps` frames per second. */
export const shouldRenderFrameAt = (now: number, lastRenderAt: number, maxFps: number): boolean => {
  if (!hasFiniteFrameRateCap(maxFps)) return true;
  if (!Number.isFinite(lastRenderAt)) return true;
  const interval = 1000 / maxFps;
  return now - lastRenderAt >= interval * FRAME_INTERVAL_SLACK;
};

export const videoMotion = (settings: GradientSettings, multipliers: DynamicMultipliers) => {
  const beat = settings.audioResponsive && settings.videoAudioResponsive && multipliers.isBeat;
  return {
    speed: settings.videoAnimationSpeed * (beat ? settings.videoBeatSpeedMultiplier : 1),
    scale: 1 + (beat ? settings.videoBeatZoom / 100 : 0),
  };
};
