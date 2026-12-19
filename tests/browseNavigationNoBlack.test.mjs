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
const kawarpManagerStubUrl = moduleUrl(`
  const record = (name, args) => { globalThis.__kawarpCalls.push({ name, args }); };
  const locFromSelector = selector =>
    selector === "player-page" ? "player" : selector === "search-page" ? "search" : "homepage";
  export const setPlaybackPaused = (...args) => record("setPlaybackPaused", args);
  export const pauseKawarp = (...args) => record("pauseKawarp", args);
  export const resumeKawarp = (...args) => record("resumeKawarp", args);
  export const destroyKawarp = (...args) => {
    record("destroyKawarp", args);
    if (args[0]) globalThis.__kawarpAlive.delete(args[0]);
    else globalThis.__kawarpAlive.clear();
  };
  export const hasKawarp = (...args) => {
    record("hasKawarp", args);
    return args[0] ? globalThis.__kawarpAlive.has(args[0]) : globalThis.__kawarpAlive.size > 0;
  };
  export const updateKawarpImage = async (...args) => { record("updateKawarpImage", args); };
  export const createKawarp = async (...args) => {
    record("createKawarp", args);
    globalThis.__kawarpAlive.add(locFromSelector(args[2]));
    if (globalThis.__onCreateKawarp) await globalThis.__onCreateKawarp(args);
    return true;
  };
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
    .replace("@/shared/constants/themeLock", themeLockStubUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./adState", adStateStubUrl)
    .replace("./animatedArtManager", animatedArtManagerStubUrl)
    .replace("./audioAnalysis", audioAnalysisStubUrl)
    .replace("./kawarpManager", kawarpManagerStubUrl)
    .replace("./pipManager", pipManagerStubUrl)
    .replace("./storage", storageStubUrl)
);

const artworkBrightnessStubUrl = moduleUrl(`
  export const measureArtworkHighlight = async () => 0.5;
  export const brightnessForHighlight = () => 1;
  export const measureHighlightLuminance = () => 0.5;
`);
const kawarpStubUrl = moduleUrl(`
  export default class Kawarp {
    static instances = [];
    static loadGates = [];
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
const audioAnalysisNavigationStubUrl = moduleUrl(`
  export const checkAndReconnectElement = () => {};
`);
const navigationManagerUrl = moduleUrl(
  readTs("../contents/lib/navigationManager.ts")
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./audioAnalysis", audioAnalysisNavigationStubUrl)
    .replace("./kawarpManager", kawarpManagerStubUrl)
);

globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.document = { documentElement: { hasAttribute: () => false } };
class MockCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
}
globalThis.CustomEvent = MockCustomEvent;

const { DEFAULT_DYNAMIC_MULTIPLIERS, DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const gradientController = await import(gradientControllerUrl);
const kawarpManager = await import(kawarpManagerUrl);
const navigationManager = await import(navigationManagerUrl);
const KawarpStub = globalThis.__KawarpStub;

const makeSettings = (overrides = {}) => ({ ...DEFAULT_GRADIENT_SETTINGS, ...overrides });
const makeMultipliers = (overrides = {}) => ({ ...DEFAULT_DYNAMIC_MULTIPLIERS, ...overrides });

const callsNamed = name => globalThis.__kawarpCalls.filter(call => call.name === name);
const callsAfter = index => globalThis.__kawarpCalls.slice(index);

const createPageEnv = () => {
  const attrs = new Map();
  const layout = {
    getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
    hasAttribute: name => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: name => attrs.delete(name),
  };
  const elements = new Map();
  const playerPage = {};
  const browsePage = {};
  const searchPage = {
    clientRects: [],
    getClientRects() {
      return this.clientRects;
    },
  };
  elements.set("player-page", playerPage);
  elements.set("browse-page", browsePage);
  elements.set("search-page", searchPage);
  const document = {
    querySelector(selector) {
      if (selector === "ytmusic-app-layout") return layout;
      return null;
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    },
  };
  const window = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  const showPage = page => {
    attrs.delete("player-page-open");
    searchPage.clientRects = [];
    elements.set("player-page", playerPage);
    elements.set("browse-page", browsePage);
    elements.set("search-page", searchPage);
    if (page === "player") attrs.set("player-page-open", "");
    if (page === "search") searchPage.clientRects = [{}];
    if (page === "other") {
      elements.delete("player-page");
      elements.delete("browse-page");
    }
  };
  return { layout, elements, document, window, showPage };
};

const setupGradientTest = async ({ page = "player", alive = [], settings = {} } = {}) => {
  const env = createPageEnv();
  env.showPage(page);
  globalThis.document = env.document;
  globalThis.window = env.window;
  globalThis.__settings = { ...DEFAULT_GRADIENT_SETTINGS, ...settings };
  globalThis.__kawarpAlive = new Set(alive);
  globalThis.__kawarpCalls = [];
  globalThis.__onCreateKawarp = null;
  globalThis.__isPlaying = false;
  globalThis.__isAudioInitialized = false;
  globalThis.__playbackCallback = null;
  await gradientController.initializeSettings();
  globalThis.__kawarpCalls.length = 0;
  return env;
};

test("switching player -> homepage -> player pauses/resumes backgrounds instead of destroying them", async () => {
  const env = await setupGradientTest({ page: "player", alive: ["player"] });

  await gradientController.checkAndUpdateGradient();
  assert.equal(callsNamed("destroyKawarp").length, 0);
  const initialPauses = callsNamed("pauseKawarp");
  assert.deepEqual(
    [...new Set(initialPauses.map(c => c.args[0]))].sort(),
    ["homepage", "search"]
  );
  assert.ok(initialPauses.every(c => c.args[1]?.immediate === true), "navigation pauses are immediate");
  assert.deepEqual(callsNamed("resumeKawarp").map(c => c.args[0]), ["player"]);

  let mark = globalThis.__kawarpCalls.length;
  env.showPage("homepage");
  await gradientController.checkAndUpdateGradient();
  let delta = callsAfter(mark);
  assert.equal(delta.filter(c => c.name === "destroyKawarp").length, 0, "leaving a view must not destroy its background");
  assert.ok(
    delta.some(c => c.name === "pauseKawarp" && c.args[0] === "player" && c.args[1]?.immediate === true),
    "inactive player pauses immediately"
  );
  assert.ok(delta.some(c => c.name === "createKawarp" && c.args[2] === "homepage"), "homepage is created once");

  mark = globalThis.__kawarpCalls.length;
  env.showPage("player");
  await gradientController.checkAndUpdateGradient();
  delta = callsAfter(mark);
  assert.equal(delta.filter(c => c.name === "destroyKawarp").length, 0, "returning to player must not destroy homepage");
  assert.ok(
    delta.some(c => c.name === "pauseKawarp" && c.args[0] === "homepage" && c.args[1]?.immediate === true),
    "inactive homepage pauses immediately"
  );
  assert.ok(delta.some(c => c.name === "resumeKawarp" && c.args[0] === "player"), "active player resumes");
  assert.ok(delta.some(c => c.name === "updateKawarpImage" && c.args[0] === "player"));
  assert.equal(delta.filter(c => c.name === "createKawarp").length, 0, "existing player background is reused");

  mark = globalThis.__kawarpCalls.length;
  env.showPage("homepage");
  await gradientController.checkAndUpdateGradient();
  delta = callsAfter(mark);
  assert.equal(delta.filter(c => c.name === "destroyKawarp").length, 0, "returning to homepage must not destroy player");
  assert.ok(
    delta.some(c => c.name === "pauseKawarp" && c.args[0] === "player" && c.args[1]?.immediate === true)
  );
  assert.ok(delta.some(c => c.name === "resumeKawarp" && c.args[0] === "homepage"), "previously paused homepage resumes");
  assert.ok(delta.some(c => c.name === "updateKawarpImage" && c.args[0] === "homepage"));
  assert.equal(delta.filter(c => c.name === "createKawarp").length, 0, "existing homepage background is reused");
});

test("changing the song with player active refreshes paused backgrounds instantly", async () => {
  await setupGradientTest({ page: "player", alive: ["player", "homepage"] });

  await gradientController.checkAndUpdateGradient();
  const updates = callsNamed("updateKawarpImage");
  const playerUpdate = updates.find(c => c.args[0] === "player");
  assert.ok(playerUpdate, "the active player background still updates normally");
  assert.notEqual(playerUpdate.args[1]?.instant, true, "the active view keeps its normal transition");

  const homepageUpdate = updates.find(c => c.args[0] === "homepage");
  assert.ok(homepageUpdate, "the paused homepage background receives the new artwork too");
  assert.equal(homepageUpdate.args[1]?.instant, true, "the paused background loads it without a transition");
  assert.ok(!updates.some(c => c.args[0] === "search"), "views without a background are skipped");
});

test("showOnBrowsePages=false destroys homepage and search but keeps the player background alive", async () => {
  const env = await setupGradientTest({
    page: "homepage",
    alive: ["player", "homepage", "search"],
    settings: { showOnBrowsePages: false },
  });

  await gradientController.checkAndUpdateGradient();
  const destroyed = callsNamed("destroyKawarp").map(c => c.args[0]);
  assert.ok(destroyed.includes("homepage"));
  assert.ok(destroyed.includes("search"));
  assert.ok(!destroyed.includes("player"));
  assert.ok(!destroyed.includes(undefined), "must not destroy all backgrounds");
  assert.equal(callsNamed("createKawarp").length, 0);
  assert.ok(!callsNamed("resumeKawarp").some(c => c.args[0] === "homepage"));
  assert.ok(callsNamed("pauseKawarp").some(c => c.args[0] === "player"));

  let mark = globalThis.__kawarpCalls.length;
  env.showPage("player");
  await gradientController.checkAndUpdateGradient();
  const delta = callsAfter(mark);
  assert.ok(delta.some(c => c.name === "resumeKawarp" && c.args[0] === "player"), "player resumes");
  assert.ok(!delta.some(c => c.name === "destroyKawarp" && c.args[0] === "player"), "player is never destroyed");
  assert.ok(delta.some(c => c.name === "destroyKawarp" && c.args[0] === "homepage"));
  assert.ok(delta.some(c => c.name === "destroyKawarp" && c.args[0] === "search"));
});

test("disabled gradient destroys every kawarp", async () => {
  await setupGradientTest({
    page: "player",
    alive: ["player", "homepage", "search"],
    settings: { enabled: false },
  });

  await gradientController.checkAndUpdateGradient();
  const destroys = callsNamed("destroyKawarp");
  assert.equal(destroys.length, 1);
  assert.deepEqual(destroys[0].args, []);
});

test("view change during background creation pauses the new background instead of destroying it", async () => {
  const env = await setupGradientTest({ page: "homepage", alive: ["player"] });
  globalThis.__onCreateKawarp = () => {
    env.showPage("player");
  };
  try {
    await gradientController.checkAndUpdateGradient();
  } finally {
    globalThis.__onCreateKawarp = null;
  }
  assert.equal(callsNamed("destroyKawarp").length, 0);
  assert.ok(callsNamed("createKawarp").some(c => c.args[2] === "homepage"));
  assert.ok(
    callsNamed("pauseKawarp").some(c => c.args[0] === "homepage" && c.args[1]?.immediate === true)
  );
});

test("playback pause/release uses the smooth global pause and resumes only the active view", async () => {
  const env = await setupGradientTest({
    page: "homepage",
    alive: ["player", "homepage", "search"],
    settings: { pauseOnInactive: true },
  });
  assert.equal(typeof globalThis.__playbackCallback, "function");

  let mark = globalThis.__kawarpCalls.length;
  globalThis.__isPlaying = false;
  globalThis.__playbackCallback(false);
  let delta = callsAfter(mark);
  const pauses = delta.filter(c => c.name === "pauseKawarp");
  assert.equal(pauses.length, 1);
  assert.deepEqual(pauses[0].args, [], "global playback pause keeps the default smooth slowdown");

  mark = globalThis.__kawarpCalls.length;
  globalThis.__isPlaying = true;
  globalThis.__playbackCallback(true);
  delta = callsAfter(mark);
  const resumes = delta.filter(c => c.name === "resumeKawarp");
  assert.equal(resumes.length, 1);
  assert.deepEqual(resumes[0].args, ["homepage"], "playback resume only resumes the active view");

  env.showPage("player");
  mark = globalThis.__kawarpCalls.length;
  await gradientController.updateGradientSettings({ ...globalThis.__settings, pauseOnInactive: false });
  delta = callsAfter(mark);
  const toggleResumes = delta.filter(c => c.name === "resumeKawarp");
  assert.equal(toggleResumes.length, 1);
  assert.deepEqual(toggleResumes[0].args, ["player"], "disabling pauseOnInactive resumes only the active view");
});

test("enabling pauseOnInactive while music is paused uses the smooth global pause", async () => {
  await setupGradientTest({
    page: "player",
    alive: ["player"],
    settings: { pauseOnInactive: false },
  });
  globalThis.__isAudioInitialized = true;
  globalThis.__isPlaying = false;
  const mark = globalThis.__kawarpCalls.length;
  await gradientController.updateGradientSettings({ ...globalThis.__settings, pauseOnInactive: true });
  const pauses = callsAfter(mark).filter(c => c.name === "pauseKawarp");
  assert.equal(pauses.length, 1);
  assert.deepEqual(pauses[0].args, [], "global pause is smooth (no immediate option)");
});

test("checkAndUpdateGradient keeps the active view paused while pauseOnInactive is active and music is paused", async () => {
  await setupGradientTest({
    page: "player",
    alive: ["player", "homepage"],
    settings: { pauseOnInactive: true },
  });
  globalThis.__isPlaying = false;

  await gradientController.checkAndUpdateGradient();
  assert.equal(callsNamed("resumeKawarp").length, 0, "must not resume the active view while paused");
  assert.ok(callsNamed("updateKawarpImage").some(c => c.args[0] === "player"));
  const pauses = callsNamed("pauseKawarp");
  assert.ok(pauses.some(c => c.args[0] === "homepage" && c.args[1]?.immediate === true));
  assert.ok(!pauses.some(c => c.args[0] === "player"));

  let mark = globalThis.__kawarpCalls.length;
  globalThis.__isPlaying = true;
  await gradientController.checkAndUpdateGradient();
  let delta = callsAfter(mark);
  assert.ok(delta.some(c => c.name === "resumeKawarp" && c.args[0] === "player"), "playing resumes active view");

  await setupGradientTest({
    page: "homepage",
    alive: ["player"],
    settings: { pauseOnInactive: true },
  });
  globalThis.__isPlaying = false;
  mark = globalThis.__kawarpCalls.length;
  await gradientController.checkAndUpdateGradient();
  delta = callsAfter(mark);
  assert.ok(delta.some(c => c.name === "createKawarp" && c.args[2] === "homepage"));
  assert.ok(!delta.some(c => c.name === "resumeKawarp"));
  const createdPause = delta.find(c => c.name === "pauseKawarp" && c.args[0] === "homepage");
  assert.ok(createdPause, "newly created active view starts paused");
  assert.notEqual(createdPause.args[1]?.immediate, true, "playback-driven pause is smooth");
});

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

class MockMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
  }
  observe(target, options = {}) {
    this.targets.push({ target, options });
    target._observers.add(this);
  }
  disconnect() {
    for (const { target } of this.targets) target._observers.delete(this);
    this.targets = [];
  }
}

class MockIntersectionObserver {
  constructor(callback) {
    this.callback = callback;
    this.target = null;
    globalThis.__io = this;
  }
  observe(target) {
    this.target = target;
  }
  unobserve() {}
  disconnect() {}
  trigger(isIntersecting) {
    this.callback([{ isIntersecting, target: this.target }]);
  }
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
    this._gl = null;
    this._ctx2d = null;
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
  _notifyAttribute(name) {
    for (const observer of this._observers) {
      for (const { target, options } of observer.targets) {
        if (target !== this || !options.attributes) continue;
        if (options.attributeFilter && !options.attributeFilter.includes(name)) continue;
        observer.callback([{ type: "attributes", attributeName: name }], observer);
      }
    }
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
    this._notifyAttribute(name);
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  removeAttribute(name) {
    this._attrs.delete(name);
    this._notifyAttribute(name);
  }
  hasAttribute(name) {
    return this._attrs.has(name);
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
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
  querySelector() {
    return null;
  }
  getContext(type) {
    if (type === "2d") {
      if (!this._ctx2d) {
        this._ctx2d = {
          drawImageCalls: 0,
          drawImage() {
            this.drawImageCalls++;
          },
          createLinearGradient() {
            return { addColorStop() {} };
          },
          fillRect() {},
          getImageData: (_x, _y, width, height) => ({
            data: new Uint8ClampedArray(width * height * 4),
          }),
        };
      }
      return this._ctx2d;
    }
    if (type === "webgl2" || type === "webgl") {
      if (!this._gl) {
        const canvas = this;
        this._gl = {
          canvas,
          getExtension(name) {
            if (name !== "WEBGL_lose_context") return null;
            return {
              loseContext() {
                canvas.lost = true;
              },
            };
          },
        };
      }
      return this._gl;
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
    this._observers = new Set();
    this._songImage = { src: "https://example.com/art.jpg", naturalHeight: 100 };
    this._blyricsImg = null;
    this._playerBarThumb = null;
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
  };
};

const createDocument = window => {
  const doc = new MockDocument(window);
  window.document = doc;
  const html = doc.createElement("html");
  html.parentNode = doc;
  doc.documentElement = html;
  const body = doc.createElement("body");
  html.appendChild(body);
  doc.body = body;
  const addPage = id => {
    const page = doc.createElement("div");
    page.id = id;
    body.appendChild(page);
    page.appendChild(doc.createElement("div"));
    return page;
  };
  doc._playerPage = addPage("player-page");
  doc._browsePage = addPage("browse-page");
  doc._searchPage = addPage("search-page");
  return doc;
};

const setupEnvironment = () => {
  const timers = createTimerEnv();
  const window = new MockWindow(timers);
  const document = createDocument(window);
  globalThis.window = window;
  globalThis.document = document;
  globalThis.setTimeout = timers.setTimeoutFn;
  globalThis.clearTimeout = timers.clearTimeoutFn;
  globalThis.setInterval = timers.setIntervalFn;
  globalThis.clearInterval = timers.clearIntervalFn;
  globalThis.requestAnimationFrame = timers.requestAnimationFrameFn;
  globalThis.cancelAnimationFrame = timers.cancelAnimationFrameFn;
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.IntersectionObserver = MockIntersectionObserver;
  globalThis.Image = class MockImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
    }
    set src(value) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
    get src() {
      return this._src;
    }
  };
  return { window, document, timers };
};

const restoreGlobals = () => {
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
};

const cleanupMain = () => {
  kawarpManager.destroyKawarp();
  kawarpManager.cleanupRenderVisibilityListeners();
  restoreGlobals();
};

const createKawarpFor = async (timers, targetSelector) => {
  KawarpStub.instances.length = 0;
  KawarpStub.loadGates.length = 0;
  const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), targetSelector);
  await timers.advance(targetSelector === "player-page" ? 1000 : 100);
  assert.equal(await task, true);
  return KawarpStub.instances.at(-1);
};

test("browse background adds its per-view token only after the fade-in frame", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const attr = "data-bls-browse-kawarp";
    const homepageTask = kawarpManager.createKawarp(settings, makeMultipliers(), "homepage");
    await timers.advance(100);
    assert.equal(await homepageTask, true);
    const container = document.getElementById("better-lyrics-kawarp-homepage");
    assert.ok(container);
    assert.equal(
      document.documentElement.getAttribute(attr),
      null,
      "no browse token right after insertion, before the new background is visible"
    );
    assert.equal(container.style.opacity, "");

    await timers.advance(299);
    assert.equal(document.documentElement.getAttribute(attr), null);
    await timers.advance(1);
    assert.equal(
      document.documentElement.getAttribute(attr),
      null,
      "still no token until the rAF fade callback runs"
    );
    timers.flushRafs();
    assert.equal(document.documentElement.getAttribute(attr), "homepage");
    assert.equal(container.style.opacity, String(settings.kawarpOpacity));

    const searchTask = kawarpManager.createKawarp(settings, makeMultipliers(), "search-page");
    await timers.advance(100);
    assert.equal(await searchTask, true);
    assert.equal(
      document.documentElement.getAttribute(attr),
      "homepage",
      "entering search must not disable its ::before fallback until its own background fades in"
    );
    await timers.advance(300);
    timers.flushRafs();
    assert.deepEqual(
      [...new Set(document.documentElement.getAttribute(attr).split(/\s+/))].sort(),
      ["homepage", "search"],
      "both view tokens are kept"
    );
  } finally {
    cleanupMain();
  }
});

test("destroying a browse background removes only its own token and clears the attribute when none remain", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const attr = "data-bls-browse-kawarp";
    const homepageTask = kawarpManager.createKawarp(settings, makeMultipliers(), "homepage");
    await timers.advance(100);
    assert.equal(await homepageTask, true);
    const searchTask = kawarpManager.createKawarp(settings, makeMultipliers(), "search-page");
    await timers.advance(100);
    assert.equal(await searchTask, true);
    await timers.advance(300);
    timers.flushRafs();
    assert.deepEqual(
      [...new Set(document.documentElement.getAttribute(attr).split(/\s+/))].sort(),
      ["homepage", "search"]
    );

    kawarpManager.destroyKawarp("homepage");
    assert.equal(
      document.documentElement.getAttribute(attr),
      "search",
      "destroying homepage only removes its token"
    );
    kawarpManager.destroyKawarp("search");
    assert.equal(
      document.documentElement.hasAttribute(attr),
      false,
      "last token removes the attribute"
    );
  } finally {
    cleanupMain();
  }
});

test("navigation pause stops the loop immediately without releasing or hiding the canvas and resume restarts it", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const instance = await createKawarpFor(timers, "player-page");
    const container = document.getElementById("better-lyrics-kawarp-player");
    assert.ok(container);
    assert.equal(instance.canvas.parentNode, container);
    await timers.advance(300);
    timers.flushRafs();
    assert.equal(container.style.opacity, String(settings.kawarpOpacity));
    assert.ok(instance.rendered >= 1);

    kawarpManager.pauseKawarp("player", { immediate: true });
    assert.equal(instance.disposed, false, "pause must not dispose the instance");
    assert.equal(instance.canvas.parentNode, container, "canvas stays mounted");
    assert.equal(container.style.opacity, String(settings.kawarpOpacity), "pause must not hide the canvas");
    assert.ok(instance.stopped >= 1, "navigation pause must stop the render loop");
    assert.equal(instance.animationSpeed, 0);

    const rendersAfterPause = instance.rendered;
    timers.flushRafs();
    assert.equal(instance.rendered, rendersAfterPause, "no frame renders while paused");

    kawarpManager.resumeKawarp("player");
    assert.ok(instance.started >= 2, "resume must restart the Kawarp loop");
    timers.flushRafs();
    assert.ok(instance.animationSpeed > 0, "resume restores animation speed");
    assert.ok(instance.rendered > rendersAfterPause, "resume renders frames again");
  } finally {
    cleanupMain();
  }
});

test("global pause keeps the smooth speed ramp before stopping", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const instance = await createKawarpFor(timers, "player-page");
    const container = document.getElementById("better-lyrics-kawarp-player");
    assert.ok(container);
    await timers.advance(300);
    timers.flushRafs();
    const initialSpeed = instance.animationSpeed;
    const initialStopped = instance.stopped;
    assert.ok(initialSpeed > 0);

    kawarpManager.pauseKawarp("player");
    assert.equal(instance.disposed, false);
    assert.equal(instance.canvas.parentNode, container);
    assert.equal(container.style.opacity, String(settings.kawarpOpacity));
    assert.equal(instance.stopped, initialStopped, "smooth pause must not stop the loop immediately");

    timers.flushRafs();
    assert.ok(instance.animationSpeed > 0 && instance.animationSpeed < initialSpeed, "speed ramps down gradually");

    for (let frame = 0; frame < 300 && instance.stopped === initialStopped; frame++) {
      timers.flushRafs();
    }
    assert.ok(instance.stopped > initialStopped, "loop stops once the speed ramp reaches zero");
    assert.equal(instance.animationSpeed, 0);
    assert.equal(instance.disposed, false);
    assert.equal(instance.canvas.parentNode, container);
    assert.equal(container.style.opacity, String(settings.kawarpOpacity));
  } finally {
    cleanupMain();
  }
});

test("resume after the 30 s hidden context release recreates and restarts the background", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const first = await createKawarpFor(timers, "player-page");
    kawarpManager.pauseKawarp("player");
    assert.equal(first.disposed, false);

    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(30000);
    assert.equal(first.disposed, true, "hidden release disposes the instance after 30 s");
    assert.equal(first.canvas.lost, true, "WebGL context released");
    assert.equal(kawarpManager.hasKawarp("player"), true, "released background still exists");

    document.visibilityState = "visible";
    kawarpManager.resumeKawarp("player");
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 2, "resume must recreate the released context");
    const second = KawarpStub.instances[1];
    assert.equal(second.disposed, false);
    assert.ok(second.started >= 1, "recreated background starts its loop when resumed");
    assert.ok(second.rendered >= 1);
    assert.equal(second.options.animationSpeed, settings.kawarpAnimationSpeed * 1);
    const container = document.getElementById("better-lyrics-kawarp-player");
    assert.equal(container.children[0], second.canvas, "new canvas replaces the snapshot");
  } finally {
    cleanupMain();
  }
});

test("resume clears the pause even when the view is not yet reported visible again", async () => {
  const { timers } = setupEnvironment();
  try {
    const instance = await createKawarpFor(timers, "player-page");
    const io = globalThis.__io;
    io.trigger(false);
    assert.ok(instance.stopped >= 1, "off-screen view stops its loop");
    kawarpManager.pauseKawarp("player");

    const startedBefore = instance.started;
    kawarpManager.resumeKawarp("player");
    assert.equal(instance.started, startedBefore, "still off-screen: resume must not start rendering yet");

    io.trigger(true);
    assert.ok(
      instance.started > startedBefore,
      "becoming visible starts the loop because resume cleared the pause"
    );
  } finally {
    cleanupMain();
  }
});

test("instant artwork update on a paused background loads without a transition and leaves none pending", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const instance = await createKawarpFor(timers, "homepage");
    await timers.advance(300);
    timers.flushRafs();
    kawarpManager.pauseKawarp("homepage", { immediate: true });

    const rendersBefore = instance.rendered;
    document._songImage.src = "https://example.com/art-2.jpg";
    await kawarpManager.updateKawarpImage("homepage", { instant: true });

    assert.equal(instance.loadedUrls.at(-1), "https://example.com/art-2.jpg");
    assert.equal(
      instance.loadTransitionDurations.at(-1),
      0,
      "the paused background loads the new artwork with transitionDuration 0"
    );
    assert.equal(
      instance.transitionDuration,
      settings.kawarpTransitionDuration,
      "the settings transition duration is restored after the instant load"
    );
    assert.ok(instance.rendered > rendersBefore, "a frame is rendered so the paused canvas already shows it");

    document._songImage.src = "https://example.com/art-3.jpg";
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://example.com/art-3.jpg",
      "a second update loads immediately: no transition is left pending"
    );

    const loadsBeforeReturn = instance.loadedUrls.length;
    kawarpManager.resumeKawarp("homepage");
    await kawarpManager.updateKawarpImage("homepage");
    await timers.advance(settings.kawarpTransitionDuration);
    assert.equal(
      instance.loadedUrls.length,
      loadsBeforeReturn,
      "returning to the view finds the artwork current and starts no delayed transition"
    );
  } finally {
    cleanupMain();
  }
});

test("instant artwork update renders with transitionDuration 0 before restoring the settings duration", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const settings = makeSettings();
    const instance = await createKawarpFor(timers, "homepage");
    await timers.advance(300);
    timers.flushRafs();
    kawarpManager.pauseKawarp("homepage", { immediate: true });

    document._songImage.src = "https://example.com/art-instant.jpg";
    await kawarpManager.updateKawarpImage("homepage", { instant: true });

    const lastRender = instance.renderCalls.at(-1);
    assert.deepEqual(
      lastRender,
      { transitionDuration: 0, coreIsTransitioning: true },
      "renderFrame must close the transition with duration 0 before restoring the settings duration"
    );
    assert.equal(instance.coreIsTransitioning, false, "the duration-0 frame closes the core transition");
    assert.equal(
      instance.transitionDuration,
      settings.kawarpTransitionDuration,
      "the settings transition duration is restored after renderFrame"
    );
  } finally {
    cleanupMain();
  }
});

test("getAlbumArtUrl prefers the player bar thumbnail and enlarges Google artwork", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const instance = await createKawarpFor(timers, "homepage");
    document._playerBarThumb = {
      src: "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj",
      naturalHeight: 60,
    };
    document._blyricsImg = { src: "https://example.com/blyrics.jpg", naturalHeight: 100 };
    document._songImage = { src: "https://example.com/native.jpg", naturalHeight: 100 };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://lh3.googleusercontent.com/abc=w544-h544-l90-rj",
      "player bar thumbnails win and keep their flags when enlarged"
    );

    document._playerBarThumb = {
      src: "https://yt3.ggpht.com/ytc/xyz=w60-h60-p-k-no-nu",
      naturalHeight: 60,
    };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://yt3.ggpht.com/ytc/xyz=w544-h544-p-k-no-nu",
      "yt3.ggpht.com thumbnails are enlarged too"
    );

    document._playerBarThumb = {
      src: "https://i.ytimg.com/vi/VID123/mqdefault.jpg",
      naturalHeight: 60,
    };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://i.ytimg.com/vi/VID123/hqdefault.jpg",
      "i.ytimg.com player bar thumbnails use hqdefault"
    );
  } finally {
    cleanupMain();
  }
});

test("getAlbumArtUrl falls back from player bar to #blyrics-img, native image and maxres", async () => {
  const { document, window, timers } = setupEnvironment();
  try {
    const instance = await createKawarpFor(timers, "homepage");
    document._playerBarThumb = { src: "data:image/jpeg;base64,abc", naturalHeight: 60 };
    document._blyricsImg = { src: "https://example.com/blyrics-loaded.jpg", naturalHeight: 100 };
    document._songImage = { src: "https://example.com/native-loaded.jpg", naturalHeight: 100 };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://example.com/blyrics-loaded.jpg",
      "unloaded or data: images are skipped and #blyrics-img comes next"
    );

    document._blyricsImg = { src: "", naturalHeight: 0 };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://example.com/native-loaded.jpg",
      "the native #song-image img is tried after #blyrics-img"
    );

    document._songImage = { src: "https://example.com/unloaded.jpg", naturalHeight: 0 };
    window.location.href = "https://music.youtube.com/watch?v=VIDEOID";
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://i.ytimg.com/vi/VIDEOID/maxresdefault.jpg",
      "maxres by current videoId remains the last fallback"
    );
  } finally {
    cleanupMain();
  }
});

test("getAlbumArtUrl uses the player bar thumbnail URL even while it is still loading", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const instance = await createKawarpFor(timers, "homepage");
    document._playerBarThumb = {
      src: "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj",
      naturalHeight: 0,
    };
    document._blyricsImg = { src: "https://example.com/old-blyrics.jpg", naturalHeight: 100 };
    document._songImage = { src: "https://example.com/old-native.jpg", naturalHeight: 100 };
    await kawarpManager.updateKawarpImage("homepage", { instant: true });
    assert.equal(
      instance.loadedUrls.at(-1),
      "https://lh3.googleusercontent.com/abc=w544-h544-l90-rj",
      "the player bar URL is preferred and enlarged without waiting for naturalHeight"
    );
  } finally {
    cleanupMain();
  }
});

test("Navigation API URL changes trigger gradient updates and video retries", async () => {
  const { window, timers } = setupEnvironment();
  window.navigation = new MockEventTarget();
  try {
    let updates = 0;
    navigationManager.initialize(async () => {
      updates++;
    });

    window.location.href = "https://music.youtube.com/search?q=queen";
    window.navigation.dispatch("currententrychange", { navigationType: "push" });
    await timers.advance(300);
    assert.equal(updates, 1, "currententrychange triggers the debounced gradient update");

    window.location.href = "https://music.youtube.com/";
    window.navigation.dispatch("navigatesuccess");
    await timers.advance(300);
    assert.equal(updates, 2, "navigatesuccess triggers the debounced gradient update");

    window.location.href = "https://music.youtube.com/watch?v=nextVideo";
    window.navigation.dispatch("currententrychange", {});
    await timers.advance(300);
    assert.equal(updates, 3);
    await timers.advance(1500);
    assert.equal(updates, 4, "a video ID change schedules the 1500 ms retry");

    navigationManager.cleanup();
    window.location.href = "https://music.youtube.com/search?q=after-cleanup";
    window.navigation.dispatch("currententrychange", {});
    await timers.advance(500);
    assert.equal(updates, 4, "cleanup removes the Navigation API listeners");
  } finally {
    try {
      navigationManager.cleanup();
    } catch {}
    restoreGlobals();
  }
});
