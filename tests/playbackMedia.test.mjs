import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import ts from "typescript";

const moduleUrl = source => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
};
const readTs = relPath => readFileSync(new URL(relPath, import.meta.url), "utf8");

const gradientSettingsUrl = moduleUrl(readTs("../shared/constants/gradientSettings.ts"));
const themeLockUrl = moduleUrl(
  readTs("../shared/constants/themeLock.ts").replace("./gradientSettings", gradientSettingsUrl)
);
const mediaElementsUrl = moduleUrl(readTs("../shared/constants/mediaElements.ts"));
const loggerUrl = moduleUrl(`
  export const logger = {
    log() {},
    info() {},
    warn() {},
    error() {},
    setEnabled() {},
    isEnabled() { return false; },
  };
`);
const audioBridgeUrl = moduleUrl(
  readTs("../contents/lib/audioBridge.ts").replace("@/shared/utils/logger", loggerUrl)
);
const audioAnalysisUrl = moduleUrl(
  readTs("../contents/lib/audioAnalysis.ts")
    .replace("@/shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("./audioBridge", audioBridgeUrl)
);
const storageStubUrl = moduleUrl(`
  export const loadGradientSettings = async () => ({ ...globalThis.__settings });
  export const saveGradientSettings = async () => {};
`);
const adStateStubUrl = moduleUrl(`
  export const setFastDomLookupEnabled = () => {};
  export const resetAdStateCache = () => {};
`);
const animatedArtManagerStubUrl = moduleUrl(`
  export const setEnabled = () => {};
  export const initialize = async () => {};
  export const resumeAnimatedArt = () => {};
  export const pauseAnimatedArt = () => {};
  export const cleanup = () => {};
`);
const pipManagerStubUrl = moduleUrl(`export const sync = () => {};`);
const kawarpManagerStubUrl = moduleUrl(`
  const record = (name, args) => { globalThis.__kawarpCalls.push({ name, args }); };
  export const setPlaybackPaused = (...args) => record("setPlaybackPaused", args);
  export const pauseKawarp = (...args) => record("pauseKawarp", args);
  export const resumeKawarp = (...args) => record("resumeKawarp", args);
  export const destroyKawarp = (...args) => record("destroyKawarp", args);
  export const hasKawarp = (...args) => { record("hasKawarp", args); return false; };
  export const updateKawarpImage = async (...args) => { record("updateKawarpImage", args); };
  export const createKawarp = async (...args) => { record("createKawarp", args); return true; };
  export const updateKawarpSpeed = (...args) => record("updateKawarpSpeed", args);
  export const setFastDomLookupEnabled = (...args) => record("setFastDomLookupEnabled", args);
  export const updateKawarpSettings = (...args) => record("updateKawarpSettings", args);
  export const cleanupRenderVisibilityListeners = (...args) => record("cleanupRenderVisibilityListeners", args);
  export const resetVideoLookupCache = (...args) => record("resetVideoLookupCache", args);
  export const setBrowseInteractionActive = (...args) => record("setBrowseInteractionActive", args);
`);
const gradientControllerUrl = moduleUrl(
  readTs("../contents/lib/gradientController.ts")
    .replace("@/shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("@/shared/constants/themeLock", themeLockUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./adState", adStateStubUrl)
    .replace("./animatedArtManager", animatedArtManagerStubUrl)
    .replace("./audioAnalysis", audioAnalysisUrl)
    .replace("./kawarpManager", kawarpManagerStubUrl)
    .replace("./pipManager", pipManagerStubUrl)
    .replace("./storage", storageStubUrl)
);

const { PLAYER_MEDIA_SELECTOR } = await import(mediaElementsUrl);
const { DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);

class MockEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatch(type, event = {}) {
    const listeners = this._listeners.get(type);
    if (!listeners) return;
    for (const fn of [...listeners]) fn(event);
  }
}

class MockMedia extends MockEventTarget {
  constructor({ connected = true, paused = true, ended = false, readyState = 0 } = {}) {
    super();
    this.connected = connected;
    this.paused = paused;
    this.ended = ended;
    this.readyState = readyState;
    this.src = "";
  }
  get isConnected() {
    return this.connected;
  }
}

class MockWindow extends MockEventTarget {
  constructor() {
    super();
    this.location = { href: "https://music.youtube.com/", origin: "https://music.youtube.com" };
    this.localStorage = { getItem: () => null };
    this.posted = [];
    this.setTimeout = (...args) => setTimeout(...args);
    this.clearTimeout = id => clearTimeout(id);
  }
  postMessage(message) {
    this.posted.push(message);
  }
  dispatchEvent() {}
}

const layout = {
  getAttribute(name) {
    return name === "player-ui-state" ? "PLAYER_PAGE_OPEN" : null;
  },
  hasAttribute(name) {
    return name === "player-page-open";
  },
};
const documentMock = {
  activeMedia: null,
  documentElement: { hasAttribute: () => false },
  querySelector(selector) {
    if (selector === PLAYER_MEDIA_SELECTOR) return this.activeMedia;
    if (selector === "ytmusic-app-layout") return layout;
    return null;
  },
  getElementById(id) {
    return id === "player-page" ? {} : null;
  },
  querySelectorAll() {
    return [];
  },
};

const windowMock = new MockWindow();
const originalGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  CustomEvent: globalThis.CustomEvent,
  Element: globalThis.Element,
};
globalThis.window = windowMock;
globalThis.document = documentMock;
class MockCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
}
globalThis.CustomEvent = MockCustomEvent;

const audioAnalysis = await import(audioAnalysisUrl);
const gradientController = await import(gradientControllerUrl);

after(() => {
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

const bindSavedMedia = async media => {
  documentMock.activeMedia = media;
  await audioAnalysis.initializeAudioAnalysis(false);
  windowMock.dispatch("message", {
    source: windowMock,
    origin: windowMock.location.origin,
    data: { type: "bls-audio-initialized" },
  });
  windowMock.posted.length = 0;
};

test("isPlaying uses the active player media when the saved element is disconnected", async () => {
  const oldMedia = new MockMedia({ connected: true, paused: true, readyState: 4 });
  await bindSavedMedia(oldMedia);
  const playbackStates = [];
  audioAnalysis.setPlaybackStateCallback(value => playbackStates.push(value));

  oldMedia.connected = false;
  const activeMedia = new MockMedia({ connected: true, paused: false, readyState: 4 });
  documentMock.activeMedia = activeMedia;

  assert.equal(audioAnalysis.isPlaying(), true);
  assert.ok(
    windowMock.posted.some(message => message.type === "bls-audio-reconnect"),
    "isPlaying reconnects the audio graph to the replacement element"
  );

  activeMedia.dispatch("play");
  activeMedia.dispatch("pause");
  oldMedia.dispatch("play");
  assert.deepEqual(playbackStates, [true, false], "listeners move to the active element");

  activeMedia.paused = true;
  assert.equal(audioAnalysis.isPlaying(), false);
  activeMedia.paused = false;
  activeMedia.ended = true;
  assert.equal(audioAnalysis.isPlaying(), false);
  activeMedia.ended = false;
  activeMedia.readyState = 2;
  assert.equal(audioAnalysis.isPlaying(), false);
  activeMedia.readyState = 3;
  assert.equal(audioAnalysis.isPlaying(), true);
});

test("gradientController sets playback paused to false when the active player media sounds", async () => {
  const oldMedia = new MockMedia({ connected: true, paused: true, readyState: 4 });
  await bindSavedMedia(oldMedia);
  globalThis.__settings = { ...DEFAULT_GRADIENT_SETTINGS, enabled: true };
  globalThis.__kawarpCalls = [];
  await gradientController.initializeSettings();
  globalThis.__kawarpCalls.length = 0;

  oldMedia.connected = false;
  const activeMedia = new MockMedia({ connected: true, paused: false, readyState: 4 });
  documentMock.activeMedia = activeMedia;

  await gradientController.checkAndUpdateGradient();
  const playbackCalls = globalThis.__kawarpCalls.filter(
    call => call.name === "setPlaybackPaused"
  );
  assert.equal(playbackCalls.length, 1);
  assert.deepEqual(playbackCalls[0].args, [false]);

  activeMedia.paused = true;
  globalThis.__kawarpCalls.length = 0;
  await gradientController.checkAndUpdateGradient();
  const pausedCalls = globalThis.__kawarpCalls.filter(
    call => call.name === "setPlaybackPaused"
  );
  assert.equal(pausedCalls.length, 1);
  assert.deepEqual(pausedCalls[0].args, [true]);
});
