import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleBox } from "../../relay/src/box";
import { MemoryBoxStore } from "../../relay/src/memoryStore";
import { normalizeMergeData } from "./backup";
import type { MergeData } from "./backupMerge";
import { replacementFor } from "./backupReplace";
import type { Adventure } from "./journal";
import type { JournalEntry } from "./lonelog";
import { formatCode, newSecret, parseCode } from "./syncCode";
import { deriveKeys, type SyncKeys } from "./syncCrypto";
import { emptyData, type Prints } from "./syncData";
import type { SyncedDevice } from "./syncDevices";
import {
  exchange,
  MAX_PART_BYTES,
  prepareChange,
  RECORDS_PER_PART,
  STALE_AFTER,
  type Relay,
  type SyncDevice,
  type SyncState,
} from "./syncExchange";
import type { HistoryEntry } from "./history";
import { callRelay } from "./syncRelay";
import { MAX_BOX_BYTES, MAX_REQUEST_BYTES, decodeFrame, parseSyncRequest } from "./syncWire";

const adventure = (id: string, extra: Partial<Adventure> = {}): Adventure => ({
  id,
  name: id,
  createdAt: 1,
  updatedAt: 1,
  favorite: false,
  status: "ongoing",
  ...extra,
});
const entry = (
  id: string,
  adventureId: string,
  text: string,
  extra: Partial<JournalEntry> = {},
): JournalEntry => ({
  id,
  adventureId,
  timestamp: 10,
  kind: "note",
  text,
  ...extra,
});

/** The relay's own code behind a stubbed fetch, one box per id. */
let boxes: Map<string, MemoryBoxStore>;
let requests: number;
/** The biggest request body seen. */
let biggest: number;
/** The biggest change among them (a snapshot can be bigger: the relay keeps it in parts). */
let biggestChange: number;
/** The relay's clock: a few seconds per request, so a test doesn't hit the per-minute limit. */
let clock: number;
beforeEach(() => {
  boxes = new Map();
  requests = 0;
  biggest = 0;
  biggestChange = 0;
  clock = Date.now();
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    requests++;
    biggest = Math.max(biggest, (init.body as Uint8Array).length);
    const { header, payload } = decodeFrame(init.body as Uint8Array);
    const parsed = parseSyncRequest(header, payload.length);
    if (!parsed) return new Response("bad", { status: 400 });
    if (parsed.op === "sync") biggestChange = Math.max(biggestChange, payload.length);
    const { pass, ...rest } = parsed;
    const store = boxes.get(parsed.box) ?? new MemoryBoxStore();
    boxes.set(parsed.box, store);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pass));
    const passHash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const result = handleBox(store, { ...rest, passHash }, payload, {
      now: (clock += 4000),
      newEpoch: () => crypto.randomUUID(),
      wait: 0,
    });
    return new Response(result.frame as Uint8Array<ArrayBuffer>, { status: result.status });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const relay: Relay = (request, payload) => callRelay("https://relay.test", request, payload);

/** A device in memory: what it holds, its sync state and prints. */
class Device {
  data: MergeData;
  state: SyncState;
  prints: Prints = new Map();
  keys!: SyncKeys;
  roster?: SyncDevice["devices"];
  name?: string;

  constructor(code: string, data: Partial<MergeData> = {}) {
    this.data = { ...emptyData(), ...data };
    this.state = { code, epoch: null, since: null, gen: 0, lastSyncAt: null };
  }

  get device(): SyncDevice {
    return {
      // Fresh objects each time, like IndexedDB.
      loadData: async () => structuredClone(this.data),
      saveChanges: async (_before, after) => {
        this.data = structuredClone(after);
      },
      announce: () => {},
      saveState: async (state) => {
        this.state = structuredClone(state);
      },
      loadPrints: async () => new Map(this.prints),
      savePrints: async (prints) => {
        this.prints = new Map(prints);
      },
      ...(this.roster ? { devices: this.roster } : {}),
    };
  }

  async sync() {
    this.keys ??= await deriveKeys(parseCode(this.state.code)!);
    const outcome = await exchange(this.device, relay, this.keys, this.state);
    if (outcome.kind === "ok") this.state = outcome.state;
    return outcome;
  }

  ids(kind: keyof MergeData): string[] {
    return (this.data[kind] as { id: string }[]).map((r) => r.id).sort();
  }
}

/** Syncs until nothing more is sent (a reset asks for a second round). */
async function settle(...devices: Device[]) {
  for (let round = 0; round < 3; round++) for (const d of devices) await d.sync();
}

describe("sync exchange", () => {
  it("brings two devices to the same journal", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("e1", "a1", "En el móvil")],
    });
    const laptop = new Device(code, {
      adventures: [adventure("a2")],
      entries: [entry("e2", "a2", "En el portátil")],
    });

    expect((await phone.sync()).kind).toBe("ok");
    await laptop.sync();
    await phone.sync();
    expect(phone.ids("adventures")).toEqual(["a1", "a2"]);
    expect(laptop.ids("adventures")).toEqual(["a1", "a2"]);
    expect(phone.data.entries.find((e) => e.id === "e2")?.text).toBe("En el portátil");
    expect(laptop.ids("entries")).toEqual(["e1", "e2"]);
  });

  it("sends nothing more once both have everything", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1", { notes: "Pistas", notesUpdatedAt: 50, updatedAt: 5 })],
      entries: [entry("e1", "a1", "Uno")],
    });
    const b = new Device(code, {
      adventures: [adventure("a1", { oracle: "loner", oracleUpdatedAt: 60, updatedAt: 7 })],
    });
    await settle(a, b);
    // Both took the newest of each part of the adventure.
    for (const d of [a, b])
      expect(d.data.adventures[0]).toMatchObject({
        notes: "Pistas",
        oracle: "loner",
        updatedAt: 7,
      });
    const box = [...boxes.values()][0];
    const latest = box!.lastChange();
    const written = box!.rowsWritten;
    await settle(a, b);
    expect(box!.lastChange()).toBe(latest);
    // Asking for what's new writes nothing on the relay.
    expect(box!.rowsWritten).toBe(written);
  });

  it("tells the devices sharing the code their names, without anything new to send", async () => {
    const code = formatCode(newSecret());
    const named = (d: Device, id: string, name: string) => {
      const list: SyncedDevice[][] = [[]];
      d.roster = {
        me: () => ({ id, name: d.name ?? name }),
        load: async () => list[0]!,
        save: async (l) => void (list[0] = l),
      };
      return list;
    };
    const phone = new Device(code, { adventures: [adventure("a1")] });
    const laptop = new Device(code);
    const phoneList = named(phone, "p", "iPhone · app");
    const laptopList = named(laptop, "l", "Windows · Chrome");
    await settle(phone, laptop);
    expect(laptopList[0]!.map((d) => d.name)).toContain("iPhone · app");
    expect(phoneList[0]!.map((d) => d.name)).toContain("Windows · Chrome");
    // Only reading, it says it's there once a day, not each time.
    requests = 0;
    const rows = [...boxes.values()][0]!.rowsWritten;
    await laptop.sync();
    await laptop.sync();
    expect([...boxes.values()][0]!.rowsWritten).toBe(rows);
    // A new name goes with the next exchange.
    laptop.name = "Portátil del salón";
    await laptop.sync();
    await phone.sync();
    expect(phoneList[0]!.find((d) => d.id === "l")?.name).toBe("Portátil del salón");
    // A device that starts from the snapshot knows them too.
    for (let i = 0; i < 105; i++) {
      phone.data.entries = [
        ...phone.data.entries,
        entry(`e${i}`, "a1", `E${i}`, { timestamp: 100 + i }),
      ];
      await phone.sync();
    }
    const tablet = new Device(code);
    const tabletList = named(tablet, "t", "iPad · Safari");
    await tablet.sync();
    expect(tabletList[0]!.map((d) => d.id)).toEqual(expect.arrayContaining(["p", "l"]));
  });

  it("notes when something last came from another device", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, { adventures: [adventure("a1")] });
    await phone.sync();
    await phone.sync();
    // Alone: nothing has ever come in.
    expect(phone.state.othersSeenAt).toBeUndefined();
    const laptop = new Device(code);
    await laptop.sync();
    expect(laptop.state.othersSeenAt).toBeGreaterThan(0);
    laptop.data.entries.push(entry("e1", "a1", "Desde el portátil"));
    await laptop.sync();
    await phone.sync();
    expect(phone.state.othersSeenAt).toBeGreaterThan(0);
  });

  it("makes no request after a change that left nothing to send", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, { adventures: [adventure("a1")] });
    await a.sync();
    requests = 0;
    const quiet = await exchange(a.device, relay, a.keys, a.state, Date.now, { onlyToSend: true });
    expect(quiet).toMatchObject({ kind: "ok", skipped: true });
    expect(requests).toBe(0);
    a.data.entries.push(entry("e1", "a1", "Algo nuevo"));
    const sent = await exchange(a.device, relay, a.keys, a.state, Date.now, { onlyToSend: true });
    expect(sent.kind === "ok" && sent.skipped).toBeFalsy();
    expect(requests).toBe(1);
  });

  it("sends a change prepared ahead the moment the app is left, and takes its answer in", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, { adventures: [adventure("a1")] });
    const laptop = new Device(code);
    await settle(phone, laptop);

    phone.data.entries.push(entry("e1", "a1", "Escrito antes de cerrar"));
    const ready = (await prepareChange(phone.device, phone.keys, phone.state, 60 * 1024))!;
    expect(ready.part.entries.map((e) => e.id)).toEqual(["e1"]);
    // Leaving: sent at once; the exchange after it only takes the answer in.
    requests = 0;
    const inFlight = { change: ready, result: relay(ready.request, ready.op), sentAt: Date.now() };
    const outcome = await exchange(phone.device, relay, phone.keys, phone.state, Date.now, {
      inFlight,
    });
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") phone.state = outcome.state;
    expect(requests).toBe(1);
    // It's known to be sent: nothing more goes.
    expect(
      await exchange(phone.device, relay, phone.keys, phone.state, Date.now, { onlyToSend: true }),
    ).toMatchObject({ skipped: true });
    await laptop.sync();
    expect(laptop.ids("entries")).toEqual(["e1"]);
  });

  it("sends a prepared change again if the app closed before its answer, and nothing doubles", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, { adventures: [adventure("a1")] });
    const laptop = new Device(code);
    await settle(phone, laptop);
    phone.data.entries.push(entry("e1", "a1", "Escrito antes de cerrar"));
    const ready = (await prepareChange(phone.device, phone.keys, phone.state, 60 * 1024))!;
    // Sent on leaving, and the page was gone before the answer: nothing taken in.
    await relay(ready.request, ready.op);
    await laptop.sync();
    expect(laptop.ids("entries")).toEqual(["e1"]);
    // Opened again: it doesn't know it went, so it goes again; harmless.
    await settle(phone, laptop);
    expect(laptop.ids("entries")).toEqual(["e1"]);
    expect(phone.ids("entries")).toEqual(["e1"]);
  });

  it("doesn't read an answer held up in the background as a clock off", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, { adventures: [adventure("a1")] });
    await phone.sync();
    phone.data.entries.push(entry("e1", "a1", "Escrito antes de cerrar"));
    const ready = (await prepareChange(phone.device, phone.keys, phone.state, 60 * 1024))!;
    // Sent ten minutes ago, the page frozen since: the answer is taken in now.
    const inFlight = {
      change: ready,
      result: relay(ready.request, ready.op),
      sentAt: Date.now() - 10 * 60_000,
    };
    const outcome = await exchange(phone.device, relay, phone.keys, phone.state, Date.now, {
      inFlight,
    });
    expect(outcome).toMatchObject({ kind: "ok", skew: 0 });
  });

  it("prepares nothing when there's nothing to send, or it isn't a small change", async () => {
    const code = formatCode(newSecret());
    const phone = new Device(code, { adventures: [adventure("a1")] });
    // Never synced: the first upload goes the usual way.
    expect(
      await prepareChange(
        phone.device,
        (phone.keys ??= await deriveKeys(parseCode(code)!)),
        phone.state,
        60 * 1024,
      ),
    ).toBeNull();
    await phone.sync();
    expect(await prepareChange(phone.device, phone.keys, phone.state, 60 * 1024)).toBeNull();
    // Text that doesn't compress, past what a request on leaving may carry.
    const noise = Array.from(crypto.getRandomValues(new Uint8Array(4096)), (b) =>
      b.toString(36),
    ).join("");
    phone.data.entries.push(entry("e1", "a1", noise));
    expect(await prepareChange(phone.device, phone.keys, phone.state, 1024)).toBeNull();
    expect(await prepareChange(phone.device, phone.keys, phone.state, 60 * 1024)).not.toBeNull();
  });

  it("carries edits and deletions, and deleted things don't come back", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("e1", "a1", "Primera"), entry("e2", "a1", "Segunda")],
    });
    const b = new Device(code);
    await settle(a, b);

    b.data.entries = b.data.entries.map((e) =>
      e.id === "e1" ? { ...e, text: "Primera, corregida", editedAt: 99 } : e,
    );
    a.data.entries = a.data.entries.filter((e) => e.id !== "e2");
    a.data.deleted = [{ id: "e2", at: Date.now() }];
    await settle(a, b);

    for (const d of [a, b]) {
      expect(d.ids("entries")).toEqual(["e1"]);
      expect(d.data.entries[0]!.text).toBe("Primera, corregida");
    }
  });

  it("an undone deletion brings it back everywhere, also after it travelled", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("e1", "a1", "Primera")],
    });
    const b = new Device(code);
    await settle(a, b);
    const kept = a.data.entries;
    // Deleted, and sent on leaving with the page gone before the answer.
    a.data.entries = [];
    a.data.deleted = [{ id: "e1", at: Date.now() - 1000 }];
    const ready = (await prepareChange(a.device, a.keys, a.state, 60 * 1024))!;
    await relay(ready.request, ready.op);
    await b.sync();
    expect(b.ids("entries")).toEqual([]);
    // Back in the app, "Undo".
    a.data.entries = kept;
    a.data.deleted = [{ id: "e1", restoredAt: Date.now() }];
    await settle(a, b);
    for (const d of [a, b]) expect(d.ids("entries")).toEqual(["e1"]);
    const c = new Device(code);
    await c.sync();
    expect(c.ids("entries")).toEqual(["e1"]);
  });

  it("an edit made while another device deletes and undoes ends the same on both", async () => {
    const code = formatCode(newSecret());
    const original = entry("e1", "a1", "Primera");
    const a = new Device(code, { adventures: [adventure("a1")], entries: [original] });
    const b = new Device(code);
    await settle(a, b);
    b.data.entries = [];
    b.data.deleted = [{ id: "e1", at: Date.now() - 1000 }];
    await b.sync();
    a.data.entries = [{ ...original, text: "Editada", editedAt: 99 }];
    b.data.entries = [original];
    b.data.deleted = [{ id: "e1", restoredAt: Date.now() }];
    await settle(a, b);
    for (const d of [a, b]) expect(d.data.entries.map((e) => e.text)).toEqual(["Editada"]);
    // And then it's quiet.
    const box = [...boxes.values()][0]!;
    const latest = box.lastChange();
    await settle(a, b);
    expect(box.lastChange()).toBe(latest);
  });

  it("sends an undo and a name again to a device that shows it left them out", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1", { name: "Nueva", nameUpdatedAt: 50, updatedAt: 50 })],
      entries: [entry("e1", "a1", "Deshecha")],
      deleted: [{ id: "e1", restoredAt: Date.now() }],
    });
    await a.sync();
    // The relay's copy folded by an app from before: neither is in it.
    const box = [...boxes.values()][0]!;
    const upto = box.lastChange()!;
    box.deleteChangesUpTo(upto);
    box.setMeta({ ...box.meta()!, upto });
    // That device, updated: it starts over with what it had.
    const b = new Device(code, {
      adventures: [adventure("a1", { name: "Vieja", updatedAt: 99 })],
      deleted: [{ id: "e1", at: Date.now() - 1000 }],
    });
    await settle(b, a);
    for (const d of [a, b]) {
      expect(d.data.adventures[0]!.name).toBe("Nueva");
      expect(d.ids("entries")).toEqual(["e1"]);
    }
    const latest = box.lastChange();
    await settle(a, b);
    expect(box.lastChange()).toBe(latest);
  });

  it("doesn't go back and forth over a tie", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, { adventures: [adventure("a1", { name: "Una" })] });
    const b = new Device(code, { adventures: [adventure("a1", { name: "Otra" })] });
    await settle(a, b);
    const box = [...boxes.values()][0]!;
    const latest = box.lastChange();
    await settle(a, b);
    expect(box.lastChange()).toBe(latest);
  });

  it("a backup in place of everything replaces every device's data", async () => {
    const code = formatCode(newSecret());
    const table = (name: string, updatedAt: number) => ({
      id: "t1",
      name,
      description: "",
      dice: "d6" as const,
      entries: [],
      createdAt: 1,
      updatedAt,
    });
    const roll = (extra: object) =>
      ({
        kind: "dados",
        id: "r1",
        timestamp: 5,
        text: "d6 -> 3",
        favorite: false,
        ...extra,
      }) as HistoryEntry;
    // The other device's clock is ahead: its dates are past this one's now.
    const ahead = Date.now() + 60_000;
    const backup: MergeData = {
      ...emptyData(),
      adventures: [adventure("same"), adventure("a1", { name: "Antes", notes: "viejas" })],
      entries: [entry("e1", "a1", "Antes"), entry("back", "a1", "Borrada después")],
      customTables: [table("Antes", 1)],
      history: [roll({})],
    };
    const a = new Device(code, {
      adventures: [
        adventure("same"),
        adventure("later"),
        adventure("a1", {
          name: "Después",
          nameUpdatedAt: ahead,
          updatedAt: ahead,
          status: "archived",
          statusUpdatedAt: ahead,
          notes: "nuevas",
          notesUpdatedAt: ahead,
          oracle: "loner",
          oracleUpdatedAt: ahead,
          gameDice: { ids: ["d20"], updatedAt: ahead },
          descriptions: { "npc:odile": { text: "Posadera", updatedAt: ahead } },
        }),
      ],
      entries: [
        entry("e1", "a1", "Después", { editedAt: ahead }),
        entry("e2", "a1", "Escrita después"),
        entry("e3", "later", "En otra"),
      ],
      customTables: [table("Después", ahead)],
      history: [roll({ favorite: true, favoriteUpdatedAt: ahead, adventureId: "later" })],
      deleted: [{ id: "back", at: ahead }],
    });
    const b = new Device(code);
    await settle(a, b);
    expect(b.ids("adventures")).toEqual(["a1", "later", "same"]);
    // Not sent yet when the backup is restored: it's added to it.
    b.data.entries.push(entry("unsent", "a1", "Sin conexión"));

    a.data = replacementFor(a.data, backup);
    a.prints = new Map();
    a.state = { ...a.state, epoch: null, since: null, gen: 0 };
    await settle(a, b);
    const c = new Device(code);
    await settle(c);
    for (const d of [a, b, c]) {
      const data = normalizeMergeData(d.data);
      expect(d.ids("adventures")).toEqual(["a1", "same"]);
      expect(d.ids("entries")).toEqual(["back", "e1", "unsent"]);
      expect(data.entries.find((e) => e.id === "e1")!.text).toBe("Antes");
      const a1 = data.adventures.find((x) => x.id === "a1")!;
      expect(a1).toMatchObject({ name: "Antes", status: "ongoing", notes: "viejas" });
      expect(a1.oracle).toBeUndefined();
      expect(a1.gameDice?.ids).toBeNull();
      expect(a1.descriptions?.["npc:odile"]).toBeUndefined();
      expect(data.customTables[0]!.name).toBe("Antes");
      expect(data.history[0]!.favorite).toBe(false);
      expect(data.history[0]!.adventureId).toBeUndefined();
    }
    const box = [...boxes.values()][0]!;
    const latest = box.lastChange();
    await settle(a, b);
    expect(box.lastChange()).toBe(latest);
  });

  it("devices end the same whatever they do, a replacement in between too", async () => {
    let time = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (time += 7));
    try {
      for (let seed = 1; seed <= 150; seed++) {
        let state = seed * 7919;
        const random = (n: number) => {
          state = (state * 1103515245 + 12345) % 2 ** 31;
          return Math.floor((state / 2 ** 31) * n);
        };
        const code = formatCode(newSecret());
        const devices = [new Device(code), new Device(code), new Device(code)];
        const undo = new Map<Device, JournalEntry>();
        let next = 0;
        let backup: MergeData | null = null;
        const act = (d: Device) => {
          const { data } = d;
          const a = data.adventures[random(data.adventures.length)];
          const e = data.entries[random(data.entries.length)];
          const now = Date.now();
          switch (random(9)) {
            case 0:
              data.adventures.push(adventure(`a${next++}`, { createdAt: now, updatedAt: now }));
              break;
            case 1:
              if (a) Object.assign(a, { name: `n${next++}`, nameUpdatedAt: now, updatedAt: now });
              break;
            case 2:
              if (a)
                a.descriptions = {
                  ...a.descriptions,
                  [`k${random(3)}`]: { text: `d${next++}`, updatedAt: now },
                };
              break;
            case 3:
              if (e) Object.assign(e, { text: `t${next++}`, editedAt: now });
              break;
            case 4: {
              if (!e) break;
              undo.set(d, e);
              data.entries = data.entries.filter((x) => x !== e);
              data.deleted = [...data.deleted.filter((x) => x.id !== e.id), { id: e.id, at: now }];
              break;
            }
            case 5: {
              const back = undo.get(d);
              undo.delete(d);
              if (!back || data.entries.some((x) => x.id === back.id)) break;
              if (!data.adventures.some((x) => x.id === back.adventureId)) break;
              data.entries.push({ ...back, editedAt: now });
              data.deleted = data.deleted.filter((x) => x.id !== back.id);
              data.deleted.push({ id: back.id, restoredAt: now });
              break;
            }
            case 6: {
              if (!a || random(3)) break;
              const ids = [
                a.id,
                ...data.entries.filter((x) => x.adventureId === a.id).map((x) => x.id),
              ];
              data.adventures = data.adventures.filter((x) => x !== a);
              data.entries = data.entries.filter((x) => x.adventureId !== a.id);
              data.deleted = data.deleted.filter((x) => !ids.includes(x.id));
              data.deleted.push(...ids.map((id) => ({ id, at: now })));
              break;
            }
            default:
              if (a) {
                data.entries.push(entry(`e${next}`, a.id, `t${next++}`, { timestamp: now }));
                a.updatedAt = now;
              }
          }
        };
        const content = (d: Device) => {
          const data = normalizeMergeData(structuredClone(d.data));
          return {
            adventures: data.adventures
              .map((x) => [x.id, x.name, x.descriptions ?? {}])
              .sort((x, y) => (x[0]! < y[0]! ? -1 : 1)),
            entries: data.entries
              .map((x) => [x.id, x.text])
              .sort((x, y) => (x[0]! < y[0]! ? -1 : 1)),
          };
        };
        const play = async () => {
          for (let step = 0; step < 25; step++) {
            const d = devices[random(3)]!;
            if (random(4)) act(d);
            else await d.sync();
            if (step === 8) backup = structuredClone(devices[0]!.data);
          }
        };
        await play();
        // Everything sent, though not all of it received by the first one.
        for (const d of devices.toReversed()) await d.sync();
        const [first] = devices as [Device];
        await first.sync();
        first.data = replacementFor(first.data, structuredClone(backup!));
        first.prints = new Map();
        first.state = { ...first.state, epoch: null, since: null, gen: 0 };
        await settle(...devices);
        await settle(...devices);
        const wanted = new Device(code, structuredClone(backup!));
        const late = new Device(code);
        await settle(late);
        const shown = (d: Device) => {
          const { adventures, entries } = content(d);
          return {
            adventures: adventures.map(([id, name, descriptions]) => [
              id,
              name,
              Object.fromEntries(
                Object.entries(descriptions as Record<string, { text: string }>).map(([k, v]) => [
                  k,
                  v.text,
                ]),
              ),
            ]),
            entries,
          };
        };
        for (const d of [...devices, late])
          expect(shown(d), `seed ${seed}, replaced`).toEqual(shown(wanted));
        await play();
        await settle(...devices);
        await settle(...devices);
        for (const d of devices) expect(content(d), `seed ${seed}, after`).toEqual(content(first));
      }
    } finally {
      vi.restoreAllMocks();
    }
  }, 60_000);

  it("folds many changes into a snapshot that a new device starts from", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, { adventures: [adventure("a1")] });
    await a.sync();
    for (let i = 0; i < 105; i++) {
      a.data.entries = [
        ...a.data.entries,
        entry(`e${i}`, "a1", `Entrada ${i}`, { timestamp: 100 + i }),
      ];
      await a.sync();
    }
    const box = [...boxes.values()][0];
    expect(box!.meta()!.gen).toBeGreaterThan(0);
    expect(box!.changeStatsAfter(box!.meta()!.upto).count).toBeLessThan(100);
    const c = new Device(code);
    await c.sync();
    expect(c.ids("entries")).toHaveLength(105);
  });

  it("sends a big first upload in parts", async () => {
    const code = formatCode(newSecret());
    const count = RECORDS_PER_PART * 2 + 10;
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: Array.from({ length: count }, (_, i) => entry(`e${i}`, "a1", `Entrada ${i}`)),
    });
    requests = 0;
    await a.sync();
    // Three parts, each a change of its own.
    expect(requests).toBe(3);
    const b = new Device(code);
    await b.sync();
    expect(b.ids("entries")).toHaveLength(count);
  });

  it("splits a part whose sealed bytes don't fit in the relay's row", async () => {
    const code = formatCode(newSecret());
    // Text that barely compresses: 60 entries of 64 kB.
    const noise = () =>
      btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(48 * 1024))));
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: Array.from({ length: 60 }, (_, i) => entry(`e${i}`, "a1", noise())),
    });
    expect((await a.sync()).kind).toBe("ok");
    expect(requests).toBeGreaterThan(1);
    expect(biggestChange).toBeLessThanOrEqual(MAX_PART_BYTES);
    const b = new Device(code);
    await b.sync();
    expect(b.ids("entries")).toEqual(a.ids("entries"));
  });

  it("starts over with a box made again (it expired)", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("e1", "a1", "Uno")],
    });
    await a.sync();
    for (const box of boxes.values()) box.wipe();
    const outcome = await a.sync();
    expect(outcome).toMatchObject({ kind: "ok", followUp: true });
    await a.sync();
    const b = new Device(code);
    await b.sync();
    expect(b.ids("entries")).toEqual(["e1"]);
  });

  it("asks before merging on a device unsynced for most of a year", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("old", "a1", "Vieja")],
    });
    const b = new Device(code);
    await settle(a, b);
    // On A, "old" is deleted; B sleeps in a drawer for a year.
    a.data.entries = [entry("new", "a1", "Nueva")];
    a.data.deleted = [{ id: "old", at: Date.now() }];
    await a.sync();
    b.state = { ...b.state, lastSyncAt: Date.now() - STALE_AFTER - 1000 };

    expect(await b.sync()).toMatchObject({ kind: "stale" });
    expect(b.ids("entries")).toEqual(["old"]);

    b.state = { ...b.state, staleChoice: "server" };
    expect((await b.sync()).kind).toBe("ok");
    expect(b.ids("entries")).toEqual(["new"]);
    expect(b.state.staleChoice).toBeUndefined();
  });

  it("doesn't empty a device that chose the server's copy when there's none left", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, {
      adventures: [adventure("a1")],
      entries: [entry("e1", "a1", "Lo único que queda")],
    });
    await a.sync();
    for (const box of boxes.values()) box.wipe();
    a.state = { ...a.state, staleChoice: "server" };
    expect((await a.sync()).kind).toBe("ok");
    expect(a.ids("entries")).toEqual(["e1"]);
    expect(a.state.staleChoice).toBeUndefined();
    const b = new Device(code);
    await b.sync();
    expect(b.ids("entries")).toEqual(["e1"]);
  });

  it("stops before merging what a newer app wrote", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, { adventures: [adventure("a1")] });
    await a.sync();
    const { seal } = await import("./syncCrypto");
    const sealed = await seal(a.keys, "op", {
      v: 999,
      data: { adventures: [adventure("future")] },
    });
    const store = [...boxes.values()][0];
    store!.appendChange((store!.lastChange() ?? 0) + 1, Date.now(), sealed);
    const b = new Device(code);
    expect(await b.sync()).toMatchObject({ kind: "problem", reason: "update" });
    expect(b.data.adventures).toEqual([]);
  });

  it("says when the box was closed", async () => {
    const code = formatCode(newSecret());
    const a = new Device(code, { adventures: [adventure("a1")] });
    await a.sync();
    const keys = await deriveKeys(parseCode(code)!);
    await relay({ v: 1, op: "close", box: keys.box, pass: keys.pass });
    expect(await a.sync()).toMatchObject({ kind: "failed", error: "closed" });
  });

  it(
    "carries years of play, within the relay's limits, and then only what changed",
    { timeout: 120_000 },
    async () => {
      const data = yearsOfPlay();
      const counts = `${data.entries!.length} entries, ${data.history!.length} rolls`;
      const code = formatCode(newSecret());
      const phone = new Device(code, data);
      const laptop = new Device(code);

      let started = performance.now();
      expect((await phone.sync()).kind).toBe("ok");
      const upload = performance.now() - started;
      expect(biggest).toBeLessThanOrEqual(MAX_REQUEST_BYTES + 16 * 1024);
      const box = [...boxes.values()][0];
      const stored = box!.meta()!.snapshotBytes + box!.changeStatsAfter(box!.meta()!.upto).bytes;
      expect(stored).toBeLessThan(MAX_BOX_BYTES / 4);

      started = performance.now();
      expect((await laptop.sync()).kind).toBe("ok");
      const download = performance.now() - started;
      for (const kind of ["history", "adventures", "entries"] as const)
        expect(laptop.ids(kind)).toEqual(phone.ids(kind));
      expect(laptop.data.entries.find((e) => e.id === "big-e4321")).toEqual(
        phone.data.entries.find((e) => e.id === "big-e4321"),
      );

      // A normal day after that: one entry written, and only it travels.
      phone.data.entries.push(entry("fresh", "big", "Una entrada más."));
      requests = 0;
      biggest = 0;
      started = performance.now();
      await phone.sync();
      const steady = performance.now() - started;
      expect(requests).toBe(1);
      expect(biggest).toBeLessThan(2048);
      await laptop.sync();
      expect(laptop.data.entries.some((e) => e.id === "fresh")).toBe(true);

      console.log(
        `Years of play: ${counts}; ` +
          `${Math.round(stored / 1024)} KB on the relay; first upload ${Math.round(upload)} ms, ` +
          `download ${Math.round(download)} ms, an exchange after one change ${Math.round(steady)} ms`,
      );
    },
  );
});

/** Like e2e/volume.perf.ts: years of play, with words varied enough to compress like real writing. */
function yearsOfPlay(): Partial<MergeData> {
  let seed = 42;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const syllables = [
    "la",
    "ber",
    "tro",
    "mi",
    "son",
    "cal",
    "de",
    "ra",
    "go",
    "ne",
    "vi",
    "sa",
    "lu",
    "ter",
    "pon",
    "es",
    "quin",
    "dor",
  ];
  const word = () =>
    Array.from(
      { length: 1 + Math.floor(random() * 3) },
      () => syllables[Math.floor(random() * syllables.length)],
    ).join("");
  const sentence = (words: number) => Array.from({ length: words }, word).join(" ");
  const adventures: Adventure[] = [];
  const entries: JournalEntry[] = [];
  const history: HistoryEntry[] = [];
  let clock = Date.now() - 3 * 365 * 24 * 60 * 60 * 1000;
  const add = (id: string, count: number) => {
    adventures.push(
      adventure(id, { name: sentence(3), createdAt: clock, updatedAt: clock, notes: sentence(60) }),
    );
    for (let i = 0; i < count; i++) {
      clock += 60_000;
      if (i % 10 === 3) {
        const white = 1 + Math.floor(random() * 6);
        const black = 1 + Math.floor(random() * 6);
        history.push({
          kind: "oraculo",
          id: `${id}-r${i}`,
          timestamp: clock,
          question: sentence(6),
          likelihood: "equilibrado",
          white: { color: "blanco", rolls: [white], kept: white },
          black: { color: "negro", rolls: [black], kept: black },
          answer: white === black ? "contradiccion" : white > black ? "si" : "no",
          qualifier: null,
          favorite: false,
        });
        entries.push(
          entry(`${id}-e${i}`, id, `Recluse ${white}/${black} -> Sí`, {
            kind: "roll",
            timestamp: clock,
            linkedRollId: `${id}-r${i}`,
          }),
        );
      } else
        entries.push(
          entry(`${id}-e${i}`, id, sentence(8 + Math.floor(random() * 40)), { timestamp: clock }),
        );
    }
  };
  add("big", 5000);
  add("unsplit", 2000);
  for (let a = 0; a < 20; a++) add(`adv${a}`, 200);
  while (history.length < 10_000) {
    clock += 60_000;
    const i = history.length;
    history.push({
      kind: "tabla",
      id: `t${i}`,
      timestamp: clock,
      tableId: "accion",
      tableName: "Acción",
      rolls: [1 + (i % 6)],
      total: 1 + (i % 6),
      resultText: sentence(2),
      favorite: false,
    });
  }
  return { adventures, entries, history };
}
