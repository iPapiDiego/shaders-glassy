import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source, suffix = "") => {
  const { outputText } = ts.transpileModule(source + suffix, {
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
const pageFetchUrl = moduleUrl(`export const pageFetch = async () => { throw new Error("pageFetch unavailable in tests"); };`);
const videoSettingsUrl = moduleUrl(readTs("../shared/utils/videoSettings.ts"));
const adStateUrl = moduleUrl(readTs("../contents/lib/adState.ts"));
const artworkBrightnessUrl = moduleUrl(`
  export const measureArtworkHighlight = async () => { await globalThis.__highlightGate; return 0.5; };
  export const brightnessForHighlight = () => 1;
  export const measureHighlightLuminance = () => 0.5;
`);
const kawarpStubUrl = moduleUrl(`
  export default class Kawarp {
    static instances = [];
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.options = { ...options };
      this.started = 0;
      this.stopped = 0;
      this.rendered = 0;
      this.renderTimes = [];
      this.isPlaying = false;
      this.animationId = null;
      this.disposed = false;
      this.highPrecisionInput = true;
      this.highPrecisionOutput = false;
      Kawarp.instances.push(this);
    }
    start() {
      this.started++;
      if (this.isPlaying) return;
      this.isPlaying = true;
      this.animationId = requestAnimationFrame(() => {});
    }
    stop() {
      this.stopped++;
      this.isPlaying = false;
      if (this.animationId !== null) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      }
    }
    renderFrame() {
      this.rendered++;
      this.renderTimes.push(globalThis.__frameNow);
    }
    setOptions(options) {
      Object.assign(this.options, options);
    }
    async loadImage() {}
    loadVideo() {}
    unloadVideo() {}
    async sampleSource() {
      return null;
    }
    dispose() {
      this.disposed = true;
      this.stop();
    }
  }
  globalThis.__FocusTestKawarp = Kawarp;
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
const fullscreenSource = readTs("../fullscreen/fullscreenShaders.ts")
  .replace("@kawarp/core", kawarpStubUrl)
  .replace("../contents/lib/artworkBrightness", artworkBrightnessUrl)
  .replace("../shared/constants/gradientSettings", gradientSettingsUrl)
  .replace("../shared/utils/videoSettings", videoSettingsUrl);
let fullscreenLoadCount = 0;
const fullscreenUrl = () => moduleUrl(fullscreenSource, `\nglobalThis.__fullscreenLoadId = ${++fullscreenLoadCount};`);

const { DEFAULT_DYNAMIC_MULTIPLIERS, DEFAULT_GRADIENT_SETTINGS } = await import(gradientSettingsUrl);
const kawarpManager = await import(kawarpManagerUrl);
const KawarpStub = globalThis.__FocusTestKawarp;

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
  __frameNow: globalThis.__frameNow,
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
  listenerCount(type) {
    return this._listeners.get(type)?.size ?? 0;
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
    this.width = this.tagName === "CANVAS" ? 300 : undefined;
    this.height = this.tagName === "CANVAS" ? 150 : undefined;
    this.lost = undefined;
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
  get offsetHeight() {
    return 0;
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  removeAttribute(name) {
    this._attrs.delete(name);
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
  querySelectorAll() {
    return [];
  }
  getContext(type) {
    if (type === "2d") {
      return {
        drawImage() {},
        getImageData: (_x, _y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      };
    }
    if (type === "webgl2" || type === "webgl") {
      const canvas = this;
      return {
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
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

class MockMutationObserver {
  observe() {}
  disconnect() {}
}

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class MockImage {
  set src(value) {
    this._src = value;
    queueMicrotask(() => this.onload?.());
  }
  get src() {
    return this._src;
  }
}

const createEnv = ({
  focused = true,
  hasFocusAvailable = true,
  hasFocusThrows = false,
  storage = {},
  storageThrows = false,
} = {}) => {
  let now = 0;
  let nextId = 1;
  const rafs = new Map();
  const timers = new Map();
  const storageValues = new Map(Object.entries(storage));
  const state = { focused, now: 0 };

  const requestAnimationFrameFn = cb => {
    const id = nextId++;
    rafs.set(id, cb);
    return id;
  };
  const cancelAnimationFrameFn = id => {
    rafs.delete(id);
  };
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
  const runDueTimers = () => {
    for (let guard = 0; guard < 1000; guard++) {
      let chosenId = null;
      let chosen = null;
      for (const [id, timer] of timers) {
        if (timer.at > now) continue;
        if (!chosen || timer.at < chosen.at || (timer.at === chosen.at && id < chosenId)) {
          chosen = timer;
          chosenId = id;
        }
      }
      if (!chosen) break;
      if (chosen.interval === null) timers.delete(chosenId);
      else chosen.at += chosen.interval;
      chosen.fn();
    }
  };
  const frame = (dt = 1000 / 60) => {
    now += dt;
    state.now = now;
    runDueTimers();
    globalThis.__frameNow = now;
    const callbacks = [...rafs.values()];
    rafs.clear();
    for (const cb of callbacks) cb(now);
  };
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const localStorage = {
    getItem(key) {
      if (storageThrows) throw new Error("storage blocked");
      return storageValues.has(key) ? storageValues.get(key) : null;
    },
    setItem(key, value) {
      storageValues.set(key, String(value));
    },
    removeItem(key) {
      storageValues.delete(key);
    },
  };

  const window = new MockEventTarget();
  window.location = { href: "https://music.youtube.com/" };
  window.localStorage = localStorage;
  window.setTimeout = setTimeoutFn;
  window.clearTimeout = clearTimeoutFn;
  window.setInterval = setIntervalFn;
  window.clearInterval = clearIntervalFn;
  window.requestAnimationFrame = requestAnimationFrameFn;
  window.cancelAnimationFrame = cancelAnimationFrameFn;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.postMessage = () => {};
  window.dispatchEvent = () => {};

  const document = new MockDocument(window);
  window.document = document;
  if (hasFocusAvailable) {
    document.hasFocus = () => {
      if (hasFocusThrows) throw new Error("hasFocus unavailable");
      return state.focused;
    };
  }
  const html = document.createElement("html");
  html.parentNode = document;
  document.documentElement = html;
  const body = document.createElement("body");
  html.appendChild(body);
  document.body = body;
  for (const [id, tag] of [
    ["player-page", "div"],
    ["browse-page", "div"],
    ["search-page", "div"],
  ]) {
    const page = document.createElement(tag);
    page.id = id;
    page.appendChild(document.createElement("div"));
    body.appendChild(page);
  }

  return { window, document, state, frame, flush, localStorage, timers };
};

const installGlobals = env => {
  globalThis.window = env.window;
  globalThis.document = env.document;
  globalThis.setTimeout = env.window.setTimeout;
  globalThis.clearTimeout = env.window.clearTimeout;
  globalThis.setInterval = env.window.setInterval;
  globalThis.clearInterval = env.window.clearInterval;
  globalThis.requestAnimationFrame = env.window.requestAnimationFrame;
  globalThis.cancelAnimationFrame = env.window.cancelAnimationFrame;
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.IntersectionObserver = MockIntersectionObserver;
  globalThis.Image = MockImage;
  globalThis.__frameNow = 0;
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
  kawarpManager.setPlaybackPaused(false);
  kawarpManager.setBrowseInteractionActive(false);
  restoreGlobals();
};

const makeSettings = (overrides = {}) => ({ ...DEFAULT_GRADIENT_SETTINGS, ...overrides });
const makeMultipliers = (overrides = {}) => ({ ...DEFAULT_DYNAMIC_MULTIPLIERS, ...overrides });

const createKawarpFor = async (env, selector = "player-page") => {
  KawarpStub.instances.length = 0;
  let settled = false;
  let result = null;
  const task = kawarpManager.createKawarp(makeSettings(), makeMultipliers(), selector).then(value => {
    settled = true;
    result = value;
    return value;
  });
  for (let i = 0; i < 80 && !settled; i++) {
    env.frame(1000 / 60);
    await env.flush();
  }
  assert.equal(settled, true, `createKawarp(${selector}) did not settle`);
  assert.equal(await task, true);
  assert.equal(KawarpStub.instances.length, 1);
  return KawarpStub.instances[0];
};

const runFrames = (env, frames, dt = 1000 / 60) => {
  for (let i = 0; i < frames; i++) env.frame(dt);
};

const fpsOver = (instance, frames, dt = 1000 / 60) => instance.renderTimes.length / ((frames * dt) / 1000);

const framesFor = ms => Math.ceil(ms / (1000 / 60));
const rendersDuring = (env, instance, ms) => {
  instance.renderTimes.length = 0;
  runFrames(env, framesFor(ms));
  return instance.renderTimes.length;
};
const blur = env => {
  env.state.focused = false;
  env.window.dispatch("blur");
};
const focus = env => {
  env.state.focused = true;
  env.window.dispatch("focus");
};
const withMain = async (envOptions, selector, run) => {
  const env = createEnv(envOptions);
  installGlobals(env);
  try {
    const instance = await createKawarpFor(env, selector);
    await run(env, instance);
  } finally {
    cleanupMain();
  }
};

test("tras 3 s sin foco el bucle principal se detiene y al enfocar vuelve a ~60 fps", async () => {
  await withMain({ focused: true }, "player-page", async (env, instance) => {
    rendersDuring(env, instance, 2000);
    blur(env);
    const before = rendersDuring(env, instance, 2900);
    assert.ok(before > 165, `still 60 fps during the first 3 s, got ${before} frames`);
    assert.equal(instance.stopped, 0);
    runFrames(env, framesFor(200));
    assert.equal(rendersDuring(env, instance, 2000), 0, "frozen after 3 s");
    assert.equal(instance.isPlaying, false);

    focus(env);
    assert.equal(instance.isPlaying, true, "focus restarts the loop at once");
    assert.ok(rendersDuring(env, instance, 1000) >= 59);
  });
});

test("un cambio de ventana de menos de 3 s no pausa", async () => {
  await withMain({ focused: true }, "player-page", async (env, instance) => {
    for (let i = 0; i < 3; i++) {
      blur(env);
      runFrames(env, framesFor(2500));
      focus(env);
      runFrames(env, framesFor(1000));
    }
    assert.equal(instance.stopped, 0);
  });
});

test("el ratón reactiva y al quedarse quieto o salir vuelve a contar 3 s", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    assert.equal(rendersDuring(env, instance, 1000), 0);

    env.window.dispatch("pointermove");
    assert.ok(rendersDuring(env, instance, 2900) > 165, "the pointer reactivates immediately");
    runFrames(env, framesFor(200));
    assert.equal(rendersDuring(env, instance, 1000), 0, "a resting pointer counts as inactive");

    env.window.dispatch("pointermove");
    runFrames(env, framesFor(2000));
    env.window.dispatch("mouseout", { relatedTarget: null });
    assert.ok(rendersDuring(env, instance, 2900) > 165, "leaving starts a new 3 s count");
    runFrames(env, framesFor(200));
    assert.equal(rendersDuring(env, instance, 1000), 0);
  });
});

test("la pausa por inactividad vale para player, homepage y search", async () => {
  for (const selector of ["player-page", "browse-page", "search-page"]) {
    await withMain({ focused: false }, selector, async (env, instance) => {
      runFrames(env, framesFor(4000));
      assert.equal(rendersDuring(env, instance, 1000), 0, selector);
      focus(env);
      assert.ok(rendersDuring(env, instance, 1000) >= 59, selector);
    });
  }
});

test("arranque sin foco: pinta el fondo completo antes de congelarse", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    assert.ok(rendersDuring(env, instance, 2000) > 100);
    runFrames(env, framesFor(2000));
    assert.equal(rendersDuring(env, instance, 1000), 0);
  });
});

test("cambiar de carátula estando inactiva anima solo el fundido", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    const song = env.document.createElement("div");
    song.id = "song-image";
    const img = env.document.createElement("img");
    img.src = "https://lh3.googleusercontent.com/next=w544-h544";
    song.querySelector = () => img;
    env.document.body.appendChild(song);
    env.document.querySelector = selector => (selector.includes("img") ? img : null);

    instance.renderTimes.length = 0;
    const update = kawarpManager.updateKawarpImage("player");
    for (let i = 0; i < 10; i++) {
      env.frame();
      await env.flush();
    }
    await update;
    const fadeMs = instance.transitionDuration;
    runFrames(env, framesFor(fadeMs + 500));
    const last = instance.renderTimes.at(-1);
    assert.ok(instance.renderTimes.length >= framesFor(fadeMs) - 10, "the crossfade is painted");
    assert.ok(last - instance.renderTimes[0] >= fadeMs, "and it runs to the end");
    assert.equal(rendersDuring(env, instance, 2000), 0, "then it freezes again");
  });
});

test("cambiar ajustes estando inactiva repinta y vuelve a congelar", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    instance.renderTimes.length = 0;
    kawarpManager.updateKawarpSettings(makeSettings({ kawarpSaturation: 1.2 }), makeMultipliers());
    runFrames(env, framesFor(6000));
    assert.ok(instance.renderTimes.length > 0);
    assert.equal(rendersDuring(env, instance, 1000), 0);
  });
});

test("los beats no despiertan un fondo congelado", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    let calls = 0;
    instance.setOptions = () => calls++;
    kawarpManager.updateKawarpSpeed(makeSettings(), makeMultipliers({ isBeat: true, scaleMultiplier: 1.2 }));
    runFrames(env, 30);
    assert.equal(calls, 0);
  });
});

test("la inactividad no libera el contexto WebGL", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(kawarpManager.HIDDEN_RELEASE_MS + 5000), 1000 / 60);
    assert.equal(instance.disposed, false);
    focus(env);
    assert.equal(KawarpStub.instances.length, 1);
    assert.ok(rendersDuring(env, instance, 1000) >= 59);
  });
});

test("en pausa el bucle sigue a 30 fps con o sin foco", async () => {
  const env = createEnv({ focused: true });
  installGlobals(env);
  try {
    const instance = await createKawarpFor(env, "player-page");
    kawarpManager.setPlaybackPaused(true);

    instance.renderTimes.length = 0;
    runFrames(env, 120);
    const pausedFocusedFps = fpsOver(instance, 120);
    assert.ok(pausedFocusedFps > 28.5 && pausedFocusedFps < 31.5, `expected ~30 fps while paused, got ${pausedFocusedFps}`);

    env.state.focused = false;
    env.window.dispatch("blur");
    instance.renderTimes.length = 0;
    runFrames(env, 120);
    const pausedUnfocusedFps = fpsOver(instance, 120);
    assert.ok(
      pausedUnfocusedFps > 28.5 && pausedUnfocusedFps < 31.5,
      `expected ~30 fps while paused and unfocused, got ${pausedUnfocusedFps}`
    );
    assert.equal(instance.stopped, 0);
  } finally {
    cleanupMain();
  }
});

test("glassy-background-fps válido fija el tope máximo del bucle principal", async () => {
  const env = createEnv({ focused: true, storage: { "glassy-background-fps": "24" } });
  installGlobals(env);
  try {
    const instance = await createKawarpFor(env, "player-page");
    instance.renderTimes.length = 0;
    // 120 Hz display: 24 fps renders every 5th tick (~41.67 ms).
    runFrames(env, 1200, 1000 / 120);
    const cappedFps = fpsOver(instance, 1200, 1000 / 120);
    assert.ok(cappedFps > 23 && cappedFps < 25, `expected ~24 fps cap, got ${cappedFps}`);
  } finally {
    cleanupMain();
  }
});

test("glassy-background-fps ausente o inválido deja el tope en 60 fps", async () => {
  for (const invalid of [undefined, "", "14", "61", "abc"]) {
    const storage = invalid === undefined ? {} : { "glassy-background-fps": invalid };
    const env = createEnv({ focused: true, storage });
    installGlobals(env);
    try {
      const instance = await createKawarpFor(env, "player-page");
      instance.renderTimes.length = 0;
      runFrames(env, 120);
      const fps = fpsOver(instance, 120);
      assert.ok(
        fps > 58.5 && fps < 61.5,
        `value ${String(invalid)}: expected ~60 fps, got ${fps}`
      );
    } finally {
      cleanupMain();
    }
  }
});

test("localStorage bloqueado o hasFocus ausente no rompen el bucle", async () => {
  const storageEnv = createEnv({ focused: true, storageThrows: true });
  installGlobals(storageEnv);
  try {
    const instance = await createKawarpFor(storageEnv, "player-page");
    instance.renderTimes.length = 0;
    runFrames(storageEnv, 120);
    const fps = fpsOver(instance, 120);
    assert.ok(fps > 58.5 && fps < 61.5, `expected ~60 fps with blocked storage, got ${fps}`);
  } finally {
    cleanupMain();
  }

  const noHasFocusEnv = createEnv({ hasFocusAvailable: false });
  installGlobals(noHasFocusEnv);
  try {
    const instance = await createKawarpFor(noHasFocusEnv, "player-page");
    instance.renderTimes.length = 0;
    runFrames(noHasFocusEnv, 120);
    const fps = fpsOver(instance, 120);
    assert.ok(fps > 58.5 && fps < 61.5, `expected ~60 fps without hasFocus, got ${fps}`);

    noHasFocusEnv.window.dispatch("blur");
    instance.renderTimes.length = 0;
    runFrames(noHasFocusEnv, 120);
    const afterBlurFps = fpsOver(instance, 120);
    assert.ok(
      afterBlurFps > 58.5 && afterBlurFps < 61.5,
      `expected ~60 fps after blur without hasFocus, got ${afterBlurFps}`
    );
  } finally {
    cleanupMain();
  }
});

test("la ventana de letras congela su fondo tras 3 s sin foco", async () => {
  const env = createEnv({ focused: false });
  installGlobals(env);
  try {
    KawarpStub.instances.length = 0;
    await import(fullscreenUrl());
    await env.flush();
    assert.equal(KawarpStub.instances.length, 1);
    const instance = KawarpStub.instances[0];

    assert.ok(rendersDuring(env, instance, 2000) > 100);
    runFrames(env, framesFor(2000));
    assert.equal(rendersDuring(env, instance, 1000), 0);
    assert.equal(instance.disposed, false);

    env.window.dispatch("bls:fullscreen-media", { detail: { artworkUrl: "https://lh3.googleusercontent.com/next" } });
    instance.renderTimes.length = 0;
    await env.flush();
    runFrames(env, framesFor(6000));
    assert.ok(instance.renderTimes.length > 0, "a new cover is painted while inactive");
    assert.equal(rendersDuring(env, instance, 1000), 0);

    env.window.dispatch("pointermove");
    assert.ok(rendersDuring(env, instance, 1000) >= 59);
    focus(env);
    assert.ok(rendersDuring(env, instance, 4000) >= 236);
    env.window.dispatch("pagehide");
    assert.equal(env.window.listenerCount("pointermove"), 0);
  } finally {
    restoreGlobals();
  }
});

const changeMainCover = env => {
  const img = env.document.createElement("img");
  img.src = "https://lh3.googleusercontent.com/next=w544-h544";
  env.document.querySelector = selector => (selector.includes("img") ? img : null);
  return kawarpManager.updateKawarpImage("player");
};
const settle = async env => {
  for (let i = 0; i < 10; i++) {
    env.frame();
    await env.flush();
  }
};
const assertFullFade = (instance, label) => {
  const fadeMs = instance.transitionDuration;
  assert.ok(instance.renderTimes.length >= framesFor(fadeMs) - 10, `${label}: ${instance.renderTimes.length} frames`);
  assert.ok(instance.renderTimes.at(-1) - instance.renderTimes[0] >= fadeMs - 100, `${label}: runs to the end`);
};

test("con la medición de brillo lenta el fundido se pinta desde que carga la imagen", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    let release;
    globalThis.__highlightGate = new Promise(resolve => (release = resolve));
    try {
      instance.renderTimes.length = 0;
      const update = changeMainCover(env);
      await settle(env);
      runFrames(env, framesFor(instance.transitionDuration + 500));
      assertFullFade(instance, "main");
      assert.equal(rendersDuring(env, instance, 1000), 0);
      release();
      await update;
      assert.equal(rendersDuring(env, instance, 1000), 0, "the late reading does not paint again");
    } finally {
      release();
      delete globalThis.__highlightGate;
    }
  });
});

test("los beats no lanzan el zoom de una vista en pausa con pintado pendiente", async () => {
  await withMain({ focused: false }, "player-page", async (env, instance) => {
    runFrames(env, framesFor(4000));
    kawarpManager.pauseKawarp("player", { immediate: true });
    kawarpManager.updateKawarpSettings(makeSettings({ kawarpSaturation: 1.2 }), makeMultipliers());
    runFrames(env, 120);
    let calls = 0;
    instance.setOptions = () => calls++;
    kawarpManager.updateKawarpSpeed(makeSettings(), makeMultipliers({ isBeat: true, scaleMultiplier: 1.2 }));
    runFrames(env, 30);
    assert.equal(calls, 0);
  });
});

test("la mini-ventana PiP no se congela con la ventana principal inactiva", async () => {
  await withMain({ focused: false }, "player-page", async env => {
    const pipDocument = new env.document.constructor(env.window);
    const body = pipDocument.createElement("body");
    body.parentNode = pipDocument;
    body.prepend = child => body.insertBefore(child, body.firstChild);
    pipDocument.body = body;
    const pipWindow = {
      document: pipDocument,
      requestAnimationFrame: env.window.requestAnimationFrame,
      cancelAnimationFrame: env.window.cancelAnimationFrame,
    };
    assert.equal(await kawarpManager.createPipKawarp(pipWindow, makeSettings(), makeMultipliers(), null), true);
    const pip = KawarpStub.instances.at(-1);
    runFrames(env, framesFor(4000));
    assert.ok(rendersDuring(env, pip, 1000) >= 59);

    let calls = 0;
    pip.setOptions = () => calls++;
    kawarpManager.updateKawarpSpeed(makeSettings(), makeMultipliers({ isBeat: true, scaleMultiplier: 1.2 }), "pip");
    runFrames(env, 30);
    assert.ok(calls > 0, "beats still animate the floating window");
  });
});

const withFullscreen = async run => {
  const env = createEnv({ focused: false });
  installGlobals(env);
  try {
    KawarpStub.instances.length = 0;
    await import(fullscreenUrl());
    await env.flush();
    const instance = KawarpStub.instances[0];
    runFrames(env, framesFor(4000));
    assert.equal(rendersDuring(env, instance, 1000), 0);
    await run(env, instance);
    env.window.dispatch("pagehide");
  } finally {
    restoreGlobals();
  }
};
const changeFullscreenCover = env =>
  env.window.dispatch("bls:fullscreen-media", { detail: { artworkUrl: "https://lh3.googleusercontent.com/next" } });

test("la ventana de letras pinta el fundido completo estando inactiva y vuelve a congelar", async () => {
  await withFullscreen(async (env, instance) => {
    instance.renderTimes.length = 0;
    changeFullscreenCover(env);
    await settle(env);
    runFrames(env, framesFor(instance.transitionDuration + 500));
    assertFullFade(instance, "fullscreen");
    assert.equal(rendersDuring(env, instance, 1000), 0);
  });
});

test("la ventana de letras pinta el fundido aunque la medición de brillo tarde", async () => {
  await withFullscreen(async (env, instance) => {
    const pending = [];
    globalThis.Image = class {
      set src(_value) {
        pending.push(() => this.onload?.());
      }
    };
    instance.renderTimes.length = 0;
    changeFullscreenCover(env);
    await settle(env);
    runFrames(env, framesFor(instance.transitionDuration + 500));
    assertFullFade(instance, "fullscreen");
    assert.ok(pending.length > 0, "the brightness reading is still pending");
    for (const load of pending) load();
    await env.flush();
    assert.equal(rendersDuring(env, instance, 1000), 0);
  });
});

test("los beats no lanzan el zoom de la ventana de letras inactiva", async () => {
  await withFullscreen(async (env, instance) => {
    let calls = 0;
    instance.setOptions = () => calls++;
    env.window.dispatch("bls:fullscreen-state", {
      detail: { multipliers: makeMultipliers({ isBeat: true, scaleMultiplier: 1.2 }) },
    });
    runFrames(env, 30);
    assert.equal(calls, 0);
  });
});
