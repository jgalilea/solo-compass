import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleBox } from "../../relay/src/box";
import { MemoryBoxStore } from "../../relay/src/memoryStore";
import { es } from "./i18n/locales/es";
import { parseCode } from "./syncCode";
import { deriveKeys } from "./syncCrypto";
import { decodeFrame, parseSyncRequest } from "./syncWire";

/**
 * The engine itself, in Node: the relay's own code behind a fetch that
 * can be held up, to change the code while an exchange is waiting.
 */

let boxes: Map<string, MemoryBoxStore>;
let clock: number;
/** Answers wait for this one, if set. */
let held: Promise<void> | null;
let release: () => void;
let offline: boolean;

function hold() {
  held = new Promise((resolve) => (release = resolve));
}

beforeEach(() => {
  boxes = new Map();
  clock = Date.now();
  held = null;
  release = () => {};
  offline = false;
  const kept = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.stubEnv("VITE_SYNC_RELAY_URL", "https://relay.test");
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (offline) throw new TypeError("offline");
    const { header, payload } = decodeFrame(init.body as Uint8Array);
    const { pass, ...rest } = parseSyncRequest(header, payload.length)!;
    const store = boxes.get(rest.box) ?? new MemoryBoxStore();
    boxes.set(rest.box, store);
    const result = handleBox(store, { ...rest, passHash: pass }, payload, {
      now: (clock += 4000),
      newEpoch: () => crypto.randomUUID(),
      wait: 0,
    });
    await held;
    return new Response(result.frame as Uint8Array<ArrayBuffer>, { status: result.status });
  });
  vi.resetModules();
});
afterEach(() => {
  release();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const boxOf = async (code: string) => boxes.get((await deriveKeys(parseCode(code)!)).box);

/** An exchange waiting for the relay's answer. */
async function midExchange() {
  const engine = await import("./syncEngine");
  const status = await import("./syncStatus");
  const stop = engine.startSync(es);
  const code = await engine.linkDevice();
  await engine.syncNow();
  await vi.waitFor(() => expect(status.loadSyncStatus()?.state).toBe("ok"));
  hold();
  const waiting = engine.syncNow();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { engine, status, stop, code, waiting };
}

describe("changing the code in the middle of an exchange", () => {
  it("moves to the new code and closes the old one's box", async () => {
    const { engine, stop, code, waiting } = await midExchange();
    const shown = await engine.changeCode();
    release();
    await waiting;
    await vi.waitFor(async () => expect((await boxOf(code))?.meta()?.closed).toBe(true));
    expect(await engine.currentCode()).toBe(shown);
    expect((await boxOf(shown))?.meta()?.closed).toBe(false);
    stop();
  });

  it("stops syncing for good when unlinked", async () => {
    const { engine, status, stop, waiting } = await midExchange();
    await engine.unlinkDevice();
    release();
    await waiting;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await engine.currentCode()).toBeNull();
    expect(status.loadSyncStatus()).toBeNull();
    expect(status.isSyncEnabled()).toBe(false);
    stop();
  });

  it("still closes a replaced code's box after unlinking with no connection", async () => {
    const engine = await import("./syncEngine");
    const stop = engine.startSync(es);
    const old = await engine.linkDevice();
    await engine.syncNow();
    await vi.waitFor(async () => expect(await boxOf(old)).toBeDefined());
    offline = true;
    await engine.changeCode();
    await engine.syncNow();
    await engine.unlinkDevice();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await boxOf(old))?.meta()?.closed).toBe(false);
    offline = false;
    await engine.linkDevice();
    await vi.waitFor(async () => expect((await boxOf(old))?.meta()?.closed).toBe(true));
    stop();
  });
});

describe("after updating from a version that joined less", () => {
  it("gets and sends everything once more, once", async () => {
    const engine = await import("./syncEngine");
    const stop = engine.startSync(es);
    const code = await engine.linkDevice();
    await engine.syncNow();
    await vi.waitFor(async () => expect(await boxOf(code)).toBeDefined());
    await engine.syncNow();
    const { createStore, get, set } = await import("idb-keyval");
    const db = createStore("solo-compass-sync", "state");
    const { rev, ...old } = (await get<{ rev?: number }>("state", db))!;
    expect(rev).toBeDefined();
    await set("state", old, db);
    await set("prints", new Map([["entries:left-out", "x"]]), db);
    await engine.syncNow();
    expect((await get<Map<string, string>>("prints", db))!.has("entries:left-out")).toBe(false);
    expect((await get<{ rev?: number }>("state", db))!.rev).toBe(rev);
    stop();
  });
});

it("goes on syncing if the server's copy couldn't be deleted", async () => {
  const { engine, status, stop, code, waiting } = await midExchange();
  offline = true;
  expect(await engine.deleteServerCopy()).toBe(false);
  release();
  await waiting;
  expect(await engine.currentCode()).toBe(code);
  // It tried again at once, and says it couldn't.
  await vi.waitFor(() => expect(status.loadSyncStatus()?.state).not.toBe("ok"));
  stop();
});

it("a replacement cut halfway loses nothing: the next exchange brings it back", async () => {
  const engine = await import("./syncEngine");
  const { loadAdventures, saveAdventureChanges } = await import("./journal");
  const known = await loadAdventures(es);
  const kept = { id: "kept", name: "K", createdAt: 1, updatedAt: 1, favorite: false } as const;
  await saveAdventureChanges(es, known, [...known, { ...kept, status: "ongoing" }]);
  const stop = engine.startSync(es);
  await engine.linkDevice();
  await engine.syncNow();
  await expect(
    engine.replaceEverywhere(async () => {
      const all = await loadAdventures(es);
      await saveAdventureChanges(es, all, []);
      throw new Error("storage full");
    }),
  ).rejects.toThrow("storage full");
  await vi.waitFor(async () =>
    expect((await loadAdventures(es)).map((a) => a.id)).toContain("kept"),
  );
  expect(await engine.currentCode()).not.toBeNull();
  stop();
});

/** One device in the relay's box, played by hand: what it sends, the engine finds there. */
async function sendFromAnother(code: string, data: object) {
  const { seal } = await import("./syncCrypto");
  const keys = await deriveKeys(parseCode(code)!);
  const box = (await boxOf(code))!;
  box.appendChange((box.lastChange() ?? 0) + 1, clock, await seal(keys, "op", { v: 6, data }));
}

describe("a real backup in place of everything", () => {
  const made = (id: string, name = id) => ({
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    favorite: false,
    status: "ongoing" as const,
  });
  const backup = JSON.stringify({
    app: "solo-compass",
    schemaVersion: 6,
    exportedAt: "2026-11-20T18:30:00.000Z",
    history: [],
    journal: { adventures: [made("old")], entries: [] },
    settings: {},
  });
  async function synced() {
    const engine = await import("./syncEngine");
    const { restoreBackup } = await import("./backup");
    const { loadAdventures, saveAdventureChanges } = await import("./journal");
    const known = await loadAdventures(es);
    await saveAdventureChanges(es, known, [made("newer")]);
    const stop = engine.startSync(es);
    const code = await engine.linkDevice();
    await engine.syncNow();
    await vi.waitFor(async () => expect((await boxOf(code))?.lastChange()).toBeGreaterThan(0));
    await engine.syncNow();
    const replace = () =>
      engine.replaceEverywhere(() => restoreBackup(es, backup, "replace", true));
    const ids = async () => (await loadAdventures(es)).map((a) => a.id).sort();
    return { engine, stop, code, replace, ids };
  }

  it("deletes nothing if the storage fails halfway", async () => {
    const { engine, stop, replace, ids } = await synced();
    const clear = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "clear")!;
    Object.defineProperty(IDBObjectStore.prototype, "clear", {
      ...clear,
      value(this: IDBObjectStore) {
        if (this.transaction.db.name.includes("adventures")) throw new Error("full");
        return (clear.value as () => IDBRequest).call(this);
      },
    });
    try {
      await expect(replace()).rejects.toThrow(es.history.storageSaveError);
    } finally {
      Object.defineProperty(IDBObjectStore.prototype, "clear", clear);
    }
    await engine.syncNow();
    await engine.syncNow();
    expect(await ids()).toEqual(["newer"]);
    stop();
  });

  it("also replaces what another device had sent and wasn't here yet", async () => {
    const { engine, stop, code, replace, ids } = await synced();
    await sendFromAnother(code, { adventures: [made("theirs")] });
    await replace();
    await engine.syncNow();
    await engine.syncNow();
    expect(await ids()).toEqual(["old"]);
    stop();
  });

  it("goes on with no connection", async () => {
    const { engine, stop, replace, ids } = await synced();
    offline = true;
    await replace();
    expect(await ids()).toEqual(["old"]);
    offline = false;
    await engine.syncNow();
    await engine.syncNow();
    expect(await ids()).toEqual(["old"]);
    stop();
  });
});
