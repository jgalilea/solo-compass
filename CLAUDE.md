# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Solo Compass: a solo-RPG tabletop companion (yes/no oracle, meaning tables,
and a session journal). Browser-only, installable PWA, no backend — all data
lives on the device (IndexedDB + localStorage); the one exception is the
optional device sync, through a small relay that only keeps encrypted
bytes (`relay/`, see "Device sync" below). The UI is bilingual
(Spanish first, English); see "i18n" below.

**Code comments, test names and commit messages are written in English.**

## Commands

```bash
npm install
npm run dev      # dev server (vite)
npm run build    # tsc -b && vite build -> dist/
npm run preview  # serve the production build
npm run lint      # oxlint, type-aware (oxlint-tsgolint): floating promises, hooks deps…
npm run format    # oxfmt (CI runs format:check; data tables and Markdown are left as written)
npm test          # vitest (unit tests de src/lib)
npm run test:e2e  # playwright smoke test (builds, then plays the app on phone + desktop)
npm run test:perf # start-up on slow 4G + synthetic volume test (slowed-down phone CPU); not in the deploy
npm run deploy    # manual publish to gh-pages branch (normally unnecessary, see Deploy)
```

Tests are Vitest unit tests next to the module they cover
(`src/lib/*.test.ts`, and `relay/src/*.test.ts`): oracle mechanics, Lonelog export/import, journal
grouping, table data integrity, and the device sync (two devices
exchanging through the relay's own code, `syncExchange.test.ts`). No component/DOM tests; instead
Playwright tests (`e2e/*.e2e.ts`, config in `playwright.config.ts`) on a
phone and a desktop viewport against `vite preview` (on its own port,
4174, always a fresh build: a preview left open is never reused), failing on any
console error: `smoke.e2e.ts` plays the main path (oracle, new
adventure, an entry, a table roll, reload; two tabs at once; own dice
and cards) and `lonelog.e2e.ts` Lonelog 1.7 in, changed and out; `data.e2e.ts` what would hurt most to lose (an
adventure out as Lonelog and back in, the full backup restored on an
empty browser, a table of one's own, the language picked); `sync.e2e.ts` two devices
(two browsers) syncing through a fake relay (`fakeRelay.ts`: the relay's `box.ts` behind
Playwright's routing), a pause, a link with a code, a session of play
(a backup merged in, edits and deletions on both, two tabs) ending with
both devices' backups equal, the device's storage failing, the
explanation dialog, scanning the QR code (a second Chromium whose fake
camera films it, a Y4M drawn from it) and what two hours of play cost
in requests (Playwright's clock), skipped when the
build has no relay (`SYNC_E2E_LIVE=1` sends it to a real relay instead:
`npm run dev` in `relay/` and the app built with
`VITE_SYNC_RELAY_URL=http://localhost:8787`); `files.e2e.ts`
files handed to the app (dropped on the window, shared through the
service worker's share target, the wrong kind picked with a button, and
refused ones); `a11y.e2e.ts` axe (WCAG 2.1 A and AA) on the main screens
in every theme and mode on the desktop, OSR on the phone, the
dialogs, and the header in English with and without an active
adventure (its chip's name starts with what it shows), with reduced motion (a colour caught mid-fade isn't the one
shown) and `meta-viewport` left out (zoom is blocked on purpose). Lint (`.oxlintrc.json`) is oxlint with
type-aware rules (`oxlint-tsgolint`): a promise nobody waits for is
an error, so fire-and-forget calls say so with `void` (react-router's
`navigate` is allowed as is); the `jsx-a11y` rules that fight the
app's deliberate patterns (autofocus, `span role="button"` chips,
clicks with a button beside them) are off, axe checks the rest.
Formatting is oxfmt (`.oxfmtrc.json`, 100 columns; table data and
Markdown left as written). TypeScript is `strict` with
`noUncheckedIndexedAccess`, `noImplicitReturns` and
`noImplicitOverride` (app, tooling and relay): a regex group or an
array slot is `T | undefined`; `!` only where the pattern or a check
just above guarantees it (a group that isn't optional), otherwise
handle the missing case. `.editorconfig` and `.vscode/` (oxc
extension, format on save) keep editors in step. The deploy
workflow runs lint, the format check, `npm test`, builds, then runs the smoke test, so a
failure in either blocks the publish. Keep its selectors on visible
text/roles in Spanish (the test runs with `locale: "es-ES"`).

`e2e/volume.perf.ts` (config `playwright.perf.config.ts`, run by hand
with `npm run test:perf`) restores a backup with ~11,000 entries and
10,000 rolls and times the main screens on a phone with the CPU 4x
slower, printing each timing; it also syncs all of it and checks the
page never freezes more than 150 ms meanwhile (fingerprinting every
record at once took ~250 ms: `changedRecords` works in slices). It's why the roll history is paged
(`HistoryView`, 60 at a time as you scroll) and a session's entries
are drawn from the end (`EntryList`, 80 blocks, "earlier entries"
button; whatever is highlighted, edited, selected or written below is
always drawn: near the end with everything after it, far back as a
stretch around it with "later entries" below, `fitBlockWindow`; a new
entry at the end brings the view back there). Run it after changing how the journal or the history
load or render. `e2e/startup.perf.ts`, in the same run, times the first
paint of a first visit over slow 4G and of a repeat visit (service
worker), printing how much JavaScript came before it: run it after
adding imports to anything the first screen loads.

## Deploy

Pull requests (Dependabot's weekly ones too, `.github/dependabot.yml`:
npm grouped by dev/prod and React apart, plus the workflow's actions)
run lint, unit tests, the build and the e2e in
`.github/workflows/test.yml`, without deploying. React stays on 19.2
(`~19.2.x`) on purpose: 19.3 adds ~9 kB gzipped to the first visit for
nothing the app uses. `@types/node` stays on the Node the workflows run
(24). Dependabot ignores both (its `ignore` rules): change them there
when moving on.

Outside contributions: `CONTRIBUTING.md` (setup, checks, the
principles a change must keep), `SECURITY.md` (private reports through
GitHub's vulnerability reporting), `CODE_OF_CONDUCT.md`, the PR
template and the issue forms (bug, idea, tables or oracle, all
bilingual) in `.github/`. A ruleset on `main` makes every pull request
need the code owner's approval (`.github/CODEOWNERS`) and the Tests
workflow to pass, squash merge only; the maintainer (admin) bypasses
it to push straight to `main`. Workflows on an outside contributor's
pull request wait for the maintainer's approval. Keep CONTRIBUTING.md
true when a convention or a check changes. `npm install` runs
`scripts/git-setup.mjs` (the `prepare` script), which points git blame
at `.git-blame-ignore-revs` (formatting-only commits: add one there
when it only reformats).

Push to `main` triggers `.github/workflows/deploy.yml`, which builds and
publishes `dist/` to GitHub Pages via `actions/deploy-pages`. The sync
relay (`relay/`) isn't deployed from GitHub: Cloudflare's Workers Builds
pulls the repository and deploys it when `relay/` or `src/lib/syncWire.ts`
change (no Cloudflare token in GitHub); `test.yml` type-checks it. There is no
staging/preview step — a push to `main` goes live. The jobs are pinned to
`ubuntu-24.04` (on 26.04, `ubuntu-latest`, the browser's system packages
kept failing to download) and capped in time; installing Playwright's
system packages gets 3 minutes before falling back to the browser alone. `base` in
`vite.config.ts` must match the GitHub Pages repo path (`/solo-compass/`).

## Architecture

### Routing and providers (`src/App.tsx`)

`HashRouter` (required for GitHub Pages — no server-side rewrite support).
**Only the oracle (the start screen) is in the main bundle.** Every other
screen, Settings' panel (`SettingsPanel`, its button is `SettingsDialog`),
the quick guide and the oracle's help text (`OracleHelpContent`) are
`preloadable` (`src/lib/preloadable.ts`): their own chunk, fetched by
`preloadAll` (from `Layout`) once the first screen and its fonts are up,
then rendered without suspending; a `<Suspense>` covers the rare case it
isn't there yet. Never import those statically from the main bundle; a
new screen or a big dialog should be `preloadable` too. `vite.config.ts`
groups what the first screen needs into two chunks (`vendor`, `app`,
via `codeSplitting` and the `$initial` tag) instead of a dozen crumbs.
A chunk gone after a deploy (`vite:preloadError`) reloads once (`main.tsx`).
Routes are flat under one `Layout`: `/` (oracle), `/tablas`, `/dados`,
`/diario` (journal list), `/diario/:adventureId` (adventure detail),
`/historial`, and `*` (`NotFoundView`: "off the map", back to the
oracle and the feedback form; `public/404.html` sends GitHub Pages'
unknown paths there, or to the screen the path names). The nav has four tabs (Oráculo, Tablas, Dados, Diario;
keys 1–4): `/historial` is
reached from "Últimas tiradas" (`RecentRolls`) on the Oracle, Tables and
Dice screens, each with only its own rolls (`kind`), the one just made included, which open
`/historial?tipo=oraculo|tabla|dados`, filtered, highlighting that tab
and going back there; unfiltered (H) it belongs to the Oráculo tab. The history also
filters by adventure (or free rolls), searches (`searchHistory`) and logs
a free roll in a journal after all (`rollJournalLines`, which also
writes what `usePlayActions` logs), and an adventure's menu opens it
that way (`?aventura=<id>`). With one picked, the rolls an imported
journal came with (the sample's) are listed too, read from its entries
and never stored (`importedRolls.ts`). Theme, mode, language, backup and credits all
live in one header button (`SettingsDialog`, opening `SettingsPanel`;
on phones a row at its top jumps to each part and marks the one being read); inside an adventure on
phone and tablet, where the app's header gives way to the adventure's
bar, the same dialog opens from that bar's ⋯ menu (`settingsOpen.ts`,
an open store like `guide.ts`, both on `openStore.ts`). Which adventure rolls are
being logged to is shown in one place only: the header chip
(`ActiveAdventureChip`), the same on every screen (inside an
adventure, its bar says whether it's the active one).
Context providers are nested in a fixed order in `App.tsx`; `LocaleProvider`
wraps `AppErrorBoundary` (not the other way round) so the error boundary can
render its fallback in the right language even if something below it throws.

### State: context-per-feature, four-file split

Each piece of global state (`Journal`, `History`, `Theme`, `Mode`, `Locale`,
`Oracle`, `CustomTables`) follows the same four-file pattern in `src/hooks/`:

- `useX.ts` — the actual state/logic (the hook body).
- `xContextInstance.ts` — just `createContext(...)`, nothing else.
- `XContext.tsx` — the `<XProvider>` component, wires `useX()` into the
  context.
- `useXContext.ts` — the consumer hook (`useContext(XContext)`).

The context object lives in its own file (not inside the provider component
file) because of the `react/only-export-components` oxlint rule — a file
exporting a component can't also export a non-component value. Follow this
split when adding new global state instead of putting everything in one
file.

### Storage layer (`src/lib/`)

No backend; persistence is split by access pattern, not by feature:

- **IndexedDB** (via `idb-keyval`), for anything that can grow unbounded:
  journal (`journal.ts`), oracle/table roll history (`history.ts`), the
  player's own tables (`customTables.ts`), their own dice
  (`savedRolls.ts`: name, formula, favorite; schema 5 of the backup)
  and their generators (`generators.ts`, schema 6).
  `localStorage` is ~5 MiB per origin and shared with every other app on the
  same `github.io` subdomain, so it's unsuitable for this.
  Each kind of record (adventures, journal entries, rolls, tables,
  deletions) is a **collection** (`collectionStore.ts`): its own database,
  one record per id, every record read through a `normalize…` function
  that drops what can't be shown (also on restoring a backup). Saving
  writes only what changed (`diffById`), never the whole list: two tabs
  or windows open at once (an installed app and a browser tab) used to
  overwrite each other. The adventures' order is a separate key of ids.
  The first load moves the old layout (one key per whole array) over and
  deletes it; history also migrates once from a legacy `localStorage`
  version. The hooks keep each list with `useStoredList` (latest list in
  a ref, updater run once outside React, then save) and, after saving,
  tell the other tabs through `sync.ts` (BroadcastChannel), which read
  again. New stored data should follow the same pattern.
- **localStorage**, for small settings read synchronously before first
  paint (theme/mode need this to avoid a flash): theme, light/dark mode,
  language, selected oracle and favorite oracle (the device's: with no
  active adventure, and for an adventure that hasn't used one yet; the
  favorite first, `initialOracleId`, the last used otherwise), favorite tables, unfolded table blocks,
  searching the tables' results too (`tableSearch.ts`),
  folded notebook lists and blocks (`notebookSections.ts`, also the
  session index), the composer's draft per adventure (`drafts.ts`:
  text, entry type and speaker, gone once sent), whether new scenes are tested, active-adventure
  id, keeping the screen on (`activeAdventure.ts`, `theme.ts`, `mode.ts`, `tableFavorites.ts`,
  `tableSections.ts`, `notebookSections.ts`, `sceneCheck.ts`, `wakeLock.ts`).
- **Keep the screen on** (`wakeLock.ts`): a Settings switch (only where
  the browser has the Screen Wake Lock API), on by default and per
  device (not in the backup). `Layout` holds the lock while it's on and
  the app is in view, asking again when it comes back.
- **Persistent storage** (`storagePersistence.ts`): the app asks the
  browser (`navigator.storage.persist()`) not to evict its data. Never call
  it silently — Firefox shows its own permission prompt — always behind
  the in-app explanation, and only from Settings (`StorageProtection.tsx`:
  status, button and explanation). The app never offers it on its own
  in the journal or elsewhere — it got in the way of playing.
- **Updates (service worker)**: `registerType: "prompt"` in
  `vite.config.ts`, registered from `UpdatePrompt.tsx`. It checks for a new
  version when the app returns to the foreground and hourly (an installed
  PWA rarely navigates, which is when browsers check on their own), then
  shows an "Actualizar" banner instead of reloading by itself (it could
  drop half-typed text).
- **Safari note** (`safariStorageNote.ts`, `SafariStorageNote.tsx`):
  iPhone/iPad Safari deletes a site's data after 7 days of use without
  visiting it. Only there (not installed, storage not persistent) the
  journal list shows a closable note to install the app, saying the
  installed app starts empty (iOS keeps its storage apart from
  Safari's) and how to carry the backup over.
- **Manifest**: one per language (`vite.config.ts` emits
  `manifest.en.webmanifest` next to the Spanish one, same `id`);
  `LocaleProvider` points `<link rel="manifest">` at the current one.
  Its `shortcuts` (long press on the installed icon: the four tabs) use icons drawn by `scripts/shortcut-icons.mjs` from the tabs'
  Tabler icons; only installs that are real apps show them (Chrome's
  on Android, desktop), not a browser's home-screen bookmark (Brave).
  `scripts/app-icons.mjs` draws the app icon from `favicon.svg`, in OSR's bone on black.
  The viewport blocks pinch zoom on purpose (native-app feel): keep
  text fields at 16px+ so iOS doesn't zoom into them.
- **Install** (`install.ts`, card in `InstallApp.tsx`): imported early
  from `main.tsx` to catch `beforeinstallprompt` (fires once at load);
  Settings shows the browser's install dialog, menu instructions where
  there's no prompt (Safari, Firefox), or "installed" (standalone mode,
  or a localStorage flag when seen from a browser tab). The flag is
  checked with `getInstalledRelatedApps` (the manifests'
  `related_applications`) on load and on coming back into view; only
  Android's "no" clears it. Where nothing can tell (Brave, most
  desktops) the card says how to reinstall if it was removed.
- **Privacy** (Settings → About, `PrivacyCard`): nothing leaves the
  browser unless the player takes it out. The app makes no request
  outside its own origin (its own fonts, for the HTML export) except
  the device sync's relay, only once sync is turned on and only sealed
  bytes (`privacySync`, shown when the build has a relay); everything
  external is a link the player opens. Keep it that way, or change the note.
- **Content Security Policy** (`contentSecurityPolicyPlugin` in
  `vite.config.ts`): a `<meta>` first in `<head>` (Pages can't send
  headers), built pages only. Scripts only from the app and the two
  inline ones in `index.html` (theme, language preload), allowed by a
  hash worked out at build; every request on the app's own origin
  (`connect-src 'self'`, the privacy note in code) plus the sync relay's
  origin when `.env` has one (`VITE_SYNC_RELAY_URL`); styles keep
  `'unsafe-inline'`. A blocked script is a console error, so the e2e
  catch it; `smoke.e2e.ts` checks the policy is there. Something new
  that needs another origin or an inline script means changing it.
- **Ideas and bugs** (Settings → About, `FeedbackCard`): a link to a
  Tally form, one per language (`FEEDBACK_FORMS` in `support.ts`),
  opened in a new tab (an embedded form would load Tally inside the
  app, against the privacy note, and can't follow the themes).
  `feedbackUrl` fills its hidden fields `version` and `browser`, and
  the form says that's all it receives: don't add more without changing
  both.
- **Error screen** (`AppErrorBoundary`): the "fumble" screen says the
  journal is safe, reloads, copies an error report (`errorReport.ts`:
  version, screen, browser, the error; never journal content) to paste
  into the feedback form (its main way), and, as a quiet secondary
  link, opens a GitHub issue with it (only `title` and `body`: other URL
  parameters need repository rights and answer 404 without them; so
  `.github/ISSUE_TEMPLATE/config.yml` keeps blank issues on, beside
  the bilingual bug and idea forms).
- **Link preview** (`index.html`): Open Graph tags with absolute URLs;
  `public/og-image.png` is drawn by `scripts/og-image.mjs` from a real
  screenshot (rerun it when the oracle screen changes) and kept out of
  the service worker's precache.
- **Backup reminder** (`backupReminder.ts`): last backup time in
  `localStorage`; a gold dot on the Settings button only when there are
  10+ journal entries newer than the last backup and it's 14+ days old,
  snoozed 7 days once Settings is opened. The journal list also has a
  note (`BackupNote`: only in this browser, no cloud, with the export
  button) while anything has no backup; closed, it's back in 30 days.
  No toast or dialog, and nothing inside an adventure.
- **Files handed to the app**: every file is looked at by
  `fileImport.ts` (`inspectFile`) before anything is kept, and says what
  it is (a Lonelog journal, tables of one's own, a backup) or why it's
  refused: only text (.md/.markdown/.txt/.json, strict UTF-8 or UTF-16
  with its mark, no control characters), at most `MAX_FILE_BYTES`
  (read only below that) and `MAX_TEXT_IMPORT_BYTES` for a journal or
  tables, a backup only if it's the app's and not from a newer
  `schemaVersion` (`restoreBackup` refuses that too). The three import
  buttons (journal, tables, Settings' restore) use it with what they
  expect (`prefer`); the wrong kind goes to the same dialog as a file
  from outside (`offerFiles`). From outside: dropped anywhere on the
  window (`IncomingFiles`, in `Layout`: a hint while dragging, and the
  browser no longer navigates away to the file), opened with the
  installed app (manifest `file_handlers`, Chromium on a computer,
  `launchQueue`) or shared to it (manifest `share_target`, Android, which
  picks apps by the file's type alone: a .md or a .json often has no
  type it knows, so `share_target` also takes `application/octet-stream`;
  `public/share-target.js`, loaded into the service worker by workbox's
  `importScripts`, keeps the posted files in a cache of their own and
  sends the app to `#/?compartido`, `takeSharedFiles`; any web page can
  post a form there too, and the two can't be told apart, so a shared
  file is never imported by itself, the dialog says it came shared and
  to close it if it wasn't you, and the worker caps what it keeps). Each
  waits with how it came (`FileSource`) in
  `incomingFiles.ts` (main bundle, small) for `IncomingFileDialog`
  (preloadable, with what reads files): what it is, then import as a new
  adventure, tables (handed to `TablesView` in the navigation state) or
  the restore choice (`RestoreChoice`, shared with Settings); a text
  that could be either a journal or a table offers the other reading.
  What's inside is checked where it's read: backup records are
  normalized, a table's die is at most `MAX_TABLE_SIDES` (a range of
  hundreds of millions used to list every value and bring the tab
  down), a table's link must be a web page (`webAddress`), and text
  patterns stay linear on huge lines (`MAX_ROLL_TEXT` for rolls,
  `MAX_MARKED_LINE` for a note's Markdown, runs of spaces matched only
  from their start; `longText.test.ts`): a pattern run over imported
  text must not take quadratic time.
- **Device sync** (Settings → Your data, `SyncSettings`; only in a
  build whose `.env` has `VITE_SYNC_RELAY_URL`): the same data on
  several devices through a relay that can't read it (`relay/`, a
  Cloudflare Worker with one Durable Object per box, free plan; its
  README says how it's deployed). No account: a **code** (`syncCode.ts`,
  16 random bytes in Crockford base32 with a check character) gives,
  by HKDF (`syncCrypto.ts`), the box's id, its pass (the relay keeps
  only its hash) and an AES-GCM key; everything is gzipped and sealed
  before it leaves. A box holds a snapshot and numbered changes after
  it; a device sends what the relay doesn't have yet and gets the
  others' since its last number in one POST (`syncWire.ts`, shared with
  the relay; `text/plain`, so no CORS preflight, which would count as a
  request), and folds changes into a new snapshot past 100 of them
  (the relay drops the folded ones at once: two rows written, not one
  each).
  What to send is worked out from the data alone (`syncData.ts`): each
  record's fingerprint against the ones the relay has (`prints`), so
  anything (another tab, an import, a change made while sync was off)
  goes, with no hooks in the stores. What comes in is merged with the
  backup's merge and written as changes only (`saveMergeChanges` in
  `backup.ts`, each record joined with what's stored by then, in the
  same transaction), then announced to this tab too (`announceChange(…,
  "sync")`). The exchange is `syncExchange.ts` (a device and a relay
  passed in, so it's tested with two in memory); when to run it, the
  statuses and the API Settings uses are `syncEngine.ts` (its own chunk;
  `watchSync` in `syncStatus.ts`, from `Layout`, loads it only on a
  device that syncs): on start, always (unless an exchange is under
  20 s old: checked holding the lock, so two tabs don't both ask); on
  coming back after 30 s away (hidden, or the window blurred) and on
  the first touch or key after 5 min idle (a computer's window left in
  view), both only while another device is in use (something came
  from one in the last 14 days, `othersSeenAt`; else coming back looks
  after 10 min away); 3 min after a change (30 at most from the first
  one); on
  leaving with changes waiting, which can't wait for reading and
  sealing (a closed tab doesn't live that long), so a change is
  prepared and sealed 0.5 s after it's made (`prepareChange`; only one
  prepared after the very last change is sent: an older one could hold
  what was undone since) and
  leaving sends it within the event itself (`keepalive`), its answer
  taken in by the next exchange (`inFlight`; unanswered, it's sent
  again, harmlessly); when back online, if something was waiting or
  failed; and "Sync now"; a change
  that leaves nothing to send makes no request (`onlyToSend`), and a
  device stops itself past `DAILY_EXCHANGES` automatic ones in a UTC day
  (pause `daily`). Requests and the relay's rows written are each a
  100,000-a-day allowance shared by every player: `sync.e2e.ts` checks
  two hours of play cost about four requests, and the relay's tests one
  row per change (`MemoryBoxStore.rowsWritten`); keep both. One
  exchange at a time across tabs (Web Locks), and a request that hangs
  is given up (`relayTimeout`, half a minute and more for big ones).
  At a glance, an icon beside Settings
  (`SyncIndicator`, only on a device that syncs; in an adventure's bar
  on phone and tablet, only for trouble) says how it's going
  (`syncGlance`: synced, sending, changes waiting, offline, paused,
  something to look at; a shape each, not only a colour), and a tap
  opens Settings at the sync's card (`askForSyncCard`).
  Failures pause it and
  say so (`SyncStatus` in localStorage, shared by the tabs; a dot on
  the Settings button past 15 minutes, `syncNeedsAttention`): offline;
  relay unreachable or its free daily allowance used up (it then
  answers for us without CORS, so the two can't be told apart: retried
  with backoff, at the latest after midnight UTC plus up to 30 minutes,
  `nextSyncReset`); a box closed from another device (this one stops);
  data from a newer app (stops until updated); something failing on the
  device itself (its storage, say: `unexpected`, retried with the same
  backoff, with a report to paste in the feedback form, `syncReport`,
  which leaves out the error's message since it could quote the journal).
  What changes the code (`linkDevice`, `changeCode`, `unlinkDevice`…)
  goes through `exclusively`: it takes the exchanges' lock and cuts the
  one waiting for the relay, which would save the old code back. A
  "Replace everything" restore replaces every device's data
  (`replaceEverywhere`, `RestoreChoice` warns and offers a backup of
  what's there): `backupReplace.ts` dates the backup so it wins every
  merge (what it lacks is a deletion, what it brings back a restoration),
  so a new field merged by its own date needs dating there too. A change to how records are merged raises
  `STATE_REV` in `syncEngine.ts` (each device then gets and sends
  everything once more, since the old version marked as received what it
  left out), and needs a look at `outdated` in `syncData.ts` (what's sent
  again to a device that showed an older copy; never on a tie).
  Every button in the card catches its failure and says so. A device unsynced for
  335 days asks first (deletions are kept a year: merging could bring
  some back); a clock more than 2 minutes off is pointed out (the
  newest edit wins by each device's clock). A link `#/?vincular=CODE`
  (the QR) opens Settings and asks; it never links by itself. "Scan the
  QR code" reads it with the camera inside the app (an iPhone's camera
  would open Safari, apart from the installed app; `qrScan.ts`: the
  browser's BarcodeDetector, or jsQR in its own chunk, left out of the
  service worker's precache; only shown with a
  camera), then asks the same way (`offerSyncLink(code, "scan")`). Settings
  per device (theme, mode, language…) don't travel, as with "merge".
  The devices sharing a code (`syncDevices.ts`) are known only inside
  what's sealed: each change carries its sender (a random id kept in
  localStorage and a name, made from the browser or chosen on the
  card), a snapshot the whole list; a device with nothing to send says
  it's there once a day (an empty change); one not heard of for 60 days
  drops off the card's list.
  Not a backup: the backup reminders stay as they are (`BackupNote`
  says so on a device that syncs). The card's "How it works, security
  and privacy" (also from About's privacy note, `SyncHelpButton`) is
  the full explanation for players (long texts `sync.help`): keep it
  true to the code (what the relay keeps, what travels, the limits),
  like the README's "Device sync" and the privacy note. The relay keeps
  no request logs (`observability` off in `wrangler.jsonc`): the note
  says no IP addresses are kept. Its state (code,
  last number, prints) is IndexedDB's `solo-compass-sync`; whether the
  device syncs and the last status, localStorage (`solo-compass:sync`,
  `solo-compass:sync-status`).
- **Full backup/restore** (`backup.ts`, wired into `SettingsPanel`): exports
  everything above into one `.json` (download, or "Send" through the
  share sheet, as `.txt` on Chromium), and restores it either by
  **merging** with this device's data (`backupMerge.ts`: union by id,
  newer edit wins via `editedAt`/`updatedAt`/`notesUpdatedAt`/
  `oracleUpdatedAt`, and the game table's picks by their own date) or by
  replacing it ("Replace everything" asks again in `RestoreChoice`: it
  wipes the device, and a file can arrive unasked); then reloads so every context picks up the result.
  Deletions are recorded by id (`deletions.ts`, also in the backup) so a
  merge doesn't bring back what was deleted on either device: anything
  new that deletes data must call `recordDeletions` (and its undo
  `undoDeletions`: the deletion may have travelled already, so the undo
  is kept, dated, and the newest of the two wins). They're kept for a
  year. An adventure's `updatedAt` moves with every entry, so anything
  of it that can be changed on its own (name, status, star, notes…)
  needs its own date for the merge.

### Lonelog (`src/lib/lonelog.ts`)

The journal's storage/interchange format is [Lonelog](https://lonelog.itch.io/lonelog)
(spec 1.7.0, source in github.com/lonelog/lonelog), an open plain-text
notation (`@` action, `?` question, `d:` roll, `=>` consequence,
`=== Title ===` for sessions, `S1 *context*` for scenes). A session
keeps its day of play (`date`, set when it's opened so moving it
doesn't change it; shown in its header by `SessionDate`), written as
a `[Date] 2025-09-03` line below it and read back from that or
Lonelog's other forms (`Date: … | Duration: …`); an imported session
without one has none (`""`), and older ones fall back to their
timestamp (`sessionDate`). Rolls that
carry their own symbol (`tbl:` content: a table, a generator, a card;
`gen:`, its form before 1.7; a bare `-> answer`) keep it in the roll's text and are written back as is;
the app's own table rolls are `tbl: Name d66=42 -> …` (`formatTableRoll`)
and quick inspiration a `tbl:` with several dice (`isGenerator`; a `tbl:` with no result is a table written out, `isTableDefinition`, never a roll). Scenes are their own entry kind
(`scene`, text "S4 *Tavern*", numbered by `nextSceneId`, offered in the
composer beside "New session", listed under their session in the
index). A new scene can be tested, optionally (a switch in the
composer, off until turned on): the selected oracle answers "Does the
scene go as I expected?" at Likely, and `sceneVerdict` reads the
answer (expected / altered / interrupted) for the consequence's
placeholder. No rules of its own, so it works with any oracle.
Everything else stays a note and is only *drawn* differently
(`lonelogLines.ts`: `@(Name)` actors, dialogue, `(note: …)` asides,
`\---`…`---\` narrative blocks, the add-ons' `[COMBAT]`/
`[DUNGEON STATUS]`/`[RESOURCES]` markers and `Rd1` rounds; a
consequence never joins a scene or a block marker). In the journal
every open session's bar (`SESSION_BAR`) and the scene being read
(`.scene-bar` in `index.css`) stay pinned below the adventure's bar
(`--pin-adventure`, `--pin-session` in `index.css`; on a phone held
sideways only the adventure's bar is), so old entries always show
where they belong. The front matter
carries the campaign header (`title`, `start_date`, `last_update`) and
import names the adventure from it (`parseTitleFromMarkdown`). **Used**: the
core and the Combat, Dungeon Crawling, Resource Tracking, Dice and Cards
add-ons. **Left apart on purpose** (separate systems): Partylog, Lorelog,
Maplog and the Wargaming add-on; what's theirs is kept as text and
exported the same (tested), never in the notebook. The guide
(`scopeUsed`/`scopeApart`) and the README say so: keep the three in step. The Cards
add-on's draws (`tbl: draw=Qs -> …`; they give content) are rolls like any other (see the
dice below). This module does both directions:

- `exportAdventureToMarkdown` — produces a `.md` valid for any
  Lonelog-compatible tool, not just this app.
- `parseMarkdownToEntries` — deliberately permissive: any line that doesn't
  match a recognized Lonelog symbol (free prose, tags) is kept as a note
  instead of failing the import. Indentation is only visual in Lonelog
  (§2.3): an indented line continues the previous entry unless it starts
  with a symbol (`d:` under its `@` is its own entry); continuation lines
  that start with one are exported escaped with `\`. Code fences (how
  Lonelog wraps notation in digital logs) are skipped.

What 1.7 settled, and where it lives:

- **The player's rolls** are stored as "Attack d20+5 -> 19 (14 + 5)" (what
  every reader of rolls expects) and written to Lonelog as `d: Attack
  d20+5[14]=19`; `rollLine.ts` converts both ways (only if it comes back
  the same). Wherever a roll is seen as text (the .md, copying, editing
  an entry, the dice help) it's the Lonelog form; the drawn box is the
  only other way it shows.
- **Compact form** (`lonelogCompact.ts`): a line of notation with several
  elements becomes one entry each on import; a symbol in the player's
  own words is escaped on export (`\=>`). Prose is never split.
- An oracle question carries its **likelihood** unless it's even
  (`askedQuestion` in `rollLog.ts`), answer codes (`Yb`, `Nx`) are read
  and shown written out (`answerCodes.ts`, `expandAnswer`), and a bare
  answer is always an oracle's.
- `PC (Alex): "…"` with several PCs; a storyline's first scene says its
  point of view (`T2-S1 *City* @(Jordan)`), who a bare `@` is in all its
  scenes (`storylineViews`: their name is drawn on each of its actions).
- A table written out (`isTableDefinition`) has a button that opens it in
  the tables' editor (`definitionDraft`); otherwise it's only text.
- Retired forms (the spec's Appendix E.3) are read, never written.

The first screen doesn't load `lonelog.ts` nor `lonelogTags.ts`:
`useJournal` gets an import already read (`readLonelog`); keep it so.

There's also a read-only **HTML export** (`htmlExport.ts`, theme read
by `htmlExportTheme.ts`): one self-contained page in the theme on
screen (colours as editable CSS variables at the top, display font
embedded), with the notebook beside the journal and the rolls' dice and
cards drawn (`drawRolls.tsx` renders the screen's `RollDrawing` as inline
SVG, so dice and cards carry their own colours, not classes). Lonelog stays the
interchange format.

### Rolling from several screens (`src/hooks/usePlayActions.ts`)

Asking the oracle and rolling on a table can happen from the Oracle screen,
the Tables screen and an adventure's "game table" (`PlayTools.tsx`:
oracle, tables and dice). All of them go through `usePlayActions`, which
always records to history and, if there's a target adventure (the active
one by default; the game table passes its own adventure id), logs the
Lonelog entries. Don't duplicate that logic in a view.

The game table tools are the same components in two places: a bottom
sheet with tabs opened from the one-row composer (`JournalComposer`,
mobile, a single "Roll" button that reopens the last tab, and tablet,
the three named; `Modal` with `sheet`, so it stays a bottom sheet on
tablet too) and a fixed right-hand panel (desktop, where the composer
has no tool buttons; each tool folds under its heading there, kept in
`notebookSections.ts`, and stays mounted so the tray survives). The composer's text is an auto-growing textarea:
Enter sends with a fine pointer (Shift+Enter = new line); on touch Enter
is a new line and the send button sends. Its "Dialogue" mode picks who
speaks (the PC, the cast's NPCs or any name) and logs a note in
Lonelog's dialogue form (`formatDialogue`: `N (Odile): "…"`); "In-world
text" is typed as is and logged as a narrative block (`formatExcerpt`).
Lonelog typed at the start ("@ ", "=> ", "N (Odile): ", "\--- ", "=== ")
switches the type by itself (`composerShortcut`); a typed question (ends
in "?", in a note, an action or a consequence; not dialogue) can
optionally go to the oracle (a button beside send, or Ctrl+Enter),
with the likelihood it'll be asked with shown above the field, one tap
to change (`LikelihoodPicker` `inline`), and Alt+Shift+1…7 pick the type (plain Alt+number/letter
belongs to the browser). The likelihood picked is shared by the Oracle
screen, the game table and that question (`OracleContext`, not saved).
A session or a scene (their "⋯") and the whole adventure (its menu)
copy to the clipboard as Lonelog with all they hold
(`sectionToLonelog`). Deleting or editing an entry shows an "Undo"
toast; Ctrl/Cmd+Z does the same while it's there. The composer's entry type and the roll a consequence links
to live in `AdventureDetailView`, because both places change them (after
any roll the composer switches to "Consecuencia").

### Sample adventure (`src/lib/sampleAdventure.ts`)

Offered only as a discreet link in the empty-journal state (never
created on its own, and opened without making it active). The script
lives in the long texts (`LongTexts.sample.script`, see i18n); rolls are given as dice
and written with the same format as `usePlayActions` (oracle verdict via
`judgeDice` in `oracle.ts`, every die its question's likelihood
throws, which a test checks; table results from the real tables, loaded
first with `loadMeaningTables`; quick inspiration as the same `tbl:`;
dice formulas written as `rollFormula` writes them), then imported as
Lonelog, with session dates, pinned notes and notebook descriptions
(`sample.descriptions`). It's the showcase: it uses every kind of
entry, note form, roll and notebook section, and a test checks it
still does (and keeps both languages' scripts in step). When adding a
visible journal or notebook feature, work it into the sample.

### Notebook: pinned notes, characters and places

Each adventure has a notebook (`AdventureNotebook.tsx`): in the left
column at `xl` (under the session index; a column of its own at `4xl`),
a sheet below that, opened from the adventure's bar (its notebook
button, pinned with the bar beside the sessions, so always in reach).

- **Pinned notes**: `notes` on `Adventure` (so they ride along in the
  backup). Edited in place, saved after a short pause. They (and the
  descriptions) take a light Markdown, read by `noteMarkdown.ts` and
  drawn by `NoteText` (and the HTML export): headings, bullets,
  numbered items, quotes, a divider, **bold**, *italic*, ~~struck~~,
  `code`, links and bare web addresses; `- [ ]` lines are tickable
  checkboxes. Stored and exported as typed. Not entries: no date, editing them doesn't
  touch `updatedAt`. In the .md they're the YAML front matter's
  `notes` field (Lonelog §5.1), written and read back by `lonelog.ts`.
- **Descriptions**: free text per character/place/thread,
  `descriptions` on `Adventure` keyed by `castKey`, each with its own
  `updatedAt` (merged one by one). Like the notes, not entries and not
  tags (Lonelog has no description field); in the .md they're a
  `descriptions` front matter field, one `[N:Name] text` line each.
- **Characters and places** are Lonelog tags (`lonelogTags.ts`):
  `[N:…]` NPC, `[PC:…]` PC, `[L:…]` place, `[E:…]` event, `[#N:…]` reference (changes
  nothing), with `-`/`a>b` (`→`), "HP 6"/"HP-2" stats ("ATK +3", with a
  space, is a bonus), `×N` counts and `category:` values, which replace
  what it held (`category:+v`/`-v` one entry); a multi-line tag starts
  its element over. They stay
  in the entry text as written (so they round-trip for free); the
  cast and each element's state are **derived** from the entries
  (`buildCast`), never stored. Tags inside roll entries are roll
  context and are skipped. Adding one or logging a change from the
  notebook writes a tag note in the journal; "Mention" inserts
  `[#N:Name]` into the composer (`insertRef`). Typing `[` in the
  composer or while editing an entry suggests the cast (every kind, no
  limit, in a scrolling list: the last three named first, then
  alphabetical) and offers a new one of any kind
  (`useTagAutocomplete` + `TagSuggestions`; the pure parts,
  `findTagQuery`/`tagOptions`, in `lonelogTags.ts`). Who acts and who
  speaks stay Lonelog's own notation (`@(Odile) …`, `N (Odile): "…"`,
  not tags, so other tools read them), but behave like one: "(" at the
  start of an action and "N (" at the start of a note list the NPCs and
  PCs (`findActorQuery`; picking writes the name and closes the
  notation), and in the journal the name opens them in the notebook
  when it's a character there (`characterNamed`; "PC:" is the storyline's point of view, or the first PC named, `mainPc`;
  each name of the spec's `@(A > B)` assist and `@(A+B)` joint actors,
  `actorParts`). Keep both strictly as the spec writes them: `@(Name)`
  with no space, `N (Name): ` with one, and `PC: `; a dialogue line in
  any other shape is just a note. (Actions are stored without their
  symbol, so an action's text starting "(Name)" is that character's.) The sample
  adventure uses tags and has pinned notes (`sample.notes`) and
descriptions (`sample.descriptions`).
- **The official add-ons' tags** (derived the same way): rooms
  `[R:4|status:cleared|description|exits:N R2]` (`exits:+E R7` adds;
  Spanish `estado:`/`salidas:` too, and `pos:`, `owner:`, `where:`, the same
  category in either language and shown in the app's, `showDetail`; fields by order as before 1.7), foes
  `[F:Thug A|HP 6|pos:Close]` (`foeIsOut` for dead/fled/×0), items
  `[Inv:Torch|×3]`/`[Inv:Torch|×-1]`, decks `[Deck:Main|×38|out:Qs]` and
  purses `[Wealth:Kael|Gold 45|Silver 12]` (one member per owner and
  currency, `purseKey`; money from before 1.7 has no owner and is taken
  into the first purse that names it, keeping its key: resolve keys with
  `findMember`), all `QUANTITY_KINDS` with −/+ in the notebook's Inventory
  section. What's typed in the notebook goes through `writeDetails`.
  A "label value" change keeps the label (`Supply d8>d6`).
- **Threads and progress** are tags too: `[Thread:…|Open]` (one state
  at a time, English or Spanish words, `threadStatus`), clocks
  `[Clock:Name 2/6]` (and `[E:Name 2/6]`, before 1.7), tracks `[Track:…]` and
  timers `[Timer:Name 3]`; the number is read from the name
  (`progress`, also "+1"/"-1"). The notebook's −/+ log the new value as
  an entry (the journal is a record); several in a row on the same
  element, at the end and within minutes, become one (`combineSteps`).
  "Rename" changes it in every entry (`renameInEntry`: its tags, numbered
  ones too, and an NPC's dialogue and `@(Name)` actions; its
  description moves to the new key), with Undo. A full clock or track,
  or a timer at 0, says so quietly where its number is
  (`progressDone`), in the notebook and the journal's chips. Past six
  elements the notebook has a search (name or trait).
  "Show its entries" filters the journal to one element (`filterGroups`:
  its tags, and a character's dialogue and `@(Name)` actions, each with
  its block) until the filter is removed. "Roll on the list" (NPCs, places,
  open threads) logs a `roll` entry and closes the sheet like any roll;
  its button and the roll's name say what it picks from (`tbl: PNJ d3=2
  -> Odile`: PCs and closed threads aren't in it).
- **Carrying on in a new adventure** (`continueAdventure.ts`, the ⋯
  menu, `ContinueAdventureDialog`): a blank journal whose first note
  says where it comes from and holds every element's current state as
  one tag (`snapshotTag`, which reads back to the same state: tested on
  the sample in both languages), plus the pinned notes, descriptions,
  oracle and game table picks. The old adventure isn't touched; the new
  one becomes active. When a new kind of tag or state arrives, keep
  `snapshotTag` round-tripping it.

### Journal rendering (`src/components/journalShared.tsx`)

Lonelog is the export format, not the on-screen view: entries render with
an icon per kind, and `buildEntryBlocks` (`src/lib/journalUi.ts`) groups
a question + its roll + the following consequences into one card.
The journal's order is the entries' `timestamp`, and for the same
millisecond their kind (`compareEntries`: question before its roll,
roll before its consequence; storage hands back ties in id order). A new entry
at the end is never older than the last (`appendEntry`). "Write below"
(an insertion point in `useJournal` that every `addEntry` honours,
tools included) and moving an entry up/down place it between its
neighbours (`journalOrder.ts`), nudging later ones when there's no room.
A lone entry that tells (note, action, dialogue) is drawn without a
frame; blocks and rolls keep their card.
**Zen mode** (⋯ menu or Z; `zenMode.ts`, `isStoryEntry`) shows only
what's told: no questions, rolls, asides, block markers, rounds or
tag-only notes; every entry frameless (`EntryActions.story`), no
moving or writing below (hidden neighbours), the composer and the game
table hidden and the text centred. A view only, per adventure and not
saved; the search searches the story, and jumping to an entry it hides
leaves it.
Oracle answers are colored using the linked history entry, falling back to
parsing the roll text (`splitRollText`) for imported journals. Character
and place tags render as chips (`TaggedText`); tapping one opens it in
the notebook. A short chip never breaks; one past `LONG_TAG` characters
(a room with its exits) wraps with the line, which is why a chip is a
`span` with `role="button"` and not a `<button>` (it can't break).

### Oracles (`src/lib/oracles.ts`, `oracleEngines.ts`)

Four yes/no oracles, picked from the name next to the Oracle title
(`OracleSwitcher`; the game table's `OracleTool` carries the same
switcher and help, so it changes from the journal too). Each adventure
is played with its own (`oracle` on `Adventure`: the last one picked in
it or asked from it, `setAdventureOracle`, also by `usePlayActions` on
every question): `AdventureOracleScope` hands it, through the same
`OracleContext`, to everything on the adventure's screen and to the
Oracle screen while it's the active one, and the switcher then says
whose it is. A star marks the favorite: an adventure that hasn't used
one yet starts with it, and so does the Oracle screen with no active
adventure (else the device's last used, saved per device): **Recluse** (the default, the
author's favourite; mechanic in `oracle.ts`), **Loner**, **Ironsworn**'s
"Ask the Oracle" and **One Page Solo Engine** v1.6. `oracles.ts` holds
each one's credit and verbatim attribution (all listed in Settings →
About); `oracleEngines.ts` their mechanics, as engines that declare the
dice for a likelihood and how to read the kept ones. Rolling throws
those dice (`rollOracleWith`, called by `usePlayActions`); before the
first roll the Oracle screen draws them blank (`OracleWaiting`, from
`oracleDicePlan`), and the result card takes its answer's colour and is always as high as
its oracle's tallest answer (`OracleVerdictSpace`; Loner's twist apart); the help's
odds table (`OracleHelp`) comes from `oracleOdds`, which goes through
every possible throw, so the percentages always match (tested against
the books' numbers). Loner and OPSE offer three likelihoods
(`oracleLevels`; the picker shows only those, `fitLikelihood` maps the
rest to even). A roll keeps its `oracle` and every die (`dice`; old
Recluse rolls only have `white`/`black`, read through `oracleDice`).
Loner's Twist Counter is derived from the history, each adventure's
rolls apart (`lonerTwistCounter`), never stored, and shown beside the oracle's
name while Loner is picked (`TwistCounter`); the third double rolls its
two twist tables, preloaded while Loner is selected. In the journal an
oracle roll is "Name: dice -> answer" (`formatOracleDice`/
`formatOracleResult`; a colour thrown several times, a likelihood's
dice, lists them all after the one that counted, "blanco 5 (2, 5, 1)",
and the journal draws the others faded; before 1.6.3 only that one was
written, still read), told from any other roll by its dice's names
(`readOracleDice`); before 1.5.1 it was "Name — dice", still read
(`fixOldOracle`). Licences checked: never add an NC one (Mythic, Juice) or
one with no published licence (MUNE).

### Tables (`src/lib/tables.ts`, `tableGames.ts`, `customTables.ts`)

`DiceType` is `"d66"` (two d6 as tens/units) or any `dN`. Tables have an
optional `game` attribution/link, favorites, and search. Built-in tables
come one game at a time, one folding block per game on the Tables screen
(which blocks are open is a per-device localStorage setting,
`tableSections.ts`), listed under "Collections" after "Yours" (generators
and own tables), each a bordered list (`SectionList`); from `2xl` the
blocks are tiles and the open one spreads below them (`FoldingSection`).
An open block's heading stays pinned while its tables scroll by.
A table's row (`TableRow`) rolls with a button that names its die.
"Search the results too" (a switch under the search, off by default,
`tableSearch.ts`) also matches a table's results, each table's folded
once per load (`matchingEntries`), and lists the first three that match
under the table, marked.

**Each game's data is loaded on its own, never in the main bundle.**
`src/lib/tableData/<game>.ts` holds its tables with both languages side
by side (rows `[from, to, en, es]`, no `es` for proper names); each file
is a separate chunk behind a dynamic `import()` in `TABLE_GAMES`
(`tableGames.ts`). The index there stays small: title, credit, table
count (for the folded block) and which ids are the game's (`owns`, to
find a favourite's game without loading). Loaded games are cached for
the session in a tiny external store (`loadGame`, read with
`useSyncExternalStore`); the service worker precaches every chunk, so it
works offline. Screens say which games they need through
`useMeaningTables(games)`: the Tables screen asks for Solo Compass's
(quick inspiration), unfolded blocks and the favourites' games, and
`"all"` while searching; the game table, its tables' games until
you search. Never import a data file statically (that pulls it back into
the main bundle); outside React use `loadMeaningTables`. A test keeps
each game's `count` and ids in step with its data. Adding a game: a data
file plus its `TABLE_GAMES` entry.

- Solo Compass's own (`tableData/soloCompass.ts`): original, generic
  tables written for the app (no content copied from licensed games).
  Their ids are listed in `SOLO_COMPASS_TABLE_IDS` (the sample script
  refers to them).
- Third-party tables under an open licence (CC BY or CC BY-SA, never
  NC): Ironsworn, Delve, Ironsmith, Starforged, Starsmith (Datasworn), Loner,
  Knave, Cairn (2nd ed., from its GitHub source), the Lazy GM's
  Resource Document and One Page Solo Engine's "How much?" (its
  yes/no oracle is one of the four), with our own Spanish
  translation (a translation of a BY-SA text is BY-SA too). Each table
  carries its `game` credit; `TABLE_CREDITS` (`tableCredits.ts`, only Settings loads it; Settings → About, and the
  README) holds each source's attribution wording verbatim. Never add
  text that is only CC BY-NC-SA (Starforged's full rulebook, Sundered
  Isles' tables): check each table's licence in Datasworn.
  A third-party game has a `game.tag`: rolls are logged as
  "Ironsworn: Action" (`tableRollName`), since names repeat across games.
  Personal names (given/family) are never translated. A table that is an
  exact copy of another game's is left out (the original game keeps it;
  a test checks it); expanded versions (Ironsmith's and Starsmith's d300) stay. Within a
  game, identical tables the book gives for different contexts stay too.

Every built-in table has a `theme` (`TABLE_THEMES` in `tables.ts`:
inspiration, plot, characters, names, places…), shared by all games and
named in the dictionary (`tables.themes`). The Tables screen filters by
theme (chips under the search; like searching, it loads every game),
the search matches theme names as well as game names (there and in the
game table), and an unfolded block groups its tables by theme. When
adding a game, give each table the closest existing theme; a test
checks they're all known. The player's own tables can have one too
(optional, picked in the editor; "Temática:"/"Theme:" line in the .md,
`theme` in JSON, read by id or by name in either language).

The player's own tables (`customTables.ts`, state in the
`CustomTables` context) are converted to the same `MeaningTable`
shape (`custom: true`); they're read from IndexedDB only when a table
screen asks (`load`, called by `useMeaningTables`), not at start-up.
`useMeaningTables` returns built-in + custom, so screens never read
either list on their own. Their text format
(editor, import, export; `customTableText.ts`, apart from the storage
the first screen loads) is deliberately permissive: one result per
line, optional leading ranges, list markers, Markdown tables; the .md
export is read back by the same parser (tested). "Quick inspiration"
(`rollInspiration` in `usePlayActions`, given the tables by
`useMeaningTables().inspiration`) rolls Acción + Tema together: two
history rolls, one journal entry. The player's **generators**
(`generators.ts`, state in the `Generators` context, their own
IndexedDB collection and backup schema 6) do the same with any tables
they pick, by id and in order (`rollGenerator`, a `tbl:` entry); a
table that's gone is skipped. Screens that show them load their
tables' games (`generatorGames`): the Tables screen (a folding block,
edited in `GeneratorEditorDialog`) and the game table (under quick
inspiration).

A table result can ask for more rolls (`resolveResult` in `tables.ts`,
kept light on purpose): "Roll twice"/"Tira dos veces" (and three times,
and Ironsworn's "Roll twice more on this table…") rolls again on the
same table; `{Table name}` inside a result rolls on that table among
the ones currently loaded (mostly for the player's own tables). The
extra results are joined with "→" and "·", never "->" (the journal
splits a roll's text at its last "->").

The Dice screen (`DiceView`, `/dados`) is the same `DiceTool` with every
die: the built-in ones (`BUILTIN_DICE`, large tiles with their outline,
`DieOutline`) and the player's own (a name and
a formula, `savedRolls.ts`), where they're made and starred (the
built-in favourites as chips under "On your game table"). Wide enough
(`@xl`), `DiceTool` puts the dice on the left and the tray on the right;
on a phone "Log it" stays pinned above the nav while rolls wait. The game
table's `DiceTool` shows only the dice on that adventure's table, and
its `TableTool` only its tables (the rest by searching): what the
adventure picked for itself (`gameDice`/`gameTables` on `Adventure`,
ids, dated for a merge; "Pick dice"/"Pick tables" open
`GameTablePickers`, "Back to my favorites" sets them to null) or, until
it picks, the favorites (`gameTablePicks.ts`): built-in dice
(`diceFavorites.ts`, localStorage, all of them until changed; in the
backup's settings), the player's starred dice and the starred tables
(`tableFavorites.ts`). A typed formula can be saved from it as a
favorite die of one's own, which joins that adventure's pick too.
Beside each tool (and the Oracle screen's switcher while an adventure
is active) a quiet `SourceTag` says where it comes from ("Your
favorites" or "This adventure's"; the oracle's from `oracleSource` in
`OracleContext`), and the three dialogs (`OracleSwitcher`,
`GameTablePickers`) open with the same `SourceNote`: where it comes
from, the rule, what it means now. The quick guide has a part on it:
keep the four in step.
The tray is a preview: nothing is kept until "Log it" (the journal
entry, and one history roll per die, kind `"dados"`, its text as the
journal writes it; starred and filtered there like the oracle's and
the tables') or, with no adventure, "Save to history"; what's removed
or cleared isn't kept anywhere (`createDiceRollEntries`). Empty, on the game table it offers the
adventure's last roll again (`lastOwnRoll`). Every
history roll keeps the adventure it was for (`adventureId`, set by
`usePlayActions` and `DiceTool`; older ones are found through the
journal entry linked to them), shown on its card; none means a free
roll. The Dice screen's latest rolls can be rolled again into the tray
(`rollAgain`). A die of one's own has an optional text, which goes in front of
its roll in the journal (`savedRollLabel`: the formula names it
otherwise). The dice (`DiceTool`) also take a formula (`rollFormula`
in `diceNotation.ts`): the whole of Lonelog's dice notation add-on, a
small parser over its grammar (arithmetic and parentheses, `{…}`
groups, min/max, exploding with a condition, compounding,
penetrating, rerolls, unique, keep/drop, success pools with failures,
criticals, sorting, every form of description). Modifiers act in the
spec's fixed order; a condition right after `!`/`r`/`u`/`cs`/`cf` is
theirs (`3d10!>=8` explodes on 8+, `3d10>=8!` counts 8+). It's
written so the journal shows each roll die by die like the buttons'
rolls (`✓`/`✗`, `1→4` rerolled, `2↑`/`3↓` min/max, `▲`/`▼`
criticals); in a list of rolls each one keeps its own description
(`splitRollSeries`), and `d66=25 ->` stays a table roll's value, not
a formula. A typed `d66` is two d6 (11 to 66, as Lonelog's examples use
it), drawn as both; a die of 66 faces is `d(66)`. It used to be that
die: an old roll only it can give is read as `d(66)` (`fixOldD66`, when
the journal and the history are normalized). `diceRolls.test.ts` checks
that nothing the app rolls can come up impossible: add new dice there. Advantage/disadvantage is a switch for the next roll,
button or formula (`withEdge`: `d20` → `2d20kh1`, anything else
`{F,F}kh1`), then turns itself off. Its "?" (`DiceHelp`, on the shared
`HelpDialog` shell like `OracleHelp`) explains the buttons, how to
read a roll and each formula taken apart, with examples and the line
each leaves; a test rolls every example and checks the exact line, and
that the limits it states hold.

Rolls are drawn (`Die`: a silhouette per die in `SHAPES`, any die with
none is the d6's square with its number; `sides: 0` is a Fudge die):
never stored, the dice (`rolledDice.ts`: sides, value, how each counted)
are read back from the roll's text (`readRolledDice`, which walks the
formula along the detail; a test rolls every kind), so old, imported and
sample rolls are drawn too: tray, latest rolls (the first five),
history and journal (each roll, one or several, in its own box:
`splitOwnRolls`, what was rolled above, the total large, how it adds up
small below; `RollDrawing`, beside the text and no taller than
its line; also the cards, from `readCards`, and, from `readOracleDice`,
an oracle's dice, and from `readTableDice` a table's: a d66 is two d6; the
history keeps a table roll's `dice`; older ones are given theirs once, `historyDice.ts`). Past `MAX_DRAWN_DICE` or when the
text doesn't say, only the text shows. What's stored and exported is
always the text, exactly as Lonelog writes it.

A switch on the same tool turns the dice into cards (`CardControls`,
`cards.ts`), on the same tray: a standard deck (jokers optional) or a
tarot (reversals optional, or the Major Arcana alone), written as Lonelog's Cards add-on
(`draw=Qs -> Reina de picas`, a `tbl:` in the journal, apart from the tray's dice, `M16r` reversed; the name after "->" is
ours, `cardName`), shown with suit symbols (`showDraws`; drawn as a card in
the tray, the history and, `small`, the latest rolls: `PlayingCard`
from `cardLook`) and read as a
roll by the journal (a draw counts as a die in `splitRollSeries`).
Each draw is a `"dados"` history roll that keeps its `card`; without
repeats, what's left of an adventure's deck is derived from those
since its last shuffle (`cardsDrawn`), plus the cards waiting in the
tray; one taken off it goes back. Nothing else stored but the
shuffle times (`cardSettings.ts`, localStorage and the backup's
settings, merged by the latest).

### Journal search and stats

`journalSearch.ts` (every query word, accent-insensitive, in journal
order) is used inside an adventure (header magnifier; jumping unfolds
the session and highlights the entry via `entry-<id>` ids) and across
all journals from the list view (navigates with `state.entryId`), by
words and by type of entry (`entryType`, `FilterChips`: its kind, or
dialogue and in-world text; inside an adventure, a type alone lists all
of it).
`journalStats.ts` derives the adventure statistics from entries plus
the linked history, falling back to parsing roll text for imports.
The player's own dice are counted by die (`diceStats.ts`, read from the
rolls' text; every die that fell, dropped ones too): whether they run
high or low, runs, extremes, a favourite face, the sessions furthest
out. Each block folds (`StatsSection`); the journal list tells the luck of the dice
across every adventure (`AllDiceStatsDialog`; free rolls aren't in it). No system's criticals. Besides: what each session had, who and
where is named most (`mostNamed`) and the oracle's "yes" against the
chances of what was asked (`oracleChance`, only rolls still in the
history). A chart's columns (`ColumnChart`) and the heat map's days say
their detail when tapped. Statistics are for fun and curiosity, never goals or
pressure; role-playing flavour, but always clear what a number is.
Their heat map (`ActivityHeatmap`) is the last year as one row per
month and one square per day (31 columns fit a phone), with the
longest streak of days in a row. Every date shown for an entry (stats,
heat map, search results, notebook mentions) is its day of play
(`playDay`): its session's date, since everything in a session happens
during it; before any session or in an undated one, the day it was
written, and none for an imported one (`isImportedEntry`: an import's
timestamps are the import's).
Roughly how long it was played (`playMinutes`, each session's
`minutes`): the time between consecutive entries written in the app,
gaps over `PAUSE_MINUTES` left out, imported entries not counted. Only
in the statistics, and always said to be approximate.
Sharing (`share.ts`, Web Share API) is only offered where
`navigator.share` exists and falls back to download on failure.

### Icons and dialogs

Icons are Tabler Icons (`@tabler/icons-react`, MIT, outline, stroke 1.75), wrapped
with a `size` prop (`TablerIcon`); pick the closest Tabler icon instead
of drawing SVG or adding another icon set (only the compass logo is
custom). Screens import only from `src/components/icons/Icons.tsx`, an
index re-exporting one module per icon (`icons/set/IconX.tsx`; a new
icon is a file there and a line in the index). That's so each icon
travels with the screens that draw it: `vite.config.ts` marks those
modules side-effect free (`treeshake.moduleSideEffects`) and puts the
ones the first screen doesn't draw in one `icons` chunk; in a single
module, all 99 went into the first screen's bundle. Icons
are decorative (`aria-hidden`) unless given an `aria-label`, which makes
them an image with that name (an entry's kind is read that way). A
button that is only an icon carries a `title` too (the mouse's
tooltip): its name, or more where what it does isn't obvious (a star
says where favourites show up), and always true to what it does. The
logo (`IconCompass`, a four-point compass rose) is the same drawing as
`public/favicon.svg` and the PWA icons in `public/icons/`; change them
together. Don't write symbols like "+"/"−" as text in UI controls: some
theme display fonts draw "+" as a cross — use the icon. Number
fields use `NumberField` (−/+ icons; the browser's spinners are hidden
in `index.css`, they don't follow the themes), and lists to pick from
`Select` (a native select with our arrow). Every
dialog uses `Modal` (portal to `<body>`, closes on Esc, backdrop click
and going back: each open dialog, and each open menu (`useDismiss`),
is a history entry, `useCloseOnBack` and `modalHistory.ts`, taken off
a moment after it closes any other way):
the sticky desktop header would otherwise clip or cover dialogs rendered
inside it (`backdrop-filter`/z-index stacking). `Modal` owns the panel
frame and its width: every dialog is `size="lg"` (the same width on
desktop; its content goes into columns there rather than staying a
narrow strip), only a question to answer is `sm` (confirmations,
restoring a backup); inside go `DialogHeader` (title, icon, close; fixed),
`DialogBody` (scrolls) and, for a form's buttons, `DialogFooter` (fixed,
the submit names the form) from `Dialog.tsx`. Don't style a panel by hand.

### Responsive

Mobile-first; content takes the whole width up to `lg` (a tablet held
upright too), `lg` (desktop) moves the nav into a
sticky header (exactly `h-14`, `--spacing-header`; sticky columns below it use `top-14`; a
`1fr auto 1fr` grid so the tabs never shift when the adventure chip
appears; on phone and tablet it's hidden inside an adventure, whose
own bar, `AdventureHeader`, is pinned at the top instead),
hides the bottom bar and uses two columns where it helps (oracle
form/result, tables list/result panel). An adventure becomes a workspace:
journal + game table panel at `lg`, plus a session index on the left at
`xl` (below `xl` the same index is a dropdown in the adventure header).
Every block of that left column (sessions, pinned notes, cast, threads,
inventory) folds under its heading (`FoldingHeading`), and each
session's scenes show only for the current one until opened.
Every page uses the same content width as the header
(`PAGE_WIDTH` in `pageLayout.ts`: all of it below `lg`, then up to `4xl:max-w-[152rem]`; a screen's
frame is `PAGE_CLASS` and its title `PageHeader`: left-aligned, with
its actions on the right), so switching
tabs doesn't make the content jump; `2xl`, `3xl` (1920px) and `4xl`
(2200px) mean more columns, not longer lines (journal text stops at
48rem). An adventure opens at its end (the sample, opened with
`state.fromStart`, at its beginning); `main.tsx` sets
`history.scrollRestoration` to manual, since closing a dialog or menu
goes back in history and the browser would otherwise put the page
back where it was. Touch targets are 40px or more on a coarse pointer
(`pointer-coarse:`); a phone held sideways (`height < 30rem`) gets a
one-row nav. `useMediaQuery` is for the few things CSS can't do (a
different tree, a menu item). The mobile bottom nav has a fixed height
(`--spacing-nav` in `index.css`); anything resting on it (composer,
toasts) offsets by that same variable. Keep the journal free of fixed chrome on phones (one-row composer,
tools in sheets, entry buttons only on tap/hover). Components that live
both in a wide page and in the narrow desktop panel (e.g.
`LikelihoodPicker`) adapt with container queries (`@container`/`@md:`),
not viewport breakpoints. Check changes at phone, tablet and desktop
widths.

The pointer cursor on clickable elements and the keyboard focus ring
(`:focus-visible`, gold outline) come from base rules in `index.css`
(Tailwind v4 sets neither); text fields replace the ring with
`focus:border-gold`. An on/off option is a `Switch` (role switch, sliding knob), not a
button that looks pressed. Every button and link still needs its own `hover:`
state (on a selected item, the selection itself is enough). `Modal` moves
focus into the panel, traps Tab and gives focus back on close;
`useDismiss` adds arrow keys and Esc-returns-focus to dropdown menus.
Both keep the page behind from scrolling while open (`scrollLock.ts`,
a counter shared by dialogs and menus), so a menu must fit on screen:
`ActionMenu` opens towards the side with more room and scrolls inside
itself if it's still too long.

Desktop keyboard shortcuts (`src/hooks/useHotkeys.ts`): registered in
`Layout` (screens, `/`, O/T/D, `?`; Z, zen mode, by `AdventureDetailView`). Their legend (`ShortcutsLegend`)
is part of the quick guide (`GuideDialog`, drawn once by `Layout`,
opened with `openGuide` from `guide.ts`: `?`, Settings and the
adventure's ⋯ menu), which also explains writing in the journal, the
Lonelog notation and the tags; a test checks every example in it does
what it says. Screens don't pass refs up: they mark targets with
`data-hotkey="write"` / `"oracle"` / `"table"` / `"dice"` (space-separated
list) and, where the tool is folded away (composer sheet),
`data-hotkey-open="…"` on the button that opens it. When adding a shortcut,
add it to `ShortcutsLegend` too; new notation or tags go in the guide.

Deleting a journal entry or a history roll, and editing an entry, is
immediate with a "Deshacer" toast (`Toast` with `action`); `ConfirmDialog` is only for big,
irreversible actions (deleting an adventure, clearing history, restoring
a backup).

### Theming (`src/lib/theme.ts` + `src/index.css`)

Five themes (`fantasia`, `pulp`, `moderno`, `scifi`, `osr`; **`osr` is the main
theme**, also of everything outside the app: link preview, manifest,
promotion images; a new player starts with it in the system's mode, set in `theme.ts`, `mode.ts` and
`index.html`), each a
`:root[data-theme="…"]` block in `src/index.css` redefining CSS custom
properties (`--color-gold`, `--color-parchment`, `--color-ink-*`, etc.) and
`--font-display`. Components never hardcode colors — they use Tailwind
classes (`bg-gold`, `text-parchment`, ...) that resolve to these variables,
so a theme is purely a CSS-variable swap, no component changes. Light mode
is a second, higher-specificity block per theme
(`:root[data-theme="x"][data-mode="light"]`) — mode is independent of theme.
`font-display` (the theme's display font) carries each theme's
character, so it's kept for short names that work as titles, at
`text-base` or larger: screen titles, the adventure title, the logo,
dialog titles, session and scene titles, game blocks and table names,
card headings, empty states, the big oracle button and answer, the
twist, big stat numbers, changelog chapters. Not for running text,
anything smaller than `text-base`, menu items, answer chips, tool
buttons or help headings: some display fonts are hard to read small
and the app gets visually crowded. The HTML export follows the same
rule.
Secondary text (dates, counts, hints) is `text-parchment-faint`, a
token per theme and mode set to read at 4.5:1 on a card; never fade
`text-parchment-dim` with an opacity (`/50`, `/60`…) for text, it falls
below that (only `disabled:` states may). A roll's result is announced
to screen readers through `announce.ts` (called by `usePlayActions`
and by the dice tray, read by the one live region `Announcer` in
`Layout`). Journal structure is navigable by headings: adventure h1,
sessions h2 (the fold button inside the heading, named by the session),
scenes h3. Animations and smooth scrolling stop under "reduce motion"
(`index.css`, and `smoothBehavior`/`scrollBehaviorFor` in
`scrolling.ts` for scrolling from code: use them instead of
`behavior: "smooth"`; a trip of more than two screens is a jump).
Contrast was checked with axe in every theme and mode (2026-11-11), and
`a11y.e2e.ts` keeps checking it: keep text tokens at 4.5:1 on
`ink-800`, and in light mode `gold-soft` (hover) darker than `gold`,
not lighter. A colour token faded with an opacity for text (`text-no/90`)
or `parchment-faint` on a tinted card falls under it. A control's
accessible name starts with what it shows (WCAG 2.5.3): an `aria-label`
that hides its visible text fails.
`THEMES` in `theme.ts` must stay in sync with the color values actually
defined in `index.css` (used for the theme-picker swatches). Because some
themes (notably `osr`) map the "gold" accent to a near-white/near-monochrome
color, don't rely on hue alone to signal state (active tab, selection, etc.)
— pair color with a shape/contrast change (e.g. a filled pill), not text
color alone.

### i18n (`src/lib/i18n/`)

`Dictionary` type (`types.ts`) is shared by `locales/es.ts` and
`locales/en.ts` — TypeScript errors if a key is missing from either.
Default language follows the browser (`es` if it starts with "es", else
`en`); a manual pick from the language switcher is saved to `localStorage`
and takes priority. Add new UI strings to both locale files.
Only the language in use is downloaded: each dictionary is its own
chunk (`loadDictionary`), `main.tsx` waits for it before rendering, and
`index.html` preloads it next to the main bundle (a small script
injected by `localeModulePreloadPlugin` in `vite.config.ts`, which picks
the language the way `loadLocale` does: keep both in step). Switching
language loads the other one first. So nothing in the main bundle may
import `locales/*` directly: tests get both through
`i18n/allDictionaries.ts`, and the table themes' names (read in either
language by `customTableText.ts`) live in `i18n/tableThemeNames.ts`.
The long texts (`LongTexts`: the sample adventure's script, notes and
descriptions, the content of the dice help, the oracle help and the
quick guide, and the device sync's card in Settings) aren't in the Dictionary: `locales/es.long.ts` and
`en.long.ts`, a chunk each, loaded when opened (`loadLongTexts`, read
with `useLongTexts`, which suspends: only in a component drawn once
what it shows is open, under a `<Suspense>`) and in the background once
the first screen is up (`preloadAll`). What shows before opening (a
help's button and title, the sample's link) stays in the Dictionary.
They were 43% of each dictionary; keep big texts there.

### Active adventure

Only one adventure can be "active" at a time (tracked by id in
`localStorage`, `activeAdventure.ts`). Any other non-archived adventure
is simply not active: "paused" is **not** a stored state, and no longer
shown (every adventure but one was, so it said nothing). Don't add a
`paused` field to the adventure model. Inside an adventure its bar
shows the active one with a dot and offers "Activate" otherwise (only
its icon on a narrow phone; the ⋯ menu says it in words); activating
it there says, in a notice, what that means (no tooltip on a phone).

## Roadmap

`docs/ROADMAP.md` is the internal roadmap (not shown in the app): planned
features, license research for new oracles/tables, known bugs and UI
review findings. Update it when an item ships or priorities change.

## Versions and changelog

Each changelog chapter is a version (`version`, semver: a chapter is a
minor, one of small touches a patch; 1.0.0 is Chapter XVII), with a
git tag (`v1.0.0`) on its last commit and a GitHub release whose notes
are the chapter in both languages. The newest chapter's version is
`package.json`'s (a test checks it), shown in Settings → About with the
commit (`appVersion.ts`, injected by `define` in `vite.config.ts`). To
release: add the chapter, bump `package.json`, commit, push, then tag
that commit and create the release, its notes printed by
`node scripts/release-notes.mts <version>` (`gh release create v1.2.0
--notes "$(node scripts/release-notes.mts 1.2.0)"`).

`src/lib/changelog.ts` is shown in-app (Settings → About → "Crónica de
cambios"), loaded only when opened (it's a big part of the main bundle
otherwise). It's written for curious players, not developers: role-playing
flavor ("Capítulo V · …"), no technical jargon, both languages per entry.
When shipping a user-visible change, add or extend the top entry.
