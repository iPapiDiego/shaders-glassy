import {
  DEFAULT_DYNAMIC_MULTIPLIERS,
  DEFAULT_GRADIENT_SETTINGS,
  type DynamicMultipliers,
  type GradientSettings,
} from "@/shared/constants/gradientSettings";
import {
  ANIMATED_ART_VIDEO_ID,
  ANIMATED_ART_VIDEO_SELECTOR,
  PLAYER_BAR_THUMBNAIL_CONTAINER_SELECTOR,
  PLAYER_VIDEO_SELECTOR,
  SONG_IMAGE_CONTAINER_SELECTOR,
} from "@/shared/constants/mediaElements";
import { logger } from "@/shared/utils/logger";
import { pageFetch } from "@/shared/utils/pageFetch";
import {
  effectiveRenderFps,
  hasFiniteFrameRateCap,
  HIDDEN_RELEASE_MS,
  MAX_RENDER_FPS,
  PAINT_MARGIN_MS,
  PAUSED_RENDER_FPS,
  createInactivityTracker,
  shouldRenderFrameAt,
  videoMotion,
} from "@/shared/utils/videoSettings";
import Kawarp, { type KawarpVideoOptions } from "@kawarp/core";
import { isAdPlaying } from "./adState";
import { brightnessForHighlight, measureArtworkHighlight, measureHighlightLuminance } from "./artworkBrightness";

interface KawarpState {
  backdrop: HTMLDivElement | null;
  container: HTMLDivElement | null;
  target: HTMLElement | null;
  canvas: HTMLCanvasElement | null;
  instance: Kawarp | null;
  currentImageUrl: string | null;
  lastSettings: GradientSettings | null;
  lastMultipliers: DynamicMultipliers | null;
  observer: IntersectionObserver | null;
  isVisible: boolean;
  isTransitioning: boolean;
  pendingImageUrl: string | null;
  transitionTimeoutId: number | null;
  currentScale: number;
  targetScale: number;
  scaleAnimationId: number | null;
  currentSpeed: number;
  targetSpeed: number;
  speedBeforePause: number;
  speedAnimationId: number | null;
  isPaused: boolean;
  highlightLuminance: number | null;
  videoMode: boolean;
  videoSource: HTMLVideoElement | null;
  videoUnavailableSince: number | null;
  failedVideoSrc: string | null;
  brightnessSampledAt: number;
  brightnessSampledTime: number;
  stopWatchingOutput: (() => void) | null;
  // Set only for the floating-window instance: Kawarp schedules its loop on the realm that
  // constructed it (this content script's window), which stops when the main window is minimized.
  pipWindow: Window | null;
  pipAnimationId: number | null;
  renderAnimationId: number | null;
  lastRenderAt: number;
  /** Pending paint window in ms (null: nothing new to show) and when it ends. */
  paintMs: number | null;
  paintUntil: number | null;
  lastAppliedTransition: string | null;
  lastAppliedFilter: string | null;
  lastAppliedBrightness: number | null;
  brightnessSampledSrc?: string | null;
  hiddenReleaseTimerId: number | null;
  contextReleased: boolean;
  contextRecreating: boolean;
  releasedPhase: number | null;
  snapshotElement: HTMLElement | null;
  stopWatchingPipVisibility: (() => void) | null;
}

const createEmptyState = (): KawarpState => ({
  backdrop: null,
  container: null,
  target: null,
  canvas: null,
  instance: null,
  currentImageUrl: null,
  lastSettings: null,
  lastMultipliers: null,
  observer: null,
  isVisible: true,
  isTransitioning: false,
  pendingImageUrl: null,
  transitionTimeoutId: null,
  currentScale: 1,
  targetScale: 1,
  scaleAnimationId: null,
  currentSpeed: 1,
  targetSpeed: 1,
  speedBeforePause: 1,
  speedAnimationId: null,
  isPaused: false,
  highlightLuminance: null,
  videoMode: false,
  videoSource: null,
  videoUnavailableSince: null,
  failedVideoSrc: null,
  brightnessSampledAt: 0,
  brightnessSampledTime: -1,
  brightnessSampledSrc: null,
  stopWatchingOutput: null,
  pipWindow: null,
  pipAnimationId: null,
  renderAnimationId: null,
  lastRenderAt: Number.NEGATIVE_INFINITY,
  paintMs: null,
  paintUntil: null,
  lastAppliedTransition: null,
  lastAppliedFilter: null,
  lastAppliedBrightness: null,
  hiddenReleaseTimerId: null,
  contextReleased: false,
  contextRecreating: false,
  releasedPhase: null,
  snapshotElement: null,
  stopWatchingPipVisibility: null,
});

const SCALE_LERP_UP = 0.5;
const SCALE_LERP_DOWN = 0.12;
const SCALE_THRESHOLD = 0.001;

const SPEED_LERP_UP = 0.05;
const SPEED_LERP_DOWN = 0.03;
const SPEED_THRESHOLD = 0.001;

export const PIP_LOCATION = "pip";

export { effectiveRenderFps, HIDDEN_RELEASE_MS, MAX_RENDER_FPS, PAUSED_RENDER_FPS, shouldRenderFrameAt };
// Opt-in: freeze the main loop while playback is paused and resume on play.
// Playback pause still lowers the main loop cap to PAUSED_RENDER_FPS while this is false.
export const PAUSE_WHEN_PLAYBACK_PAUSED = false;

// Matches the cosine blend @kawarp/core uses for image crossfades.
const KAWARP_CROSSFADE_EASING = "cubic-bezier(0.37, 0, 0.63, 1)";
const SETTING_CHANGE_FILTER_TRANSITION_MS = 150;
export const VIDEO_WATCH_FALLBACK_MS = 500;
// Video events cover source/availability changes; the fallback interval catches missed states.
const VIDEO_WATCH_MEDIA_EVENTS = ["loadedmetadata", "emptied", "loadstart", "peard:src-changed"] as const;
const VIDEO_WATCH_NAVIGATION_EVENTS = ["yt-navigate-finish", "popstate"] as const;
// Buffering and source swaps briefly report no video; keep the last frame instead of flashing artwork.
const VIDEO_UNAVAILABLE_GRACE_MS = 1500;
const ZOOM_LERP_MIN = 0.01;
const ZOOM_LERP_MAX = 1;
const VIDEO_BRIGHTNESS_DEADBAND = 0.01;
export const OPTIMIZED_VIDEO_BRIGHTNESS_INTERVAL_MS = 400;
export const OPTIMIZED_VIDEO_SAMPLE_FPS = 24;

export interface RenderLoopSignals {
  /** Whether the canvas intersects the viewport (IntersectionObserver). */
  isIntersecting: boolean;
  /** `data-video-surface-detached` on <html>, set by the host when minimized/hidden. */
  hostSurfaceDetached: boolean;
  /** Current document visibility, refreshed by navigationManager's visibility poll. */
  documentVisible: boolean;
  /** Explicit pause (pauseOnInactive / pauseKawarp). */
  userPaused: boolean;
  /** Whether playback is paused (only consulted when pauseWhenPlaybackPaused is true). */
  playbackPaused: boolean;
  pauseWhenPlaybackPaused: boolean;
  /** Unfocused and idle: stops the loop only, the WebGL context is kept. */
  inactive?: boolean;
}

/** Single decision for whether the main Kawarp loop should be running. */
export const shouldRunRenderLoop = ({
  isIntersecting,
  hostSurfaceDetached,
  documentVisible,
  userPaused,
  playbackPaused,
  pauseWhenPlaybackPaused,
  inactive = false,
}: RenderLoopSignals): boolean =>
  isIntersecting &&
  !hostSurfaceDetached &&
  documentVisible &&
  !userPaused &&
  !inactive &&
  (!pauseWhenPlaybackPaused || !playbackPaused);

const isVideoMode = (state: KawarpState): boolean => state.videoMode && !!state.lastSettings?.videoEnabled;
const hasHdrDisplay = (canvas: HTMLCanvasElement): boolean =>
  canvas.ownerDocument.defaultView?.matchMedia("(dynamic-range: high)").matches ?? false;

const outputDithering = (state: KawarpState, requested: number): number => {
  const reduction = isVideoMode(state) ? state.lastSettings?.videoHdrDitheringScale ?? 1 : 1;
  return state.instance?.highPrecisionOutput && state.canvas && hasHdrDisplay(state.canvas)
    ? requested * reduction
    : requested;
};

const watchOutputDisplay = (state: KawarpState): void => {
  const query = state.canvas?.ownerDocument.defaultView?.matchMedia("(dynamic-range: high)");
  const update = () => {
    if (state.instance && state.lastSettings) {
      const settings = state.lastSettings;
      state.instance.dithering = outputDithering(
        state,
        isVideoMode(state) ? settings.videoDithering : settings.kawarpDithering
      );
      logger.log("Canvas output precision", {
        canvas: state.container?.id,
        hdrDisplay: query?.matches ?? false,
        float16DrawingBuffer: state.instance.highPrecisionOutput,
      });
    }
  };
  update();
  query?.addEventListener("change", update);
  state.stopWatchingOutput = () => query?.removeEventListener("change", update);
};

const modeMotion = (state: KawarpState, settings: GradientSettings, multipliers: DynamicMultipliers) =>
  isVideoMode(state)
    ? videoMotion(settings, multipliers)
    : {
        speed: settings.kawarpAnimationSpeed * multipliers.speedMultiplier,
        scale: multipliers.scaleMultiplier,
      };

const applyModeSettings = (state: KawarpState, updateOpacity = true): void => {
  const settings = state.lastSettings;
  if (!state.instance || !settings) return;
  const video = isVideoMode(state);
  const motion = modeMotion(state, settings, state.lastMultipliers ?? DEFAULT_DYNAMIC_MULTIPLIERS);
  state.instance.setOptions({
    warpIntensity: video ? settings.videoWarpIntensity : settings.kawarpWarpIntensity,
    blurPasses: video ? settings.videoBlurPasses : settings.kawarpBlurPasses,
    animationSpeed: state.isPaused ? 0 : motion.speed,
    transitionDuration: settings.kawarpTransitionDuration,
    saturation: video ? settings.videoSaturation : settings.kawarpSaturation,
    dithering: outputDithering(state, video ? settings.videoDithering : settings.kawarpDithering),
  });
  if (state.isPaused) state.instance.renderFrame();
  requestPaint(state, settings.kawarpTransitionDuration);
  state.currentSpeed = state.isPaused ? 0 : motion.speed;
  state.targetSpeed = state.currentSpeed;
  state.targetScale = motion.scale;
  if (state.scaleAnimationId === null) state.scaleAnimationId = requestAnimationFrame(() => animateScale(state));
  if (updateOpacity && state.container)
    state.container.style.opacity = String(video ? settings.videoOpacity : settings.kawarpOpacity);
};

const loadImageSafely = async (instance: Kawarp, url: string): Promise<void> => {
  try {
    await instance.loadImage(url);
  } catch {
    const response = await pageFetch(url);
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    try {
      await instance.loadImage(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }
};

export const applyArtworkBrightness = (state: KawarpState, transitionMs?: number): void => {
  if (!state.container || !state.lastSettings) return;
  const settings = state.lastSettings;
  const video = isVideoMode(state);
  const autoDimStrength = video ? settings.videoDimStrength : settings.autoDimStrength;
  const filterTransitionMs = video
    ? settings.videoBrightnessTransition
    : transitionMs ?? settings.kawarpTransitionDuration;
  const rawBrightness =
    settings.autoDimBrightArtwork && state.highlightLuminance !== null
      ? brightnessForHighlight(state.highlightLuminance, autoDimStrength)
      : 1;
  const isHidden = state.container.style.opacity === "0";
  const nextTransition = `opacity 0.5s ease-out, filter ${isHidden ? 0 : filterTransitionMs}ms ${KAWARP_CROSSFADE_EASING}`;

  if (!settings.perfSkipRedundantFilter) {
    state.lastAppliedTransition = null;
    state.lastAppliedFilter = null;
    state.lastAppliedBrightness = null;
    state.container.style.transition = nextTransition;
    state.container.style.filter = rawBrightness < 1 ? `brightness(${rawBrightness})` : "";
    return;
  }

  const brightness = rawBrightness < 1 ? Math.round(rawBrightness * 1000) / 1000 : 1;
  const skipVideoDeadband =
    video &&
    transitionMs === undefined &&
    brightness < 1 &&
    state.lastAppliedBrightness != null &&
    state.lastAppliedBrightness < 1 &&
    Math.abs(brightness - state.lastAppliedBrightness) < VIDEO_BRIGHTNESS_DEADBAND;
  const nextFilter = skipVideoDeadband
    ? state.lastAppliedFilter ?? ""
    : brightness < 1
      ? `brightness(${brightness})`
      : "";
  if (state.lastAppliedTransition !== nextTransition) {
    state.container.style.transition = nextTransition;
    state.lastAppliedTransition = nextTransition;
  }
  if (state.lastAppliedFilter !== nextFilter) {
    state.container.style.filter = nextFilter;
    state.lastAppliedFilter = nextFilter;
  }
  if (!skipVideoDeadband) {
    state.lastAppliedBrightness = brightness;
  }
};

const ARTWORK_PRELOAD_TIMEOUT_MS = 2000;

interface PreparedArtwork {
  rawUrl: string;
  url: string;
  highlightLuminance: Promise<number | null>;
}

const preloadArtworkImage = (url: string): Promise<void> =>
  new Promise(resolve => {
    if (typeof Image === "undefined") {
      resolve();
      return;
    }
    const img = new Image();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(finish, ARTWORK_PRELOAD_TIMEOUT_MS);
    img.onload = finish;
    img.onerror = finish;
    img.src = url;
  });

// Resolve, preload and measure the artwork while the target page is still settling.
const prepareArtwork = async (rawUrl: string): Promise<PreparedArtwork> => {
  const url = await resolveImageUrl(rawUrl);
  const highlightLuminance = measureArtworkHighlight(url).catch(() => null);
  // Cache warming only: never block the first fade on the preload request.
  void preloadArtworkImage(url);
  return { rawUrl, url, highlightLuminance };
};

const loadArtwork = async (
  state: KawarpState,
  instance: Kawarp,
  url: string,
  transitionDurationMs?: number,
  preparedHighlight?: Promise<number | null>
): Promise<void> => {
  instance.transitionDuration = transitionDurationMs ?? state.lastSettings?.kawarpTransitionDuration ?? 1000;
  const highlightPromise = preparedHighlight ?? measureArtworkHighlight(url).catch(() => null);
  // The crossfade clock starts inside loadImage: paint from then on, not after the brightness reading.
  const imageLoad = loadImageSafely(instance, url).then(() => {
    if (state.instance === instance && !state.videoMode) requestPaint(state, instance.transitionDuration);
  });
  const [, highlightLuminance] = await Promise.all([imageLoad, highlightPromise]);
  if (state.instance !== instance || state.videoMode) return;
  state.highlightLuminance = highlightLuminance;
  applyArtworkBrightness(state);
};

const animateScale = (state: KawarpState): void => {
  if (!state.instance) {
    state.scaleAnimationId = null;
    return;
  }

  const diff = state.targetScale - state.currentScale;

  if (Math.abs(diff) < SCALE_THRESHOLD) {
    state.currentScale = state.targetScale;
    state.instance.setOptions({ scale: state.currentScale });
    state.scaleAnimationId = null;
    return;
  }

  const settings = state.lastSettings;
  const lerpFactor =
    settings && isVideoMode(state)
      ? Math.min(
          ZOOM_LERP_MAX,
          Math.max(ZOOM_LERP_MIN, diff > 0 ? settings.videoZoomAttack : settings.videoZoomRelease) || ZOOM_LERP_MIN
        )
      : diff > 0
        ? SCALE_LERP_UP
        : SCALE_LERP_DOWN;
  state.currentScale += diff * lerpFactor;
  state.instance.setOptions({ scale: state.currentScale });

  state.scaleAnimationId = requestAnimationFrame(() => animateScale(state));
};

const animateSpeed = (state: KawarpState): void => {
  if (!state.instance) {
    state.speedAnimationId = null;
    return;
  }

  const diff = state.targetSpeed - state.currentSpeed;

  if (Math.abs(diff) < SPEED_THRESHOLD) {
    state.currentSpeed = state.targetSpeed;
    state.instance.animationSpeed = state.currentSpeed;
    state.speedAnimationId = null;
    if (state.currentSpeed === 0) {
      stopKawarpLoop(state);
    }
    return;
  }

  const lerpFactor = diff > 0 ? SPEED_LERP_UP : SPEED_LERP_DOWN;
  state.currentSpeed += diff * lerpFactor;
  state.instance.animationSpeed = state.currentSpeed;

  state.speedAnimationId = requestAnimationFrame(() => animateSpeed(state));
};

interface KawarpLoopInternals {
  animationId: number | null;
}

const startPipLoop = (state: KawarpState, pipWindow: Window): void => {
  if (!state.instance) return;

  state.pipWindow = pipWindow;
  // start() primes lastFrameTime and wakes video-frame callbacks. Cancel only the loop it
  // scheduled on this (opener) window; isPlaying must stay true for video sampling.
  state.instance.start();
  const internals = state.instance as unknown as KawarpLoopInternals;
  if (internals.animationId !== null) {
    cancelAnimationFrame(internals.animationId);
    internals.animationId = null;
  }

  if (state.pipAnimationId !== null) pipWindow.cancelAnimationFrame(state.pipAnimationId);

  const tick = (now: number): void => {
    if (!state.instance || state.pipWindow !== pipWindow || state.isPaused) {
      state.pipAnimationId = null;
      return;
    }
    if (shouldRenderFrameAt(now, state.lastRenderAt, MAX_RENDER_FPS)) {
      state.lastRenderAt = now;
      state.instance.renderFrame();
    }
    state.pipAnimationId = pipWindow.requestAnimationFrame(tick);
  };

  state.pipAnimationId = pipWindow.requestAnimationFrame(tick);
};

const stopKawarpLoop = (state: KawarpState): void => {
  if (state.pipAnimationId !== null && state.pipWindow) {
    state.pipWindow.cancelAnimationFrame(state.pipAnimationId);
  }
  state.pipAnimationId = null;
  if (state.renderAnimationId !== null) {
    cancelAnimationFrame(state.renderAnimationId);
    state.renderAnimationId = null;
  }
  state.paintUntil = null;
  state.lastRenderAt = Number.NEGATIVE_INFINITY;
  state.instance?.stop();
};

const BACKGROUND_FPS_STORAGE_KEY = "glassy-background-fps";
const MIN_BACKGROUND_FPS = 15;

const readBackgroundFpsCap = (): number => {
  try {
    const storage =
      (typeof window !== "undefined" && window.localStorage) ||
      (typeof localStorage !== "undefined" ? localStorage : null);
    if (!storage || typeof storage.getItem !== "function") return MAX_RENDER_FPS;
    const raw = storage.getItem(BACKGROUND_FPS_STORAGE_KEY);
    if (raw === null || raw === undefined) return MAX_RENDER_FPS;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_BACKGROUND_FPS && parsed <= MAX_RENDER_FPS
      ? parsed
      : MAX_RENDER_FPS;
  } catch {
    return MAX_RENDER_FPS;
  }
};

let browseInteractionActive = false;

export const setBrowseInteractionActive = (active: boolean): void => {
  browseInteractionActive = active;
};

const startMainKawarpLoop = (state: KawarpState, location: string): void => {
  if (!state.instance) return;
  if (state.renderAnimationId !== null) return;
  if (!hasFiniteFrameRateCap(MAX_RENDER_FPS)) {
    // No valid fps cap: keep @kawarp/core's native rAF loop untouched.
    state.instance.start();
    return;
  }

  // start() primes timing and video-frame callbacks; cancel only its rAF and drive renderFrame at the cap.
  state.instance.start();
  const internals = state.instance as unknown as KawarpLoopInternals;
  if (internals.animationId !== null) {
    cancelAnimationFrame(internals.animationId);
    internals.animationId = null;
  }

  // Optional background cap is latched when the loop starts; pausing still tightens it.
  const backgroundFpsCap = readBackgroundFpsCap();
  const tick = (now: number): void => {
    state.renderAnimationId = null;
    if (!state.instance) return;
    if (shouldRenderFrameAt(now, state.lastRenderAt, effectiveRenderFps(playbackPaused || (browseInteractionActive && (location === "homepage" || location === "search")), backgroundFpsCap))) {
      state.lastRenderAt = now;
      state.instance.renderFrame();
      if (state.paintMs !== null) {
        state.paintUntil ??= now + state.paintMs;
        if (now >= state.paintUntil) {
          state.paintMs = null;
          state.paintUntil = null;
        }
      }
    }
    if (isFrozen(state)) {
      stopKawarpLoop(state);
      return;
    }
    state.renderAnimationId = requestAnimationFrame(tick);
  };
  state.renderAnimationId = requestAnimationFrame(tick);
};

const HOST_SURFACE_DETACHED_ATTR = "data-video-surface-detached";
let hostDetachedObserver: MutationObserver | null = null;
let renderVisibilityListenersAttached = false;
let resizeReevaluationId: number | null = null;

const isHostSurfaceDetached = (doc: Document | null | undefined): boolean =>
  doc?.documentElement?.getAttribute(HOST_SURFACE_DETACHED_ATTR) === "true";

const isDocumentVisible = (doc: Document | null | undefined): boolean =>
  (doc?.visibilityState ?? "visible") === "visible";

const isPipWindowHidden = (pipWindow: Window): boolean =>
  (pipWindow.document?.visibilityState ?? "visible") !== "visible";

const isHiddenForRelease = (state: KawarpState): boolean => {
  if (state.pipWindow) return isPipWindowHidden(state.pipWindow);
  const doc = state.container?.ownerDocument ?? document;
  return !isDocumentVisible(doc) || isHostSurfaceDetached(doc) || !state.isVisible;
};

const clearHiddenReleaseTimer = (state: KawarpState): void => {
  if (state.hiddenReleaseTimerId === null) return;
  window.clearTimeout(state.hiddenReleaseTimerId);
  state.hiddenReleaseTimerId = null;
};

const releaseWebGLContext = (canvas: HTMLCanvasElement | null): void => {
  if (!canvas || typeof canvas.getContext !== "function") return;
  try {
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // The context may already be lost or the canvas detached.
  }
};

const createFrameSnapshot = (state: KawarpState): HTMLElement | null => {
  const canvas = state.canvas;
  const container = state.container;
  if (!canvas || !container) return null;
  const doc = canvas.ownerDocument;
  try {
    const width = canvas.width;
    const height = canvas.height;
    if (width > 0 && height > 0 && typeof canvas.getContext === "function") {
      const snapshot = doc.createElement("canvas");
      snapshot.width = width;
      snapshot.height = height;
      snapshot.style.cssText = canvas.style.cssText || "width: 100%; height: 100%; display: block;";
      const context = snapshot.getContext("2d");
      if (context) {
        context.drawImage(canvas, 0, 0);
        return snapshot;
      }
    }
  } catch (error) {
    logger.error("Failed to capture the last hidden background frame:", error);
  }
  const artworkUrl = state.currentImageUrl ?? lastKnownImageUrl ?? getAlbumArtUrl();
  if (artworkUrl) {
    const img = doc.createElement("img");
    img.src = artworkUrl;
    img.alt = "";
    img.draggable = false;
    img.style.cssText = "width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none;";
    return img;
  }
  return null;
};

const createInstanceForState = (
  state: KawarpState,
  canvas: HTMLCanvasElement,
  settings: GradientSettings,
  multipliers: DynamicMultipliers
): Kawarp => {
  const video = isVideoMode(state);
  const motion = modeMotion(state, settings, multipliers);
  return new Kawarp(canvas, {
    highPrecisionInput: true,
    highPrecisionOutput: hasHdrDisplay(canvas),
    warpIntensity: video ? settings.videoWarpIntensity : settings.kawarpWarpIntensity,
    blurPasses: video ? settings.videoBlurPasses : settings.kawarpBlurPasses,
    animationSpeed: state.isPaused ? 0 : motion.speed,
    transitionDuration: settings.kawarpTransitionDuration,
    saturation: video ? settings.videoSaturation : settings.kawarpSaturation,
    dithering: outputDithering(state, video ? settings.videoDithering : settings.kawarpDithering),
    scale: state.currentScale,
  });
};

const releaseHiddenContext = (state: KawarpState, location: string): void => {
  const instance = state.instance;
  if (!instance || state.contextReleased || !isHiddenForRelease(state)) return;
  logger.log(`Releasing hidden Kawarp WebGL context for ${location}`);

  stopKawarpLoop(state);
  const phase = (instance as unknown as { accumulatedTime?: number }).accumulatedTime;
  state.releasedPhase = typeof phase === "number" && Number.isFinite(phase) && phase >= 0 && phase < 1e9 ? phase : null;
  const canvas = state.canvas;
  const snapshot = createFrameSnapshot(state);

  state.stopWatchingOutput?.();
  state.stopWatchingOutput = null;
  if (state.transitionTimeoutId !== null) {
    clearTimeout(state.transitionTimeoutId);
    state.transitionTimeoutId = null;
  }
  if (state.scaleAnimationId !== null) {
    cancelAnimationFrame(state.scaleAnimationId);
    state.scaleAnimationId = null;
  }
  if (state.speedAnimationId !== null) {
    cancelAnimationFrame(state.speedAnimationId);
    state.speedAnimationId = null;
  }
  state.isTransitioning = false;

  try {
    instance.dispose();
  } catch (error) {
    logger.error("Kawarp dispose failed while releasing the hidden context:", error);
  }
  releaseWebGLContext(canvas);
  state.videoSource = null;
  state.videoUnavailableSince = null;

  if (state.container) {
    if (snapshot) {
      if (canvas?.parentNode === state.container) state.container.replaceChild(snapshot, canvas);
      else state.container.appendChild(snapshot);
    } else if (canvas?.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
  }
  state.snapshotElement = snapshot;
  state.instance = null;
  state.canvas = null;
  state.contextReleased = true;
};

const scheduleHiddenRelease = (state: KawarpState, location: string): void => {
  if (!state.instance || state.contextReleased || state.hiddenReleaseTimerId !== null) return;
  state.hiddenReleaseTimerId = window.setTimeout(() => {
    state.hiddenReleaseTimerId = null;
    if (!state.instance || state.contextReleased) return;
    if (!isHiddenForRelease(state)) return;
    releaseHiddenContext(state, location);
  }, HIDDEN_RELEASE_MS);
};

const recreateHiddenContext = async (state: KawarpState, location: string): Promise<void> => {
  if (!state.contextReleased || state.contextRecreating) return;
  const settings = state.lastSettings;
  const multipliers = state.lastMultipliers;
  const container = state.container;
  if (!settings || !multipliers || !container) return;

  state.contextRecreating = true;
  let instance: Kawarp | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    let imageUrl = state.pendingImageUrl ?? state.currentImageUrl;
    if (!imageUrl) {
      const albumArtUrl = getAlbumArtUrl();
      if (albumArtUrl) imageUrl = await resolveImageUrl(albumArtUrl);
    }
    if (!state.contextReleased || state.container !== container) return;

    canvas = container.ownerDocument.createElement("canvas");
    canvas.style.cssText = "width: 100%; height: 100%; display: block;";
    instance = createInstanceForState(state, canvas, settings, multipliers);
    const clock = instance as unknown as { accumulatedTime?: number };
    if (state.releasedPhase !== null && typeof clock.accumulatedTime === "number") clock.accumulatedTime = state.releasedPhase;
    state.instance = instance;
    state.canvas = canvas;
    const motion = modeMotion(state, settings, multipliers);
    state.currentSpeed = state.isPaused ? 0 : motion.speed;
    state.targetSpeed = state.currentSpeed;
    watchOutputDisplay(state);

    if (imageUrl) {
      try {
        await loadArtwork(state, instance, imageUrl);
      } catch (error) {
        logger.error("Failed to reload artwork after hidden release:", error);
      }
    }
    if (state.instance !== instance || state.container !== container || !state.contextReleased) return;

    if (imageUrl) {
      state.currentImageUrl = imageUrl;
      lastKnownImageUrl = imageUrl;
      if (state.pendingImageUrl === imageUrl) state.pendingImageUrl = null;
    }
    try {
      instance.renderFrame();
    } catch (error) {
      logger.error("Failed to render the reloaded Kawarp frame:", error);
    }

    const snapshot = state.snapshotElement;
    if (snapshot && snapshot.parentNode === container) container.replaceChild(canvas, snapshot);
    else container.appendChild(canvas);
    state.snapshotElement = null;
    state.contextReleased = false;
    state.releasedPhase = null;
    state.contextRecreating = false;

    applyModeSettings(state);
    processQueuedImage(state, location);
    syncVideoSources();
    if (location === PIP_LOCATION && state.pipWindow) syncPipLoop(state, state.pipWindow);
    else syncKawarpLoop(state, location);
  } catch (error) {
    logger.error("Failed to recreate Kawarp context after hidden release:", error);
    if (instance && state.instance === instance) {
      try {
        instance.dispose();
      } catch {
        // Best effort cleanup of the failed recreation.
      }
      releaseWebGLContext(canvas);
      state.instance = null;
      state.canvas = null;
      state.stopWatchingOutput?.();
      state.stopWatchingOutput = null;
    }
  } finally {
    state.contextRecreating = false;
  }
};

const syncPipLoop = (state: KawarpState, pipWindow: Window): void => {
  if (!state.instance && !state.contextReleased) return;
  state.pipWindow = pipWindow;
  if (isPipWindowHidden(pipWindow)) {
    stopKawarpLoop(state);
    if (state.instance) scheduleHiddenRelease(state, PIP_LOCATION);
    return;
  }
  clearHiddenReleaseTimer(state);
  if (state.contextReleased) {
    void recreateHiddenContext(state, PIP_LOCATION);
    return;
  }
  if (!state.instance) return;
  if (state.isPaused) {
    stopKawarpLoop(state);
    return;
  }
  if (state.pipAnimationId === null) startPipLoop(state, pipWindow);
};

const attachPipVisibilityListener = (state: KawarpState, pipWindow: Window): void => {
  state.stopWatchingPipVisibility?.();
  const handler = () => syncPipLoop(state, pipWindow);
  pipWindow.document.addEventListener("visibilitychange", handler);
  state.stopWatchingPipVisibility = () => pipWindow.document.removeEventListener("visibilitychange", handler);
};

let playbackPaused = false;

const shouldRunLoopForState = (state: KawarpState): boolean => {
  const doc = state.container?.ownerDocument ?? document;
  return shouldRunRenderLoop({
    isIntersecting: state.isVisible,
    hostSurfaceDetached: isHostSurfaceDetached(doc),
    documentVisible: isDocumentVisible(doc),
    userPaused: state.isPaused,
    playbackPaused,
    pauseWhenPlaybackPaused: PAUSE_WHEN_PLAYBACK_PAUSED,
    inactive: isFrozen(state),
  });
};

/** Inactive with nothing left to paint. The floating window never freezes. */
const isFrozen = (state: KawarpState): boolean => isInactiveView(state) && state.paintMs === null;

/** The floating window stays live whatever the main window's focus is. */
const isInactiveView = (state: KawarpState): boolean => inactivity.isInactive() && state.pipWindow === null;

/** New content (artwork, settings, video): keep painting through its crossfade, even while inactive. */
const requestPaint = (state: KawarpState, transitionMs: number): void => {
  state.paintMs = transitionMs + PAINT_MARGIN_MS;
  state.paintUntil = null;
  if (!inactivity.isInactive()) return;
  for (const [location, candidate] of kawarps) {
    if (candidate === state) syncKawarpLoop(candidate, location);
  }
};

const inactivity = createInactivityTracker(() => {
  for (const [location, state] of kawarps) {
    if (location !== PIP_LOCATION) syncKawarpLoop(state, location);
  }
});

const startKawarpLoop = (state: KawarpState, location: string): void => {
  if (!state.instance) return;
  if (location === PIP_LOCATION && state.pipWindow) {
    startPipLoop(state, state.pipWindow);
    return;
  }
  if (!shouldRunLoopForState(state)) return;
  startMainKawarpLoop(state, location);
};

const syncKawarpLoop = (state: KawarpState, location: string): void => {
  if (location === PIP_LOCATION) {
    if (state.pipWindow) syncPipLoop(state, state.pipWindow);
    return;
  }
  if (!state.instance && !state.contextReleased) return;
  if (isHiddenForRelease(state)) {
    stopKawarpLoop(state);
    if (state.instance) scheduleHiddenRelease(state, location);
    return;
  }
  clearHiddenReleaseTimer(state);
  if (state.contextReleased) {
    void recreateHiddenContext(state, location);
    return;
  }
  if (!state.instance) return;
  if (shouldRunLoopForState(state)) {
    startKawarpLoop(state, location);
  } else {
    stopKawarpLoop(state);
  }
};

const kawarps = new Map<string, KawarpState>();
const creationInProgress = new Set<string>();
let snapshotPlayerVideoId: string | null = null;

let lastKnownImageUrl: string | null = null;
let videoWatcherId: number | null = null;
let videoWatcherActive = false;

const syncHostSurfaceDetached = (): void => {
  const detached = isHostSurfaceDetached(document);
  for (const [location, state] of kawarps) {
    if (location === PIP_LOCATION) continue;
    if (!state.instance && !state.contextReleased) continue;
    if (detached) {
      stopKawarpLoop(state);
      if (state.videoSource) stopFollowingVideo(state);
      if (state.instance) scheduleHiddenRelease(state, location);
    } else {
      syncKawarpLoop(state, location);
    }
  }
  if (!detached) {
    syncVideoSources();
  }
};

/** Re-evaluate main loops after a visibility signal (window events or navigationManager poll). */
export const syncRenderVisibility = (): void => {
  inactivity.refresh();
  for (const [location, state] of kawarps) {
    if (location === PIP_LOCATION) continue;
    if (!state.instance && !state.contextReleased) continue;
    syncKawarpLoop(state, location);
  }
  syncVideoSources();
};

const handleRenderResize = (): void => {
  if (resizeReevaluationId !== null) return;
  resizeReevaluationId = requestAnimationFrame(() => {
    resizeReevaluationId = null;
    syncRenderVisibility();
  });
};

const attachRenderVisibilityListeners = (): void => {
  inactivity.attach(window, document);
  if (renderVisibilityListenersAttached) return;
  window.addEventListener("visibilitychange", syncRenderVisibility, true);
  window.addEventListener("focus", syncRenderVisibility, true);
  window.addEventListener("pageshow", syncRenderVisibility, true);
  window.addEventListener("resize", handleRenderResize, { capture: true, passive: true });
  renderVisibilityListenersAttached = true;
};

export const cleanupRenderVisibilityListeners = (): void => {
  if (resizeReevaluationId !== null) {
    cancelAnimationFrame(resizeReevaluationId);
    resizeReevaluationId = null;
  }
  inactivity.detach();
  if (!renderVisibilityListenersAttached) return;
  window.removeEventListener("visibilitychange", syncRenderVisibility, true);
  window.removeEventListener("focus", syncRenderVisibility, true);
  window.removeEventListener("pageshow", syncRenderVisibility, true);
  window.removeEventListener("resize", handleRenderResize, true);
  renderVisibilityListenersAttached = false;
};

/**
 * Update playback pause state. The running main loop reads it on every tick and drops to
 * PAUSED_RENDER_FPS without restarting; only PAUSE_WHEN_PLAYBACK_PAUSED stops/starts the loop.
 */
export const setPlaybackPaused = (paused: boolean): void => {
  if (playbackPaused === paused) return;
  playbackPaused = paused;
  if (!PAUSE_WHEN_PLAYBACK_PAUSED) return;
  for (const [location, state] of kawarps) {
    if (location === PIP_LOCATION || (!state.instance && !state.contextReleased)) continue;
    syncKawarpLoop(state, location);
  }
};

const ensureHostDetachedObserver = (): void => {
  if (hostDetachedObserver || !document.documentElement) return;
  hostDetachedObserver = new MutationObserver(syncHostSurfaceDetached);
  hostDetachedObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [HOST_SURFACE_DETACHED_ATTR],
  });
};

const canSampleForState = (state: KawarpState): boolean =>
  !!state.instance &&
  !state.contextReleased &&
  !!state.container?.isConnected &&
  state.isVisible &&
  state.container.ownerDocument.visibilityState === "visible" &&
  (state.pipWindow !== null || !isHostSurfaceDetached(state.container.ownerDocument));

// Kawarp replaces every option on each loadVideo call, so the error handler must ride along each time.
export const videoSourceOptions = (
  state: KawarpState,
  video: HTMLVideoElement,
  settings: GradientSettings
): KawarpVideoOptions => ({
  sampleWidth: settings.videoSampleWidth,
  sampleHeight: settings.videoSampleHeight,
  downsampleFactor: settings.videoDownsampleFactor,
  frameRate:
    settings.perfCapVideoFrameRate && settings.videoFrameRate === 0
      ? OPTIMIZED_VIDEO_SAMPLE_FPS
      : settings.videoFrameRate,
  smoothing: settings.videoColorResponse,
  onError: error => {
    logger.error("Video ambient colors unavailable for this source:", error);
    state.failedVideoSrc = video.currentSrc;
    if (state.videoSource === video) state.videoSource = null;
  },
});

const isPlayable = (video: HTMLVideoElement | null): video is HTMLVideoElement =>
  !!video && !video.error && video.videoWidth > 0;

let fastDomLookupEnabled = false;
let cachedPlayerVideo: HTMLVideoElement | null = null;
let cachedMoviePlayer: Element | null = null;
let cachedAnimatedArt: HTMLVideoElement | null = null;
let playerVideoDirty = true;
let moviePlayerObserver: MutationObserver | null = null;

export const resetVideoLookupCache = (): void => {
  moviePlayerObserver?.disconnect();
  moviePlayerObserver = null;
  cachedPlayerVideo = null;
  cachedMoviePlayer = null;
  cachedAnimatedArt = null;
  playerVideoDirty = true;
};

export const setFastDomLookupEnabled = (enabled: boolean): void => {
  if (fastDomLookupEnabled === enabled) return;
  fastDomLookupEnabled = enabled;
  if (!enabled) {
    resetVideoLookupCache();
  }
};

const getCachedPlayerVideo = (doc: Document): HTMLVideoElement | null => {
  if (cachedMoviePlayer && cachedMoviePlayer.ownerDocument !== doc) {
    resetVideoLookupCache();
  }
  if (typeof moviePlayerObserver?.takeRecords === "function" && moviePlayerObserver.takeRecords().length > 0) {
    playerVideoDirty = true;
  }
  if (
    cachedPlayerVideo &&
    (!cachedPlayerVideo.isConnected ||
      cachedPlayerVideo.id === ANIMATED_ART_VIDEO_ID ||
      !cachedMoviePlayer?.isConnected ||
      !cachedMoviePlayer.contains(cachedPlayerVideo))
  ) {
    playerVideoDirty = true;
  } else if (!cachedMoviePlayer?.isConnected) {
    playerVideoDirty = true;
  }

  if (playerVideoDirty) {
    const nextMoviePlayer = doc.getElementById("movie_player");
    if (nextMoviePlayer !== cachedMoviePlayer) {
      moviePlayerObserver?.disconnect();
      moviePlayerObserver = null;
      cachedMoviePlayer = nextMoviePlayer;
      const ObserverCtor = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
      if (cachedMoviePlayer && ObserverCtor) {
        moviePlayerObserver = new ObserverCtor(() => {
          playerVideoDirty = true;
        });
        moviePlayerObserver.observe(cachedMoviePlayer, { childList: true, subtree: true });
      }
    }
    cachedPlayerVideo = cachedMoviePlayer
      ? cachedMoviePlayer.querySelector<HTMLVideoElement>(`video:not(#${ANIMATED_ART_VIDEO_ID})`)
      : null;
    playerVideoDirty = false;
  }

  return cachedPlayerVideo;
};

const getCachedAnimatedArt = (doc: Document): HTMLVideoElement | null => {
  if (cachedAnimatedArt && cachedAnimatedArt.ownerDocument !== doc) {
    cachedAnimatedArt = null;
  }
  if (cachedAnimatedArt?.isConnected && cachedAnimatedArt.id === ANIMATED_ART_VIDEO_ID) {
    return cachedAnimatedArt;
  }
  const el = doc.getElementById(ANIMATED_ART_VIDEO_ID);
  cachedAnimatedArt = el?.tagName.toUpperCase() === "VIDEO" ? (el as HTMLVideoElement) : null;
  return cachedAnimatedArt;
};

export const findPlayableVideo = (doc: Document = document): HTMLVideoElement | null => {
  if (isAdPlaying(doc)) return null;
  if (!fastDomLookupEnabled) {
    const playerVideo = doc.querySelector<HTMLVideoElement>(PLAYER_VIDEO_SELECTOR);
    if (isPlayable(playerVideo)) return playerVideo;
    const animatedArt = doc.querySelector<HTMLVideoElement>(ANIMATED_ART_VIDEO_SELECTOR);
    return isPlayable(animatedArt) ? animatedArt : null;
  }
  const playerVideo = getCachedPlayerVideo(doc);
  if (isPlayable(playerVideo)) return playerVideo;
  const animatedArt = getCachedAnimatedArt(doc);
  return isPlayable(animatedArt) ? animatedArt : null;
};

// The floating window's mirrored video is in the PiP document and keeps producing frames even
// when the opener is minimized. Sampling the opener's player video there would freeze the effect.
const findPipPlayableVideo = (state: KawarpState): HTMLVideoElement | null => {
  const stage = state.pipWindow?.document.querySelector<HTMLVideoElement>("video.blyrics-pip-stage__video");
  return stage && stage.srcObject && isPlayable(stage) ? stage : null;
};

const followVideo = (state: KawarpState, video: HTMLVideoElement, settings: GradientSettings): void => {
  const instance = state.instance;
  if (!instance) return;
  state.videoSource = video;
  try {
    instance.loadVideo(video, videoSourceOptions(state, video, settings));
  } catch (error) {
    logger.error("Video ambient colors unsupported:", error);
    stopFollowingVideo(state);
    state.failedVideoSrc = video.currentSrc;
  }
  // The first frame imports synchronously, so a failure has already cleared videoSource.
  if (state.videoSource !== video) return;
  state.videoUnavailableSince = null;
  if (state.videoMode) return;
  state.videoMode = true;
  state.highlightLuminance = null;
  state.brightnessSampledAt = 0;
  state.brightnessSampledTime = -1;
  state.brightnessSampledSrc = null;
  applyModeSettings(state);
  applyArtworkBrightness(state);
  logger.log("Following video", {
    canvas: state.container?.id,
    source: video.id || "player",
    float32History: instance.highPrecisionInput,
    float16DrawingBuffer: instance.highPrecisionOutput,
  });
};

const stopFollowingVideo = (state: KawarpState): void => {
  state.instance?.unloadVideo();
  state.videoSource = null;
};

const leaveVideoMode = (state: KawarpState, location: string): void => {
  stopFollowingVideo(state);
  state.videoMode = false;
  state.videoUnavailableSince = null;
  applyModeSettings(state);
  const artwork = getAlbumArtUrl() ?? state.currentImageUrl;
  if (artwork) void resolveImageUrl(artwork).then(url => processImageTransition(state, url, location));
};

export const sampleVideoBrightness = (state: KawarpState, now: number): void => {
  const instance = state.instance;
  const settings = state.lastSettings;
  const video = state.videoSource;
  if (!instance || !settings?.autoDimBrightArtwork || !video) return;
  const minInterval = settings.perfThrottleVideoBrightness
    ? Math.max(settings.videoBrightnessInterval, OPTIMIZED_VIDEO_BRIGHTNESS_INTERVAL_MS)
    : settings.videoBrightnessInterval;
  if (now - state.brightnessSampledAt < minInterval) return;
  // A paused frame only changes after a seek, so re-measure once it has settled.
  if (video.seeking) return;
  const sameSrc = (state.brightnessSampledSrc ?? "") === (video.currentSrc ?? "");
  const unchangedFrame =
    (settings.perfThrottleVideoBrightness || video.paused) &&
    state.highlightLuminance !== null &&
    video.currentTime === state.brightnessSampledTime &&
    sameSrc;
  if (unchangedFrame) return;
  state.brightnessSampledAt = now;
  state.brightnessSampledTime = video.currentTime;
  state.brightnessSampledSrc = video.currentSrc ?? "";
  void instance.sampleSource(settings.videoBrightnessSampleSize).then(pixels => {
    if (!pixels || state.instance !== instance || !state.videoMode) return;
    state.highlightLuminance = measureHighlightLuminance(
      new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength)
    );
    applyArtworkBrightness(state);
  });
};

const syncVideoSource = (
  state: KawarpState,
  location: string,
  playableVideo: HTMLVideoElement | null,
  now: number
): void => {
  const settings = state.lastSettings;
  if (!state.instance || state.contextReleased || !settings) return;

  if (!settings.videoEnabled) {
    if (state.videoMode) leaveVideoMode(state, location);
    return;
  }
  // Off-screen instances keep their last frame without importing new ones.
  if (!canSampleForState(state)) {
    if (state.videoSource) stopFollowingVideo(state);
    return;
  }

  const followableVideo = playableVideo?.currentSrc === state.failedVideoSrc ? null : playableVideo;
  if (followableVideo) {
    // An artwork load in flight would unload the video when it lands; follow once it settles.
    if (state.videoSource !== followableVideo) {
      if (state.isTransitioning) return;
      followVideo(state, followableVideo, settings);
      requestPaint(state, settings.kawarpTransitionDuration);
    }
    if (state.videoSource) {
      if (!isFrozen(state)) sampleVideoBrightness(state, now);
      return;
    }
  }

  if (state.videoSource) stopFollowingVideo(state);
  if (!state.videoMode) return;
  state.videoUnavailableSince ??= now;
  if (now - state.videoUnavailableSince >= VIDEO_UNAVAILABLE_GRACE_MS) leaveVideoMode(state, location);
};

const isVideoWanted = (): boolean => {
  for (const state of kawarps.values()) {
    if (state.lastSettings?.videoEnabled || state.videoMode) return true;
  }
  return false;
};

// The fallback interval only runs while a view follows video (videoEnabled/videoMode).
// Idle backgrounds do not wake the renderer twice a second for nothing.
const refreshVideoFallback = (): void => {
  if (!videoWatcherActive) return;
  const wanted = isVideoWanted();
  if (wanted && videoWatcherId === null) {
    videoWatcherId = window.setInterval(syncVideoSources, VIDEO_WATCH_FALLBACK_MS);
  } else if (!wanted && videoWatcherId !== null) {
    window.clearInterval(videoWatcherId);
    videoWatcherId = null;
  }
};

const syncVideoSources = (): void => {
  let anyVisible = false;
  for (const state of kawarps.values()) {
    if (canSampleForState(state)) anyVisible = true;
  }
  if (!isVideoWanted()) {
    refreshVideoFallback();
    return;
  }
  const playableVideo = anyVisible ? findPlayableVideo() : null;
  const now = performance.now();
  for (const [location, state] of kawarps) {
    const source = location === PIP_LOCATION ? findPipPlayableVideo(state) ?? playableVideo : playableVideo;
    syncVideoSource(state, location, source, now);
  }
  refreshVideoFallback();
};

const handleVideoWatchEvent = (): void => {
  syncVideoSources();
};

const attachVideoWatcherListeners = (): void => {
  for (const eventName of VIDEO_WATCH_MEDIA_EVENTS) {
    document.addEventListener(eventName, handleVideoWatchEvent, true);
  }
  for (const eventName of VIDEO_WATCH_NAVIGATION_EVENTS) {
    const target: EventTarget = eventName === "popstate" ? window : document;
    target.addEventListener(eventName, handleVideoWatchEvent);
  }
};

const detachVideoWatcherListeners = (): void => {
  for (const eventName of VIDEO_WATCH_MEDIA_EVENTS) {
    document.removeEventListener(eventName, handleVideoWatchEvent, true);
  }
  for (const eventName of VIDEO_WATCH_NAVIGATION_EVENTS) {
    const target: EventTarget = eventName === "popstate" ? window : document;
    target.removeEventListener(eventName, handleVideoWatchEvent);
  }
};

const startVideoWatcher = (): void => {
  if (videoWatcherActive) {
    refreshVideoFallback();
    return;
  }
  videoWatcherActive = true;
  attachVideoWatcherListeners();
  // Fallback only: video/navigation events trigger syncVideoSources immediately,
  // and the interval exists only while some view follows video.
  refreshVideoFallback();
  syncVideoSources();
};

const stopVideoWatcher = (): void => {
  if (!videoWatcherActive) return;
  videoWatcherActive = false;
  detachVideoWatcherListeners();
  if (videoWatcherId !== null) window.clearInterval(videoWatcherId);
  videoWatcherId = null;
  resetVideoLookupCache();
};

const getKawarpState = (location: string): KawarpState => {
  if (!kawarps.has(location)) {
    kawarps.set(location, createEmptyState());
  }
  return kawarps.get(location)!;
};

const settingsEqual = (a: GradientSettings | null, b: GradientSettings): boolean => {
  if (!a) return false;
  return (Object.keys(b) as (keyof GradientSettings)[]).every(key => a[key] === b[key]);
};

const getLocationFromSelector = (targetSelector: string): string => {
  if (targetSelector === "player-page") return "player";
  if (targetSelector === "search-page") return "search";
  return "homepage";
};

const getTargetElement = (targetSelector: string): Element | null => {
  if (targetSelector === "player-page") {
    return document.getElementById("player-page");
  }
  if (targetSelector === "search-page") {
    return document.getElementById("search-page");
  }
  return document.getElementById("browse-page");
};

const PLAYER_READY_STABILITY_MS = 1000;
const PLAYER_READY_POLL_MS = 16;

interface TargetRectSnapshot {
  top: number;
  left: number;
  width: number;
  height: number;
}

const sameTargetRect = (a: TargetRectSnapshot | null, b: TargetRectSnapshot | null): boolean =>
  !!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;

const readTargetRect = (target: Element | null): TargetRectSnapshot | null => {
  if (!target || target.children.length === 0) return null;
  if (typeof target.getBoundingClientRect !== "function") {
    return { top: 0, left: 0, width: 0, height: 0 };
  }
  const rect = target.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
};

const waitForPlayerTargetStable = (maxWaitMs: number = PLAYER_READY_STABILITY_MS): Promise<boolean> =>
  new Promise(resolve => {
    let finished = false;
    let previousRect: TargetRectSnapshot | null = null;
    let rafId: number | null = null;
    let sampleTimerId: ReturnType<typeof setTimeout> | null = null;
    let capTimerId: ReturnType<typeof setTimeout> | null = null;

    const finish = (value: boolean): void => {
      if (finished) return;
      finished = true;
      if (capTimerId !== null) clearTimeout(capTimerId);
      if (sampleTimerId !== null) clearTimeout(sampleTimerId);
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        rafId = null;
      }
      resolve(value);
    };

    const scheduleSample = (): void => {
      if (finished) return;
      if ((document.visibilityState ?? "visible") !== "visible" || isHostSurfaceDetached(document)) {
        sampleTimerId = setTimeout(() => {
          sampleTimerId = null;
          sample();
        }, PLAYER_READY_POLL_MS);
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        sample();
      });
    };

    const sample = (): void => {
      if (finished) return;
      const rect = readTargetRect(getTargetElement("player-page"));
      if (rect && sameTargetRect(previousRect, rect)) {
        finish(true);
        return;
      }
      previousRect = rect;
      scheduleSample();
    };

    capTimerId = setTimeout(() => {
      const target = getTargetElement("player-page");
      finish(!!target && target.children.length > 0);
    }, maxWaitMs);

    scheduleSample();
  });

const waitForTargetReady = async (targetSelector: string, maxWaitMs: number = 5000): Promise<boolean> => {
  const isPlayer = targetSelector === "player-page";
  const target = getTargetElement(targetSelector);
  const hasContent = target && target.children.length > 0;

  if (hasContent) {
    if (isPlayer) return waitForPlayerTargetStable(PLAYER_READY_STABILITY_MS);
    await new Promise(resolve => setTimeout(resolve, 100));
    return true;
  }

  return new Promise(resolve => {
    let settled = false;
    const timeout = setTimeout(() => {
      observer.disconnect();
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, maxWaitMs);

    const observer = new MutationObserver(() => {
      const target = getTargetElement(targetSelector);
      if (target && target.children.length > 0 && !settled) {
        settled = true;
        clearTimeout(timeout);
        observer.disconnect();
        if (isPlayer) {
          void waitForPlayerTargetStable(PLAYER_READY_STABILITY_MS).then(resolve);
        } else {
          setTimeout(() => resolve(true), 100);
        }
      }
    });

    const appElement = document.querySelector("ytmusic-app");
    if (appElement) {
      observer.observe(appElement, { childList: true, subtree: true });
    } else {
      clearTimeout(timeout);
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }
  });
};

const getVideoIdFromUrl = (): string | null => {
  const url = new URL(window.location.href);
  return url.searchParams.get("v");
};

const getHqFallbackUrl = (src: string): string | null => {
  const match = src.match(/i\.ytimg\.com\/vi\/([^/]+)\//);
  if (!match) return null;
  return `https://i.ytimg.com/vi/${match[1]}/hqdefault.jpg`;
};

const placeholderCache = new Map<string, string>();

const resolveImageUrl = (url: string): Promise<string> => {
  if (!url.includes("i.ytimg.com/vi/")) return Promise.resolve(url);

  const cached = placeholderCache.get(url);
  if (cached) return Promise.resolve(cached);

  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth === 120 && img.naturalHeight === 90) {
        const fallback = getHqFallbackUrl(url);
        if (fallback) {
          logger.log("Detected default YouTube thumbnail placeholder, using hqdefault fallback");
          placeholderCache.set(url, fallback);
          resolve(fallback);
          return;
        }
      }
      placeholderCache.set(url, url);
      resolve(url);
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
};

const isPagePlaceholderSrc = (src: string): boolean => {
  try {
    const pageHref = window.location?.href;
    if (!pageHref) return false;
    return new URL(src, pageHref).origin === new URL(pageHref).origin;
  } catch {
    return false;
  }
};

const hasUsableSrc = (image: HTMLImageElement | null): image is HTMLImageElement =>
  !!image && !!image.src && !image.src.startsWith("data:") && !isPagePlaceholderSrc(image.src);

const isUsableAlbumArtImage = (image: HTMLImageElement | null): image is HTMLImageElement =>
  hasUsableSrc(image) && image.naturalHeight > 0;

const enlargeGoogleArtworkUrl = (src: string): string => {
  try {
    const { hostname } = new URL(src);
    if (hostname === "lh3.googleusercontent.com" || hostname === "yt3.ggpht.com") {
      return src.replace(/=w\d+-h\d+/, "=w544-h544");
    }
  } catch {
    // Leave unparseable URLs untouched.
  }
  return src;
};

const getAlbumArtUrl = (): string | null => {
  const playerBarThumbnail = document.querySelector(
    `${PLAYER_BAR_THUMBNAIL_CONTAINER_SELECTOR} img`
  ) as HTMLImageElement | null;
  if (hasUsableSrc(playerBarThumbnail)) {
    const hqFallback = getHqFallbackUrl(playerBarThumbnail.src);
    return hqFallback ?? enlargeGoogleArtworkUrl(playerBarThumbnail.src);
  }

  const blyricsImage = document.querySelector(
    `${SONG_IMAGE_CONTAINER_SELECTOR} #blyrics-img`
  ) as HTMLImageElement | null;
  if (isUsableAlbumArtImage(blyricsImage)) {
    return blyricsImage.src;
  }

  const songImage = (document.querySelector(
    `${SONG_IMAGE_CONTAINER_SELECTOR} img:not(#blyrics-img)`
  ) ?? document.querySelector(`${SONG_IMAGE_CONTAINER_SELECTOR} img`)) as HTMLImageElement | null;
  if (isUsableAlbumArtImage(songImage)) {
    return songImage.src;
  }

  const videoId = getVideoIdFromUrl();
  if (videoId) {
    return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  }

  return null;
};

const BROWSE_KAWARP_ATTR = "data-bls-browse-kawarp";

const readBrowseKawarpTokens = (): string[] => {
  const value = document.documentElement.getAttribute(BROWSE_KAWARP_ATTR);
  return value ? value.split(/\s+/).filter(Boolean) : [];
};

const addBrowseKawarpToken = (location: string): void => {
  const tokens = readBrowseKawarpTokens();
  if (!tokens.includes(location)) tokens.push(location);
  document.documentElement.setAttribute(BROWSE_KAWARP_ATTR, tokens.join(" "));
};

const removeBrowseKawarpToken = (location: string): void => {
  const tokens = readBrowseKawarpTokens().filter(token => token !== location);
  if (tokens.length === 0) {
    document.documentElement.removeAttribute(BROWSE_KAWARP_ATTR);
    return;
  }
  document.documentElement.setAttribute(BROWSE_KAWARP_ATTR, tokens.join(" "));
};

export const createKawarp = async (
  settings: GradientSettings,
  multipliers: DynamicMultipliers,
  targetSelector: string = "player-page"
): Promise<boolean> => {
  const location = getLocationFromSelector(targetSelector);
  if (location === "player") installBackgroundCaptureListener();

  // Prevent concurrent creation attempts
  if (creationInProgress.has(location)) {
    logger.log(`Kawarp creation already in progress for ${location}, skipping`);
    return false;
  }

  let state = getKawarpState(location);

  if (state.instance || state.contextReleased) {
    logger.log(`Kawarp already exists for ${location}, destroying first`);
    destroyKawarp(location);
    state = getKawarpState(location);
  }

  creationInProgress.add(location);

  const initialRawArtworkUrl = getAlbumArtUrl();
  const artworkPreparation: Promise<PreparedArtwork | null> = initialRawArtworkUrl
    ? prepareArtwork(initialRawArtworkUrl).catch(() => null)
    : Promise.resolve(null);

  const isReady = await waitForTargetReady(targetSelector);
  if (!isReady) {
    creationInProgress.delete(location);
    return false;
  }

  const targetElement = getTargetElement(targetSelector);

  logger.log("createKawarp - targetSelector:", targetSelector, "targetElement found:", !!targetElement);

  if (!targetElement) {
    logger.error("Target element not found for selector:", targetSelector);
    creationInProgress.delete(location);
    return false;
  }

  const existingKawarp = targetElement.querySelector(`#better-lyrics-kawarp-${location}`);
  if (existingKawarp) {
    existingKawarp.remove();
  }

  // The layers sit at negative z-index so page content paints above them. That only scopes
  // correctly when the target establishes a stacking context: #player-page already does via
  // its own z-index, but the browse and search targets do not, and without this the layers
  // escape to the root stacking context and render beneath YouTube Music's own page gradient.
  state.target = targetElement as HTMLElement;
  state.target.style.isolation = "isolate";

  state.container = document.createElement("div");
  state.container.id = `better-lyrics-kawarp-${location}`;
  const isBrowsePage = targetSelector !== "player-page";

  state.backdrop = document.createElement("div");
  state.backdrop.id = `better-lyrics-kawarp-backdrop-${location}`;
  state.backdrop.style.cssText = isBrowsePage
    ? `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: -2;
      background-color: #000;
      opacity: 0;
      will-change: opacity;
      transition: opacity 0.5s ease-out;
    `
    : `
      --sidebar: 240px;
      position: absolute;
      top: -122px;
      left: calc(-1 * var(--sidebar));
      width: calc(100% + var(--sidebar));
      height: calc(100% + 205px);
      pointer-events: none;
      z-index: -2;
      background-color: #000;
      opacity: 0;
      will-change: opacity;
      transition: opacity 0.5s ease-out;
    `;

  state.container.style.cssText = isBrowsePage
    ? `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: -1;
      opacity: 0;
      will-change: opacity, transform;
      transition: opacity 0.5s ease-out;
    `
    : `
      --sidebar: 240px;
      position: absolute;
      top: -122px;
      left: calc(-1 * var(--sidebar));
      width: calc(100% + var(--sidebar));
      height: calc(100% + 205px);
      pointer-events: none;
      z-index: -1;
      opacity: 0;
      will-change: opacity, transform;
      transition: opacity 0.5s ease-out;
    `;

  state.canvas = document.createElement("canvas");
  state.canvas.style.cssText = `
    width: 100%;
    height: 100%;
    display: block;
  `;
  state.container.appendChild(state.canvas);

  targetElement.insertBefore(state.backdrop, targetElement.firstChild);
  targetElement.insertBefore(state.container, state.backdrop.nextSibling);

  const dynamicSpeed = settings.kawarpAnimationSpeed * multipliers.speedMultiplier;

  state.instance = new Kawarp(state.canvas, {
    highPrecisionInput: true,
    highPrecisionOutput: hasHdrDisplay(state.canvas),
    warpIntensity: settings.kawarpWarpIntensity,
    blurPasses: settings.kawarpBlurPasses,
    animationSpeed: dynamicSpeed,
    transitionDuration: settings.kawarpTransitionDuration,
    saturation: settings.kawarpSaturation,
    dithering: settings.kawarpDithering,
    scale: 1,
  });

  if (location === "player") restoreBackgroundPhase(state.instance);
  state.currentSpeed = dynamicSpeed;
  state.targetSpeed = dynamicSpeed;
  state.lastSettings = { ...settings };
  state.lastMultipliers = { ...multipliers };
  watchOutputDisplay(state);

  state.isTransitioning = true;
  const currentRawArtworkUrl = getAlbumArtUrl();
  let albumArtUrl: string | null = null;
  let preparedHighlight: Promise<number | null> | undefined;
  if (currentRawArtworkUrl) {
    if (currentRawArtworkUrl === initialRawArtworkUrl) {
      const prepared = await artworkPreparation;
      if (prepared) {
        albumArtUrl = prepared.url;
        preparedHighlight = prepared.highlightLuminance;
      } else {
        albumArtUrl = await resolveImageUrl(currentRawArtworkUrl);
      }
    } else {
      albumArtUrl = await resolveImageUrl(currentRawArtworkUrl);
    }
  }
  if (albumArtUrl) {
    try {
      const artworkVideoId = location === "player" ? getVideoIdFromUrl() : null;
      await loadArtwork(state, state.instance, albumArtUrl, undefined, preparedHighlight);
      if (location === "player") snapshotPlayerVideoId = artworkVideoId === getVideoIdFromUrl() ? artworkVideoId : null;
      state.currentImageUrl = albumArtUrl;
      lastKnownImageUrl = albumArtUrl;
      logger.log("Kawarp loaded album art:", albumArtUrl);
    } catch (error) {
      logger.error("Failed to load album art for kawarp:", error);
    }
  }

  ensureHostDetachedObserver();
  attachRenderVisibilityListeners();
  syncKawarpLoop(state, location);
  state.isTransitioning = false;
  processQueuedImage(state, location);
  if (location === "player") notifyBackgroundFrameReady();
  startVideoWatcher();

  state.observer = new IntersectionObserver(
    entries => {
      const entry = entries[0];
      const isVisible = entry.isIntersecting;

      if (state.isVisible !== isVisible) {
        state.isVisible = isVisible;
        if (state.instance || state.contextReleased) {
          syncKawarpLoop(state, location);
        }
      }
    },
    { threshold: 0.1 }
  );

  state.observer.observe(state.container);

  void state.container.offsetHeight;

  // Delay fade-in to let kawarp render a few frames first
  setTimeout(() => {
    requestAnimationFrame(() => {
      if (state.container) {
        state.container.style.opacity = String(isVideoMode(state) ? settings.videoOpacity : settings.kawarpOpacity);
        if (isBrowsePage) addBrowseKawarpToken(location);
      }
      if (state.backdrop) {
        state.backdrop.style.opacity = "1";
      }
    });
  }, 300);

  creationInProgress.delete(location);
  return true;
};

export const destroyKawarp = (location?: string): void => {
  if (location) {
    const state = getKawarpState(location);
    if (location === "player") snapshotPlayerVideoId = null;
    logger.log(`Destroying kawarp for location: ${location}`);
    clearHiddenReleaseTimer(state);
    state.stopWatchingPipVisibility?.();
    state.stopWatchingPipVisibility = null;
    stopFollowingVideo(state);
    state.stopWatchingOutput?.();
    state.stopWatchingOutput = null;

    if (state.transitionTimeoutId !== null) {
      clearTimeout(state.transitionTimeoutId);
      state.transitionTimeoutId = null;
    }
    if (state.scaleAnimationId !== null) {
      cancelAnimationFrame(state.scaleAnimationId);
      state.scaleAnimationId = null;
    }
    if (state.speedAnimationId !== null) {
      cancelAnimationFrame(state.speedAnimationId);
      state.speedAnimationId = null;
    }
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    if (state.instance) {
      stopKawarpLoop(state);
      const instance = state.instance;
      state.instance = null;
      try {
        instance.dispose();
      } catch (error) {
        logger.error("Kawarp dispose failed while destroying:", error);
      }
      releaseWebGLContext(state.canvas);
    }
    state.snapshotElement?.remove?.();
    state.snapshotElement = null;
    state.pipWindow = null;
    state.pipAnimationId = null;
    state.renderAnimationId = null;
    state.lastRenderAt = Number.NEGATIVE_INFINITY;
    state.hiddenReleaseTimerId = null;
    state.contextReleased = false;
    state.contextRecreating = false;
    if (state.container) {
      state.container.remove();
      state.container = null;
    }
    if (state.backdrop) {
      state.backdrop.remove();
      state.backdrop = null;
    }
    if (state.target) {
      state.target.style.removeProperty("isolation");
      state.target = null;
    }
    state.canvas = null;
    state.currentImageUrl = null;
    state.lastSettings = null;
    state.lastMultipliers = null;
    state.isVisible = true;
    state.isTransitioning = false;
    state.pendingImageUrl = null;
    state.currentScale = 1;
    state.targetScale = 1;
    state.currentSpeed = 1;
    state.targetSpeed = 1;
    state.speedBeforePause = 1;
    state.isPaused = false;
    state.paintMs = null;
    state.paintUntil = null;
    state.videoMode = false;
    state.videoSource = null;
    state.videoUnavailableSince = null;
    state.failedVideoSrc = null;
    state.lastAppliedTransition = null;
    state.lastAppliedFilter = null;
    state.lastAppliedBrightness = null;

    kawarps.delete(location);
    refreshVideoFallback();
    if (location === "homepage" || location === "search") {
      removeBrowseKawarpToken(location);
    }
    if (!Array.from(kawarps.values()).some(state => state.instance || state.contextReleased)) {
      stopVideoWatcher();
      cleanupRenderVisibilityListeners();
      hostDetachedObserver?.disconnect();
      hostDetachedObserver = null;
    }
  } else {
    logger.log("Destroying all kawarps");
    for (const loc of kawarps.keys()) {
      destroyKawarp(loc);
    }
  }
};

const processQueuedImage = (state: KawarpState, location: string): void => {
  const queuedImageUrl = state.pendingImageUrl;
  state.pendingImageUrl = null;
  if (!queuedImageUrl || queuedImageUrl === state.currentImageUrl) return;
  logger.log(`Processing queued image for ${location}:`, queuedImageUrl);
  void processImageTransition(state, queuedImageUrl, location);
};

const processImageTransition = async (
  state: KawarpState,
  imageUrl: string,
  location: string,
  options: { instant?: boolean } = {}
): Promise<void> => {
  // A track change in video mode still needs the new video frames painted.
  if (state.videoMode) requestPaint(state, state.lastSettings?.kawarpTransitionDuration ?? 1000);
  // Loading artwork would replace the video; leaveVideoMode restores the current artwork instead.
  if (!state.instance || !state.container || state.videoMode || state.contextReleased) return;

  const transitionDuration = state.lastSettings?.kawarpTransitionDuration ?? 1000;

  state.isTransitioning = true;

  if (state.transitionTimeoutId !== null) {
    clearTimeout(state.transitionTimeoutId);
  }

  try {
    const instance = state.instance;
    const artworkVideoId = location === "player" ? getVideoIdFromUrl() : null;
    if (location === "player") snapshotPlayerVideoId = null;
    await loadArtwork(state, instance, imageUrl, options.instant ? 0 : undefined);
    if (state.instance !== instance) return;
    if (location === "player") snapshotPlayerVideoId = artworkVideoId === getVideoIdFromUrl() ? artworkVideoId : null;
    state.currentImageUrl = imageUrl;
    lastKnownImageUrl = imageUrl;
    logger.log(`Updated kawarp image for ${location}:`, imageUrl);
    if (options.instant) {
      state.transitionTimeoutId = null;
      instance.transitionDuration = 0;
      // Frozen means the loop already painted it; a lone frame now would jump the phase.
      if (!isFrozen(state)) instance.renderFrame();
      instance.transitionDuration = transitionDuration;
      state.isTransitioning = false;
      processQueuedImage(state, location);
      return;
    }
  } catch (error) {
    logger.error("Failed to update kawarp image:", error);
    state.isTransitioning = false;
    return;
  }

  state.transitionTimeoutId = window.setTimeout(() => {
    if (state.isPaused) state.instance?.renderFrame();
    state.isTransitioning = false;
    state.transitionTimeoutId = null;
    processQueuedImage(state, location);
    if (location === "player") notifyBackgroundFrameReady();
  }, transitionDuration);
};

export const updateKawarpImage = async (
  location: string = "player",
  options: { instant?: boolean } = {}
): Promise<void> => {
  const state = getKawarpState(location);

  if (!state.container || (!state.instance && !state.contextReleased)) return;

  let albumArtUrl = getAlbumArtUrl();
  if (!albumArtUrl || albumArtUrl === state.currentImageUrl) return;

  albumArtUrl = await resolveImageUrl(albumArtUrl);
  if (albumArtUrl === state.currentImageUrl) return;

  if (state.contextReleased) {
    state.pendingImageUrl = albumArtUrl;
    lastKnownImageUrl = albumArtUrl;
    return;
  }
  if (!state.instance) return;

  if (state.isTransitioning) {
    logger.log(`Transition in progress for ${location}, queueing image:`, albumArtUrl);
    state.pendingImageUrl = albumArtUrl;
    return;
  }

  await processImageTransition(state, albumArtUrl, location, options);
};

export const updateKawarpSpeed = (
  settings: GradientSettings,
  multipliers: DynamicMultipliers,
  location?: string
): void => {
  const updateForLocation = (loc: string) => {
    const state = getKawarpState(loc);

    if ((!state.instance && !state.contextReleased) || !state.container) {
      return;
    }

    if (!state.instance) {
      state.lastMultipliers = { ...multipliers };
      return;
    }

    // Beats must not wake the scale animation while inactive, even with a paint still pending.
    if (isInactiveView(state)) return;

    const beatChanged = state.lastMultipliers?.isBeat !== multipliers.isBeat;
    const speedChanged = state.lastMultipliers?.speedMultiplier !== multipliers.speedMultiplier || beatChanged;
    const scaleChanged = state.lastMultipliers?.scaleMultiplier !== multipliers.scaleMultiplier;

    if (!speedChanged && !scaleChanged) {
      return;
    }

    const motion = modeMotion(state, settings, multipliers);
    if (speedChanged || (isVideoMode(state) && scaleChanged)) {
      state.instance.animationSpeed = state.isPaused ? 0 : motion.speed;
      state.currentSpeed = state.isPaused ? 0 : motion.speed;
      state.targetSpeed = state.currentSpeed;
    }

    if (scaleChanged || (isVideoMode(state) && speedChanged)) {
      state.targetScale = motion.scale;
      if (state.scaleAnimationId === null) {
        state.scaleAnimationId = requestAnimationFrame(() => animateScale(state));
      }
    }

    state.lastMultipliers = { ...multipliers };
  };

  if (location) {
    updateForLocation(location);
  } else {
    for (const loc of kawarps.keys()) {
      updateForLocation(loc);
    }
  }
};

export const updateKawarpSettings = (
  settings: GradientSettings,
  multipliers: DynamicMultipliers,
  location?: string
): void => {
  const updateForLocation = (loc: string) => {
    const state = getKawarpState(loc);

    if ((!state.instance && !state.contextReleased) || !state.container) {
      return;
    }

    // If container was removed from DOM, clean up state
    if (!state.container.ownerDocument.contains(state.container)) {
      logger.log(`Container for ${loc} was removed from DOM, cleaning up state`);
      destroyKawarp(loc);
      return;
    }

    if (settingsEqual(state.lastSettings, settings)) {
      return;
    }

    state.lastSettings = { ...settings };
    state.lastMultipliers = { ...multipliers };
    if (!state.instance) {
      if (!settings.videoEnabled && state.videoMode) {
        state.videoMode = false;
        state.videoSource = null;
        state.videoUnavailableSince = null;
        state.highlightLuminance = null;
        state.brightnessSampledAt = 0;
        state.brightnessSampledTime = -1;
        state.brightnessSampledSrc = null;
      }
      state.container.style.opacity = String(isVideoMode(state) ? settings.videoOpacity : settings.kawarpOpacity);
      applyArtworkBrightness(state, SETTING_CHANGE_FILTER_TRANSITION_MS);
      refreshVideoFallback();
      return;
    }
    applyModeSettings(state);
    if (state.videoSource)
      state.instance.loadVideo(state.videoSource, videoSourceOptions(state, state.videoSource, settings));
    syncVideoSource(state, loc, settings.videoEnabled ? findPlayableVideo() : null, performance.now());
    refreshVideoFallback();

    applyArtworkBrightness(state, SETTING_CHANGE_FILTER_TRANSITION_MS);
  };

  if (location) {
    updateForLocation(location);
  } else {
    for (const loc of kawarps.keys()) {
      updateForLocation(loc);
    }
  }
};

export const hasKawarp = (location?: string): boolean => {
  if (location) {
    const state = getKawarpState(location);
    return (
      (state.instance !== null || state.contextReleased) &&
      state.container !== null &&
      state.container.ownerDocument.contains(state.container)
    );
  }
  return (
    kawarps.size > 0 &&
    Array.from(kawarps.values()).some(
      s =>
        (s.instance !== null || s.contextReleased) &&
        s.container !== null &&
        s.container.ownerDocument.contains(s.container)
    )
  );
};

export const getCurrentImageUrl = (): string | null => {
  return lastKnownImageUrl;
};

export const cleanupOrphanedKawarps = (): void => {
  const existingKawarps = document.querySelectorAll("[id^='better-lyrics-kawarp']");
  existingKawarps.forEach(kawarp => kawarp.remove());
  logger.log("Cleaned up orphaned kawarps:", existingKawarps.length);
};

export const pauseKawarp = (location?: string, options: { immediate?: boolean } = {}): void => {
  const pauseForLocation = (loc: string) => {
    const state = kawarps.get(loc);
    if (!state || (!state.instance && !state.contextReleased) || state.isPaused) return;

    // Carry the visible browse frame into the player before its loop resumes.
    if ((loc === "homepage" || loc === "search") && state.instance &&
        document.querySelector("ytmusic-app-layout")?.hasAttribute("player-page-open")) {
      const player = kawarps.get("player");
      const phase = (state.instance as unknown as { accumulatedTime?: number }).accumulatedTime;
      if (player && state.currentImageUrl && player.currentImageUrl === state.currentImageUrl &&
          typeof phase === "number" && Number.isFinite(phase) && phase >= 0 && phase < 1e9) {
        if (player.instance) {
          const clock = player.instance as unknown as { accumulatedTime?: number };
          if (typeof clock.accumulatedTime === "number") clock.accumulatedTime = phase;
        } else if (player.contextReleased) {
          player.releasedPhase = phase;
        }
      }
    }

    state.isPaused = true;
    if (state.currentSpeed > 0) state.speedBeforePause = state.currentSpeed;
    state.targetSpeed = 0;
    if (!state.instance) {
      state.currentSpeed = 0;
      return;
    }

    if (options.immediate) {
      state.currentSpeed = 0;
      if (state.speedAnimationId !== null) {
        cancelAnimationFrame(state.speedAnimationId);
        state.speedAnimationId = null;
      }
      state.instance.animationSpeed = 0;
      stopKawarpLoop(state);
      return;
    }

    if (state.speedAnimationId === null) {
      state.speedAnimationId = requestAnimationFrame(() => animateSpeed(state));
    }
  };

  if (location) {
    pauseForLocation(location);
  } else {
    for (const loc of kawarps.keys()) {
      pauseForLocation(loc);
    }
  }
};

export const resumeKawarp = (location?: string): void => {
  const resumeForLocation = (loc: string) => {
    const state = kawarps.get(loc);
    if (!state || (!state.instance && !state.contextReleased) || !state.isPaused) return;

    state.isPaused = false;
    const settings = state.lastSettings ?? DEFAULT_GRADIENT_SETTINGS;
    const targetSpeed = modeMotion(state, settings, state.lastMultipliers ?? DEFAULT_DYNAMIC_MULTIPLIERS).speed;
    state.targetSpeed = targetSpeed;
    if (!state.instance) {
      state.currentSpeed = 0;
      syncKawarpLoop(state, loc);
      return;
    }

    // Resume at the speed the view had before pausing instead of ramping up from zero.
    const restoredSpeed = state.speedBeforePause > 0 ? state.speedBeforePause : targetSpeed;
    state.currentSpeed = restoredSpeed;
    state.instance.animationSpeed = restoredSpeed;
    syncKawarpLoop(state, loc);

    if (Math.abs(state.targetSpeed - state.currentSpeed) >= SPEED_THRESHOLD && state.speedAnimationId === null) {
      state.speedAnimationId = requestAnimationFrame(() => animateSpeed(state));
    }
  };

  if (location) {
    resumeForLocation(location);
  } else {
    for (const loc of kawarps.keys()) {
      resumeForLocation(loc);
    }
  }
};

export const createPipKawarp = async (
  pipWindow: Window,
  settings: GradientSettings,
  multipliers: DynamicMultipliers,
  imageUrl: string | null
): Promise<boolean> => {
  if (creationInProgress.has(PIP_LOCATION)) return false;

  let state = getKawarpState(PIP_LOCATION);
  if (state.instance || state.contextReleased) {
    destroyKawarp(PIP_LOCATION);
    state = getKawarpState(PIP_LOCATION);
  }

  creationInProgress.add(PIP_LOCATION);

  try {
    const pipDocument = pipWindow.document;

    state.container = pipDocument.createElement("div");
    state.container.id = `better-lyrics-kawarp-${PIP_LOCATION}`;
    state.container.style.cssText = `
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: -2;
      opacity: 0;
      will-change: opacity;
      transition: opacity 0.5s ease-out;
    `;

    state.canvas = pipDocument.createElement("canvas");
    state.canvas.style.cssText = "width: 100%; height: 100%; display: block;";
    state.container.appendChild(state.canvas);
    pipDocument.body.prepend(state.container);

    const dynamicSpeed = modeMotion(state, settings, multipliers).speed;

    state.instance = new Kawarp(state.canvas, {
      highPrecisionInput: true,
      highPrecisionOutput: hasHdrDisplay(state.canvas),
      warpIntensity: settings.kawarpWarpIntensity,
      blurPasses: settings.kawarpBlurPasses,
      animationSpeed: dynamicSpeed,
      transitionDuration: settings.kawarpTransitionDuration,
      saturation: settings.kawarpSaturation,
      dithering: settings.kawarpDithering,
      scale: 1,
    });

    state.currentSpeed = dynamicSpeed;
    state.targetSpeed = dynamicSpeed;
    state.lastSettings = { ...settings };
    state.lastMultipliers = { ...multipliers };
    watchOutputDisplay(state);

    if (imageUrl) {
      state.isTransitioning = true;
      try {
        await loadArtwork(state, state.instance, imageUrl);
        state.currentImageUrl = imageUrl;
      } catch (error) {
        logger.error("Failed to load artwork for pip kawarp:", error);
      } finally {
        state.isTransitioning = false;
      }
    }

    state.pipWindow = pipWindow;
    state.container.style.opacity = String(isVideoMode(state) ? settings.videoOpacity : settings.kawarpOpacity);
    attachPipVisibilityListener(state, pipWindow);
    syncPipLoop(state, pipWindow);
    startVideoWatcher();

    logger.log("Mounted kawarp in the floating window");
    return true;
  } catch (error) {
    logger.error("Failed to mount kawarp in the floating window:", error);
    destroyKawarp(PIP_LOCATION);
    return false;
  } finally {
    creationInProgress.delete(PIP_LOCATION);
  }
};

export const setPipKawarpImage = async (imageUrl: string): Promise<void> => {
  const state = getKawarpState(PIP_LOCATION);
  if (!state.instance && !state.contextReleased) return;
  if (imageUrl === state.currentImageUrl) return;

  if (state.contextReleased) {
    state.pendingImageUrl = imageUrl;
    lastKnownImageUrl = imageUrl;
    return;
  }
  if (!state.instance) return;

  if (state.isTransitioning) {
    state.pendingImageUrl = imageUrl;
    return;
  }

  await processImageTransition(state, imageUrl, PIP_LOCATION);
};

/** Capture only a stable, visible artwork frame, immediately after rendering it. */
export const capturePlayerBackground = (allowHidden = false): { key: string; image: string; filter: string; opacity: number; phase: number } | null => {
  const state = kawarps.get("player");
  const key = getVideoIdFromUrl();
  const hidden = isHostSurfaceDetached(document) || !isDocumentVisible(document);
  if (!state?.instance || !state.canvas || !state.container || !state.currentImageUrl ||
      !key || key !== snapshotPlayerVideoId || state.isTransitioning || state.videoMode ||
      (hidden && !allowHidden) || !state.isVisible || state.isPaused ||
      state.container.style.opacity === "0" || !state.lastSettings) return null;
  try {
    const canvas = state.canvas;
    if (!canvas.width || !canvas.height) return null;
    const small = document.createElement("canvas");
    const scale = 96 / Math.max(canvas.width, canvas.height);
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    const context = small.getContext("2d");
    if (!context) return null;
    const phase = (state.instance as unknown as { accumulatedTime?: number }).accumulatedTime;
    if (typeof phase !== "number" || !Number.isFinite(phase) || phase < 0 || phase >= 1e9) return null;
    // The drawing buffer is preserved; read it without drawing a new frame when hidden.
    if (!hidden) state.instance.renderFrame(phase);
    context.drawImage(canvas, 0, 0, small.width, small.height);
    const image = small.toDataURL("image/webp", 0.8);
    if (!image.startsWith("data:image/") || image.length > 32768) return null;
    return { key, image, filter: state.container.style.filter, opacity: state.lastSettings.kawarpOpacity, phase };
  } catch (error) {
    logger.log("Unable to capture player background", error);
    return null;
  }
};

let backgroundCaptureListenerInstalled = false;
const installBackgroundCaptureListener = (): void => {
  if (backgroundCaptureListenerInstalled || !globalThis.chrome?.storage?.local) return;
  backgroundCaptureListenerInstalled = true;
  document.addEventListener("pointerenter", event => {
    const target = event.target;
    if (!(target instanceof Element) || !target.matches("ytmusic-player-bar")) return;
    if (!isDocumentVisible(document) || isHostSurfaceDetached(document)) return;
    const state = kawarps.get("player");
    if (state?.contextReleased && !state.contextRecreating) void recreateHiddenContext(state, "player");
  }, true);
  window.addEventListener("glassy-player-frame-visible", () => {
    const state = kawarps.get("player");
    if (state?.instance) restoreBackgroundPhase(state.instance);
  });
  window.addEventListener("glassy-player-frame-request", event => {
    const detail = (event as CustomEvent<{ frame: ReturnType<typeof capturePlayerBackground>; allowHidden?: boolean }>).detail;
    if (detail && typeof detail === "object") detail.frame = capturePlayerBackground(detail.allowHidden === true);
  });
};

const notifyBackgroundFrameReady = (): void => {
  if (backgroundCaptureListenerInstalled) window.dispatchEvent(new Event("glassy-player-frame-ready"));
};

// Kawarp 1.3.1 keeps its animation clock as accumulatedTime. Matching it to the
// saved frame keeps the normal fade from jumping to an unrelated animation phase.
const restoreBackgroundPhase = (instance: Kawarp): void => {
  const layer = document.getElementById("bls-instant-background");
  if (!layer || layer.getAttribute("data-video-id") !== getVideoIdFromUrl()) return;
  const phase = Number(layer.getAttribute("data-phase"));
  const clock = instance as unknown as { accumulatedTime?: number };
  if (typeof clock.accumulatedTime !== "number" || !Number.isFinite(phase) || phase < 0 || phase >= 1e9) return;
  clock.accumulatedTime = phase;
};
