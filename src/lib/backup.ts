/**
 * Full app backup: history + journal (every adventure and entry) +
 * settings, in a single .json — so as not to rely only on browser
 * storage (see "Your data" in the README: everything lives in this
 * device's IndexedDB/localStorage, with no server or sync).
 *
 * Built on top of each module's load/save functions (history.ts,
 * journal.ts, customTables.ts, savedRolls.ts, theme.ts, mode.ts, i18n, oracles.ts,
 * tableFavorites.ts, diceFavorites.ts, activeAdventure.ts) instead of reading/writing the storage keys by
 * hand here — so none of the validation/migration logic those modules
 * already handle gets duplicated.
 */

import {
  loadHistory,
  normalizeHistoryEntry,
  replaceHistory,
  saveHistoryChanges,
  type HistoryEntry,
} from "./history";
import {
  loadAdventures,
  loadJournalEntries,
  normalizeAdventure,
  normalizeJournalEntry,
  orderAdventures,
  replaceAdventures,
  replaceJournalEntries,
  saveAdventureChanges,
  saveJournalEntryChanges,
  type Adventure,
} from "./journal";
import type { JournalEntry } from "./lonelog";
import {
  isCustomTable,
  loadCustomTables,
  replaceCustomTables,
  saveCustomTableChanges,
  type CustomTable,
} from "./customTables";
import {
  loadSavedRolls,
  normalizeSavedRoll,
  replaceSavedRolls,
  saveSavedRollChanges,
  type SavedRoll,
} from "./savedRolls";
import {
  loadGenerators,
  normalizeGenerator,
  replaceGenerators,
  saveGeneratorChanges,
  type Generator,
} from "./generators";
import { loadTheme, saveTheme, isThemeId } from "./theme";
import { loadMode, saveMode, isThemeMode } from "./mode";
import { loadLocale, saveLocale, isLocale, type Dictionary } from "./i18n";
import {
  isOracleId,
  loadFavoriteOracleId,
  loadOracleId,
  saveFavoriteOracleId,
  saveOracleId,
} from "./oracles";
import { loadFavoriteTableIds, saveFavoriteTableIds } from "./tableFavorites";
import { loadFavoriteDice, saveFavoriteDice } from "./diceFavorites";
import {
  loadCardSettings,
  mergeCardSettings,
  normalizeCardSettings,
  saveCardSettings,
  type CardSettings,
} from "./cardSettings";
import { isBuiltinDie } from "./dice";
import { loadActiveAdventureId, saveActiveAdventureId } from "./activeAdventure";
import { saveLastBackupAt } from "./backupReminder";
import { replacementFor } from "./backupReplace";
import { MERGE_RECORD, mergeData, type MergeData } from "./backupMerge";
import {
  loadDeletions,
  normalizeDeletion,
  recentDeletions,
  replaceDeletions,
  saveDeletionChanges,
  type Deletion,
} from "./deletions";
import { announceChange } from "./sync";

// 2: journal.adventures (formerly journal.campaigns) — backups are so
// new there's no need to migrate old ones.
// 3: customTables (the player's own tables). Version 2 backups still
// restore; they just leave this device's own tables as they are.
// 4: journal.deleted (ids deleted on that device, for merging). Older
// backups merge as if nothing had been deleted there.
// 5: savedRolls (the player's saved dice rolls). Older backups leave
// this device's as they are.
// 6: generators (several of the player's tables rolled at once). The
// same with older backups.
export const BACKUP_SCHEMA_VERSION = 6;

export interface BackupPayload {
  app: "solo-compass";
  schemaVersion: number;
  exportedAt: string;
  history: HistoryEntry[];
  journal: {
    adventures: Adventure[];
    entries: JournalEntry[];
    deleted?: Deletion[];
  };
  customTables?: CustomTable[];
  savedRolls?: SavedRoll[];
  generators?: Generator[];
  settings: {
    theme: string;
    mode: string;
    locale: string;
    oracleId: string;
    /** Missing in backups from before it existed: left as it is. */
    favoriteOracleId?: string | null;
    activeAdventureId: string | null;
    favoriteTableIds: string[];
    /** Missing in backups from before it existed: left as it is. */
    favoriteDice?: string[];
    /** The cards' settings and shuffles; missing in older backups. */
    cards?: CardSettings;
  };
}

export class BackupError extends Error {}

export async function buildBackup(t: Dictionary): Promise<BackupPayload> {
  const [history, adventures, entries, customTables, savedRolls, generators, deleted] =
    await Promise.all([
      loadHistory(t),
      loadAdventures(t),
      loadJournalEntries(t),
      loadCustomTables(t),
      loadSavedRolls(t),
      loadGenerators(t),
      loadDeletions(),
    ]);
  return {
    app: "solo-compass",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    history,
    journal: { adventures, entries, deleted },
    customTables,
    savedRolls,
    generators,
    settings: {
      theme: loadTheme(),
      mode: loadMode(),
      locale: loadLocale(),
      oracleId: loadOracleId(),
      favoriteOracleId: loadFavoriteOracleId(),
      activeAdventureId: loadActiveAdventureId(),
      favoriteTableIds: [...loadFavoriteTableIds()],
      favoriteDice: [...loadFavoriteDice()],
      cards: loadCardSettings(),
    },
  };
}

/** Only the outer shape: each record is checked on its own afterwards
 * (a bad one is dropped, the rest restored), and settings are
 * deliberately lenient (best-effort). */
export function isBackupPayload(value: unknown): value is BackupPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (v.app !== "solo-compass" || typeof v.schemaVersion !== "number") return false;
  if (!Array.isArray(v.history)) return false;
  const journal = v.journal as Record<string, unknown> | undefined;
  if (!journal || !Array.isArray(journal.adventures) || !Array.isArray(journal.entries)) {
    return false;
  }
  return true;
}

export type RestoreMode = "merge" | "replace";

/**
 * Restores a backup, in one of two ways (the UI asks):
 *
 * - "merge": joins it with what's on this device (backupMerge.ts), to
 *   carry a game between devices. This device's settings stay.
 * - "replace": this device's history, journal and tables become
 *   exactly the backup's. Settings are restored one by one, silently
 *   skipping any that are invalid, so a single stray field doesn't
 *   block the rest. `everywhere`: on a device that syncs, dated so that
 *   it replaces the other devices' too (backupReplace.ts); called within
 *   the sync's lock (replaceEverywhere in syncEngine.ts).
 */
export async function restoreBackup(
  t: Dictionary,
  text: string,
  mode: RestoreMode = "replace",
  everywhere = false,
): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError(t.about.importAllError);
  }
  if (!isBackupPayload(parsed)) {
    throw new BackupError(t.about.importAllError);
  }
  // Made by a newer version: restoring it here could drop what this one
  // doesn't know yet (a "replace" would lose it for good).
  if (parsed.schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new BackupError(t.files.problems.newerBackup);
  }

  // Record by record, like on load: a damaged or hand-edited backup
  // loses what can't be read, instead of leaving a screen that can't open.
  const incoming = normalizeMergeData({
    history: parsed.history,
    adventures: parsed.journal.adventures,
    entries: parsed.journal.entries,
    customTables: parsed.customTables,
    savedRolls: parsed.savedRolls,
    generators: parsed.generators,
    deleted: parsed.journal.deleted,
  });
  if (mode === "merge") {
    // Only the changes: a sync, or another tab, can be saving meanwhile.
    const before = await loadMergeData(t);
    await saveMergeChanges(t, before, mergeData(before, incoming));
    announceRestore();
    return;
  }

  // Missing from older backups: then this device's stay as they are.
  const has = {
    customTables: Array.isArray(parsed.customTables),
    savedRolls: Array.isArray(parsed.savedRolls),
    generators: Array.isArray(parsed.generators),
  };
  let next = incoming;
  if (everywhere) {
    const here = await loadMergeData(t);
    next = replacementFor(here, {
      ...incoming,
      ...(has.customTables ? {} : { customTables: here.customTables }),
      ...(has.savedRolls ? {} : { savedRolls: here.savedRolls }),
      ...(has.generators ? {} : { generators: here.generators }),
    });
  }
  await Promise.all([
    replaceHistory(t, next.history),
    replaceAdventures(t, next.adventures),
    replaceJournalEntries(t, next.entries),
    has.customTables ? replaceCustomTables(t, next.customTables) : Promise.resolve(),
    has.savedRolls ? replaceSavedRolls(t, next.savedRolls) : Promise.resolve(),
    has.generators ? replaceGenerators(t, next.generators) : Promise.resolve(),
  ]);
  // Last, once the rest is in: if that fails, a sync would carry the
  // deletions to every device without what the backup brings instead.
  await replaceDeletions(next.deleted);
  announceRestore();
  // What's here now is exactly that backup: it counts as the latest (dated now, if its records are).
  const exportedAt = everywhere ? Date.now() : Date.parse(parsed.exportedAt);
  if (Number.isFinite(exportedAt)) saveLastBackupAt(exportedAt);

  const s = parsed.settings as unknown as Record<string, unknown> | undefined;
  if (s) {
    if (typeof s.theme === "string" && isThemeId(s.theme)) saveTheme(s.theme);
    if (typeof s.mode === "string" && isThemeMode(s.mode)) saveMode(s.mode);
    if (typeof s.locale === "string" && isLocale(s.locale)) saveLocale(s.locale);
    if (typeof s.oracleId === "string" && isOracleId(s.oracleId)) saveOracleId(s.oracleId);
    if (s.favoriteOracleId === null) saveFavoriteOracleId(null);
    else if (typeof s.favoriteOracleId === "string" && isOracleId(s.favoriteOracleId))
      saveFavoriteOracleId(s.favoriteOracleId);
    if (typeof s.activeAdventureId === "string" || s.activeAdventureId === null) {
      saveActiveAdventureId(s.activeAdventureId);
    }
    if (Array.isArray(s.favoriteTableIds)) {
      saveFavoriteTableIds(
        new Set(s.favoriteTableIds.filter((id): id is string => typeof id === "string")),
      );
    }
    if (Array.isArray(s.favoriteDice))
      saveFavoriteDice(new Set(s.favoriteDice.filter(isBuiltinDie)));
    // A deck shuffled on either device stays shuffled.
    if (s.cards)
      saveCardSettings(mergeCardSettings(loadCardSettings(), normalizeCardSettings(s.cards)));
  }
}

/** Everything a merge (restoring a backup, or a sync) works on, as stored here. */
export async function loadMergeData(t: Dictionary): Promise<MergeData> {
  const [history, adventures, entries, customTables, savedRolls, generators, deleted] =
    await Promise.all([
      loadHistory(t),
      loadAdventures(t),
      loadJournalEntries(t),
      loadCustomTables(t),
      loadSavedRolls(t),
      loadGenerators(t),
      loadDeletions(),
    ]);
  return { history, adventures, entries, customTables, savedRolls, generators, deleted };
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Records from elsewhere (a backup, another device's sync), each one
 * read like on load: what can't be used is dropped, the rest kept.
 */
export function normalizeMergeData(raw: { [K in keyof MergeData]?: unknown }): MergeData {
  return {
    history: listOf(raw.history)
      .map(normalizeHistoryEntry)
      .filter((x) => x !== null),
    adventures: listOf(raw.adventures)
      .map(normalizeAdventure)
      .filter((x) => x !== null),
    entries: listOf(raw.entries)
      .map(normalizeJournalEntry)
      .filter((x) => x !== null),
    customTables: listOf(raw.customTables).filter(isCustomTable),
    savedRolls: listOf(raw.savedRolls)
      .map(normalizeSavedRoll)
      .filter((x) => x !== null),
    generators: listOf(raw.generators)
      .map(normalizeGenerator)
      .filter((x) => x !== null),
    deleted: recentDeletions(
      listOf(raw.deleted)
        .map(normalizeDeletion)
        .filter((x) => x !== null),
    ),
  };
}

/**
 * Writes only what changed from `before` (as loaded) to `after` (a
 * sync's merge), never the whole lists, each record joined with what's
 * stored by then: something saved meanwhile, by this tab or another,
 * isn't written over. `exact`: what's stored becomes `after` as it is
 * (another copy taken whole, not a merge). Adventures new here go first,
 * newest first, like any adventure missing from the saved order.
 */
export async function saveMergeChanges(
  t: Dictionary,
  before: MergeData,
  after: MergeData,
  exact = false,
): Promise<void> {
  const merge: Partial<typeof MERGE_RECORD> = exact ? {} : MERGE_RECORD;
  const adventures = orderAdventures(
    after.adventures,
    before.adventures.map((a) => a.id),
  );
  await Promise.all([
    saveHistoryChanges(t, before.history, after.history, merge.history),
    saveAdventureChanges(t, before.adventures, adventures, merge.adventures),
    saveJournalEntryChanges(t, before.entries, after.entries, merge.entries),
    saveCustomTableChanges(t, before.customTables, after.customTables, merge.customTables),
    saveSavedRollChanges(t, before.savedRolls, after.savedRolls, merge.savedRolls),
    saveGeneratorChanges(t, before.generators, after.generators, merge.generators),
    saveDeletionChanges(before.deleted, after.deleted),
  ]);
}

/** This tab reloads after a restore; the others read it all again. */
function announceRestore(): void {
  announceChange("journal");
  announceChange("history");
  announceChange("customTables");
  announceChange("savedRolls");
  announceChange("generators");
}

export function backupFilename(): string {
  const date = new Date().toISOString().slice(0, 10);
  return `solo-compass-backup-${date}.json`;
}

/**
 * The backup through the system's share sheet, to send it straight to
 * another device (AirDrop, Quick Share, a chat with yourself…). As
 * .txt on Chromium, which won't share .json; it's restored the same.
 */
export function backupText(payload: BackupPayload): string {
  return JSON.stringify(payload, null, 2);
}

/** No BOM on purpose (unlike journalUi.ts's downloadTextFile):
 * JSON.parse rejects a leading BOM, and the file is read back with
 * our own parser on restore. */
export function downloadBackupFile(filename: string, payload: BackupPayload): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
