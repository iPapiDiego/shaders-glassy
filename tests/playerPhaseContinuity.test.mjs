import { readFileSync } from "node:fs";

// Reuse the established WebGL and timer harness without changing the existing tests.
const harnessUrl = new URL("./hiddenContextRelease.test.mjs", import.meta.url);
let harness = readFileSync(harnessUrl, "utf8").split('test("HIDDEN_RELEASE_MS is exported as 30 s"')[0];
harness = harness.replaceAll("import.meta.url", JSON.stringify(harnessUrl.href));
harness = harness.replace('"typescript"', JSON.stringify(import.meta.resolve("typescript")));
harness = harness.replace("this.canvas = canvas;", "this.accumulatedTime = 0; this.canvas = canvas;");
harness += `
test("recreating a released context keeps the last animation phase", async () => {
  const { document, timers } = setupEnvironment();
  try {
    const first = await createVisibleKawarp(timers);
    first.accumulatedTime = 42.75;
    document.visibilityState = "hidden";
    kawarpManager.syncRenderVisibility();
    await timers.advance(30000);
    assert.equal(first.disposed, true);
    document.visibilityState = "visible";
    kawarpManager.syncRenderVisibility();
    await timers.flush();
    assert.equal(KawarpStub.instances.length, 2);
    assert.equal(KawarpStub.instances[1].accumulatedTime, 42.75);
    assert.ok(KawarpStub.instances[1].rendered > 0);
  } finally {
    cleanupMain();
  }
});
`;
await import(`data:text/javascript;base64,${Buffer.from(harness).toString("base64")}`);
