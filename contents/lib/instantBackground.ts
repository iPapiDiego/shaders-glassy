/** One small, account-independent frame for the next launch. */
export interface BackgroundFrame {
  key: string;
  image: string;
  filter: string;
  opacity: number;
  phase: number;
}

interface LocalStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(value: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

const STORAGE_KEY = "glassyPlayerBackgroundV1";
const MAX_IMAGE_LENGTH = 32768;
const DETACHED_ATTR = "data-video-surface-detached";

export const validFrame = (value: unknown): value is BackgroundFrame => {
  if (!value || typeof value !== "object") return false;
  const frame = value as BackgroundFrame;
  return typeof frame.key === "string" && /^[\w-]{11}$/.test(frame.key) &&
    typeof frame.image === "string" && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(frame.image) &&
    frame.image.length <= MAX_IMAGE_LENGTH && typeof frame.filter === "string" &&
    (frame.filter === "" || /^brightness\((?:0(?:\.\d+)?|1(?:\.0+)?)\)$/.test(frame.filter)) &&
    typeof frame.opacity === "number" && frame.opacity > 0 && frame.opacity <= 1 &&
    typeof frame.phase === "number" && Number.isFinite(frame.phase) && frame.phase >= 0 && frame.phase < 1e9;
};

export const readFrame = async (store: LocalStore, key: string): Promise<BackgroundFrame | null> => {
  try {
    const value = (await store.get(STORAGE_KEY))[STORAGE_KEY];
    if (!validFrame(value)) {
      if (value !== undefined) await store.remove(STORAGE_KEY);
      return null;
    }
    return value.key === key ? value : null;
  } catch { return null; }
};

export const saveFrame = async (store: LocalStore, frame: BackgroundFrame): Promise<void> => {
  if (!validFrame(frame)) return;
  try { await store.set({ [STORAGE_KEY]: frame }); } catch { /* Storage may be unavailable. */ }
};

export const snapshotOpacity = (target: number, live: number): number => {
  if (live >= target || live >= 1) return 0;
  return Math.max(0, Math.min(1, (target - live) / (1 - live)));
};

const videoId = (): string | null => {
  const url = new URL(window.location.href);
  return url.pathname === "/watch" ? url.searchParams.get("v") : null;
};

/** Start loading the cache immediately, while the remaining settings are read. */
export const preloadInstantBackground = (): Promise<BackgroundFrame | null> => {
  const key = videoId();
  if (!key || !globalThis.chrome?.storage?.local) return Promise.resolve(null);
  return readFrame(chrome.storage.local, key);
};

/**
 * The saved image and the live canvas overlap only during the existing fade.
 * The changing opacity keeps their combined opacity equal to the configured one.
 */
export const showInstantBackground = (frame: BackgroundFrame, opacity: number): (() => void) => {
  if (!validFrame(frame) || frame.key !== videoId() || Math.abs(frame.opacity - opacity) > 0.001) return () => {};
  let imageLayer: HTMLDivElement | null = null;
  let backdrop: HTMLDivElement | null = null;
  let style: HTMLStyleElement | null = null;
  let raf = 0;
  let stopped = false;
  let foundLive = false;
  let isolatedTarget: HTMLElement | null = null;
  let previousIsolation = "";
  const start = performance.now();
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    imageLayer?.remove();
    backdrop?.remove();
    style?.remove();
    if (isolatedTarget && !document.getElementById("better-lyrics-kawarp-player")) {
      isolatedTarget.style.isolation = previousIsolation;
    }
  };
  const tick = (): void => {
    if (stopped) return;
    if (videoId() !== frame.key || performance.now() - start > 10000) return stop();
    const target = document.getElementById("player-page");
    const layout = document.querySelector("ytmusic-app-layout");
    const playerOpen = layout?.hasAttribute("player-page-open") ||
      ["PLAYER_PAGE_OPEN", "FULLSCREEN"].includes(layout?.getAttribute("player-ui-state") ?? "");
    if (!target || !playerOpen) {
      if (imageLayer) return stop();
      raf = requestAnimationFrame(tick);
      return;
    }
    if (!imageLayer) {
      isolatedTarget = target;
      previousIsolation = target.style.isolation;
      target.style.isolation = "isolate";
      backdrop = document.createElement("div");
      backdrop.style.cssText = "--sidebar:240px;position:absolute;top:-122px;left:calc(-1 * var(--sidebar));width:calc(100% + var(--sidebar));height:calc(100% + 205px);pointer-events:none;z-index:-3;background:#000;";
      imageLayer = document.createElement("div");
      imageLayer.id = "bls-instant-background";
      imageLayer.setAttribute("data-video-id", frame.key);
      imageLayer.setAttribute("data-phase", String(frame.phase));
      imageLayer.style.cssText = `--sidebar:240px;position:absolute;top:-122px;left:calc(-1 * var(--sidebar));width:calc(100% + var(--sidebar));height:calc(100% + 205px);pointer-events:none;z-index:-2;opacity:${opacity};filter:${frame.filter};`;
      const image = document.createElement("img");
      image.alt = "";
      image.draggable = false;
      image.src = frame.image;
      image.style.cssText = "width:100%;height:100%;display:block;";
      imageLayer.appendChild(image);
      style = document.createElement("style");
      style.textContent = "#bls-instant-background img{transition:transform .4s cubic-bezier(.2,.8,.2,1)}ytmusic-app-layout:not([player-page-open]) #bls-instant-background img{transform:translateY(4vh)}";
      document.head.appendChild(style);
      target.insertBefore(backdrop, target.firstChild);
      target.insertBefore(imageLayer, backdrop.nextSibling);
      window.dispatchEvent?.(new Event("glassy-player-frame-visible"));
    }
    const live = document.getElementById("better-lyrics-kawarp-player");
    if (live) {
      foundLive = true;
      const liveOpacity = Number.parseFloat(getComputedStyle(live).opacity) || 0;
      imageLayer.style.opacity = String(snapshotOpacity(opacity, liveOpacity));
      if (liveOpacity >= opacity - 0.001) return stop();
    } else if (foundLive) return stop();
    raf = requestAnimationFrame(tick);
  };
  tick();
  return stop;
};

/** Capture after the song settles and keep the last capture ready for hide/close. */
export const startBackgroundCapture = (capture: (allowHidden?: boolean) => BackgroundFrame | null): (() => void) => {
  const store = globalThis.chrome?.storage?.local;
  if (!store) return () => {};
  let last: BackgroundFrame | null = null;
  let savedKey: string | null = null;
  let timer: number | null = null;
  let attempts = 0;
  const sample = (): void => {
    timer = null;
    const key = videoId();
    if (!key || key === savedKey || document.documentElement.getAttribute(DETACHED_ATTR) === "true") return;
    const frame = capture();
    if (frame && frame.key === key && validFrame(frame)) {
      last = frame;
      savedKey = key;
      void saveFrame(store, frame);
    } else if (++attempts < 10) {
      timer = window.setTimeout(sample, 500);
    }
  };
  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    attempts = 0;
    timer = window.setTimeout(sample, 2000);
  };
  const flush = (): void => {
    const key = videoId();
    const current = capture(true);
    if (current && current.key === key && validFrame(current)) last = current;
    if (last && last.key === key) void saveFrame(store, last);
  };
  const onVisibility = (): void => {
    if (document.documentElement.getAttribute(DETACHED_ATTR) === "true") flush();
    else schedule();
  };
  const observer = new MutationObserver(onVisibility);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [DETACHED_ATTR] });
  window.addEventListener("pagehide", flush);
  window.addEventListener("glassy-player-frame-ready", schedule);
  window.addEventListener("popstate", schedule);
  document.addEventListener("yt-navigate-finish", schedule);
  const navigation = (window as unknown as { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", schedule);
  schedule();
  return () => {
    if (timer !== null) clearTimeout(timer);
    observer.disconnect();
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("glassy-player-frame-ready", schedule);
    window.removeEventListener("popstate", schedule);
    document.removeEventListener("yt-navigate-finish", schedule);
    navigation?.removeEventListener("currententrychange", schedule);
  };
};
