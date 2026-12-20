import {
  DEFAULT_DYNAMIC_MULTIPLIERS,
  type DynamicMultipliers,
  type GradientSettings,
} from "@/shared/constants/gradientSettings";
import { applyThemeLock, isPageThemeLocked, isThemeLockSatisfied } from "@/shared/constants/themeLock";
import { logger } from "@/shared/utils/logger";
import * as adState from "./adState";
import * as animatedArtManager from "./animatedArtManager";
import * as audioAnalysis from "./audioAnalysis";
import * as kawarpManager from "./kawarpManager";
import * as pipManager from "./pipManager";
import * as storage from "./storage";

let gradientSettings: GradientSettings;
let dynamicMultipliers: DynamicMultipliers = { ...DEFAULT_DYNAMIC_MULTIPLIERS };
let isPlaybackPaused = false;
let lastPublishedMultipliers: DynamicMultipliers | null = null;

const FULLSCREEN_STATE_EVENT = "bls:fullscreen-state";
const FULLSCREEN_REQUEST_STATE_EVENT = "bls:fullscreen-request-state";

const publishFullscreenState = (): void => {
  if (!gradientSettings) return;
  lastPublishedMultipliers = { ...dynamicMultipliers };
  window.dispatchEvent(
    new CustomEvent(FULLSCREEN_STATE_EVENT, {
      detail: {
        settings: gradientSettings,
        multipliers: dynamicMultipliers,
        isPaused: isPlaybackPaused,
      },
    })
  );
};

window.addEventListener(FULLSCREEN_REQUEST_STATE_EVENT, publishFullscreenState);

const getCurrentPageType = (): "player" | "homepage" | "search" | "other" => {
  const layout = document.querySelector("ytmusic-app-layout");
  const playerState = layout?.getAttribute("player-ui-state");
  if (document.getElementById("player-page") &&
      (layout?.hasAttribute("player-page-open") || playerState === "PLAYER_PAGE_OPEN" || playerState === "FULLSCREEN")) return "player";
  const search = document.getElementById("search-page");
  if (search && search.getClientRects().length > 0) return "search";
  if (document.getElementById("browse-page")) return "homepage";
  return "other";
};

const getTargetSelectorFromPageType = (pageType: "player" | "homepage" | "search"): string => {
  if (pageType === "player") return "player-page";
  if (pageType === "search") return "search-page";
  return "homepage";
};

const handleBeatDetected = (multipliers: DynamicMultipliers): void => {
  dynamicMultipliers = { ...multipliers };
  kawarpManager.updateKawarpSpeed(gradientSettings, dynamicMultipliers);
  if (
    !lastPublishedMultipliers ||
    lastPublishedMultipliers.isBeat !== dynamicMultipliers.isBeat ||
    lastPublishedMultipliers.speedMultiplier !== dynamicMultipliers.speedMultiplier ||
    lastPublishedMultipliers.scaleMultiplier !== dynamicMultipliers.scaleMultiplier
  ) {
    publishFullscreenState();
  }
};

const handlePlaybackStateChange = (isPlaying: boolean): void => {
  const nextPaused = !isPlaying;
  if (isPlaybackPaused !== nextPaused) {
    isPlaybackPaused = nextPaused;
    publishFullscreenState();
  }
  kawarpManager.setPlaybackPaused(nextPaused);
  if (!gradientSettings.pauseOnInactive) return;

  logger.log("Playback state changed:", isPlaying ? "playing" : "paused");

  if (isPlaying) {
    kawarpManager.resumeKawarp(getCurrentPageType());
    animatedArtManager.resumeAnimatedArt();
  } else {
    kawarpManager.pauseKawarp();
    animatedArtManager.pauseAnimatedArt();
  }
};

const handleAudioResponsiveToggle = (): void => {
  if (gradientSettings.audioResponsive) {
    audioAnalysis.startAudioAnalysis(gradientSettings, handleBeatDetected);
    return;
  }

  audioAnalysis.stopAudioAnalysis();
  dynamicMultipliers = { ...DEFAULT_DYNAMIC_MULTIPLIERS };
  kawarpManager.updateKawarpSpeed(gradientSettings, dynamicMultipliers);
};

/**
 * The host's preload races this content script, so the lock flag can land after the
 * settings have already been read. Re-checked on every gradient pass rather than
 * latched once at startup, which lets a late flag heal itself through the normal
 * settings-update path.
 */
const enforceThemeLock = async (): Promise<void> => {
  if (!isPageThemeLocked() || isThemeLockSatisfied(gradientSettings)) return;

  logger.log("Glassy theme lock active - restoring default effect settings");
  const locked = applyThemeLock(gradientSettings);
  await storage.saveGradientSettings(locked);
  await updateGradientSettings(locked);
};

let gradientUpdateQueue: Promise<void> = Promise.resolve();

export const checkAndUpdateGradient = async (): Promise<void> => {
  await enforceThemeLock();
  const update = async (): Promise<void> => {
    if (!gradientSettings.enabled) {
      kawarpManager.destroyKawarp();
      return;
    }
    const playing = audioAnalysis.isPlaying();
    kawarpManager.setPlaybackPaused(!playing);
    const playbackPausedWithPauseOnInactive = gradientSettings.pauseOnInactive && !playing;
    if (!gradientSettings.showOnBrowsePages) {
      kawarpManager.destroyKawarp("homepage");
      kawarpManager.destroyKawarp("search");
    }
    const pageType = getCurrentPageType();
    const location = pageType;
    const enabled = pageType === "player" ||
      ((pageType === "homepage" || pageType === "search") && gradientSettings.showOnBrowsePages);
    for (const other of ["player", "homepage", "search"]) {
      if (other !== location) {
        kawarpManager.pauseKawarp(other, { immediate: true });
        if (kawarpManager.hasKawarp(other)) {
          void kawarpManager.updateKawarpImage(other, { instant: true });
        }
      }
    }
    if (!enabled) return;
    const hadKawarp = kawarpManager.hasKawarp(location);
    if (hadKawarp) {
      if (!playbackPausedWithPauseOnInactive) {
        kawarpManager.resumeKawarp(location);
      }
      await kawarpManager.updateKawarpImage(location);
    } else {
      await kawarpManager.createKawarp(gradientSettings, dynamicMultipliers, getTargetSelectorFromPageType(pageType));
    }
    // Navigation or settings can change while artwork and the target are loading.
    if (!gradientSettings.enabled) {
      kawarpManager.destroyKawarp();
    } else if (pageType !== "player" && !gradientSettings.showOnBrowsePages) {
      kawarpManager.destroyKawarp(location);
    } else if (getCurrentPageType() !== pageType) {
      kawarpManager.pauseKawarp(location, { immediate: true });
    } else if (!hadKawarp && playbackPausedWithPauseOnInactive) {
      kawarpManager.pauseKawarp(location);
    }
  };
  const pending = gradientUpdateQueue.then(update, update);
  gradientUpdateQueue = pending.catch(() => {});
  return pending;
};

export const updateGradientSettings = async (incomingSettings: GradientSettings): Promise<void> => {
  // A popup that has not noticed the lock yet, or an imported settings file, must
  // not be able to push managed values back in.
  const settings = isPageThemeLocked() ? applyThemeLock(incomingSettings) : incomingSettings;

  const wasEnabled = gradientSettings.enabled;
  const wasAudioResponsive = gradientSettings.audioResponsive;
  const wasShowOnBrowsePages = gradientSettings.showOnBrowsePages;
  const wasPauseOnInactive = gradientSettings.pauseOnInactive;
  const wasAnimatedArtEnabled = gradientSettings.enableAnimatedArt;
  const audioSettingsChanged =
    gradientSettings.audioSpeedMultiplier !== settings.audioSpeedMultiplier ||
    gradientSettings.kawarpAudioScaleBoost !== settings.kawarpAudioScaleBoost ||
    gradientSettings.audioBeatThreshold !== settings.audioBeatThreshold;

  gradientSettings = settings;

  // Handle animated art toggle
  if (wasAnimatedArtEnabled !== settings.enableAnimatedArt) {
    animatedArtManager.setEnabled(settings.enableAnimatedArt);
  }

  logger.setEnabled(settings.showLogs);
  audioAnalysis.setAudioLogging(settings.showLogs);
  adState.setFastDomLookupEnabled(settings.perfFastDomLookup);
  kawarpManager.setFastDomLookupEnabled(settings.perfFastDomLookup);

  if (wasEnabled !== settings.enabled) {
    if (!settings.enabled) {
      logger.log("Effects disabled - destroying all kawarp instances");
      kawarpManager.destroyKawarp();
      audioAnalysis.stopAudioAnalysis();
    } else {
      logger.log("Effects enabled - reinitializing");
      await checkAndUpdateGradient();
      if (settings.audioResponsive) {
        audioAnalysis.startAudioAnalysis(settings, handleBeatDetected);
      }
    }
    pipManager.sync();
    publishFullscreenState();
    return;
  }

  publishFullscreenState();

  if (!settings.enabled) {
    return;
  }

  if (wasAudioResponsive !== settings.audioResponsive || audioSettingsChanged) {
    handleAudioResponsiveToggle();
  }

  if (wasShowOnBrowsePages !== settings.showOnBrowsePages) {
    await checkAndUpdateGradient();
  }

  if (wasPauseOnInactive !== settings.pauseOnInactive) {
    if (settings.pauseOnInactive && audioAnalysis.isAudioInitialized() && !audioAnalysis.isPlaying()) {
      kawarpManager.pauseKawarp();
    } else if (!settings.pauseOnInactive) {
      kawarpManager.resumeKawarp(getCurrentPageType());
    }
  }

  if (kawarpManager.hasKawarp()) {
    kawarpManager.updateKawarpSettings(settings, dynamicMultipliers);
  }
};

export const initializeSettings = async (): Promise<GradientSettings> => {
  gradientSettings = await storage.loadGradientSettings();
  logger.setEnabled(gradientSettings.showLogs);

  // Under the lock the customised values are wiped, not merely ignored, so storage
  // always matches what the popup shows. `showLogs` and opt-in perf flags survive — see themeLock.ts.
  if (isPageThemeLocked() && !isThemeLockSatisfied(gradientSettings)) {
    logger.log("Glassy theme lock active - resetting stored effect settings to defaults");
    gradientSettings = applyThemeLock(gradientSettings);
    await storage.saveGradientSettings(gradientSettings);
  }

  adState.setFastDomLookupEnabled(gradientSettings.perfFastDomLookup);
  kawarpManager.setFastDomLookupEnabled(gradientSettings.perfFastDomLookup);

  audioAnalysis.setPlaybackStateCallback(handlePlaybackStateChange);
  kawarpManager.setPlaybackPaused(!audioAnalysis.isPlaying());
  await animatedArtManager.initialize(gradientSettings.enableAnimatedArt);
  publishFullscreenState();
  return gradientSettings;
};

export const getSettings = (): GradientSettings => gradientSettings;

export const getDynamicMultipliers = (): DynamicMultipliers => dynamicMultipliers;

export const startAudioIfEnabled = (): void => {
  if (gradientSettings.enabled && gradientSettings.audioResponsive) {
    audioAnalysis.startAudioAnalysis(gradientSettings, handleBeatDetected);
  }
};

export const hasActiveEffect = (): boolean => {
  const pageType = getCurrentPageType();
  if (pageType === "other") return false;
  return kawarpManager.hasKawarp(pageType);
};

export const cleanup = (): void => {
  audioAnalysis.stopAudioAnalysis();
  kawarpManager.destroyKawarp();
  kawarpManager.cleanupRenderVisibilityListeners();
  kawarpManager.resetVideoLookupCache();
  adState.resetAdStateCache();
  animatedArtManager.cleanup();
};
