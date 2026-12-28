/**
 * "Replace everything" on a device that syncs: the other devices have to
 * end up with the backup too, and all they do is merge (backupMerge.ts:
 * the newest wins). So the backup is made the newest: what it doesn't
 * have is recorded as deleted now, what it brings back as restored now,
 * and what it has in another version is dated now, part by part. What's
 * the same on both sides stays as it is.
 *
 * What the relay had is taken in first (replaceEverywhere in
 * syncEngine.ts). What another device hasn't sent yet can't be known
 * here: it's merged when it arrives, like always.
 *
 * Pure, so it's tested on its own; backup.ts reads and saves.
 */

import type { MergeData } from "./backupMerge";
import type { CustomTable } from "./customTables";
import { isDeletion, markedAt, newerDeletion, type Deletion } from "./deletions";
import type { Generator } from "./generators";
import type { HistoryEntry } from "./history";
import type { Adventure } from "./journal";
import type { JournalEntry } from "./lonelog";
import type { SavedRoll } from "./savedRolls";
import { fingerprint } from "./syncData";

/** Now, or just after the dates it has to beat (another device's clock can be ahead). */
function after(now: number, ...dates: (number | undefined)[]): number {
  return Math.max(now, ...dates.map((d) => (d ?? 0) + 1));
}

function newestAdventure(backup: Adventure, here: Adventure | undefined, now: number): Adventure {
  const at = after(
    now,
    ...[backup, here].flatMap((a) => [
      a?.updatedAt,
      a?.nameUpdatedAt,
      a?.statusUpdatedAt,
      a?.favoriteUpdatedAt,
      a?.notesUpdatedAt,
      a?.oracleUpdatedAt,
      a?.descriptionsSince,
      a?.gameDice?.updatedAt,
      a?.gameTables?.updatedAt,
      ...Object.values(a?.descriptions ?? {}).map((d) => d.updatedAt),
    ]),
  );
  const descriptions = Object.fromEntries(
    Object.entries(backup.descriptions ?? {}).map(([key, d]) => [key, { ...d, updatedAt: at }]),
  );
  return {
    ...backup,
    updatedAt: at,
    nameUpdatedAt: at,
    statusUpdatedAt: at,
    favoriteUpdatedAt: at,
    notes: backup.notes ?? "",
    notesUpdatedAt: at,
    oracleUpdatedAt: at,
    // No pick of its own: back to the favourites, said with its date.
    gameDice: { ids: backup.gameDice?.ids ?? null, updatedAt: at },
    gameTables: { ids: backup.gameTables?.ids ?? null, updatedAt: at },
    descriptions,
    descriptionsSince: at,
  };
}

function newestEntry(
  backup: JournalEntry,
  here: JournalEntry | undefined,
  now: number,
): JournalEntry {
  const dates = [backup, here].flatMap((e) => [e?.editedAt, e?.timestamp]);
  return { ...backup, editedAt: after(now, ...dates) };
}

function newestRoll(
  backup: HistoryEntry,
  here: HistoryEntry | undefined,
  now: number,
): HistoryEntry {
  const dates = [backup, here].flatMap((h) => [h?.favoriteUpdatedAt, h?.adventureUpdatedAt]);
  const at = after(now, ...dates);
  return { ...backup, favoriteUpdatedAt: at, adventureUpdatedAt: at };
}

function newestOf<T extends CustomTable | SavedRoll | Generator>(
  backup: T,
  here: T | undefined,
  now: number,
): T {
  return { ...backup, updatedAt: after(now, backup.updatedAt, here?.updatedAt) };
}

/** The backup, written so that it wins over `here` (this device's data) wherever it's merged. */
export function replacementFor(here: MergeData, backup: MergeData, now = Date.now()): MergeData {
  const marks = new Map<string, Deletion>();
  for (const d of [...here.deleted, ...backup.deleted]) {
    const had = marks.get(d.id);
    marks.set(d.id, had ? newerDeletion(had, d) : d);
  }

  function replaced<T extends { id: string }>(
    current: T[],
    wanted: T[],
    newest: (backup: T, here: T | undefined, now: number) => T,
  ): T[] {
    const byId = new Map(current.map((x) => [x.id, x]));
    const kept = new Set(wanted.map((x) => x.id));
    for (const { id } of current) {
      const mark = marks.get(id);
      if (!kept.has(id)) marks.set(id, { id, at: after(now, mark && markedAt(mark)) });
    }
    for (const { id } of wanted) {
      const mark = marks.get(id);
      if (mark && isDeletion(mark)) marks.set(id, { id, restoredAt: after(now, markedAt(mark)) });
    }
    return wanted.map((x) => {
      const mine = byId.get(x.id);
      return mine && fingerprint(mine) === fingerprint(x) ? x : newest(x, mine, now);
    });
  }

  return {
    history: replaced(here.history, backup.history, newestRoll),
    adventures: replaced(here.adventures, backup.adventures, newestAdventure),
    entries: replaced(here.entries, backup.entries, newestEntry),
    customTables: replaced(here.customTables, backup.customTables, newestOf),
    savedRolls: replaced(here.savedRolls, backup.savedRolls, newestOf),
    generators: replaced(here.generators, backup.generators, newestOf),
    deleted: [...marks.values()],
  };
}
