# Local Reset Course and Delete Course

Only the saved course selected by the learner is eligible. Reset removes its
`lessons/` records (every attempt and receipt, dated result, score and saved
evidence) and its `progress.json` claims. It keeps the built course, its level,
the builder's files and the shared archive. Delete removes the supported
selected course directory, including the build and that same progress. Neither
command touches sibling courses, standalone lessons, Practice, the Review
aggregate, shared archive/source files, settings or debug captures. A single
course attempt is still not individually deletable. This is local filesystem
removal, not secure erase, deletion of backups/copies or provider erasure.

## Contract

Both commands are bearer-authenticated. Course page and lesson detail return a
required opaque `courseVersion` bound to the physical owner, publication and
reset generation. Clients echo it unchanged. POST on the lesson's `/attempt`
requires `{courseVersion}`; claim/undo requires it alongside `build` and
`claimed`. An older client without these fields receives 400 before mutation.
Finish, Take Again, command replay and result lookup still use exact attempt
IDs, which are not reissued after an app Reset or course recreation. Existing
path-based attempts remain readable in their original, unreset course
without migration or regrading. New attempts use the durable course generation.
Start against a genuinely missing manifest
can only replay the already open stamped attempt with its saved build proof
and current owner/generation; it cannot create a register entry, issue a new
version or bypass a malformed manifest.

For either action (the JSON action is `"reset"` or `"delete"`):

1. POST `/v1/courses/{course}/prepare-removal` with `{action,courseVersion}`.
   Only show the final confirmation for the exact course and action after 200
   `{confirmation}`. Preparing or cancelling does not remove learner data.
2. After explicit confirmation, POST `/v1/courses/{course}/remove` with
   `{action,confirmation}`. Reset replies 200 `{action:"reset",courseVersion}`
   with the new version; Delete replies 200 `{action:"delete"}`. Existing idle
   watches on removed sessions get terminal `session_deleted`. Reopen the
   authoritative page/list; a replacement with the same slug is not the
   deleted course.

Confirmations are random, single-use, bounded to 64 pending entries and at most
five minutes of this backend's monotonic time. They do not survive restart.
They bind the action and exact owner, the page's publication and generation,
and the authoritative on-disk file roster and identity/change tokens. Under
the writer fences, commit checks the same proof again, including external
Practice/Review references. An intervening attempt, result or file replacement
cannot be covered by an old confirmation. Wrong course/action never runs the
command; an admitted confirmation is consumed even if revalidation refuses.
Do not auto-retry a destructive POST or automatically confirm a new snapshot.

| Response | Meaning |
|---|---|
| 400 `invalid`, 404 `missing` | Malformed request or no selectable published course. |
| 409 `stale-course`, `stale-confirmation` | Course/version changed, or confirmation is unknown, expired, already used, for a different action or no longer current. Reopen before deciding again. |
| 409 `course-busy` | Removal is reserved, or removal cannot proceed while a builder, turn or other admitted course/session request can still write or adopt state. Let work finish (or explicitly stop the tutor) and reopen. The operation does not stop a tutor in order to erase it. |
| 409 `course-layout` | Ownership or a supported file layout could not be verified. Unrecognized files, moved or duplicate records and ambiguous data fail closed. |
| 409 `course-referenced` | An attempt is linked from a saved Practice snapshot or Review item. The whole operation refuses; it does not rewrite or drop those records. Removing a standalone Practice session uses its ordinary delete. No new Review item deletion is introduced; suspending a Review item still leaves its reference. |
| 503 `course-recovery`, connection loss, other uncertain reply | The client cannot assume success or failure. Do not replay. Reconnect/restart if needed and inspect the saved course list/page. A same-slug replacement, changed version or incomplete response alone is not a confirmation of success. |

## Writer and recovery boundary

The disk record and claims files are authoritative; there is no progress index
to erase separately. The existing exclusive macOS learning-root store lease
excludes another backend. The manager admits no new open/Start/claim/retake/
finish while preparing or executing removal, and refuses already-admitted
work. It reserves the affected idle Sessions before acquiring the builder's
real root-wide `withBuildLock`; the official build CLI takes that lock before
loading/resuming any mutable build or writing a builder review. The store lane
excludes Review, practice creation, repair, and claim/start writes. Selected
record handles must be idle and are retired before intent publication; cached
attempt sessions cannot replay old receipts after a committed removal. Normal
course page/lesson reads use the owner identity and manifest cache, not a
destructive tree scan.

Ordinary Start and Take Again (including first Start) do not acquire the
builder lock. The official builder publishes the manifest by atomic file
replacement inside its existing course directory. It does not retire a live
owner or write attempt history or markers. The backend's lease and course
admission exclude app removal/recovery while creating an attempt; the store
lane serializes writes and initial marker creation. New attempts still use
the shared learning-folder admission rule: a populated root without the
builder's mark is refused without adoption or changes.

The store checks the requested target's publication and physical incarnation
before placing its attempt record; on first Start it also checks them after
the history scan, before writing the target's initial marker. A detected
change refuses as `stale-course`; reload the target. A root anchor may already
have been initialized when a change is detected during bootstrap. A manifest
rename *after* the final publication observation, even before the record
rename, is an overlapping in-place rebuild: the attempt may still commit
with the selected build stamp and its immutable packet. It is never
restamped onto the new publication. Carry On can continue that open
snapshot under the ordinary rebuild rules. This does not authorize starting
against an already detected stale version, or attaching an attempt to a
different physical owner.

The canonical lease root, courses directory and selected owner are checked by
device, inode and birth identity for transient versions, confirmations and
journal recovery. Saved attempt IDs do not use those physical identities.
Plan and recheck use only the known builder file types and known
lesson/claim paths, on the same volume, with singly linked regular files.
Those builder types are `build.json`, `course.json`/`course.md`,
`review.md`, `stop.md`/`stop-<n>.md`, `outline-<uuid>.json`,
`chapter-<n>-<uuid>.json`, `join-<uuid>.json`,
`chapters/<n>.json`/`.md`, and only their exact `<uuid>.tmp`
atomic-write leftovers.
Existing app atomic replacements have fresh inode/change tokens. Deletion
never uses recursive removal: it verifies the remaining manifest, fans in only
the permitted subdirectories, and unlinks recorded entries before removing
their empty parents. A release after a filesystem error never authorizes
deleting a newly observed member.

The versioned, private `.course-removal.json` journal records named paths and
ownership metadata, not learner content. Before Reset does any unlink, durable
journal publication commits the intent. Reset rolls forward the eligible
progress only, saves the new generation (`.attempt-epoch`), syncs it, and
clears the journal. Recovery checks the physical owner and the Reset journal's
saved root anchor; a journal from another physical store is not replayed. While incomplete, the backend fences reads/writes that
depend on that store and retires cached target handles. Delete's commit is the
same-parent rename into a journal-specific hidden quarantine; the
`courses/` directory is synced before destruction. If recovery finds no
quarantine, it never renames or cleans the live slug. If the quarantine
survives, cleanup checks its recorded inode and only its named contents,
independently of a new publication at the old slug. The final success response
is after cleanup and durable journal retirement. Failures after any uncertain
write are not reported as successful merely because the first path changed.

Startup recovery runs under the store lease and builder lock before session
service is ready. The read-only store/report path does not recover; it refuses
until the backend reconciles. Inconsistent journal or ownership, persistent
I/O errors, or an unsafe/stale lock that the builder cannot recover require
investigation rather than a guessed deletion. Missing already-unlinked
entries are handled during valid replay. Temporary transaction metadata
without a published intent has no learner content and is not replayed. The
fences cover the installed CLI and app, not concurrent Finder moves, manual
root edits, files restored from backup, or custom programs ignoring the
locks. Arbitrarily relocated bytes outside the supported learning-store
layout and APFS snapshots are outside the guarantee.

## Back up and restore the complete learning folder

After closing the backend and finishing any builder work, copy the whole
learning folder, including hidden files. Open that consistent copy as the
learning folder. Dated results, standing, claims and open attempts keep their
saved identity; the copied physical owner requires a fresh page version and
fresh confirmation. Reset and Delete affect only the selected live store, not
the backup. A restore can bring back data erased in the meantime.

New attempt creation uses a private random root anchor
(`.course-attempt-root`) and a random per-course generation (`.attempt-epoch`).
The latter names the root anchor and course slug. On first creation in an
uninitialized course the app publishes and syncs the metadata before saving an
attempt, under the store lease and serialized store lane. Reset can also
initialize the root anchor before committing its intent; Reset's anchor
initialization, marker rotation and recovery still hold the builder lock. An
interrupted initialization may leave a committed marker and no attempt; a
retry syncs and uses that marker instead of replacing it. The first published
marker does not change the pre-Start page version: the same physical course
is still in its initial, unreset epoch. Read-only views and legacy Carry On
do not initialize metadata. Reset switches to a new generation, forbids
path-based attempt IDs there, and changes the page version.

Copying an individual record or course from a different root or slug is not
a restore. A wrong or missing marker with namespaced data fails closed. To
bootstrap with a missing root anchor, the store checks all canonical course
owners for existing markers, then reads and decodes session records in root
`lessons/` and all canonical course `lessons/` directories. If only a course
marker is missing, it still reads those records: an opaque session filename
does not identify the course and moved history must not be mistaken for
absence. With a valid root anchor, only decoded namespaced history claiming
the target course blocks its initialization, but a missing, unreadable or
invalid candidate record can block bootstrap even if it actually belongs
to another course, standalone learning or Practice. This costs a directory
walk and full record reads/decodes proportional to the store's saved history
on that bootstrap, not on each Start, Take Again or read of an initialized
course. An invalid generation disables that course's progress and mutations
without blocking healthy courses in the catalog. Manual partial rollback is
unsupported: in particular, replacing every file of one course together
with its own authentic marker at the same slug in the same root cannot be
distinguished by the saved history identity. Live backups, copies with an
unfinished removal journal, and the unreleased inode-derived attempt format
are not supported; the backend does not guess missing ownership from saved
records. Physically replaced owners still refuse stale versions and
confirmations.

## Offline evidence

The checks copy the checked-in subject-neutral course and archive into newly
generated learning roots, never accessing real learner data. The removal tests
seed a checked-in offline `buildAll` run's `chapter-<n>-<uuid>.json` and
`join-<uuid>.json` transcripts; Reset must preserve their bytes, Delete must
remove only their course, and near-miss names must fail closed. The core tests
cover claim/seal/retake erasure, sibling and archive byte hashes, idle stream
retirement, queued/active operation refusal, attached Review/Practice,
moved/duplicate owners, malformed paths, a replacement with an identical
publication, stale version/confirmation/attempt commands, and fault/restart
cuts around intent, rename, cleanup, new epoch, and a lost final reply. A
child backend is killed with SIGKILL after Delete's durable rename; a
separate lock owner uses the builder's real stale-PID recovery to republish
the slug before the backend restarts. Recovery leaves the replacement's
bytes untouched. HTTP tests verify actual routing, authentication,
single-use confirmations, stale refusals, a damaged generation alongside a
healthy sibling, and first-Start races and interrupted marker publication.
The session tests hold the official lock while first Start, later Start,
idle Carry On and Take Again work in the already-published target, and
interrupt bootstrap with an in-place publication or an identical manifest
in a different physical owner. Reset works on an unstarted root and on a
root with only legacy unstamped history, including journal recovery at
intent, cleanup and rotation; stale Start and old IDs are refused.
The whole-root copy regression checks dated results, standing/history, Carry
On, Take Again replay, and Reset and Delete on the copy with the archive,
sibling, and untouched source verified byte-for-byte. A closed legacy-root
copy reads its path-based attempt and starts a namespaced successor without
altering the sealed predecessor. A direct command during a temporary
removal reservation gets `course-busy`, not a false missing session. The
headless course Start driver test exercises the versioned call using the
faux model offline.
No real learner result, macOS visible acceptance, power-loss test or secure
erase is claimed here.
