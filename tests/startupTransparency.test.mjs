// @ts-nocheck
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

const originalGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  Element: globalThis.Element,
  CustomEvent: globalThis.CustomEvent,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
  MutationObserver: globalThis.MutationObserver,
  IntersectionObserver: globalThis.IntersectionObserver,
  Image: globalThis.Image,
};

const gradientSettingsUrl = moduleUrl(readTs("../shared/constants/gradientSettings.ts"));
const mediaElementsUrl = moduleUrl(readTs("../shared/constants/mediaElements.ts"));
const pageFetchUrl = moduleUrl(readTs("../shared/utils/pageFetch.ts"));
const videoSettingsUrl = moduleUrl(readTs("../shared/utils/videoSettings.ts"));
const adStateUrl = moduleUrl(readTs("../contents/lib/adState.ts"));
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
const themeLockStubUrl = moduleUrl(`
  export const applyThemeLock = settings => settings;
  export const isPageThemeLocked = () => false;
  export const isThemeLockSatisfied = () => true;
`);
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
const audioAnalysisStubUrl = moduleUrl(`
  export const isPlaying = () => Boolean(globalThis.__isPlaying);
  export const setAudioLogging = () => {};
  export const startAudioAnalysis = () => {};
  export const stopAudioAnalysis = () => {};
  export const setPlaybackStateCallback = callback => { globalThis.__playbackCallback = callback; };
  export const isAudioInitialized = () => Boolean(globalThis.__isAudioInitialized);
`);
const pipManagerStubUrl = moduleUrl(`export const sync = () => {};`);
const gradientKawarpStubUrl = moduleUrl(`
  const record = (name, args) => { globalThis.__kawarpCalls.push({ name, args }); };
  export const setPlaybackPaused = (...args) => record("setPlaybackPaused", args);
  export const pauseKawarp = (...args) => record("pauseKawarp", args);
  export const resumeKawarp = (...args) => record("resumeKawarp", args);
  export const destroyKawarp = (...args) => record("destroyKawarp", args);
  export const hasKawarp = (...args) => {
    record("hasKawarp", args);
    return args[0] ? globalThis.__kawarpAlive.has(args[0]) : globalThis.__kawarpAlive.size > 0;
  };
  export const updateKawarpImage = async (...args) => { record("updateKawarpImage", args); };
  export const createKawarp = async (...args) => { record("createKawarp", args); return true; };
  export const updateKawarpSpeed = (...args) => record("updateKawarpSpeed", args);
  export const setFastDomLookupEnabled = (...args) => record("setFastDomLookupEnabled", args);
  export const updateKawarpSettings = (...args) => record("updateKawarpSettings", args);
  export const cleanupRenderVisibilityListeners = (...args) => {};
  export const resetVideoLookupCache = (...args) => {};
  export const setBrowseInteractionActive = (...args) => {};
`);
const gradientControllerUrl = moduleUrl(
  readTs("../contents/lib/gradientController.ts")
    .replace("@/shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("@/shared/constants/themeLock", themeLockStubUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./adState", adStateStubUrl)
    .replace("./animatedArtManager", animatedArtManagerStubUrl)
    .replace("./audioAnalysis", audioAnalysisStubUrl)
    .replace("./kawarpManager", gradientKawarpStubUrl)
    .replace("./pipManager", pipManagerStubUrl)
    .replace("./storage", storageStubUrl)
);

const artworkBrightnessStubUrl = moduleUrl(`
  export const measureArtworkHighlight = async url => {
    globalThis.__artworkMeasure.calls.push(url);
    const gate = globalThis.__artworkMeasure.gates.shift();
    if (gate) await gate;
    return 0.5;
  };
  export const brightnessForHighlight = () => 1;
  export const measureHighlightLuminance = () => 0.5;
`);
const kawarpStubUrl = moduleUrl(`
  export default class Kawarp {
    static instances = [];
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.options = { ...options };
      this.disposed = false;
      this.loadedUrls = [];
      this.loadTransitionDurations = [];
      this.rendered = 0;
      this.started = 0;
      this.stopped = 0;
      this.highPrecisionOutput = false;
      this.highPrecisionInput = false;
      this.animationId = null;
      this.animationSpeed = options.animationSpeed ?? 1;
      this.coreIsTransitioning = false;
      this.renderCalls = [];
      Kawarp.instances.push(this);
    }
    setOptions(options) {
      Object.assign(this.options, options);
    }
    async loadImage(url) {
      this.loadedUrls.push(url);
      this.loadTransitionDurations.push(this.transitionDuration);
      this.coreIsTransitioning = true;
    }
    loadVideo() {}
    unloadVideo() {
      this.unloaded = true;
    }
    start() {
      this.started++;
    }
    stop() {
      this.stopped++;
    }
    renderFrame() {
      this.rendered++;
      this.renderCalls.push({
        transitionDuration: this.transitionDuration,
        coreIsTransitioning: this.coreIsTransitioning,
      });
      if (this.coreIsTransitioning && this.transitionDuration === 0) this.coreIsTransitioning = false;
    }
    dispose() {
      this.disposed = true;
    }
    sampleSource() {
      return Promise.resolve(null);
    }
  }
  globalThis.__KawarpStub = Kawarp;
`);
const kawarpManagerUrl = moduleUrl(
  readTs("../contents/lib/kawarpManager.ts")
    .replace("@/shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("@/shared/utils/pageFetch", pageFetchUrl)
    .replace("@/shared/utils/videoSettings", videoSettingsUrl)
    .replace("@kawarp/core", kawarpStubUrl)
    .replace("./adState", adStateUrl)
    .replace("./artworkBrightness", artworkBrightnessStubUrl)
);
const navigationKawarpStubUrl = moduleUrl(`export const setBrowseInteractionActive = () => {};`);
const navigationAudioAnalysisStubUrl = moduleUrl(`export const checkAndReconnectElement = () => {};`);
const navigationManagerUrl = moduleUrl(
  readTs("../contents/lib/navigationManager.ts")
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./audioAnalysis", navigationAudioAnalysisStubUrl)
    .replace("./kawarpManager", navigationKawarpStubUrl)
);

const ytAdStateStubUrl = moduleUrl(`
  export const isAdPlaying = () => false;
  export const setFastDomLookupEnabled = () => {};
`);
const ytAnimatedArtStubUrl = moduleUrl(`
  export const getAnimatedArtState = () => ({ active: false, videoUrl: null });
  export const getCacheInfo = () => ({});
  export const getCacheEntries = () => [];
  export const setCacheEntries = async () => {};
  export const clearCache = async () => {};
`);
const ytAudioAnalysisStubUrl = moduleUrl(`
  export const initializeAudioAnalysis = () => { globalThis.__ytCalls.push("audioInit"); };
`);
const ytGradientControllerStubUrl = moduleUrl(`
  export const initializeSettings = async () => ({ enabled: true, showLogs: false, audioResponsive: false });
  export const checkAndUpdateGradient = () => {
    globalThis.__ytCalls.push("check");
    const gate = globalThis.__ytCheckGate;
    return gate ? gate.then(() => undefined) : Promise.resolve();
  };
  export const hasActiveEffect = () => Boolean(globalThis.__ytActive);
  export const startAudioIfEnabled = () => { globalThis.__ytCalls.push("startAudio"); };
  export const getSettings = () => ({});
  export const getDynamicMultipliers = () => ({});
  export const updateGradientSettings = async () => {};
`);
const ytKawarpManagerStubUrl = moduleUrl(`
  export const cleanupOrphanedKawarps = () => {};
  export const getCurrentImageUrl = () => null;
  export const syncRenderVisibility = () => {};
`);
const ytMessageHandlerStubUrl = moduleUrl(`
  export const setupMessageListener = () => {};
  export const getSongInfo = () => ({ title: "", author: "" });
`);
const ytNavigationManagerStubUrl = moduleUrl(`
  export const initialize = callback => {
    globalThis.__ytCalls.push("navInit");
    globalThis.__ytUpdate = callback;
  };
  export const setVisibilityChangeCallback = () => {};
  export const cleanup = () => {};
`);
const ytPipManagerStubUrl = moduleUrl(`export const initialize = () => { globalThis.__ytCalls.push("pipInit"); };`);
const youtubeMusicUrl = moduleUrl(
  readTs("../contents/youtube-music.ts")
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./lib/adState", ytAdStateStubUrl)
    .replace("./lib/animatedArtManager", ytAnimatedArtStubUrl)
    .replace("./lib/audioAnalysis", ytAudioAnalysisStubUrl)
    .replace("./lib/gradientController", ytGradientControllerStubUrl)
    .replace("./lib/kawarpManager", ytKawarpManagerStubUrl)
    .replace("./lib/messageHandler", ytMessageHandlerStubUrl)
    .replace("./lib/navigationManager", ytNavigationManagerStubUrl)
    .replace("./lib/pipManager", ytPipManagerStubUrl)
);

globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.document = { documentElement: { hasAttribute: () => false } };
globalThis.CustomEvent = class MockCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};

const { DEFAULT_DYNAMIC_MULTIPLIERS, DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const gradientController = await import(gradientControllerUrl);
const kawarpManager = await import(kawarpManagerUrl);
const navigationManager = await import(navigationManagerUrl);
const KawarpStub = globalThis.__KawarpStub;

const makeSettings = (overrides = {}) => ({ ...DEFAULT_GRADIENT_SETTINGS, ...overrides });
const makeMultipliers = (overrides = {}) => ({ ...DEFAULT_DYNAMIC_MULTIPLIERS, ...overrides });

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
  dispatchEvent(event) {
    this.dispatch(event?.type, event);
    return true;
  }
}

class MockMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
  }
  observe(target, options = {}) {
    this.targets.push({ target, options });
    if (!target._observers) target._observers = new Set();
    target._observers.add(this);
  }
  disconnect() {
    for (const { target } of this.targets) target._observers?.delete(this);
    this.targets = [];
  }
}

class MockIntersectionObserver {
  constructor(callback) {
    this.callback = callback;
    this.target = null;
  }
  observe(target) {
    this.target = target;
  }
  unobserve() {}
  disconnect() {}
}

class MockStyle {
  constructor() {
    this.cssText = "";
    this.opacity = "";
    this.transition = "";
    this.filter = "";
    this.isolation = "";
  }
  removeProperty(name) {
    if (name === "isolation") this.isolation = "";
  }
}

class MockElement extends MockEventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.style = new MockStyle();
    this.id = "";
    this._attrs = new Map();
    this._observers = new Set();
    this.width = this.tagName === "CANVAS" ? 300 : undefined;
    this.height = this.tagName === "CANVAS" ? 150 : undefined;
    this._rect = { top: 0, left: 0, width: 100, height: 100 };
    this._rectFn = null;
  }
  get isConnected() {
    return this.ownerDocument.contains(this);
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  _notify(record) {
    for (const observer of [...this._observers]) {
      for (const { target, options } of observer.targets) {
        if (target !== this) continue;
        if (record.type === "attributes") {
          if (!options.attributes) continue;
          if (options.attributeFilter && !options.attributeFilter.includes(record.attributeName)) continue;
        } else if (record.type === "childList") {
          if (!options.childList) continue;
        }
        observer.callback([{ ...record, target: this }], observer);
      }
    }
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
    this._notify({ type: "attributes", attributeName: name });
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  removeAttribute(name) {
    this._attrs.delete(name);
    this._notify({ type: "attributes", attributeName: name });
  }
  hasAttribute(name) {
    return this._attrs.has(name);
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    this._notify({ type: "childList", addedNodes: [child], removedNodes: [] });
    return child;
  }
  insertBefore(child, reference) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = reference ? this.children.indexOf(reference) : -1;
    child.parentNode = this;
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  replaceChild(next, previous) {
    const index = this.children.indexOf(previous);
    if (index === -1) return previous;
    if (next.parentNode) next.parentNode.removeChild(next);
    previous.parentNode = null;
    next.parentNode = this;
    this.children[index] = next;
    return previous;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index !== -1) this.children.splice(index, 1);
    child.parentNode = null;
    this._notify({ type: "childList", addedNodes: [], removedNodes: [child] });
    return child;
  }
  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) this.insertBefore(nodes[i], this.firstChild);
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(node) {
    let cursor = node;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentNode;
    }
    return false;
  }
  matches(selector) {
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }
  querySelector() {
    return null;
  }
  getClientRects() {
    return this.clientRects ?? [];
  }
  getBoundingClientRect() {
    if (this._rectFn) return this._rectFn();
    return { ...this._rect };
  }
  getContext(type) {
    if (type === "2d") {
      return {
        drawImage() {},
        getImageData: (_x, _y, width, height) => ({
          data: new Uint8ClampedArray(width * height * 4),
        }),
      };
    }
    if (type === "webgl2" || type === "webgl") {
      return {
        canvas: this,
        getExtension: () => ({ loseContext: () => {} }),
      };
    }
    return null;
  }
}

class MockDocument extends MockEventTarget {
  constructor(defaultView) {
    super();
    this.defaultView = defaultView;
    this.documentElement = null;
    this.body = null;
    this.visibilityState = "visible";
    this.readyState = "complete";
    this._elements = [];
    this._songImage = { src: "https://example.com/art.jpg", naturalHeight: 100 };
    this._blyricsImg = null;
    this._playerBarThumb = null;
    this._app = null;
    this._layout = null;
  }
  createElement(tagName) {
    const element = new MockElement(tagName, this);
    this._elements.push(element);
    return element;
  }
  contains(node) {
    let cursor = node;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentNode;
    }
    return false;
  }
  getElementById(id) {
    return this._elements.find(element => element.id === id && this.contains(element)) ?? null;
  }
  querySelector(selector) {
    if (selector === "ytmusic-player-bar .thumbnail-image-wrapper img") return this._playerBarThumb;
    if (selector === "#song-image #blyrics-img") return this._blyricsImg;
    if (selector === "#song-image img:not(#blyrics-img)") return this._songImage;
    if (selector === "#song-image img") return this._songImage;
    if (selector === "ytmusic-app") return this._app;
    if (selector === "ytmusic-app-layout") return this._layout;
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

class MockWindow extends MockEventTarget {
  constructor(timerEnv) {
    super();
    this.document = null;
    this.location = { href: "https://music.youtube.com/watch?v=test" };
    this.setTimeout = timerEnv.setTimeoutFn;
    this.clearTimeout = timerEnv.clearTimeoutFn;
    this.setInterval = timerEnv.setIntervalFn;
    this.clearInterval = timerEnv.clearIntervalFn;
    this.requestAnimationFrame = timerEnv.requestAnimationFrameFn;
    this.cancelAnimationFrame = timerEnv.cancelAnimationFrameFn;
    this.matchMedia = () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });
  }
}

const createTimerEnv = () => {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const rafCallbacks = new Map();
  let nextRafId = 1;
  const setTimeoutFn = (fn, delay = 0) => {
    const id = nextId++;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };
  const clearTimeoutFn = id => {
    timers.delete(id);
  };
  const setIntervalFn = (fn, delay = 1) => {
    const interval = Math.max(1, Number(delay) || 1);
    const id = nextId++;
    timers.set(id, { fn, at: now + interval, interval });
    return id;
  };
  const clearIntervalFn = id => {
    timers.delete(id);
  };
  const requestAnimationFrameFn = cb => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };
  const cancelAnimationFrameFn = id => {
    rafCallbacks.delete(id);
  };
  const flush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const advance = async ms => {
    const target = now + ms;
    await flush();
    while (true) {
      let entry = null;
      let entryId = null;
      for (const [id, timer] of timers) {
        if (timer.at > target) continue;
        if (!entry || timer.at < entry.at || (timer.at === entry.at && id < entryId)) {
          entry = timer;
          entryId = id;
        }
      }
      if (!entry) break;
      now = entry.at;
      if (entry.interval === null) timers.delete(entryId);
      else entry.at += entry.interval;
      entry.fn();
      await flush();
    }
    now = target;
    await flush();
  };
  const flushRafs = (timestamp = 16) => {
    const callbacks = [...rafCallbacks.values()];
    rafCallbacks.clear();
    for (const cb of callbacks) cb(timestamp);
  };
  return {
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
    requestAnimationFrameFn,
    cancelAnimationFrameFn,
    advance,
    flush,
    flushRafs,
    pendingRafs: () => rafCallbacks.size,
  };
};

const setupEnvironment = ({ withPlayerPage = true, withBrowseAndSearch = true } = {}) => {
  const timers = createTimerEnv();
  const window = new MockWindow(timers);
  const document = new MockDocument(window);
  window.document = document;
  const html = document.createElement("html");
  html.parentNode = document;
  document.documentElement = html;
  const body = document.createElement("body");
  html.appendChild(body);
  document.body = body;
  const app = document.createElement("ytmusic-app");
  body.appendChild(app);
  const layout = document.createElement("ytmusic-app-layout");
  app.appendChild(layout);
  app.querySelector = selector => (selector === "ytmusic-app-layout" ? layout : null);
  document._app = app;
  document._layout = layout;
  const addPage = (id, parent) => {
    const page = document.createElement("div");
    page.id = id;
    parent.appendChild(page);
    page.appendChild(document.createElement("div"));
    return page;
  };
  if (withPlayerPage) {
    document._playerPage = addPage("player-page", layout);
  } else {
    document._playerPage = document.createElement("div");
    document._playerPage.id = "player-page";
    document._playerPage.appendChild(document.createElement("div"));
  }
  if (withBrowseAndSearch) {
    document._browsePage = addPage("browse-page", body);
    document._searchPage = addPage("search-page", body);
    document._searchPage.clientRects = [{}];
  }

  globalThis.window = window;
  globalThis.document = document;
  globalThis.Element = MockElement;
  globalThis.setTimeout = timers.setTimeoutFn;
  globalThis.clearTimeout = timers.clearTimeoutFn;
  globalThis.setInterval = timers.setIntervalFn;
  globalThis.clearInterval = timers.clearIntervalFn;
  globalThis.requestAnimationFrame = timers.requestAnimationFrameFn;
  globalThis.cancelAnimationFrame = timers.cancelAnimationFrameFn;
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.IntersectionObserver = MockIntersectionObserver;
  globalThis.__imageSources = [];
  globalThis.Image = class MockImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
    }
    set src(value) {
      this._src = value;
      globalThis.__imageSources.push(value);
      queueMicrotask(() => this.onload?.());
    }
    get src() {
      return this._src;
    }
  };
  globalThis.__artworkMeasure = { calls: [], gates: [] };
  return { window, document, timers, app, layout };
};

const restoreGlobals = () => {
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
};

const cleanupKawarp = () => {
  kawarpManager.destroyKawarp();
  kawarpManager.cleanupRenderVisibilityListeners();
};

const createPlayerKawarpWithRafs = async (env, settings = makeSettings()) => {
  KawarpStub.instances.length = 0;
  const task = kawarpManager.createKawarp(settings, makeMultipliers(), "player-page");
  await env.timers.flush();
  env.timers.flushRafs();
  await env.timers.flush();
  env.timers.flushRafs();
  await env.timers.flush();
  assert.equal(await task, true);
  return KawarpStub.instances.at(-1);
};

const createBrowseKawarp = async (doc, timers, selector) => {
  const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), selector);
  await timers.advance(100);
  assert.equal(await task, true);
  return document.getElementById(selector === "search-page" ? "better-lyrics-kawarp-search" : "better-lyrics-kawarp-homepage");
};

test("waitForTargetReady for the player resolves after two stable frames instead of a fixed 1000 ms", async () => {
  const env = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    let resolved = false;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    task.then(() => {
      resolved = true;
    });
    await env.timers.flush();
    assert.equal(resolved, false, "still waiting before the first frame");
    assert.equal(KawarpStub.instances.length, 0);

    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(resolved, false, "one frame is not enough to prove the layout is stable");

    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(resolved, true, "two identical frames in a row are enough");
    assert.equal(await task, true);
    assert.equal(KawarpStub.instances.length, 1, "created without waiting 1000 ms");
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("waitForTargetReady for the player keeps sampling while the player rect is still changing", async () => {
  const env = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    let rect = { top: 10, left: 0, width: 100, height: 100 };
    env.document._playerPage._rectFn = () => rect;
    let resolved = false;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    task.then(() => {
      resolved = true;
    });
    await env.timers.flush();

    env.timers.flushRafs();
    await env.timers.flush();
    rect = { top: 40, left: 0, width: 120, height: 100 };
    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(resolved, false, "a changed rect restarts the stability check");
    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(resolved, true, "the second identical sample completes the wait");
    assert.equal(await task, true);
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("waitForTargetReady for the player uses setTimeout when the window is hidden and still respects the 1000 ms cap", async () => {
  const env = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    env.document.visibilityState = "hidden";
    let resolved = false;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    task.then(() => {
      resolved = true;
    });
    await env.timers.flush();
    await env.timers.advance(32);
    assert.equal(resolved, true, "hidden window samples with timers without any rAF");
    assert.equal(await task, true);
    assert.equal(env.timers.pendingRafs(), 0, "no rAF was needed while hidden");
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }

  const detachedEnv = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    detachedEnv.document.documentElement.setAttribute("data-video-surface-detached", "true");
    let resolved = false;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    task.then(() => {
      resolved = true;
    });
    await detachedEnv.timers.flush();
    await detachedEnv.timers.advance(32);
    assert.equal(resolved, true, "host-detached window also uses timers instead of rAF");
    assert.equal(await task, true);
    assert.equal(detachedEnv.timers.pendingRafs(), 0);
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }

  const env2 = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    let count = 0;
    env2.document._playerPage._rectFn = () => ({ top: count++, left: 0, width: 100, height: 100 });
    let resolved = false;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    task.then(() => {
      resolved = true;
    });
    await env2.timers.advance(999);
    assert.equal(resolved, false, "unstable layout waits until the cap");
    await env2.timers.advance(1);
    assert.equal(resolved, true, "the 1000 ms cap lets creation proceed");
    assert.equal(await task, true);
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("artwork preload and highlight measurement overlap the target wait and are reused once", async () => {
  const env = setupEnvironment();
  try {
    env.document._songImage = { src: "https://example.com/old.jpg", naturalHeight: 100 };
    KawarpStub.instances.length = 0;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    await env.timers.flush();

    assert.ok(globalThis.__imageSources.includes("https://example.com/old.jpg"), "image preload starts during the wait");
    assert.deepEqual(globalThis.__artworkMeasure.calls, ["https://example.com/old.jpg"], "highlight measurement starts during the wait");
    assert.equal(KawarpStub.instances.length, 0, "instance is not created before the target is stable");

    env.timers.flushRafs();
    await env.timers.flush();
    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(await task, true);
    const instance = KawarpStub.instances.at(-1);
    assert.deepEqual(instance.loadedUrls, ["https://example.com/old.jpg"], "the instance loads the artwork exactly once");
    assert.deepEqual(
      globalThis.__artworkMeasure.calls,
      ["https://example.com/old.jpg"],
      "highlight is measured once and reused by loadArtwork"
    );
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("artwork changing during the target wait uses the new cover", async () => {
  const env = setupEnvironment();
  try {
    env.document._songImage = { src: "https://example.com/old.jpg", naturalHeight: 100 };
    KawarpStub.instances.length = 0;
    const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
    await env.timers.flush();
    assert.deepEqual(globalThis.__artworkMeasure.calls, ["https://example.com/old.jpg"]);

    env.document._songImage = { src: "https://example.com/new.jpg", naturalHeight: 100 };
    env.timers.flushRafs();
    await env.timers.flush();
    env.timers.flushRafs();
    await env.timers.flush();
    assert.equal(await task, true);
    const instance = KawarpStub.instances.at(-1);
    assert.deepEqual(instance.loadedUrls, ["https://example.com/new.jpg"], "only the new cover is loaded into Kawarp");
    assert.deepEqual(
      globalThis.__artworkMeasure.calls,
      ["https://example.com/old.jpg", "https://example.com/new.jpg"],
      "the new cover gets its own highlight measurement"
    );
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("hasActiveEffect follows the current view instead of checking only the player", async () => {
  const env = setupEnvironment();
  try {
    const attrs = new Map();
    const layout = env.layout;
    layout.getAttribute = name => (attrs.has(name) ? attrs.get(name) : null);
    layout.hasAttribute = name => attrs.has(name);
    const showPage = page => {
      attrs.delete("player-page-open");
      env.document._searchPage.clientRects = [];
      if (page === "player") attrs.set("player-page-open", "");
      if (page === "search") env.document._searchPage.clientRects = [{}];
      if (page === "homepage") {
        // layout without player-page-open and browse page present
      }
      if (page === "other") {
        env.document._elements = env.document._elements.filter(el => el.id !== "player-page" && el.id !== "browse-page");
      }
    };
    globalThis.__settings = { ...DEFAULT_GRADIENT_SETTINGS };
    globalThis.__kawarpAlive = new Set();
    globalThis.__kawarpCalls = [];
    globalThis.__isPlaying = false;
    globalThis.__isAudioInitialized = false;
    await gradientController.initializeSettings();

    showPage("homepage");
    globalThis.__kawarpAlive = new Set(["homepage"]);
    assert.equal(gradientController.hasActiveEffect(), true, "homepage background counts on homepage");
    globalThis.__kawarpAlive = new Set(["player"]);
    assert.equal(gradientController.hasActiveEffect(), false, "player background does not hide the missing homepage one");

    showPage("search");
    globalThis.__kawarpAlive = new Set(["player", "search"]);
    assert.equal(gradientController.hasActiveEffect(), true, "search background counts on search");

    showPage("player");
    globalThis.__kawarpAlive = new Set(["homepage"]);
    assert.equal(gradientController.hasActiveEffect(), false, "homepage background does not count on player");
    globalThis.__kawarpAlive = new Set(["player"]);
    assert.equal(gradientController.hasActiveEffect(), true, "player background counts on player");
  } finally {
    restoreGlobals();
  }
});

test("opening the player view triggers checkAndUpdateGradient immediately, without the 300 ms debounce", async () => {
  const env = setupEnvironment({ withBrowseAndSearch: false });
  try {
    env.layout.removeAttribute("player-page-open");
    let updates = 0;
    navigationManager.initialize(() => {
      updates += 1;
    });

    env.layout.setAttribute("player-page-open", "");
    assert.equal(updates, 1, "opening the player updates as soon as the attribute appears");

    env.layout.removeAttribute("player-page-open");
    assert.equal(updates, 1, "closing the player keeps the debounced update");
    await env.timers.advance(300);
    assert.equal(updates, 2, "closing still refreshes after the 300 ms debounce");

    navigationManager.cleanup();
  } finally {
    try {
      navigationManager.cleanup();
    } catch {}
    restoreGlobals();
  }
});

test("an appearing player-page also triggers an immediate update when the player is open", async () => {
  const env = setupEnvironment({ withPlayerPage: false, withBrowseAndSearch: false });
  try {
    env.layout.setAttribute("player-page-open", "");
    let updates = 0;
    navigationManager.initialize(() => {
      updates += 1;
    });
    assert.equal(updates, 0);

    env.layout.appendChild(env.document._playerPage);
    assert.equal(updates, 1, "adding #player-page with the player open updates immediately");

    navigationManager.cleanup();
  } finally {
    try {
      navigationManager.cleanup();
    } catch {}
    restoreGlobals();
  }
});

test("youtube-music wires the player observer before awaiting the first gradient check", async () => {
  const env = setupEnvironment({ withBrowseAndSearch: false });
  try {
    globalThis.__ytCalls = [];
    globalThis.__ytActive = true;
    let releaseCheck;
    globalThis.__ytCheckGate = new Promise(resolve => {
      releaseCheck = resolve;
    });
    await import(youtubeMusicUrl);
    await env.timers.flush();
    await env.timers.advance(0);
    assert.ok(globalThis.__ytCalls.includes("navInit"), "navigation observers initialize");
    assert.ok(globalThis.__ytCalls.includes("check"), "first gradient check starts");
    assert.ok(
      globalThis.__ytCalls.indexOf("navInit") < globalThis.__ytCalls.indexOf("check"),
      "navigation observers are active before the first check finishes"
    );
    assert.ok(!globalThis.__ytCalls.includes("startAudio"), "startAudio waits for the pending check");
    releaseCheck();
    globalThis.__ytCheckGate = null;
    await env.timers.flush();
    assert.ok(globalThis.__ytCalls.includes("startAudio"), "initialization continues after the check resolves");
  } finally {
    restoreGlobals();
  }
});

test("browse token still appears on the fade-in frame and is removed only per destroyed view", async () => {
  const env = setupEnvironment();
  try {
    const attr = "data-bls-browse-kawarp";
    const container = await createBrowseKawarp(env.document, env.timers, "homepage");
    assert.equal(env.document.documentElement.getAttribute(attr), null);
    assert.equal(container.style.opacity, "");
    await env.timers.advance(300);
    assert.equal(env.document.documentElement.getAttribute(attr), null);
    env.timers.flushRafs();
    assert.equal(env.document.documentElement.getAttribute(attr), "homepage");
    assert.equal(container.style.opacity, String(makeSettings().kawarpOpacity));

    const searchTask = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "search-page");
    await env.timers.advance(100);
    assert.equal(await searchTask, true);
    await env.timers.advance(300);
    env.timers.flushRafs();
    assert.deepEqual(
      [...new Set(env.document.documentElement.getAttribute(attr).split(/\s+/))].sort(),
      ["homepage", "search"]
    );

    kawarpManager.destroyKawarp("homepage");
    assert.equal(env.document.documentElement.getAttribute(attr), "search");
    kawarpManager.destroyKawarp("search");
    assert.equal(env.document.documentElement.hasAttribute(attr), false);
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("getAlbumArtUrl skips a player bar thumbnail still pointing at the page URL and falls back to the song image", async () => {
  const env = setupEnvironment();
  try {
    env.window.location.href = "https://music.youtube.com/watch?v=test";
    env.document._playerBarThumb = { src: "https://music.youtube.com/", naturalHeight: 0 };
    env.document._songImage = { src: "https://yt3.googleusercontent.com/real-art=w544-h544", naturalHeight: 100 };
    const instance = await createPlayerKawarpWithRafs(env);
    assert.deepEqual(
      instance.loadedUrls,
      ["https://yt3.googleusercontent.com/real-art=w544-h544"],
      "the empty thumbnail placeholder is skipped for the real song image"
    );
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});

test("returning to a paused view resumes with the speed it had instead of ramping up from zero", async () => {
  const env = setupEnvironment();
  try {
    const settings = makeSettings();
    const instance = await createPlayerKawarpWithRafs(env, settings);
    await env.timers.advance(300);
    env.timers.flushRafs();
    const initialSpeed = instance.animationSpeed;
    assert.equal(initialSpeed, settings.kawarpAnimationSpeed);

    kawarpManager.pauseKawarp("player", { immediate: true });
    assert.equal(instance.animationSpeed, 0, "paused view is frozen");

    kawarpManager.resumeKawarp("player");
    assert.equal(instance.animationSpeed, initialSpeed, "resume restores the previous speed immediately");
    assert.ok(instance.started >= 1, "resume restarts the render loop");
    env.timers.flushRafs();
    assert.equal(instance.animationSpeed, initialSpeed, "speed stays at the restored value");
  } finally {
    cleanupKawarp();
    restoreGlobals();
  }
});
