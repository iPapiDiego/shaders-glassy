import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../contents/lib/instantBackground.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
const { readFrame, saveFrame, showInstantBackground, startBackgroundCapture } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const frame = { key: "abcdefghijk", image: "data:image/webp;base64,YWJjZA==", filter: "brightness(0.7)", opacity: 0.8, phase: 3.5 };
const makeStore = () => {
  let values = {};
  return {
    async get(key) { return { [key]: values[key] }; },
    async set(next) { Object.assign(values, next); },
    async remove(key) { delete values[key]; },
  };
};

test("stores a single valid frame and returns it only for its song", async () => {
  const store = makeStore();
  await saveFrame(store, frame);
  assert.deepEqual(await readFrame(store, frame.key), frame);
  assert.equal(await readFrame(store, "zyxwvutsrqp"), null);
  await saveFrame(store, { ...frame, key: "zyxwvutsrqp" });
  assert.equal(await readFrame(store, frame.key), null);
});

test("discards malformed or oversized cache entries", async () => {
  const store = makeStore();
  await store.set({ glassyPlayerBackgroundV1: { ...frame, image: "data:text/html;base64,YWJj" } });
  assert.equal(await readFrame(store, frame.key), null);
  assert.equal((await store.get("glassyPlayerBackgroundV1")).glassyPlayerBackgroundV1, undefined);
  await saveFrame(store, { ...frame, image: "data:image/webp;base64," + "A".repeat(33000) });
  assert.equal(await readFrame(store, frame.key), null);
});

function withPage(url, run) {
  const names = ["window", "document", "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"];
  const previous = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  let queued, live = null;
  class Element {
    constructor() { this.style = {}; this.children = []; this.removed = false; this.firstChild = null; }
    setAttribute(name, value) { this[name] = value; }
    appendChild(child) { this.children.push(child); child.parent = this; this.firstChild = this.children[0]; return child; }
    insertBefore(child, before) { let i = this.children.indexOf(before); if (i < 0) i = this.children.length; this.children.splice(i, 0, child); child.parent = this; this.firstChild = this.children[0]; return child; }
    remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  }
  const target = new Element(), head = new Element();
  const layout = { hasAttribute: name => name === "player-page-open", getAttribute: () => "PLAYER_PAGE_OPEN" };
  globalThis.window = { location: { href: url } };
  globalThis.document = { head, createElement: () => new Element(), getElementById: id => id === "player-page" ? target : live, querySelector: () => layout };
  globalThis.requestAnimationFrame = cb => { queued = cb; return 1; };
  globalThis.cancelAnimationFrame = () => { queued = null; };
  globalThis.getComputedStyle = element => ({ opacity: String(element.opacity) });
  try { run({ target, head, setLive: value => { live = value; }, tick: () => { const cb = queued; queued = null; cb?.(); } }); }
  finally { for (const name of names) { if (previous[name] === undefined) delete globalThis[name]; else globalThis[name] = previous[name]; } }
}

test("does not paint a frame for a different watch URL", () => {
  withPage("https://music.youtube.com/watch?v=zyxwvutsrqp", ({ target }) => {
    showInstantBackground(frame, 0.8);
    assert.equal(target.children.length, 0);
  });
});

test("keeps the cached layer during the live fade and removes it after the fade", () => {
  withPage("https://music.youtube.com/watch?v=abcdefghijk", ({ target, head, setLive, tick }) => {
    showInstantBackground(frame, 0.8);
    assert.equal(target.children.length, 2);
    const imageLayer = target.children[1];
    const live = { opacity: 0.4 };
    setLive(live);
    tick();
    assert.equal(imageLayer.removed, false);
    const combined = live.opacity + Number(imageLayer.style.opacity) * (1 - live.opacity);
    assert.ok(Math.abs(combined - 0.8) < 0.0001);
    live.opacity = 0.8;
    tick();
    assert.equal(target.children.length, 0);
    assert.equal(head.children.length, 0);
  });
});


test("waits for a settled song and saves the last frame when the surface is detached", async () => {
  const names = ["window", "document", "chrome", "MutationObserver", "clearTimeout"];
  const previous = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  const store = makeStore();
  const timers = new Map(), listeners = new Map();
  let nextTimer = 0, detached = false, onMutation, calls = 0;
  const on = (name, cb) => listeners.set(name, cb);
  const off = name => listeners.delete(name);
  globalThis.window = {
    location: { href: "https://music.youtube.com/watch?v=abcdefghijk" },
    setTimeout: cb => { timers.set(++nextTimer, cb); return nextTimer; },
    addEventListener: on, removeEventListener: off,
  };
  globalThis.document = {
    documentElement: { getAttribute: () => detached ? "true" : null },
    addEventListener: on, removeEventListener: off,
  };
  globalThis.chrome = { storage: { local: store } };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.MutationObserver = class {
    constructor(cb) { onMutation = cb; }
    observe() {} disconnect() {}
  };
  try {
    const hiddenFrame = { ...frame, image: "data:image/webp;base64,ZWZnaA==" };
    const stop = startBackgroundCapture(allowHidden => { if (allowHidden) return hiddenFrame; calls++; return frame; });
    assert.equal(calls, 0);
    const first = [...timers.values()][0]; timers.clear(); first();
    await Promise.resolve();
    assert.equal(calls, 1);
    assert.deepEqual(await readFrame(store, frame.key), frame);
    detached = true;
    onMutation();
    await Promise.resolve();
    assert.equal(calls, 1, "hiding does not request a rendered frame while detached");
    assert.deepEqual(await readFrame(store, frame.key), hiddenFrame);
    stop();
  } finally {
    for (const name of names) { if (previous[name] === undefined) delete globalThis[name]; else globalThis[name] = previous[name]; }
  }
});
