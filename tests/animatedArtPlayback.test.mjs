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

const playbackUrl = moduleUrl(readTs("../contents/lib/animatedArtPlayback.ts"));
const mediaElementsUrl = moduleUrl(readTs("../shared/constants/mediaElements.ts"));
const stubUrl = moduleUrl("export const logger = { log() {}, info() {}, warn() {}, error() {} }; export const getToken = async () => null; export const setCorsMediaSource = () => {}; export const ARTWORK_API_ENDPOINT = ''; export class Storage { async get() { return true; } async set() {} } export default {};");
const managerUrl = moduleUrl(
  readTs("../contents/lib/animatedArtManager.ts")
    .replace("@/shared/constants/artworkApi", stubUrl)
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/corsMediaSource", stubUrl)
    .replace("@/shared/utils/logger", stubUrl)
    .replace("@plasmohq/storage", stubUrl)
    .replace("webextension-polyfill", stubUrl)
    .replace("./animatedArtPlayback", playbackUrl)
    .replace("./artworkToken", stubUrl)
);

const playback = await import(playbackUrl);
const manager = await import(managerUrl);
const { ANIMATED_ART_VIDEO_SELECTOR } = await import(mediaElementsUrl);

const originalDocument = globalThis.document;
const originalMutationObserver = globalThis.MutationObserver;

const makeVideo = ({ paused = false } = {}) => ({
  paused,
  autoplay: true,
  playCalls: 0,
  pauseCalls: 0,
  play() {
    this.playCalls++;
    this.paused = false;
    return Promise.resolve();
  },
  pause() {
    this.pauseCalls++;
    this.paused = true;
  },
});

const makeEnv = ({ detached = false, playerOpen = true, withLayout = true } = {}) => {
  const html = { attrs: new Map(), getAttribute(n) { return this.attrs.get(n) ?? null; } };
  if (detached) html.attrs.set("data-video-surface-detached", "true");
  const layout = {
    attrs: new Map(),
    getAttribute(n) { return this.attrs.get(n) ?? null; },
    hasAttribute(n) { return this.attrs.has(n); },
  };
  if (playerOpen) layout.attrs.set("player-page-open", "");
  const video = makeVideo({ paused: false });
  const doc = {
    documentElement: html,
    querySelector(selector) {
      if (selector === ANIMATED_ART_VIDEO_SELECTOR) return video;
      if (selector === "ytmusic-app-layout") return withLayout ? layout : null;
      return null;
    },
  };
  globalThis.document = doc;
  return { html, layout, video, doc };
};

const restore = () => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  if (originalMutationObserver === undefined) delete globalThis.MutationObserver;
  else globalThis.MutationObserver = originalMutationObserver;
};

test("shouldPlayAnimatedArt solo reproduce con ventana visible, vista del reproductor y sin pausa", () => {
  const { shouldPlayAnimatedArt } = playback;
  assert.equal(shouldPlayAnimatedArt({ hostSurfaceDetached: false, playerPageOpen: true, pausedByPlayback: false }), true);
  assert.equal(shouldPlayAnimatedArt({ hostSurfaceDetached: true, playerPageOpen: true, pausedByPlayback: false }), false);
  assert.equal(shouldPlayAnimatedArt({ hostSurfaceDetached: false, playerPageOpen: false, pausedByPlayback: false }), false);
  assert.equal(shouldPlayAnimatedArt({ hostSurfaceDetached: false, playerPageOpen: true, pausedByPlayback: true }), false);
});

test("applyAnimatedArtPlayback pausa y reanuda el bucle sin llamadas de más", () => {
  const video = makeVideo({ paused: false });
  playback.applyAnimatedArtPlayback(video, false);
  assert.equal(video.paused, true);
  assert.equal(video.autoplay, false);
  assert.equal(video.pauseCalls, 1);
  playback.applyAnimatedArtPlayback(video, false);
  assert.equal(video.pauseCalls, 1, "ya pausado: no vuelve a pausar");
  playback.applyAnimatedArtPlayback(video, true);
  assert.equal(video.paused, false);
  assert.equal(video.autoplay, true);
  assert.equal(video.playCalls, 1);
  playback.applyAnimatedArtPlayback(video, true);
  assert.equal(video.playCalls, 1, "ya reproduciendo: no vuelve a llamar play");
});

test("readHostSurfaceDetached y readPlayerPageOpen leen los atributos de YouTube Music", () => {
  const { doc, html, layout } = makeEnv({ detached: false, playerOpen: false });
  assert.equal(playback.readHostSurfaceDetached(doc), false);
  assert.equal(playback.readPlayerPageOpen(doc), false);
  html.attrs.set("data-video-surface-detached", "true");
  assert.equal(playback.readHostSurfaceDetached(doc), true);
  layout.attrs.set("player-ui-state", "FULLSCREEN");
  assert.equal(playback.readPlayerPageOpen(doc), true);
  layout.attrs.delete("player-ui-state");
  layout.attrs.set("player-page-open", "");
  assert.equal(playback.readPlayerPageOpen(doc), true);
  restore();
});

test("sin layout conocido el bucle conserva el comportamiento anterior (corre)", () => {
  const { doc } = makeEnv({ withLayout: false });
  assert.equal(playback.readPlayerPageOpen(doc), true);
  restore();
});

test("resumeAnimatedArt no reanuda con la ventana oculta ni con otra vista abierta", () => {
  const env = makeEnv({ detached: true, playerOpen: true });
  try {
    env.video.paused = true;
    manager.resumeAnimatedArt();
    assert.equal(env.video.playCalls, 0, "ventana oculta: sigue pausado");
    env.html.attrs.delete("data-video-surface-detached");
    env.layout.attrs.delete("player-page-open");
    manager.resumeAnimatedArt();
    assert.equal(env.video.playCalls, 0, "otra vista abierta: sigue pausado");
    env.layout.attrs.set("player-page-open", "");
    manager.resumeAnimatedArt();
    assert.equal(env.video.playCalls, 1, "vista visible y ventana mostrada: reanuda");
  } finally {
    restore();
  }
});

test("pauseAnimatedArt pausa el bucle de la carátula y resume lo devuelve al verse", () => {
  const env = makeEnv();
  try {
    manager.pauseAnimatedArt();
    assert.equal(env.video.paused, true);
    manager.resumeAnimatedArt();
    assert.equal(env.video.paused, false);
  } finally {
    restore();
  }
});

test("el gating solo toca el vídeo de la carátula animada, nunca el de la canción", () => {
  const source = readTs("../contents/lib/animatedArtManager.ts");
  const playbackSource = readTs("../contents/lib/animatedArtPlayback.ts");
  assert.match(source, /startPlaybackWatcher\(\);\s*syncAnimatedArtPlayback\(\);/, "se engancha al inyectar el vídeo");
  assert.match(source, /attributeFilter: \[HOST_SURFACE_DETACHED_ATTR\]/, "observa data-video-surface-detached");
  assert.match(source, /"player-page-open", "player-ui-state"/, "observa el estado del reproductor");
  assert.doesNotMatch(source + playbackSource, /findPlayableVideo|PLAYER_MEDIA_SELECTOR|movie_player/, "no toca el <video> de la canción");
});
