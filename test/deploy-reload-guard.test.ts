import assert from "node:assert/strict";
import { test } from "node:test";

class FakeMetaElement {
  readonly content: string;

  constructor(content: string) {
    this.content = content;
  }
}

test("a new deploy ID unlocks one fresh reload; same or missing IDs stay blocked", async (t) => {
  const store = new Map<string, string>();
  let reloads = 0;
  let meta: FakeMetaElement | null = null;
  const fakeWindow = new EventTarget() as EventTarget & {
    __CHUNK_RELOAD_DEPLOY_ID?: string;
  };

  const globals = {
    window: fakeWindow,
    document: {
      querySelector: (selector: string) =>
        selector === 'meta[name="deploy-id"]' ? meta : null,
    },
    HTMLMetaElement: FakeMetaElement,
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }

  const { installChunkReload } = await import("../dist/install.js");
  installChunkReload();

  const failure = new Error("Loading chunk 9 failed.");
  failure.name = "ChunkLoadError";
  const fire = () => {
    fakeWindow.dispatchEvent(Object.assign(new Event("error"), { error: failure }));
  };

  await t.test("deploy-1 -> reload -> deploy-2 -> failure -> reload -> deploy-3", () => {
    store.clear();
    reloads = 0;

    meta = new FakeMetaElement("deploy-1");
    fire();
    assert.equal(reloads, 1);
    assert.equal(store.get("chunk-reload:once"), "1");
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: null,
      next: "deploy-1",
    });

    // Simulate the post-reload document for deploy-2. sessionStorage persists.
    meta = new FakeMetaElement("deploy-2");
    fire();
    assert.equal(reloads, 2);
    assert.equal(store.get("chunk-reload:once"), "1");
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: "deploy-1",
      next: "deploy-2",
    });

    meta = new FakeMetaElement("deploy-3");
    fire();
    assert.equal(reloads, 3);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: "deploy-2",
      next: "deploy-3",
    });
  });

  await t.test("same deploy ID on a persistent failure does not reload a second time", () => {
    store.clear();
    reloads = 0;

    meta = new FakeMetaElement("deploy-1");
    fire();
    assert.equal(reloads, 1);

    // Same deploy ID after reload: loop prevention must hold.
    meta = new FakeMetaElement("deploy-1");
    fire();
    fire();
    assert.equal(reloads, 1);
    assert.equal(store.get("chunk-reload:once"), "1");
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: null,
      next: "deploy-1",
    });
  });

  await t.test("no deploy ID still enforces one reload per tab session", () => {
    store.clear();
    reloads = 0;
    meta = null;
    delete fakeWindow.__CHUNK_RELOAD_DEPLOY_ID;

    fire();
    assert.equal(reloads, 1);
    assert.equal(store.get("chunk-reload:once"), "1");
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: null,
      next: null,
    });

    fire();
    fire();
    assert.equal(reloads, 1);
  });

  await t.test("blank deploy ID after a prior reload stays blocked", () => {
    store.clear();
    reloads = 0;

    meta = new FakeMetaElement("deploy-1");
    fire();
    assert.equal(reloads, 1);

    meta = new FakeMetaElement("   ");
    fire();
    assert.equal(reloads, 1);
  });
});
