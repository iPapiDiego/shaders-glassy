// Decides when the animated-artwork loop should run. The loop is a muted decoration,
// so it stops when nobody can see it. The song's <video> is never involved here.

export interface AnimatedArtPlaybackInputs {
  /** `data-video-surface-detached` is "true" on <html> (window hidden or minimized). */
  hostSurfaceDetached: boolean;
  /** The player page (where #thumbnail lives) is the visible view. */
  playerPageOpen: boolean;
  /** `pauseOnInactive` paused it because playback is paused. */
  pausedByPlayback: boolean;
}

export const shouldPlayAnimatedArt = ({
  hostSurfaceDetached,
  playerPageOpen,
  pausedByPlayback,
}: AnimatedArtPlaybackInputs): boolean => !hostSurfaceDetached && playerPageOpen && !pausedByPlayback;

export const HOST_SURFACE_DETACHED_ATTR = "data-video-surface-detached";

export const readHostSurfaceDetached = (doc: Document): boolean =>
  doc.documentElement?.getAttribute(HOST_SURFACE_DETACHED_ATTR) === "true";

export const readPlayerPageOpen = (doc: Document): boolean => {
  const layout = doc.querySelector("ytmusic-app-layout");
  if (!layout) return true; // Unknown layout: keep the previous behaviour (loop runs).
  const state = layout.getAttribute("player-ui-state");
  return layout.hasAttribute("player-page-open") || state === "PLAYER_PAGE_OPEN" || state === "FULLSCREEN";
};

type PlayableVideo = Pick<HTMLVideoElement, "paused" | "play" | "pause" | "autoplay">;

export const applyAnimatedArtPlayback = (video: PlayableVideo, shouldPlay: boolean): void => {
  video.autoplay = shouldPlay;
  if (shouldPlay) {
    if (video.paused) void Promise.resolve(video.play()).catch(() => {});
  } else if (!video.paused) {
    video.pause();
  }
};
