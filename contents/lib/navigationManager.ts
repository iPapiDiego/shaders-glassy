import {
  PLAYER_BAR_THUMBNAIL_CONTAINER_SELECTOR,
  PLAYER_MEDIA_SELECTOR,
  SONG_IMAGE_CONTAINER_SELECTOR,
} from "@/shared/constants/mediaElements";
import { logger } from "@/shared/utils/logger";
import { checkAndReconnectElement } from "./audioAnalysis";
import { setBrowseInteractionActive } from "./kawarpManager";

type UpdateCallback = () => void;
type NavigationCallback = () => void;

let interactionTimer: ReturnType<typeof setTimeout> | null = null;
let interactionUntil = 0;
const limitBrowseFrames = (duration: number): void => {
  interactionUntil = Math.max(interactionUntil, Date.now() + duration);
  setBrowseInteractionActive(true);
  if (interactionTimer !== null) clearTimeout(interactionTimer);
  interactionTimer = setTimeout(() => {
    interactionTimer = null;
    interactionUntil = 0;
    setBrowseInteractionActive(false);
  }, interactionUntil - Date.now());
};
const handlePageInteraction = (event: Event): void => {
  const target = event.target;
  if (target instanceof Element && target.closest("#browse-page, #search-page")) limitBrowseFrames(200);
};
const handleNavigationActivity = (): void => limitBrowseFrames(300);

let navigationHandler: (() => void) | null = null;
let navigationApi: EventTarget | null = null;
let videoPlayHandler: (() => void) | null = null;
let listenerTarget: HTMLMediaElement | null = null;
let songImageObserver: MutationObserver | null = null;
let playerPageObserver: MutationObserver | null = null;
let videoObserver: MutationObserver | null = null;
let waitForSongImageTimeoutId: number | null = null;
let navigationRetryTimeoutId: NodeJS.Timeout | null = null;
let waitForPlayerPageTimeoutId: number | null = null;

let debouncedUpdate: ((delayMs?: number) => void) | null = null;
let immediateUpdate: (() => void) | null = null;
const NAVIGATION_DEBOUNCE_MS = 300;
const SONG_DEBOUNCE_MS = 60;
let onNavigationChange: NavigationCallback | null = null;
let visibilityChangeCallback: ((visible: boolean) => void) | null = null;
let visibilityPollInterval: NodeJS.Timeout | null = null;
let lastVisibilityState: DocumentVisibilityState = "visible";
let hiddenTimestamp = 0;

export const setVisibilityChangeCallback = (callback: ((visible: boolean) => void) | null): void => {
  visibilityChangeCallback = callback;
};

export const initialize = (updateCallback: UpdateCallback, navigationChangeCallback?: NavigationCallback): void => {
  let timeoutId: NodeJS.Timeout;
  let isProcessing = false;
  let hasQueuedUpdate = false;
  let processingStartedAt = 0;
  const PROCESSING_WATCHDOG_MS = 30000;

  debouncedUpdate = (delayMs: number = NAVIGATION_DEBOUNCE_MS) => {
    if (isProcessing) {
      if (Date.now() - processingStartedAt > PROCESSING_WATCHDOG_MS) {
        logger.error("debouncedUpdate stuck for >30s, force-resetting");
        isProcessing = false;
      } else {
        hasQueuedUpdate = true;
        return;
      }
    }

    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      isProcessing = true;
      hasQueuedUpdate = false;
      processingStartedAt = Date.now();
      Promise.resolve(updateCallback()).finally(() => {
        isProcessing = false;
        if (hasQueuedUpdate) {
          hasQueuedUpdate = false;
          debouncedUpdate?.();
        }
      });
    }, delayMs);
  };

  onNavigationChange = navigationChangeCallback ?? null;
  immediateUpdate = () => {
    clearTimeout(timeoutId);
    hasQueuedUpdate = false;
    Promise.resolve(updateCallback()).catch(error => {
      logger.error("Immediate gradient update failed:", error);
    });
  };

  setupSongImageObserver();
  setupNavigationListener();
  document.addEventListener("scroll", handlePageInteraction, { passive: true, capture: true });
  document.addEventListener("wheel", handlePageInteraction, { passive: true, capture: true });
  document.addEventListener("yt-navigate-start", handleNavigationActivity, { passive: true });
  document.addEventListener("yt-navigate-finish", handleNavigationActivity, { passive: true });
  setupVideoPlayListener();
  setupPlayerPageObserver();
  setupVisibilityHandler();
};

const setupSongImageObserver = (): void => {
  if (!debouncedUpdate) return;

  songImageObserver = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type !== "attributes" || mutation.attributeName !== "src") continue;
      const target = mutation.target;
      if (!(target instanceof Element)) continue;
      if (!target.closest(`${SONG_IMAGE_CONTAINER_SELECTOR}, ${PLAYER_BAR_THUMBNAIL_CONTAINER_SELECTOR}`)) continue;
      debouncedUpdate?.(SONG_DEBOUNCE_MS);
      return;
    }
  });

  const attachObserver = () => {
    const app = document.querySelector("ytmusic-app");
    if (app && songImageObserver) {
      songImageObserver.observe(app, {
        subtree: true,
        attributes: true,
        attributeFilter: ["src"],
      });
      waitForSongImageTimeoutId = null;
    } else {
      waitForSongImageTimeoutId = window.setTimeout(attachObserver, 1000);
    }
  };

  attachObserver();
};

const setupNavigationListener = (): void => {
  let lastVideoId = new URL(window.location.href).searchParams.get("v");

  navigationHandler = () => {
    debouncedUpdate?.();
    const currentVideoId = new URL(window.location.href).searchParams.get("v");
    if (currentVideoId && currentVideoId !== lastVideoId) {
      logger.log("Video ID changed:", lastVideoId, "->", currentVideoId);
      lastVideoId = currentVideoId;

      checkAndReconnectElement();
      onNavigationChange?.();
      debouncedUpdate?.(SONG_DEBOUNCE_MS);

      if (navigationRetryTimeoutId) {
        clearTimeout(navigationRetryTimeoutId);
      }
      navigationRetryTimeoutId = setTimeout(() => {
        logger.log("Navigation retry - checking for updated album art");
        debouncedUpdate?.(SONG_DEBOUNCE_MS);
        navigationRetryTimeoutId = null;
      }, 1500);
    }
  };

  document.addEventListener("yt-navigate-finish", navigationHandler);
  window.addEventListener("popstate", navigationHandler);

  const currentNavigation = (window as unknown as { navigation?: EventTarget }).navigation;
  if (currentNavigation && typeof currentNavigation.addEventListener === "function") {
    navigationApi = currentNavigation;
    currentNavigation.addEventListener("currententrychange", navigationHandler);
    currentNavigation.addEventListener("navigatesuccess", navigationHandler);
  }
};

const setupVideoPlayListener = (): void => {
  let lastVideoSrc = "";

  videoPlayHandler = () => {
    const video = document.querySelector<HTMLMediaElement>(PLAYER_MEDIA_SELECTOR);
    if (video && video.src && video.src !== lastVideoSrc) {
      lastVideoSrc = video.src;
      logger.log("Video source changed - re-extracting colors");

      checkAndReconnectElement();
      onNavigationChange?.();

      setTimeout(() => {
        debouncedUpdate?.();
      }, 500);
    }
  };

  const attachVideoListeners = (video: HTMLMediaElement) => {
    if (!videoPlayHandler) return;
    if (listenerTarget && listenerTarget !== video) {
      listenerTarget.removeEventListener("play", videoPlayHandler);
      listenerTarget.removeEventListener("loadeddata", videoPlayHandler);
    }
    video.removeEventListener("play", videoPlayHandler);
    video.removeEventListener("loadeddata", videoPlayHandler);
    video.addEventListener("play", videoPlayHandler);
    video.addEventListener("loadeddata", videoPlayHandler);
    listenerTarget = video;
  };

  const video = document.querySelector<HTMLMediaElement>(PLAYER_MEDIA_SELECTOR);
  if (video) {
    attachVideoListeners(video);
  }

  videoObserver = new MutationObserver(() => {
    const video = document.querySelector<HTMLMediaElement>(PLAYER_MEDIA_SELECTOR);
    if (video) {
      attachVideoListeners(video);
    }
  });

  const appElement = document.querySelector("ytmusic-app");
  if (appElement) {
    videoObserver.observe(appElement, { childList: true, subtree: true });
  }
};

const isPlayerPageOpen = (): boolean => {
  const layout = document.querySelector("ytmusic-app-layout");
  const playerState = layout?.getAttribute("player-ui-state");
  return (
    !!document.getElementById("player-page") &&
    (!!layout?.hasAttribute("player-page-open") ||
      playerState === "PLAYER_PAGE_OPEN" ||
      playerState === "FULLSCREEN")
  );
};

const setupPlayerPageObserver = (): void => {
  let playerWasOpen = false;
  playerPageObserver = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes" && mutation.target instanceof Element && mutation.target.matches("ytmusic-app-layout")) {
        const playerIsOpen = isPlayerPageOpen();
        if (playerIsOpen !== playerWasOpen) {
          playerWasOpen = playerIsOpen;
          immediateUpdate?.();
        }
        break;
      }
      if (mutation.type === "childList") {
        const addedPlayerPage = Array.from(mutation.addedNodes).some(
          node => node instanceof Element && (node.id === "player-page" || Boolean(node.querySelector?.("#player-page")))
        );
        const removedPlayerPage = Array.from(mutation.removedNodes).some(
          node => node instanceof Element && (node.id === "player-page" || Boolean(node.querySelector?.("#player-page")))
        );

        if (addedPlayerPage || removedPlayerPage) {
          if (isPlayerPageOpen()) immediateUpdate?.();
          else debouncedUpdate?.();
          break;
        }
      }
    }
  });

  const attachObserver = () => {
    waitForPlayerPageTimeoutId = null;
    const ytdAppElement = document.querySelector("ytmusic-app");
    if (!ytdAppElement) {
      waitForPlayerPageTimeoutId = window.setTimeout(attachObserver, 1000);
      return;
    }
    playerPageObserver?.observe(ytdAppElement, {
      childList: true,
      subtree: false,
    });
    const layout = ytdAppElement.querySelector("ytmusic-app-layout");
    if (layout) {
      playerWasOpen = isPlayerPageOpen();
      playerPageObserver?.observe(layout, {
        attributes: true,
        attributeFilter: ["player-page-open", "player-ui-state"],
        childList: true,
        subtree: false,
      });
    } else {
      waitForPlayerPageTimeoutId = window.setTimeout(attachObserver, 1000);
    }
  };

  attachObserver();
};

const setupVisibilityHandler = (): void => {
  // YouTube Music blocks visibilitychange events, so we poll instead
  const POLL_INTERVAL = 5000; // 5 seconds
  const MIN_HIDDEN_DURATION = 60000; // 1 minute

  visibilityPollInterval = setInterval(() => {
    const currentState = document.visibilityState;
    if (currentState !== lastVisibilityState) {
      if (currentState === "hidden") {
        hiddenTimestamp = Date.now();
        logger.log("Tab hidden");
      } else if (currentState === "visible" && lastVisibilityState === "hidden") {
        const hiddenDuration = Date.now() - hiddenTimestamp;
        if (hiddenDuration >= MIN_HIDDEN_DURATION) {
          logger.log(`Tab visible after ${Math.round(hiddenDuration / 1000)}s, refreshing gradient`);
          onNavigationChange?.();
          debouncedUpdate?.();
        } else {
          logger.log(`Tab visible after ${Math.round(hiddenDuration / 1000)}s, skipping refresh`);
        }
      }
      visibilityChangeCallback?.(currentState === "visible");
      lastVisibilityState = currentState;
    }
  }, POLL_INTERVAL);

  logger.log("Visibility polling started");
};

export const cleanup = (): void => {
  document.removeEventListener("scroll", handlePageInteraction, true);
  document.removeEventListener("wheel", handlePageInteraction, true);
  document.removeEventListener("yt-navigate-start", handleNavigationActivity);
  document.removeEventListener("yt-navigate-finish", handleNavigationActivity);
  if (interactionTimer !== null) clearTimeout(interactionTimer);
  interactionTimer = null;
  interactionUntil = 0;
  setBrowseInteractionActive(false);
  if (visibilityPollInterval) {
    clearInterval(visibilityPollInterval);
    visibilityPollInterval = null;
    lastVisibilityState = "visible";
    hiddenTimestamp = 0;
  }

  if (navigationHandler) {
    navigationApi?.removeEventListener("currententrychange", navigationHandler);
    navigationApi?.removeEventListener("navigatesuccess", navigationHandler);
    navigationApi = null;
    document.removeEventListener("yt-navigate-finish", navigationHandler);
    window.removeEventListener("popstate", navigationHandler);
    navigationHandler = null;
  }

  if (videoPlayHandler) {
    if (listenerTarget) {
      listenerTarget.removeEventListener("play", videoPlayHandler);
      listenerTarget.removeEventListener("loadeddata", videoPlayHandler);
      listenerTarget = null;
    }
    videoPlayHandler = null;
  }

  if (navigationRetryTimeoutId !== null) {
    clearTimeout(navigationRetryTimeoutId);
    navigationRetryTimeoutId = null;
  }

  if (waitForSongImageTimeoutId !== null) {
    clearTimeout(waitForSongImageTimeoutId);
    waitForSongImageTimeoutId = null;
  }

  if (waitForPlayerPageTimeoutId !== null) {
    clearTimeout(waitForPlayerPageTimeoutId);
    waitForPlayerPageTimeoutId = null;
  }

  if (songImageObserver) {
    songImageObserver.disconnect();
    songImageObserver = null;
  }

  if (playerPageObserver) {
    playerPageObserver.disconnect();
    playerPageObserver = null;
  }

  if (videoObserver) {
    videoObserver.disconnect();
    videoObserver = null;
  }

  debouncedUpdate = null;
  immediateUpdate = null;
  onNavigationChange = null;
  visibilityChangeCallback = null;
};
