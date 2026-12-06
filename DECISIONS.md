# Decisions

Append-only ADRs. Reference from code as `// See DECISIONS.md#D01`.

## D01 - Telegram bridge as a bot plugin (2026-10-08)

Decision: relay logic stays in `bridge/`; bot owns lifecycle via `plugin/bridge.ts`, used only by
`wa.ts`, `event/connection/update.ts`, `cmd/dev/memory.ts`. Reason: same ownership boundary with far
less churn than moving `bridge/` under `plugin/`. Consequences: `bridge/mod.ts` gains `stopBridge()`
for SIGINT/SIGTERM.

## D02 - Bridge tree lives under plugin/ (2026-10-08)

Supersedes the D01 layout note. Decision: move the whole `bridge/` tree to `plugin/bridge/`;
`plugin/bridge.ts` stays the lifecycle facade, so callers need no changes. Reason: owner direction.
Consequences: pure rename; path fixes followed in the next commit.

## D03 - Unpinned dependency ranges (2026-10-08)

Decision: import maps use caret ranges; lockfiles stay exact. Reason: compatible updates flow
without a manual bump per release. Consequences: no blanket majors; docs point at import maps as the
range source.

## D04 - Pinned WA profile card per bridge topic (2026-10-08)

Decision: new topics open with a pinned profile card (photo plus about); picture changes re-send and
re-pin; a hidden photo degrades to a text-only card; no backfill for pre-existing mappings. Reason:
richer topic identity with minimal storage and no failure on missing photos. Consequences: three
safe-ADD `mappings` columns; pic URLs stay local-only and are never logged; needs bot pin rights in
the supergroup.

## D05 - Classification buttons on the profile card, business wipes (2026-10-08)

Decision: Personal/Business buttons ride on the pinned card sent once per new topic; Business wipes
the old topic and opens a fresh one. Reason: the standalone prompt had no in-flight lock, so
concurrent upserts posted duplicate prompts. Consequences: duplicates structurally impossible;
cleanup uses a droppable `cleanup` queue.

## D06 - Learned @Name mention rendering (2026-10-08)

Decision: relayed group messages teach a speaker directory; numeric mention tokens render as
`@Name`; the owner's address book is never read. Reason: bare-number tokens relayed poorly because
the bridge knew no member names. Consequences: `contact_names` table (LRU 2000) plus a 500-entry
cache; output stays plain text (no false pings).

## D07 - Silent group joins/exits (2026-10-08)

Decision: join/exit lines relay with `disable_notification`; promote/demote lines still notify.
Reason: owner direction; silence means no ping, not gone.

## D08 - Group settings menu with member browser (2026-10-08)

Decision: `/group` opens one in-place menu (paged roster, search, member card); search arms a 60s
intercept. Reason: avoid per-member message spam on large rosters. Consequences: needs bot delete
rights for the search intercept.

## D09 - Merged WA reaction footer with viewer button (2026-10-09, updated 2026-10-20)

Decision: track reactions by author; render a compact footer in the mirror with an `rx:<mirrorId>`
viewer button; native Telegram reactions no longer set; `BRIDGE_REACTION_SUMMARY` retired (no-op for
compat). Reason: Telegram allows one native reaction per message and rejects many WhatsApp emojis.
Consequences: roster stored as JSON on the `reply_map` row (100 voters / 20 emojis), pruning with
the row after 7 days; no retention widening.

## D10 - Tap-to-vote poll buttons with voter viewer (2026-10-09)

Decision: counts-only tally with tap-to-vote buttons and a viewer button; taps toggle on multi,
replace on single. Reason: Telegram polls cannot be edited, so the tally reply is the vote surface.
Consequences: multi captured at mirror time; no new retention.

## D11 - Burst joining for relay texts and service events (2026-10-09)

Decision: three in-memory buffers join rapid bursts (WA-to-TG text coalesce, service-event batch,
TG-to-WA text coalesce). Reason: rapid bursts cost one send per message and sprayed N sends through
paced queues. Consequences: a joined WA-to-TG batch keeps one `reply_map` row, so only the first WA
id resolves for later quotes, edits and deletes.

## D12 - Durable outbox for queue-shed payloads (2026-10-20)

Decision: queue drops park the original WA message in `wa_outbox` (protobuf BLOB); a worker replays
oldest-first; rows expire after 24h. Reason: the bounded Telegram queue used to lose payload
messages on sustained bursts. Consequences: replay may duplicate a part after a partial send;
preferable to silent loss.

## D13 - Quoted-media sticker resolution uses the real Baileys key (2026-11-09)

Decision: `getMedia()` derives the raw Baileys key (`imageMessage`/`videoMessage`/...) from stored
content via `getMsgType`; quoted keys are stored keys-only so bytes fetch on demand. Reason: the old
literal `'media'` key never matched, so `.s` on a quoted image/video fell through to batch/usage.
Consequences: quoted stickers still reveal as plain images; no-media input still shows
`usage.sticker`.

## D14 - Bridge bucket split-brain heal and LID/PN duplicate merge (2026-11-09)

Decision: repoint split-brain rows to the hosting group before classification; boot reconcile folds
a duplicate LID/PN pair onto the newest topic (replies repointed, loser JID aliased, loser row
archived); `canonicalChatJid` negative-caches unresolved LID for 15s; `ensureTopicMapping` locks
keyed by every known variant; `getByJidOrAlias` lets an archived row yield to an active alias.
Reason: the mapping row could disagree with the group hosting its topic, and LID/PN sightings could
race into two mappings. Consequences: no Telegram messages or topics are deleted; bucket and mute
state carry over; PN rows are never downgraded to LID.

## D15 - PM2 log split and bounded WA media retry (2026-11-23)

Decision: PM2 uses `out_file: conf/gen/out.log` plus `error_file: conf/gen/err.log` with
`merge_logs: true` and no `log_file` (avoids duplicating every line in out.log); transient WA media
downloads in the bridge retry with bounded backoff plus one URL refresh before degrading to the skip
notice, while bad-decrypt (stale key) fails permanently with no retry, refresh, or transient-counter
bump. Reason: combined PM2 log duplicated stdout/stderr; transient fetch failures lost media
permanently, but stale keys never recover by retrying. Consequences: no new retention; media retry
counters stay bounded.

## D16 - Sound stickers behind an opt-in `som` flag (2026-11-24)

Decision: `sticker som` on a video extracts a 5s OGG/Opus sidecar and sends it as a WhatsApp sound
sticker through a runtime WAProto patch (`Message` field 134, `StickerMessage` field 26); receive
decode unwraps the same wrapper. Reason: Baileys 7.0.0-rc14 does not know the beta fields, and
auto-attaching audio would silently change existing sticker behavior. Consequences: feature is
beta-only; older clients fall back to a silent sticker; bridge/reveal still drop the audio; remove
the patch when WAProto ships the fields. Superseded by D17 for automatic attachment.

## D17 - Sound stickers by default for videos with audio (2026-11-24)

Supersedes D16's opt-in `som` flag. Decision: every video sticker path attempts a 5s OGG/Opus
sidecar and sends a sound sticker when the source has audio; silent videos fall back to a normal
sticker with no notice. Reason: owner direction, and requiring a flag added friction to the common
case. Consequences: one extra ffmpeg pass per video sticker, no silent-video opt-out yet, and the
D16 beta/client compatibility caveats still apply.

## D18 - View-once quote fallback and opt-in Android companion (2026-11-25)

Decision: `getMsgType` unwraps view-once wrappers and types the inner media node; `downloadMedia`
refuses a decrypt without a usable URL and non-empty media key; `getMedia` resolves the quoted
original by stanzaId even when the quote carries no keys; `.reveal`/`.sticker` fall back to the
specific `reveal.unavailable`/`sticker.viewOnceUnavailable` messages; `WA_BROWSER=android` opts into
`Browsers.android('13')`. Reason: WhatsApp's Nov 2026 change withholds view-once content from
web-class companion devices, so quotes arrive with an empty media key and the generic
`sticker.nobuffer` text was misleading; Android-class pairing receives view-once again (Baileys
#2930/#2907). Consequences: no new media retention or cache; the default browser stays
`macOS('Chrome')`; android requires re-pairing (fresh auth) and is rejected on WhatsApp Business
accounts; unrecoverable quotes fail with a localized explanation instead of retrying the decrypt.

## D19 - Sound-sticker audio matches the animated sticker duration (2026-11-25)

Decision: `plugin/sticker/limits.ts` exports `STICKER_MAX_DURATION_S = 10`, used by the video
encoder, the audio extractor, the command metadata and the `AudioMessage` clamp; `extractAudio`
accepts `targetSeconds`, pads the track with `apad` and cuts at that target (clamped to 1..10).
Reason: separate 11s video, 5s extraction and 5s metadata caps cut the soundtrack before the
animation ended, and WhatsApp limits animated stickers to 10s. Consequences: audio and video end
together at the source length up to 10s; short audio is silence-padded, so it never ends first;
silent videos keep the plain-sticker fallback.

## D20 - Sound-sticker bridge notice with permanent failure class (2026-11-25)

Decision: `downloadWaMedia` labels `audioStickerMessage` wrappers `sound sticker`; Baileys "not a
media message" rejections classify permanent via `isUndownloadableType`, so they skip the outbox
replay loop and the transient-failure counter straight to a specific topic notice
(`waDownloadFailureLine` sound-sticker line) instead of the generic download line. Reason: the
wrapper key is unknown to Baileys on every pairing class, so retrying/replaying can never succeed
(24 identical outbox failures in prod proved the loop). Consequences: one calm notice per sound
sticker on the TG side; the audio still only plays on the phone; relaying the silent sticker part
stays future work.

## D21 - Bounded WA media downloads and visible album failures (2026-11-27)

Decision: every Baileys media download attempt in `plugin/bridge/wa-to-tg/media.ts` gets a 30s
deadline and the two-slot semaphore waits at most 60s, both returning the existing transient failure
(outbox park plus topic notice) while the slot is released in `finally`; a failed singleton album
send now posts the same topic notice as the grouped path through
`media-utils.ts:albumRelayFailureLine`. Reason: Baileys `fetch` and `reuploadRequest` have no
timeout, so one stalled download held a slot forever and silently blocked every later WA->TG media
message while text kept relaying, and single photos vanished with only a log line. Consequences:
stalled media costs at most one deadline and is retried by the outbox replay; no new retention,
dependency or config; media can no longer starve the relay.

## D22 - Follow chat disappearing-message setting on outbound sends (2026-11-27)

Decision: bot sends (app sends via `util/msgAbstractions.ts` and bridge TG->WA sends through
`plugin/bridge/tg-to-wa/send.ts`) resolve the chat's ephemeral expiration through
`util/ephemeral.ts` and pass it as `ephemeralExpiration`, so replies and relayed messages follow the
chat's "mensagens temporarias" setting instead of staying permanent. Reason: Baileys only
auto-applies group-metadata expiration on group sends; 1:1 and bridge sends never set it, and no
outbound path read any expiration value. Baileys rc14 supports `ephemeralExpiration` on
`sendMessage` and on `generateWAMessageFromContent`. Consequences: lazy cached lookup with bounded
cost and graceful degradation to today's permanent-send behavior on failure; group sends keep using
cached group metadata (no USync); cache is memory only, capped, never persisted; no new dependency,
no pacing change, no new retention.

## D23 - Remove Gemini and translate commands, disable reveal (2026-11-28)

Decision: delete `cmd/fun/gemini.ts`, `util/geminiApi.ts`, `plugin/memories.ts` and
`cmd/util/translate.ts` (plus their locale, help, docs and `@google/genai` dependency); keep
`cmd/util/reveal.ts` in the tree but register it disabled through the new `Cmd.enabled` loader flag.
Reason: the production Gemini key was reported leaked (403 on every call) and the keyless Google
translate endpoint returns 429 from the production IP, so both commands only produced errors;
view-once reveal is switched off as a privacy default while keeping the implementation for a later
opt-in. Consequences: no AI chat and no new memory extraction (the existing `memories` column is
left untouched for compatibility, no migration); `.reveal` is not loaded, absent from help, and its
trigger does nothing; other commands, pacing and stored data are unchanged.

## D24 - Bulletin v2 scheduler wiring and weekly digest (2026-12-06)

Decision: wire the daily bulletin to the v2 data model: load the multi-year calendar cache
(`loadCalendarCache(date, 8)`, refreshing once if absent), fetch tomorrow's menu with a date-aware
scraper, diff against `conf/gen/cache/menu_parsed.json` with `diffMenus`/`menuSignature`, and
compose via `generateDailySummary` with weather, calendar metadata, menu changes and tomorrow's
menu. Add `util/menuDates.ts` helpers, a Sunday 21:00 UTC weekly digest (`plugin/weeklyDigest.ts`)
that fetches Mon-Fri menus sequentially, and extend `updateCalendarCache(year?)` to refresh the next
year in December when the 7-day window crosses 31/12. Reason: the v2 composer and formatters were
already in place; the scheduler still used the legacy single-year cache, raw text diff and
`dateStr`-only summary. Consequences: whitespace-only menu changes no longer announce an update,
empty diffs send no changes block, calendar staleness is surfaced, and all pacing/pin behavior is
preserved; `util/dailySummary.ts` keeps its legacy `dateStr` shim as a documented follow-up.
