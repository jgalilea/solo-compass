/**
 * Merges two copies of the app's data (this device's and a backup from
 * another one) instead of replacing one with the other, so you can play
 * on a phone and a computer and carry the backup between them without
 * losing what was done on either side.
 *
 * - Everything is matched by id (entries, adventures, rolls and tables
 *   all have one): what's only on one side is kept.
 * - When both have the same item, the newer change wins: an entry's
 *   last edit, an adventure's last update (its name, status, star and
 *   notes separately, each by its own date, and each description too),
 *   a table's or a saved roll's last update. A history roll doesn't
 *   change but for its star, so otherwise this device's copy stays.
 * - What either side deleted stays deleted (deletions.ts), unless that
 *   was undone later: an adventure deleted on one device takes its
 *   entries with it.
 *
 * Pure, so it's tested on its own; backup.ts reads and saves.
 */

import type { CustomTable } from "./customTables";
import type { SavedRoll } from "./savedRolls";
import type { Generator } from "./generators";
import { isDeletion, markedAt, newerDeletion, type Deletion } from "./deletions";
import type { HistoryEntry } from "./history";
import type { Adventure } from "./journal";
import type { JournalEntry } from "./lonelog";

export interface MergeData {
  history: HistoryEntry[];
  adventures: Adventure[];
  entries: JournalEntry[];
  customTables: CustomTable[];
  savedRolls: SavedRoll[];
  generators: Generator[];
  deleted: Deletion[];
}

/** Both lists by id; `pick` chooses when an id is on both sides (local first). */
function unionById<T extends { id: string }>(
  local: T[],
  incoming: T[],
  pick: (local: T, incoming: T) => T,
): T[] {
  const byId = new Map(local.map((x) => [x.id, x]));
  for (const item of incoming) {
    const mine = byId.get(item.id);
    byId.set(item.id, mine ? pick(mine, item) : item);
  }
  return [...byId.values()];
}

const newest = <T extends { updatedAt: number }>(mine: T, theirs: T): T =>
  theirs.updatedAt > mine.updatedAt ? theirs : mine;

function mergeAdventure(mine: Adventure, theirs: Adventure): Adventure {
  const base = newest(mine, theirs);
  /** Whose is the newest of a part that carries its own date (undated on both: the base's). */
  const by = (date: "nameUpdatedAt" | "statusUpdatedAt" | "favoriteUpdatedAt") => {
    const diff = (theirs[date] ?? 0) - (mine[date] ?? 0);
    return diff === 0 ? base : diff > 0 ? theirs : mine;
  };
  // Every entry written moves updatedAt: a name, a status or a star
  // goes by its own date, or playing on another device would undo it.
  const name = by("nameUpdatedAt");
  const status = by("statusUpdatedAt");
  const favorite = by("favoriteUpdatedAt");
  const mineAt = mine.notesUpdatedAt ?? 0;
  const theirsAt = theirs.notesUpdatedAt ?? 0;
  // Notes from before they had a date: better some than none.
  const notes =
    theirsAt > mineAt || (theirsAt === mineAt && !mine.notes && theirs.notes) ? theirs : mine;
  const since = Math.max(mine.descriptionsSince ?? 0, theirs.descriptionsSince ?? 0);
  const descriptions: NonNullable<Adventure["descriptions"]> = {};
  for (const [key, d] of [mine, theirs].flatMap((a) => Object.entries(a.descriptions ?? {}))) {
    if (d.updatedAt >= since && d.updatedAt > (descriptions[key]?.updatedAt ?? -1))
      descriptions[key] = d;
  }
  // The oracle picked last, on either device; the game table's dice and tables, each the same way.
  const oracle = (theirs.oracleUpdatedAt ?? 0) > (mine.oracleUpdatedAt ?? 0) ? theirs : mine;
  const gameDice =
    (theirs.gameDice?.updatedAt ?? 0) > (mine.gameDice?.updatedAt ?? 0)
      ? theirs.gameDice
      : mine.gameDice;
  const gameTables =
    (theirs.gameTables?.updatedAt ?? 0) > (mine.gameTables?.updatedAt ?? 0)
      ? theirs.gameTables
      : mine.gameTables;
  return {
    ...base,
    name: name.name,
    nameUpdatedAt: name.nameUpdatedAt,
    status: status.status,
    statusUpdatedAt: status.statusUpdatedAt,
    favorite: favorite.favorite,
    favoriteUpdatedAt: favorite.favoriteUpdatedAt,
    notes: notes.notes,
    notesUpdatedAt: notes.notesUpdatedAt,
    descriptions: Object.keys(descriptions).length ? descriptions : undefined,
    descriptionsSince: since || undefined,
    // None, if that's what's newest (a backup from before it had one).
    oracle: oracle.oracle,
    oracleUpdatedAt: oracle.oracleUpdatedAt,
    ...(gameDice ? { gameDice } : {}),
    ...(gameTables ? { gameTables } : {}),
  };
}

function mergeEntry(mine: JournalEntry, theirs: JournalEntry): JournalEntry {
  return (theirs.editedAt ?? theirs.timestamp) > (mine.editedAt ?? mine.timestamp) ? theirs : mine;
}

function mergeRoll(mine: HistoryEntry, theirs: HistoryEntry): HistoryEntry {
  // The adventure it was given last; undated on both, one is better than none (a free roll logged since).
  const moved = (theirs.adventureUpdatedAt ?? 0) - (mine.adventureUpdatedAt ?? 0);
  const given = moved > 0 || (moved === 0 && !mine.adventureId && !!theirs.adventureId);
  const starred = (theirs.favoriteUpdatedAt ?? 0) > (mine.favoriteUpdatedAt ?? 0);
  if (!given && !starred) return mine;
  return {
    ...mine,
    ...(given
      ? { adventureId: theirs.adventureId, adventureUpdatedAt: theirs.adventureUpdatedAt }
      : {}),
    ...(starred ? { favorite: theirs.favorite, favoriteUpdatedAt: theirs.favoriteUpdatedAt } : {}),
  };
}

/** How two copies of the same record are joined, by kind (local first). */
export const MERGE_RECORD = {
  adventures: mergeAdventure,
  entries: mergeEntry,
  history: mergeRoll,
  customTables: newest<CustomTable>,
  savedRolls: newest<SavedRoll>,
  generators: newest<Generator>,
};

export function mergeData(local: MergeData, incoming: MergeData): MergeData {
  const deleted = unionById(local.deleted, incoming.deleted, newerDeletion);
  const gone = new Map(deleted.filter(isDeletion).map((d) => [d.id, markedAt(d)]));
  const union = <K extends keyof typeof MERGE_RECORD>(kind: K) =>
    unionById<MergeData[K][number]>(
      local[kind],
      incoming[kind],
      MERGE_RECORD[kind] as (
        a: MergeData[K][number],
        b: MergeData[K][number],
      ) => MergeData[K][number],
    ).filter((x) => !gone.has(x.id));

  const adventures = union("adventures");
  const kept = new Set(adventures.map((a) => a.id));
  // An entry written on one device in an adventure deleted on another goes
  // with it, marked on its own: were the adventure to come back (from a
  // backup), it would only on the devices that read the entry again.
  const entries = union("entries");
  const marks = new Map(deleted.map((d) => [d.id, d]));
  for (const e of entries) {
    const at = gone.get(e.adventureId);
    if (at === undefined) continue;
    const mark = marks.get(e.id);
    marks.set(e.id, { id: e.id, at: Math.max(at, mark ? markedAt(mark) + 1 : 0) });
  }
  return {
    history: union("history").sort((a, b) => b.timestamp - a.timestamp),
    adventures,
    entries: entries.filter((e) => kept.has(e.adventureId)),
    customTables: union("customTables"),
    savedRolls: union("savedRolls"),
    generators: union("generators"),
    deleted: [...marks.values()],
  };
}
