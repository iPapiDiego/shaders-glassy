import type { DynamicMultipliers, GradientSettings } from "../constants/gradientSettings";

// Upper bound for Kawarp render loops (frames per second). Lower it to 30 for the A/B.
export const MAX_RENDER_FPS = 60;
// Lower cap while playback is paused so the background keeps animating at half the cost.
export const PAUSED_RENDER_FPS = 30;
// Hidden window: release the background WebGL context after this long hidden.
export const HIDDEN_RELEASE_MS = 30000;

// Unfocused and without pointer movement for this long, the background freezes.
export const INACTIVE_DELAY_MS = 3000;
// Extra paint time past a crossfade so the frozen frame is the finished one.
export const PAINT_MARGIN_MS = 100;

/**
 * "Inactive" means no focus and no pointer movement for INACTIVE_DELAY_MS. Pointer movement alone
 * also covers a cursor left resting inside a window that got minimized or covered by a game.
 */
export const createInactivityTracker = (onChange: () => void) => {
  let target: { win: Window; doc: Document } | null = null;
  let focused = true;
  let inactive = false;
  let timerId: number | null = null;

  const readFocus = (): boolean => {
    const doc = target?.doc;
    if (!doc || typeof doc.hasFocus !== "function") return true;
    try {
      return doc.hasFocus();
    } catch {
      return true;
    }
  };
  const setInactive = (value: boolean): void => {
    if (inactive === value) return;
    inactive = value;
    onChange();
  };
  const clearTimer = (): void => {
    if (timerId !== null) target?.win.clearTimeout(timerId);
    timerId = null;
  };
  const armTimer = (): void => {
    clearTimer();
    if (!target) return;
    timerId = target.win.setTimeout(() => {
      timerId = null;
      focused = readFocus();
      if (!focused) setInactive(true);
    }, INACTIVE_DELAY_MS);
  };
  const refresh = (): void => {
    if (!target) return;
    const wasFocused = focused;
    focused = readFocus();
    if (focused) {
      clearTimer();
      setInactive(false);
    } else if (wasFocused) {
      armTimer();
    }
  };
  const handlePointerMove = (): void => {
    if (focused) return;
    armTimer();
    setInactive(false);
  };
  const handleMouseOut = (event: Event): void => {
    // No relatedTarget: the pointer left the window, so the countdown starts over.
    if (!focused && !(event as MouseEvent).relatedTarget) armTimer();
  };
  const listeners: [string, EventListener][] = [
    ["focus", refresh],
    ["blur", refresh],
    ["pointermove", handlePointerMove],
    ["mouseout", handleMouseOut],
  ];

  return {
    isInactive: (): boolean => inactive,
    refresh,
    attach(win: Window, doc: Document): void {
      if (target) return;
      target = { win, doc };
      for (const [type, listener] of listeners) win.addEventListener(type, listener, true);
      refresh();
    },
    detach(): void {
      if (!target) return;
      for (const [type, listener] of listeners) target.win.removeEventListener(type, listener, true);
      clearTimer();
      target = null;
      focused = true;
      inactive = false;
    },
  };
};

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
