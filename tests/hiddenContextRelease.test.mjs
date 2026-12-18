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

const gradientSettingsUrl = moduleUrl(readTs("../shared/constants/gradientSettings.ts"));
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
const pageFetchUrl = moduleUrl(readTs("../shared/utils/pageFetch.ts"));
const videoSettingsUrl = moduleUrl(readTs("../shared/utils/videoSettings.ts"));
const adStateUrl = moduleUrl(readTs("../contents/lib/adState.ts"));
const artworkBrightnessUrl = moduleUrl(`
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
      this.disposeCount = 0;
      this.loadedUrls = [];
      this.rendered = 0;
      this.started = 0;
      this.stopped = 0;
      this.highPrecisionOutput = false;
      this.highPrecisionInput = false;
      this.animationId = null;
      Kawarp.instances.push(this);
    }
    setOptions(options) {
      Object.assign(this.options, options);
    }
    async loadImage(url) {
      this.loadedUrls.push(url);
      const gate = Kawarp.loadGates.shift();
      if (gate) await gate;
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
    }
    dispose() {
      this.disposed = true;
      this.disposeCount++;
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
    .replace("./artworkBrightness", artworkBrightnessUrl)
);
const fullscreenUrl = moduleUrl(
  readTs("../fullscreen/fullscreenShaders.ts")
    .replace("@kawarp/core", kawarpStubUrl)
    .replace("../contents/lib/artworkBrightness", artworkBrightnessUrl)
    .replace("../shared/constants/gradientSettings", gradientSettingsUrl)
    .replace("../shared/utils/videoSettings", videoSettingsUrl)
);

const { DEFAULT_DYNAMIC_MULTIPLIERS, DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const kawarpManager = await import(kawarpManagerUrl);
const KawarpStub = globalThis.__KawarpStub;

const originalGlobals = {
  window: globalThis.window,
  document: globalThis.document,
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
  return {
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
    requestAnimationFrameFn,
    cancelAnimationFrameFn,
    advance,
    flush,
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
  const playerPage = doc.createElement("div");
  playerPage.id = "player-page";
  body.appendChild(playerPage);
  playerPage.appendChild(doc.createElement("div"));
  const shell = doc.createElement("div");
  shell.id = "blfw-shell";
  shell.setAttribute("data-blfw-artwork", "https://example.com/art.jpg");
  body.appendChild(shell);
  doc._playerPage = playerPage;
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

const makeSettings = (overrides = {}) => ({ ...DEFAULT_GRADIENT_SETTINGS, ...overrides });
const makeMultipliers = (overrides = {}) => ({ ...DEFAULT_DYNAMIC_MULTIPLIERS, ...overrides });

const createVisibleKawarp = async timers => {
  KawarpStub.instances.length = 0;
  KawarpStub.loadGates.length = 0;
  const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), "player-page");
  await timers.advance(1000);
  assert.equal(await task, true);
  assert.equal(KawarpStub.instances.length, 1);
  return KawarpStub.instances[0];
};

const cleanupMain = () => {
  kawarpManager.destroyKawarp();
  kawarpManager.cleanupRenderVisibilityListeners();
  restoreGlobals();
};

test("HIDDEN_RELEASE_MS is exported as 30 s", () => {
  assert.equal(kawarpManager.HIDDEN_RELEASE_MS, 30000);
});

test("hidden main loop releases the WebGL context after 30 s and keeps the last frame", async () => {
  const { window, document, timers } = setupEnvironment();
  try {
    const instance = await createVisibleKawarp(timers);
    const oldCanvas = instance.canvas;
    assert.equal(oldCanvas.lost, undefined);

    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    assert.ok(instance.stopped >= 1, "render loop should stop when hidden");
    assert.equal(instance.disposed, false);

    await timers.advance(29999);
    assert.equal(instance.disposed, false, "must not release before 30 s hidden");

    await timers.advance(1);
    assert.equal(instance.disposed, true, "must dispose the Kawarp instance after 30 s hidden");
    assert.equal(oldCanvas.lost, true, "must release the WebGL context");
    assert.equal(kawarpManager.hasKawarp("player"), true, "released background still exists");

    const container = document.getElementById("better-lyrics-kawarp-player");
    assert.ok(container);
    assert.equal(container.children.length, 1);
    const snapshot = container.children[0];
    assert.equal(snapshot.tagName, "CANVAS");
    assert.equal(snapshot._ctx2d.drawImageCalls, 1, "last WebGL frame copied to the 2D placeholder");
    assert.equal(window.document.getElementById("better-lyrics-kawarp-player"), container);
  } finally {
    cleanupMain();
  }
});

test("showing the window before 30 s cancels the pending release", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const instance = await createVisibleKawarp(timers);

    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(20000);

    document.visibilityState = "visible";
    kawarpManager.syncRenderVisibility();
    assert.equal(instance.disposed, false);
    assert.ok(instance.started >= 2, "loop should restart after showing again");

    await timers.advance(20000);
    assert.equal(instance.disposed, false, "cancelled timer must not release later");

    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(29999);
    assert.equal(instance.disposed, false);
    await timers.advance(1);
    assert.equal(instance.disposed, true);
  } finally {
    cleanupMain();
  }
});

test("showing the window recreates the context with the same image/state and no flicker", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const first = await createVisibleKawarp(timers);
    const settings = makeSettings();
    assert.equal(first.options.warpIntensity, settings.kawarpWarpIntensity);

    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(30000);
    assert.equal(first.disposed, true);

    const container = document.getElementById("better-lyrics-kawarp-player");
    const snapshot = container.children[0];
    assert.equal(snapshot.tagName, "CANVAS");

    let releaseLoad;
    KawarpStub.loadGates.push(
      new Promise(resolve => {
        releaseLoad = resolve;
      })
    );

    document.visibilityState = "visible";
    kawarpManager.syncRenderVisibility();
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 2);
    const second = KawarpStub.instances[1];
    assert.equal(container.children.length, 1, "placeholder stays mounted while reloading");
    assert.equal(container.children[0], snapshot, "last frame stays visible during recreation");
    assert.equal(second.disposed, false);

    releaseLoad();
    await timers.flush();

    assert.equal(first.disposed, true);
    assert.equal(second.disposed, false);
    assert.equal(second.loadedUrls.at(-1), "https://example.com/art.jpg");
    assert.ok(second.rendered >= 1, "recreated instance renders before replacing the placeholder");
    assert.ok(second.started >= 1, "render loop restarts after recreation");
    assert.equal(container.children.length, 1);
    assert.notEqual(container.children[0], snapshot, "placeholder is replaced by the new canvas");
    assert.equal(container.children[0], second.canvas);
    assert.equal(second.canvas.lost, undefined);
    assert.equal(second.options.warpIntensity, settings.kawarpWarpIntensity);
    assert.equal(kawarpManager.hasKawarp("player"), true);
  } finally {
    cleanupMain();
  }
});

test("a released hidden background picks up the new artwork when shown again", async () => {
  const { document, timers } = setupEnvironment();
  try {
    await createVisibleKawarp(timers);
    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(30000);

    document._songImage = { src: "https://example.com/next-art.jpg", naturalHeight: 100 };
    await kawarpManager.updateKawarpImage("player");
    assert.equal(kawarpManager.hasKawarp("player"), true);

    document.visibilityState = "visible";
    kawarpManager.syncRenderVisibility();
    await timers.flush();
    const reloaded = KawarpStub.instances[1];
    assert.equal(reloaded.loadedUrls.at(-1), "https://example.com/next-art.jpg");
    assert.equal(kawarpManager.getCurrentImageUrl(), "https://example.com/next-art.jpg");
  } finally {
    cleanupMain();
  }
});

test("hidden PiP releases its own context after 30 s and recreates it on show", async () => {
  const { timers } = setupEnvironment();
  try {
    KawarpStub.instances.length = 0;
    KawarpStub.loadGates.length = 0;
    const pipWindow = new MockWindow(timers);
    const pipDocument = createDocument(pipWindow);
    const created = await kawarpManager.createPipKawarp(
      pipWindow,
      makeSettings(),
      makeMultipliers(),
      "https://example.com/pip-art.jpg"
    );
    assert.equal(created, true);
    assert.equal(KawarpStub.instances.length, 1);
    const first = KawarpStub.instances[0];

    pipDocument.visibilityState = "hidden";
    pipDocument.dispatch("visibilitychange");
    assert.ok(first.stopped >= 1);
    await timers.advance(29999);
    assert.equal(first.disposed, false);
    await timers.advance(1);
    assert.equal(first.disposed, true);
    assert.equal(first.canvas.lost, true);

    const container = pipDocument.getElementById("better-lyrics-kawarp-pip");
    assert.ok(container);
    assert.equal(container.children[0].tagName, "CANVAS");
    assert.equal(container.children[0]._ctx2d.drawImageCalls, 1);

    pipDocument.visibilityState = "visible";
    pipDocument.dispatch("visibilitychange");
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 2);
    const second = KawarpStub.instances[1];
    assert.equal(second.loadedUrls.at(-1), "https://example.com/pip-art.jpg");
    assert.ok(second.rendered >= 1);
    assert.ok(second.started >= 1);
    assert.equal(container.children[0], second.canvas);
  } finally {
    cleanupMain();
  }
});

test("hidden fullscreen releases its own context after 30 s and recreates it on show", async () => {
  const { window, document, timers } = setupEnvironment();
  KawarpStub.instances.length = 0;
  KawarpStub.loadGates.length = 0;
  const fullscreen = await import(fullscreenUrl);
  try {
    assert.equal(fullscreen.HIDDEN_RELEASE_MS, 30000);
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 1);
    const first = KawarpStub.instances[0];
    assert.equal(first.loadedUrls.at(-1), "https://example.com/art.jpg");

    window.dispatch("bls:fullscreen-visibility", { detail: { visible: false } });
    assert.ok(first.stopped >= 1);
    await timers.advance(29999);
    assert.equal(first.disposed, false);
    await timers.advance(1);
    assert.equal(first.disposed, true);
    assert.equal(first.canvas.lost, true);

    const container = document.getElementById("better-lyrics-kawarp-player");
    const snapshot = container.children[0];
    assert.equal(snapshot.tagName, "CANVAS");
    assert.equal(snapshot._ctx2d.drawImageCalls, 1);

    let releaseLoad;
    KawarpStub.loadGates.push(
      new Promise(resolve => {
        releaseLoad = resolve;
      })
    );
    window.dispatch("bls:fullscreen-visibility", { detail: { visible: true } });
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 2);
    const second = KawarpStub.instances[1];
    assert.equal(container.children[0], snapshot, "last frame remains visible while recreating");

    releaseLoad();
    await timers.flush();
    assert.ok(second.started >= 1);
    assert.equal(second.loadedUrls.at(-1), "https://example.com/art.jpg");
    assert.equal(container.children[0], second.canvas);
    assert.equal(kawarpManager.HIDDEN_RELEASE_MS, 30000);
  } finally {
    window.dispatch("pagehide");
    restoreGlobals();
  }
});
