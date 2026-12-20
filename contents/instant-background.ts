import type { PlasmoCSConfig } from "plasmo";
import { applyThemeLock, isPageThemeLocked } from "@/shared/constants/themeLock";
import { loadGradientSettings } from "./lib/storage";
import { preloadInstantBackground, showInstantBackground, startBackgroundCapture, type BackgroundFrame } from "./lib/instantBackground";

export const config: PlasmoCSConfig = {
  matches: ["https://music.youtube.com/*"],
  all_frames: false,
};

const cached = preloadInstantBackground();
const capture = (allowHidden = false): BackgroundFrame | null => {
  const detail: { frame: BackgroundFrame | null; allowHidden: boolean } = { frame: null, allowHidden };
  window.dispatchEvent(new CustomEvent("glassy-player-frame-request", { detail }));
  return detail.frame;
};

void (async () => {
  const loaded = await loadGradientSettings();
  const settings = isPageThemeLocked() ? applyThemeLock(loaded) : loaded;
  if (!settings.enabled || settings.videoEnabled) return;
  const stopCapture = startBackgroundCapture(capture);
  const frame = await cached;
  const stopPaint = frame ? showInstantBackground(frame, settings.kawarpOpacity) : () => {};
  window.addEventListener("pagehide", () => { stopPaint(); stopCapture(); }, { once: true });
})();
