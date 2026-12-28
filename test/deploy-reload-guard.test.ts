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

  const { installChunkReload, isReloadGuardOpen } = await import("../dist/install.js");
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
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["deploy-1"]);

    // Simulate the post-reload document for deploy-2. sessionStorage persists.
    meta = new FakeMetaElement("deploy-2");
    fire();
    assert.equal(reloads, 2);
    assert.equal(store.get("chunk-reload:once"), "1");
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: "deploy-1",
      next: "deploy-2",
    });
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["deploy-1", "deploy-2"]);

    meta = new FakeMetaElement("deploy-3");
    fire();
    assert.equal(reloads, 3);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:deploy")!), {
      previous: "deploy-2",
      next: "deploy-3",
    });
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), [
      "deploy-1",
      "deploy-2",
      "deploy-3",
    ]);
  });

  await t.test("v1 -> v2 -> v1 ping-pong reloads twice then blocks", () => {
    store.clear();
    reloads = 0;

    meta = new FakeMetaElement("v1");
    fire();
    assert.equal(reloads, 1);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["v1"]);

    meta = new FakeMetaElement("v2");
    fire();
    assert.equal(reloads, 2);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["v1", "v2"]);

    // Blue/green flip back to v1 must not loop.
    meta = new FakeMetaElement("v1");
    fire();
    fire();
    assert.equal(reloads, 2);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["v1", "v2"]);
    assert.equal(isReloadGuardOpen(), false);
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
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), ["deploy-1"]);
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
    assert.equal(store.has("chunk-reload:seen"), false);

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

  await t.test("corrupt or non-array seen list fails closed without throwing", () => {
    store.clear();
    reloads = 0;

    meta = new FakeMetaElement("deploy-1");
    fire();
    assert.equal(reloads, 1);

    meta = new FakeMetaElement("deploy-2");
    for (const raw of ["not json", "null", "42", "{}", '"deploy-2"', "[1,2]"]) {
      store.set("chunk-reload:seen", raw);
      assert.equal(isReloadGuardOpen(), false);
      fire();
      assert.equal(reloads, 1, `expected no reload for corrupt seen value: ${raw}`);
    }
  });

  await t.test("sessionStorage throwing still blocks reload", () => {
    store.clear();
    reloads = 0;
    meta = new FakeMetaElement("deploy-1");

    const throwingStorage = {
      getItem() {
        throw new DOMException("Storage blocked", "SecurityError");
      },
      setItem() {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    };
    const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: throwingStorage,
    });
    try {
      assert.equal(isReloadGuardOpen(), false);
      fire();
      assert.equal(reloads, 0);
    } finally {
      if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
      else Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });

  await t.test("seen list caps at 10 entries and drops the oldest", () => {
    store.clear();
    reloads = 0;

    for (let i = 1; i <= 11; i++) {
      meta = new FakeMetaElement(`d${i}`);
      fire();
    }
    assert.equal(reloads, 11);
    assert.deepEqual(JSON.parse(store.get("chunk-reload:seen")!), [
      "d2",
      "d3",
      "d4",
      "d5",
      "d6",
      "d7",
      "d8",
      "d9",
      "d10",
      "d11",
    ]);

    // Oldest ID fell out of the cap, so it can unlock once more.
    meta = new FakeMetaElement("d1");
    fire();
    assert.equal(reloads, 12);
  });
});
