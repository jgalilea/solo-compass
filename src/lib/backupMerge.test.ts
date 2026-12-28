import { describe, expect, it } from "vitest";
import { mergeData, type MergeData } from "./backupMerge";
import type { Adventure } from "./journal";
import type { JournalEntry } from "./lonelog";
import type { HistoryEntry } from "./history";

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
const roll = (id: string, timestamp: number) =>
  ({ id, timestamp, kind: "tabla" }) as unknown as HistoryEntry;
const data = (d: Partial<MergeData>): MergeData => ({
  history: [],
  adventures: [],
  entries: [],
  customTables: [],
  savedRolls: [],
  generators: [],
  deleted: [],
  ...d,
});

describe("mergeData", () => {
  it("keeps what's only on either side", () => {
    const merged = mergeData(
      data({
        adventures: [adventure("a")],
        entries: [entry("e1", "a", "phone")],
        history: [roll("r1", 5)],
      }),
      data({
        adventures: [adventure("a"), adventure("b")],
        entries: [entry("e2", "a", "pc"), entry("e3", "b", "pc")],
        history: [roll("r2", 9)],
      }),
    );
    expect(merged.adventures.map((a) => a.id)).toEqual(["a", "b"]);
    expect(merged.entries.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(merged.history.map((h) => h.id)).toEqual(["r2", "r1"]);
  });

  it("the newer change wins: entry edits, adventures and their notes apart", () => {
    const merged = mergeData(
      data({
        adventures: [
          adventure("a", { name: "Old", updatedAt: 1, notes: "new notes", notesUpdatedAt: 50 }),
        ],
        entries: [entry("e1", "a", "edited here", { editedAt: 30 })],
      }),
      data({
        adventures: [
          adventure("a", {
            name: "Renamed",
            updatedAt: 40,
            notes: "old notes",
            notesUpdatedAt: 20,
          }),
        ],
        entries: [entry("e1", "a", "edited there", { editedAt: 20 })],
      }),
    );
    expect(merged.adventures[0]).toMatchObject({ name: "Renamed", notes: "new notes" });
    expect(merged.entries[0]!.text).toBe("edited here");
  });

  it("the oracle picked last wins, whichever side was edited later", () => {
    const merged = mergeData(
      data({
        adventures: [
          adventure("a", { name: "Renamed", updatedAt: 40, oracle: "loner", oracleUpdatedAt: 5 }),
        ],
      }),
      data({
        adventures: [
          adventure("a", { name: "Old", updatedAt: 1, oracle: "ironsworn", oracleUpdatedAt: 9 }),
        ],
      }),
    );
    expect(merged.adventures[0]).toMatchObject({
      name: "Renamed",
      oracle: "ironsworn",
      oracleUpdatedAt: 9,
    });
    // Only one side has picked one: it stays.
    const one = mergeData(
      data({ adventures: [adventure("a", { updatedAt: 9 })] }),
      data({ adventures: [adventure("a", { oracle: "opse", oracleUpdatedAt: 2 })] }),
    );
    expect(one.adventures[0]!.oracle).toBe("opse");
  });

  it("the game table's dice and tables: each the one picked last", () => {
    const merged = mergeData(
      data({
        adventures: [
          adventure("a", {
            gameDice: { ids: ["d20"], updatedAt: 9 },
            gameTables: { ids: ["x"], updatedAt: 1 },
          }),
        ],
      }),
      data({
        adventures: [
          adventure("a", {
            gameDice: { ids: ["d6"], updatedAt: 3 },
            gameTables: { ids: null, updatedAt: 7 },
          }),
        ],
      }),
    );
    expect(merged.adventures[0]).toMatchObject({
      gameDice: { ids: ["d20"] },
      gameTables: { ids: null },
    });
  });

  it("each description apart: the newer wins, and what's only on one side stays", () => {
    const merged = mergeData(
      data({
        adventures: [
          adventure("a", {
            descriptions: {
              "npc:bram": { text: "new", updatedAt: 9 },
              "npc:odile": { text: "mine", updatedAt: 1 },
            },
          }),
        ],
      }),
      data({
        adventures: [
          adventure("a", {
            descriptions: {
              "npc:bram": { text: "old", updatedAt: 3 },
              "place:mill": { text: "theirs", updatedAt: 2 },
            },
          }),
        ],
      }),
    );
    expect(merged.adventures[0]!.descriptions).toEqual({
      "npc:bram": { text: "new", updatedAt: 9 },
      "npc:odile": { text: "mine", updatedAt: 1 },
      "place:mill": { text: "theirs", updatedAt: 2 },
    });
  });

  it("notes from before they had a date aren't lost to empty ones", () => {
    const merged = mergeData(
      data({ adventures: [adventure("a")] }),
      data({ adventures: [adventure("a", { notes: "x" })] }),
    );
    expect(merged.adventures[0]!.notes).toBe("x");
  });

  it("what either side deleted stays deleted, with its adventure's entries", () => {
    const merged = mergeData(
      data({
        adventures: [adventure("a")],
        entries: [entry("e1", "a", "1"), entry("e2", "a", "2")],
        deleted: [{ id: "e2", at: 5 }],
      }),
      data({
        adventures: [adventure("a"), adventure("b")],
        entries: [entry("e1", "a", "1"), entry("e2", "a", "2"), entry("e3", "b", "3")],
        history: [roll("r1", 1)],
        deleted: [
          { id: "b", at: 7 },
          { id: "r1", at: 7 },
        ],
      }),
    );
    expect(merged.adventures.map((a) => a.id)).toEqual(["a"]);
    expect(merged.entries.map((e) => e.id)).toEqual(["e1"]);
    expect(merged.history).toEqual([]);
    // e3 too, with a mark of its own: it was in the adventure deleted.
    expect(merged.deleted.map((d) => d.id).sort()).toEqual(["b", "e2", "e3", "r1"]);
  });
});

describe("mergeData: saved rolls", () => {
  const saved = (id: string, name: string, updatedAt: number) => ({
    id,
    name,
    formula: "4dF+2",
    favorite: false,
    createdAt: 1,
    updatedAt,
  });
  it("joins them by id, the newer edit wins, and deleted ones stay deleted", () => {
    const merged = mergeData(
      data({ savedRolls: [saved("s1", "Athletics", 5), saved("s2", "Fight", 1)] }),
      data({
        savedRolls: [saved("s1", "Athletics +3", 9), saved("s3", "Notice", 1)],
        deleted: [{ id: "s2", at: 2 }],
      }),
    );
    expect(merged.savedRolls.map((r) => [r.id, r.name])).toEqual([
      ["s1", "Athletics +3"],
      ["s3", "Notice"],
    ]);
  });
});

describe("mergeData: generators", () => {
  const gen = (id: string, name: string, updatedAt: number) => ({
    id,
    name,
    tableIds: ["tipo-lugar", "estado-lugar"],
    createdAt: 1,
    updatedAt,
  });
  it("joins them by id, the newer edit wins, and deleted ones stay deleted", () => {
    const merged = mergeData(
      data({ generators: [gen("g1", "Place", 5), gen("g2", "NPC", 1)] }),
      data({
        generators: [gen("g1", "New place", 9), gen("g3", "Encounter", 1)],
        deleted: [{ id: "g2", at: 2 }],
      }),
    );
    expect(merged.generators.map((g) => [g.id, g.name])).toEqual([
      ["g1", "New place"],
      ["g3", "Encounter"],
    ]);
  });

  it("a name, a status and a star go by their own dates, not by who played last", () => {
    const here = adventure("a", {
      name: "Renamed",
      nameUpdatedAt: 10,
      status: "archived",
      statusUpdatedAt: 11,
      favorite: true,
      favoriteUpdatedAt: 12,
      updatedAt: 11,
    });
    const there = adventure("a", { name: "Old", updatedAt: 99 });
    for (const [mine, theirs] of [
      [here, there],
      [there, here],
    ] as const) {
      const [merged] = mergeData(
        data({ adventures: [mine] }),
        data({ adventures: [theirs] }),
      ).adventures;
      expect(merged).toMatchObject({
        name: "Renamed",
        status: "archived",
        favorite: true,
        updatedAt: 99,
      });
    }
  });

  it("a roll's star changed last wins", () => {
    const starred = { ...roll("r1", 5), favorite: true, favoriteUpdatedAt: 20 };
    const plain = { ...roll("r1", 5), favorite: false };
    const merged = (a: HistoryEntry, b: HistoryEntry) =>
      mergeData(data({ history: [a] }), data({ history: [b] })).history[0]!.favorite;
    expect(merged(plain, starred)).toBe(true);
    expect(merged(starred, plain)).toBe(true);
    expect(merged(starred, { ...plain, favoriteUpdatedAt: 30 })).toBe(false);
  });

  it("an undone deletion beats the deletion it undid, and a later one beats it", () => {
    const side = (d: Partial<MergeData>) => data({ adventures: [adventure("a")], ...d });
    const back = side({
      entries: [entry("e1", "a", "x")],
      deleted: [{ id: "e1", restoredAt: 20 }],
    });
    const gone = (at: number) => side({ deleted: [{ id: "e1", at }] });
    expect(mergeData(back, gone(10)).entries).toHaveLength(1);
    expect(mergeData(gone(10), back).entries).toHaveLength(1);
    expect(mergeData(back, gone(30)).entries).toHaveLength(0);
  });
});
