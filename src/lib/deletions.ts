import { createCollection, diffById } from "./collectionStore";

/**
 * What was deleted on this device (journal entries, adventures, history
 * rolls, the player's own tables), by id: only so that merging a backup
 * from another device (backupMerge.ts) doesn't bring it back. A deleted
 * item's id is enough; nothing of its content is kept. Undoing a
 * deletion doesn't just take it off the list: it may have travelled
 * already (a sync on leaving the app, a backup), and it would come back
 * from there and delete it again. So the undo is kept in its place, by
 * its date, and the newest of the two wins on a merge.
 *
 * One record per id (collectionStore.ts), so two deletions at once
 * never overwrite each other. Best-effort: a failure only means a
 * deleted item could come back on a merge. Kept for a year: a backup
 * older than that, merged, could bring back what was deleted before
 * it, a fair price for a list that doesn't grow forever.
 */

export interface Deletion {
  id: string;
  /** When it was deleted (ms); none if that was undone. */
  at?: number;
  /**
   * When its deletion was undone (ms). Instead of `at`, not beside it:
   * an app from before undos were kept leaves out a mark with no `at`,
   * rather than reading it as a deletion.
   */
  restoredAt?: number;
}

/** When it was last deleted or restored. */
export function markedAt(d: Deletion): number {
  return d.restoredAt ?? d.at ?? 0;
}

/** Whether it's gone (not an undone deletion). */
export function isDeletion(d: Deletion): boolean {
  return d.restoredAt === undefined;
}

/** The last thing that happened to it on either side; at the same instant, it's kept. */
export function newerDeletion(a: Deletion, b: Deletion): Deletion {
  const diff = markedAt(b) - markedAt(a);
  return diff > 0 || (diff === 0 && isDeletion(a) && !isDeletion(b)) ? b : a;
}

const KEEP_FOR = 365 * 24 * 60 * 60 * 1000;

export function normalizeDeletion(value: unknown): Deletion | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string") return null;
  if (typeof v.restoredAt === "number" && Number.isFinite(v.restoredAt))
    return { id: v.id, restoredAt: v.restoredAt };
  return typeof v.at === "number" && Number.isFinite(v.at) ? { id: v.id, at: v.at } : null;
}

const deletionStore = createCollection<Deletion>({
  name: "deletions",
  legacyKey: "solo-compass:deleted",
  normalize: normalizeDeletion,
});

/** Only the ones still within the year. */
export function recentDeletions(deletions: Deletion[], now = Date.now()): Deletion[] {
  return deletions.filter((d) => markedAt(d) > now - KEEP_FOR);
}

/** The ones still within the year; older ones are dropped from storage on the way. */
export async function loadDeletions(): Promise<Deletion[]> {
  if (typeof window === "undefined") return [];
  try {
    const all = await deletionStore.load();
    const recent = recentDeletions(all);
    if (recent.length < all.length) {
      const kept = new Set(recent.map((d) => d.id));
      void deletionStore
        .save({ put: [], remove: all.filter((d) => !kept.has(d.id)).map((d) => d.id) })
        .catch(() => {});
    }
    return recent;
  } catch {
    return [];
  }
}

export async function replaceDeletions(deletions: Deletion[]): Promise<void> {
  if (typeof window === "undefined") return;
  await deletionStore.replace(
    recentDeletions(deletions.map(normalizeDeletion).filter((d) => d !== null)),
  );
}

/** Writes only what changed between the two lists (a sync's merge). */
export async function saveDeletionChanges(prev: Deletion[], next: Deletion[]): Promise<void> {
  if (typeof window === "undefined") return;
  await deletionStore.save(diffById(prev, next), { before: prev, merge: newerDeletion });
}

export function recordDeletions(ids: string[]): void {
  if (ids.length === 0 || typeof window === "undefined") return;
  const at = Date.now();
  deletionStore.save({ put: ids.map((id) => ({ id, at })), remove: [] }).catch(() => {
    // Not critical: see above.
  });
}

/** "Undo": they're back, also where the deletion has already arrived. */
export function undoDeletions(ids: string[]): void {
  if (ids.length === 0 || typeof window === "undefined") return;
  const restoredAt = Date.now();
  deletionStore.save({ put: ids.map((id) => ({ id, restoredAt })), remove: [] }).catch(() => {
    // Not critical: see above.
  });
}
