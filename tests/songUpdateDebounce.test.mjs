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
const audioAnalysisStubUrl = moduleUrl(`
  export const checkAndReconnectElement = () => {};
`);
const kawarpManagerStubUrl = moduleUrl(`
  export const setBrowseInteractionActive = () => {};
`);
const navigationManagerUrl = moduleUrl(
  readTs("../contents/lib/navigationManager.ts")
    .replace("@/shared/constants/mediaElements", mediaElementsUrl)
    .replace("@/shared/utils/logger", loggerUrl)
    .replace("./audioAnalysis", audioAnalysisStubUrl)
    .replace("./kawarpManager", kawarpManagerStubUrl)
);

const { SONG_IMAGE_CONTAINER_SELECTOR } = await import(mediaElementsUrl);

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

class MockElement extends MockEventTarget {}

class MockMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
    mockMutationObservers.push(this);
  }
  observe(target, options = {}) {
    this.targets.push({ target, options });
  }
  disconnect() {
    this.targets = [];
  }
}

const mockMutationObservers = [];

const createTimerEnv = () => {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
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
    advance,
  };
};

const timers = createTimerEnv();
const appElement = {
  querySelector: () => null,
};
const documentMock = Object.assign(new MockEventTarget(), {
  visibilityState: "visible",
  documentElement: { hasAttribute: () => false },
  querySelector(selector) {
    return selector === "ytmusic-app" ? appElement : null;
  },
});
const windowMock = Object.assign(new MockEventTarget(), {
  location: { href: "https://music.youtube.com/watch?v=first" },
  setTimeout: timers.setTimeoutFn,
  clearTimeout: timers.clearTimeoutFn,
  setInterval: timers.setIntervalFn,
  clearInterval: timers.clearIntervalFn,
});

const originalGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  Element: globalThis.Element,
  MutationObserver: globalThis.MutationObserver,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
};
globalThis.window = windowMock;
globalThis.document = documentMock;
globalThis.Element = MockElement;
globalThis.MutationObserver = MockMutationObserver;
globalThis.setTimeout = timers.setTimeoutFn;
globalThis.clearTimeout = timers.clearTimeoutFn;
globalThis.setInterval = timers.setIntervalFn;
globalThis.clearInterval = timers.clearIntervalFn;

const navigationManager = await import(navigationManagerUrl);

after(() => {
  try {
    navigationManager.cleanup();
  } catch {}
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

test("artwork changes update after 60 ms while navigation keeps the 300 ms debounce", async () => {
  let updates = 0;
  navigationManager.initialize(() => {
    updates += 1;
  });
  try {
    const songObserver = mockMutationObservers.find(observer =>
      observer.targets.some(
        ({ options }) => options.attributes && options.attributeFilter?.includes("src")
      )
    );
    assert.ok(songObserver, "song image observer is attached");

    const songTarget = new MockElement();
    songTarget.closest = selector =>
      selector.includes(SONG_IMAGE_CONTAINER_SELECTOR) ? songTarget : null;

    songObserver.callback([
      { type: "attributes", attributeName: "src", target: songTarget },
    ]);
    await timers.advance(59);
    assert.equal(updates, 0, "artwork change has not fired at 59 ms");
    await timers.advance(1);
    assert.equal(updates, 1, "artwork change fires after ~60 ms");

    documentMock.dispatch("yt-navigate-finish", {});
    await timers.advance(299);
    assert.equal(updates, 1, "navigation keeps the 300 ms debounce");
    await timers.advance(1);
    assert.equal(updates, 2, "navigation fires after 300 ms");

    windowMock.location.href = "https://music.youtube.com/watch?v=second";
    documentMock.dispatch("yt-navigate-finish", {});
    await timers.advance(59);
    assert.equal(updates, 2, "videoId change has not fired at 59 ms");
    await timers.advance(1);
    assert.equal(updates, 3, "videoId change fires after ~60 ms");
  } finally {
    navigationManager.cleanup();
  }
});
