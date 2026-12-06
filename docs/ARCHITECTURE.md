# Ergon WA Bot - Architecture

Ergon is a WhatsApp chat bot (Deno + Baileys) with a command framework, a custom sticker engine,
scheduled university bulletins, and a bidirectional WhatsApp-Telegram forum bridge running in the
same process.

Audience note: this file is written for AI coding agents researching the workspace. It maps every
directory, file, data flow, and convention so you can locate code fast.

## 1. Big picture

- One Deno process boots a WhatsApp socket (Baileys), loads commands and event handlers from disk,
  then attaches the Telegram bridge onto the same socket.
- Inbound path: `sock.ev 'messages.upsert'` -> `event/messages/upsert.ts` ->
  `util/msgTools.ts:getCtx` (raw Baileys -> `CmdCtx`) -> `Cmd.checkPerms` ->
  `cmd/<category>/<name>.ts:run(ctx)`.
- Outbound path: all sends go through `util/msgAbstractions.ts` (`sendMsg`, `reactToMsg`,
  `startTyping`) bound per message as `ctx.send` / `ctx.react` / `ctx.startTyping`.
- Bridge path: extra listeners on the shared WA socket relay to one Telegram forum supergroup (one
  topic per WA chat) via grammy, and grammy handlers send back to WA. Pairing state lives in SQLite
  (`conf/gen/bridge.db`).
- Persistence is optional-but-degraded: with `DATABASE_URL` you get Postgres (users, msg counts,
  auth keys); without it the bot runs on file auth (`conf/gen/auth/`) plus in-memory caches.
- Scheduled jobs (Deno.cron): morning RU restaurant bulletin, 15-min menu change checks on weekdays,
  Sunday 21:00 UTC weekly digest, weekly academic-calendar refresh.

## 2. Tech stack

- Runtime: Deno 2.x only. Package deps via `deno.jsonc` import map (exact pins live there, not
  here).
- WhatsApp: Baileys (`npm:@whiskeysockets/baileys`).
- Telegram: grammy (`npm:grammy/web` - the `/web` fetch-based adapter, no Node http server; chosen
  for Deno compatibility).
- DB: `drizzle-orm` + `postgres` (postgres-js) + `drizzle-kit` migrations.
- Media: `sharp` (static stickers), system `ffmpeg` (animated stickers and sound-sticker audio),
  `node-webpmux` (WebP EXIF), Python venv (`rembg`, `onnxruntime`, `yt-dlp`).
- i18n: `i18next` with a custom Deno file backend.
- QR render: `jsr:@libs/qrcode`.
- Process: PM2 (`conf/ecosystem.config.cjs`) in prod, `deno task dev` locally.

## 3. Repository map

```
wa.ts                    # prod entry point
setup.ts + setup/        # interactive installer/manager (wizard, env, bridge, runners, reset)
class/                   # domain models: baileys.ts, cmd.ts, collection.ts,
                         # group.ts, user.ts
cmd/ (18 files)          # commands: config/{help,language,prefix,start},
                         # dev/{eval,execute,memory,ping}, fun/{choose,rank,sticker},
                         # util/{clean,download,everyone,gotcha,remove,reveal,
                         # transcrypt}
event/ (6 files)         # Baileys handlers: connection/update,
                         # group-participants/update, groups/update,
                         # messages/upsert, messages/update, messaging-history/set
conf/                    # schema.ts, defaults.json, .env(.example),
                         # ecosystem.config.cjs, bulletinTitles.json,
                         # smufesrootca.pem, types/, gen/
plugin/                  # services: bot, authState, db, cache, deletedStore,
                         # menuScraping, groupAnnouncer, runCode,
                         # calendarParser + calendar/, sticker/, removeBg.py,
                         # bridge.ts (bridge plugin facade) + bridge/ (WA<->TG
                         # relay: own deno.jsonc, mod/db/format/rate-limiter
                         # facades, wa-to-tg/ (36 modules), tg-to-wa/ (11 modules))
util/ (16 files)         # handler, proto, locale, msgTools, msgAbstractions,
                         # ephemeral, stt, chunk, menuSelection, functions, emojis,
                         # weather, menuParser, calendarAnalytics, bulletinTitles,
                         # dailySummary
locale/                  # pt,en,es,fr,de JSON (pt is canonical)
scripts/                 # agent scratch + dev diagnostics (dump_calendar.ts)
```

## 4. Boot and process lifecycle

`wa.ts` order matters: `proto()` (globals) -> `locale()` (i18n) -> `start()` -> `bot.connect()` ->
`loadCmds()` -> `cache.resume()` -> `loadEvents()` -> `attachHealthWatchdog()` (`plugin/health.ts`,
deaf-session watchdog) -> dynamic `import('@plugin/bridge.ts'):startBridge()` ->
`scheduleURMenuMsg()` only if `GROUPS1` is set.

- Crash guards: `unhandledrejection` and `error` listeners call `preventDefault()` and log
  `CRASH ... kept alive`. Rationale: prod showed transient WA 428/503/408 errors and torn fetch
  bodies that must not kill the process. Bound: 3+ crashes in 5min or RSS over 2GB exits non-zero so
  PM2 restarts cleanly instead of limping at 5GB. Only an explicit `loggedOut` exits; startup
  failure exits 1.
- Signals: `SIGINT`/`SIGTERM` -> `stopBridge()` + `cache.save()` + `shutdownStickers()` ->
  `Deno.exit(0)`. PM2 `kill_timeout: 10s` gives the flush time to finish.
- Reconnect (`event/connection/update.ts`): QR printed to console; `open` logs stabilized and resets
  both the flap gauges (sliding reconnect window + consecutive-failure counter); `close` checks
  `DisconnectReason.loggedOut` (exit 0, no retry). Reentrancy guard `isReconnecting`, sliding window
  (3+ reconnects/min -> wait 60s), teardown (`removeAllListeners`, `ws.close`, `end`), code-aware
  backoff (2/2/4/8/15s base per DisconnectReason, x2 per attempt, capped 30s, +/-50% jitter),
  `bot.connect()` with one retry after 15s, then `loadEvents()` + `reattachBridge()` (via
  `@plugin/bridge.ts`) + watchdog re-bind. After `MAX_CONSECUTIVE_RECONNECTS` (8) it exits non-zero
  so PM2's exponential backoff restart owns the recovery.
- Socket stability (`class/baileys.ts`): advertises `Browsers.macOS('Chrome')` by default
  (`WA_BROWSER` env overrides: ubuntu-chrome, windows-chrome, ubuntu-firefox; opt-in `android` pairs
  as an Android companion with a fresh auth - WA terminates the `Desktop`/DARWIN tuple with 428
  since mid-2026) and resolves the WA Web version live (newest of fetchLatestBaileysVersion and
  `web.whatsapp.com/sw.js`, no hardcoded pin). The live sw.js revision usually wins because the repo
  pin lags rollouts and a stale pin triggers WA 405 (client_too_old, 30/11 outage). Retry counters
  capped at 500 keys with oldest-first eviction.
- Watchdog (`plugin/health.ts`): tracks the last real inbound event; after 3min of silence while
  connected it probes `sock.onWhatsApp(ownNumber)` on a randomized 60-120s schedule; a failed probe
  calls `sock.end()`, funnelling into the guarded reconnect above. A passing probe does NOT reset
  the inbound clock (01/12: pushes died ~5min after connect while queries answered); 12min of
  silence despite live probes also forces a reconnect. Re-binds after every reconnect (listeners die
  with the old socket). Same loop emits a periodic HEALTH line (RSS + heap + loop lag
  - queue depth/parked/dropped/outbox + disconnect counters + signal error counts).
- Disconnect stats (`event/connection/update.ts`): per-code counters (428 vs 503) exposed for
  HEALTH.
- PM2 (`conf/ecosystem.config.cjs`): app `wa`, `interpreter: deno`,
  `--v8-flags=--expose-gc --env=conf/.env`, `autorestart`, `min_uptime: 10s`, exponential backoff,
  `out_file: conf/gen/out.log` + `error_file: conf/gen/err.log` (do NOT set `log_file`: PM2 would
  write the combined log to the same path and duplicate every line in out.log), `merge_logs: true`,
  pm2-logrotate via `scripts/setup-logrotate.sh` (50M, retain 7, compress).

## 5. Configuration

- `deno.jsonc`: import map (`@class/ @cmd/ @conf/ @event/ @plugin/ @util/ @db
  @wa`, plus npm/jsr
  deps), `unstable: ["cron"]`, fmt (tabs, single quotes, no semicolons, width 100), lint (excludes
  `no-explicit-any`, `no-import-prefix`, `no-unversioned-import`), compiler types
  (`conf/types/global.d.ts`), tasks: `setup`, `setup:medium`, `setup:strong`, `wizard`, `update`,
  `start`, `start:dev`, `restart`, `stop`, `db:gen/push/pull`, `reset`, `check`, `lint`, `fmt`,
  `verify`, `dev`, `translate`.
- `plugin/bridge/deno.jsonc`: same style config scoped to the bridge, same dep pins.
- `conf/.env` (see `conf/.env.example`): `TZ`, `DEVS` (owner LIDs, `|` split), `GROUPS1`/`GROUPS2`
  (announcement targets), optional `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_SUPERGROUP_PERSONAL`/`_BUSINESS` (legacy `TELEGRAM_SUPERGROUP_ID` fallback),
  `RATE_LIMIT_MS` (legacy base spacing), `TELEGRAM_RATE_LIMIT_MS_PERSONAL`/`_BUSINESS` (per-lane
  spacing, business falls back to personal - raise it to shed business load). `WA_BROWSER` (Baileys
  browser tuple A/B; `android` is an opt-in Android companion requiring re-pairing/fresh auth and
  rejected on WhatsApp Business accounts). Loaded via `--env=conf/.env`; `setup/reset.ts:loadEnv()`
  reparses it manually.
- `conf/defaults.json`: non-secret defaults - `lang: pt`, `prefix: .`, campus lat/long, cache caps
  (`users 200, groups 200, dmMsgs 60, groupMsgs 200`), and the `runner` table for `runCode` (yt-dlp
  path, per-language cmd/ext/triggers).
- `conf/bulletinTitles.json`: pool of PT bulletin headline strings.
- `conf/smufesrootca.pem`: extra CA bundle used by `start:dev`/`dev` tasks.

## 6. Domain models (`class/`)

- `class/baileys.ts`: `Baileys` singleton wrapper (`lid`, `sock`). `connect()` picks
  `postgresAuthState('2')` when `DATABASE_URL` is set, else Baileys
  `useMultiFileAuthState('conf/gen/auth')`. Socket opts: `markOnlineOnConnect:
  false`, Chrome
  browser tuple (macOS by default, `WA_BROWSER` overrides including opt-in `android`), pinned
  version, `syncFullHistory: false`, `shouldIgnoreJid` filters
  bot/broadcast/newsletter/MetaAI/status JIDs.
- `class/cmd.ts`: abstract `Cmd` base every command extends. Fields: `name` (set by loader from
  filename), `alias`, `subCmds`, `cooldown` (default 3000, 0 allowed), `access` (`dm`, `groups`,
  `admin`, `botAdmin`, `restrict`, `needsDb`), `dangerous`, `enabled` (loader skips the file when
  false). `checkPerms` order: dev bypass via `DEVS` -> `restrict` (dev only) -> chat-type gate ->
  admin/botAdmin (devs bypass user-admin) -> `needsDb` (sends `events.nodb`) -> true. Reactions:
  user-fail `prohibited`, bot-fail `alert`, wrong chat `block`.
- `class/collection.ts`: capped `Map` with merge-on-add and oldest-first eviction; bounds memory for
  users/groups/media/msg caches.
- `class/user.ts`: per-user prefs + history. Lazy DB write-through setters (`name/lang/prefix`),
  `cmds` counter (`sql +1`), `memories` (legacy JSON string, no longer written), `msgs` collection.
- `class/group.ts`: group metadata cache + `countMsg` (cache add plus `msgs` table upsert `count+1`
  with one retry, skipped without DB or for bot msgs) and `getCountedMsgs` (desc, feeds `rank`).

## 7. Shared types (`conf/types/`)

- `global.d.ts` (auto-loaded): `str/num/bool/Buf(=Uint8Array)/Func` shorthands, global `print`,
  `String` extensions (`align`, `toMs`, `getUrl`, `encode`, `parsePhone`, `toPascalCase`, `t`,
  `filterForRegex`, `bold`), `Number` extensions (`bytes`, `duration`), `UserDB`, `Media`, `Lang`.
- `types.d.ts`: `Msg`, `CmdCtx` (`msg, user, group?, args, cmd, startTyping,
  send, react, t`),
  `MediaMsg`. Keeps class<->util imports acyclic.
- `msgs.ts`: Baileys raw-key sets (`textTypes`, `visualTypes`, `mediaTypes`, `coolTypes` countable
  subset) plus `isMedia`/`isVisual` guards. `getCtx` drops anything outside `coolValues`.

## 8. Utilities (`util/`)

- `handler.ts`: convention-over-config loader. `cmd/<cat>/<file>.ts` default-exports a `Cmd`
  subclass (name = filename); `event/<cat>/<file>.ts` default-exports a function where `cat.file`
  must equal a Baileys event name. `loadCmds` fills `cache.cmds`; `loadEvents` fills `cache.events`,
  `removeAllListeners(name)` then `ev.on(name, guarded dispatch)` so a bad handler or mid-reconnect
  `clear()` never throws synchronously. Each file loads in isolation: a failed command file is
  skipped with a `HANDLER` skip line and boot continues, while a failed event file throws after the
  summary line so the supervisor restarts - a boot without event handlers looks healthy but can
  never reconnect.
- `proto.ts`: installs `global.print` logger (`[date|rss h:heap l:lag|TAG] - msg`, filters Baileys
  session noise, throttles libsignal Bad MAC/decrypt/closed-session to 1/h with counters for
  HEALTH), silent Baileys `logger` stub, `now()` (TZ-aware via defaults), `shortDuration()`, all
  `String`/`Number` prototype helpers.
- `locale.ts` + `locale/*.json`: i18next with Deno `readTextFile` backend, `preload` all five langs,
  `fallbackLng: en`. Access via `'key'.t(lang)` or `getFixedT(lang)(key, vars)`; `sendMsg`
  auto-localizes lookup keys.
- `msgTools.ts`: inbound core. `getCtx(raw)` builds `CmdCtx` (chat/author/type filter, group+user
  resolution, LID handling, pushName sync, media/quote download, prefix parse via `getInput` incl.
  quoted-text fallback for `.g`). `getMsgType` types view-once wrappers by their inner media node
  (empty/stub wrappers fall through to `event`); `downloadMedia` unwraps view-once/ephemeral
  wrappers, never decrypts without a usable URL plus non-empty media key, and never buffers heavy
  video/document over 8MB into `cache.media` (keys only). `getQuoted` flags an unrecoverable
  view-once quote as `mediaUnavailable: 'view-once'`.
  `rescueOrphanQuote`/`deletedStore.savePendingQuote` handle replies to uncached messages (silent,
  no GOTCHA logs) and skip URL-only keys.
- `msgAbstractions.ts`: the only outbound touchpoint. `sendMsg` localizes `usage.*` keys through the
  `help` command and other keys via i18n, resolves the chat's ephemeral expiration via
  `util/ephemeral.ts` and passes it as `ephemeralExpiration` to `sock.sendMessage` (and through
  `generateWAMessageFromContent` options for the sound-sticker `relayMessage` path), then returns a
  fresh `getCtx`. `reactToMsg` maps names through `emojis.ts`. `getMedia` prefers quoted media with
  cache fallback, resolves the original by stanzaId even when the quote has no media keys (view-once
  rescue), and returns the resolved content type.
- `ephemeral.ts`: bounded in-memory per-chat expiration cache. Fed by inbound messages
  (`rememberEphemeralFromMessage`, reading inner `contextInfo.expiration` and `EPHEMERAL_SETTING`
  protocol messages) and by `rememberEphemeral`. `resolveEphemeralExpiration` returns the cached
  value within TTL; on miss for a 1:1 chat (`@s.whatsapp.net`/`@lid`) it performs at most one
  coalesced `fetchDisappearingDuration` with timeout, socket-open guard, global min interval and
  negative cache, degrading to `undefined` on failure. For `@g.us` it reads
  `getCachedGroupMeta(jid)?.ephemeralDuration` and never issues a USync (Baileys adds the stanza
  attribute on send). `ephemeralSendOptions` returns `{}` when unknown/zero. Memory only, capped,
  never persisted, cleared by `resetEphemeralCache()`; never logs JIDs or chat settings. Tunables
  live in `conf/defaults.json` under `ephemeral`.
- `functions.ts`: `delay`, `randomDelay` (anti-ban pacing, do not remove),
  `isValidPositiveIntenger`, recursive `findKey` (skips `quotedMessage`).
- `emojis.ts`: 34-emoji pool + `randomEmoji()` + named map (`ok`, `x`, `prohibited`, `block`,
  `alert`, `loading`, ...).
- `weather.ts`: Open-Meteo 7-day forecast for campus coords, WMO code map, rain windows, apparent
  temps, UV, storm flag, 5s timeout, null on failure.
- `menuParser.ts`: pure RU HTML/RSS -> `ParsedMenuResult` (breakfast items, lunch/dinner
  mains/sides/salads/desserts, hours, emojis). Meals are located by heading text, not CSS classes;
  heading matching normalizes case/accents/punctuation and keeps unknown bold sections.
- `calendarAnalytics.ts`: classifies `DD/MM/YYYY -> CalendarEvent[]` with 7-day lookahead, holidays,
  new/ending-today, ongoing student/other events, upcoming events and freshness helpers, with dup
  detection shared with the calendar parser.
- `menuDates.ts`: date helpers for RU menu URLs/RSS, next weekdays and week range labels.
- `menuSummary.ts`: shared RU menu block/breakfast/tomorrow formatting.
- `menuDiff.ts`: structured menu change detection and stable signature.
- `calendarCache.ts`: multi-year calendar cache loader with freshness.
- `bulletinTitles.ts`: non-repeating shuffled title picker persisted in
  `conf/gen/cache/bulletin_title_state.json`.
- `dailySummary.ts`: deterministic daily bulletin and weekly digest composer (header + weather +
  menu + calendar). The Gemini-composed path was removed after 15/15 prod failures; this is the only
  composer now.

## 9. Commands (`cmd/`, 18 files)

Loader sets `cmd.name` from filename; category dir is informational.

- `config/help.ts` (`help`, aliases `ajuda,menu,?`): list (non-restricted, sorted, localized desc)
  and detail (title, aliases, desc, usage, examples). Also renders `usage.*` keys on behalf of
  `sendMsg`.
- `config/language.ts` (`language`, alias `lang`): exact code, numeric index, or
  diacritic-insensitive native-name match across all locales.
- `config/prefix.ts` (`prefix`): per-user trigger, max 3 chars, DB-synced.
- `dev/ping.ts` (`ping`, alias `p`, public): WA latency via reaction round-trip plus DB latency,
  `-1` when no DB.
- `dev/memory.ts` (`memory`, restrict): `Deno.memoryUsage()` formatted with `.bytes()` plus bridge
  queue pressure and cache sizes; `.memory gc` forces collection (tests leak vs bloat).
- `dev/execute.ts` (`execute`, alias `run`, restrict, no cooldown): bash exec with duration + RSS
  header.
- `dev/eval.ts` (`eval`, alias `e`, restrict, no cooldown): polyglot eval via `runCode`; first arg
  selects `defaults.runner` language, default in-process eval with REPL scope (`bot`, `cache`,
  `sendURMenu`, ...).
- `fun/choose.ts` (`choose`): random pick from comma-separated options.
- `fun/rank.ts` (`rank`, groups only, needs DB): leaderboard from `group.getCountedMsgs()`, skipping
  users who left.
- `fun/sticker.ts` (`sticker`, aliases `s,sexo`, cooldown 5s, subCmds `rmbg,rounded,circle`):
  sticker factory; quality from `args[0]`; resolves media from the message or its quoted image/video
  (quoted media re-downloaded on demand, using the resolved type; an unrecoverable view-once quote
  replies `sticker.viewOnceUnavailable` instead of entering batch mode); batch mode pulls contiguous
  same-author visuals from history when no media given; `rmbg` runs `plugin/removeBg.py`; videos
  with an audio track automatically send a sound sticker whose OGG/Opus sidecar matches the video
  duration, both capped together at 10s (short audio is silence-padded); formats
  `full,crop[,rounded,circle]`; EXIF pack `Ergon Bot` + author + date.
- `util/download.ts` (`download`, alias `d`, cooldown 10s): yt-dlp via `defaults.runner.ytdlp` with
  cookies, Chrome impersonation, retries, 2G cap; URL from text or quoted text; `a` suffix = mp3;
  over 256MB sent as document.
- `util/reveal.ts` (`reveal`, alias `r`, disabled via `enabled: false`): re-sends view-once media
  with caption (stickers back as images, video by resolved type); an unrecoverable view-once quote
  replies `reveal.unavailable`. Kept in the tree but never registered.
- `util/transcrypt.ts` (`transcrypt`, aliases `tr,transc,stt`, cooldown 5s): local speech-to-text
  via faster-whisper (no online APIs); preprocesses audio with ffmpeg, runs the Python venv, caches
  results per media+lang+mode.
- `util/gotcha.ts` (`gotcha`, restrict): recovers deleted messages from `deletedStore` disk cache;
  resolves target by mention/JID/phone-digits/name substring/current chat; trailing number = limit;
  re-sends texts grouped by author plus media attachments.
- `util/clean.ts` (`clean`, groups only, admin + botAdmin, cooldown 10s, subCmd `reverse`): bulk
  delete of last N cached messages with pacing (~2s each, 5s per 10), per-delete 429 backoff (30s
  x3, then graceful stop with resume hint) plus disclaimer cleanup. Group metadata queries are
  collapsed by the `groupMeta.ts` TTL cache so bulk sends don't 429.
- `util/remove.ts` (`remove`, alias `rm`, cooldown 5s): background removal to PNG via
  `plugin/removeBg.py` with explicit output check and temp cleanup (image variant of
  `sticker rmbg`).
- `util/everyone.ts` (`everyone`, groups only, cooldown 5s): mass mention with anti-ban typing
  delay.

Cooldown model: `user.delay` stacks in `upsert.ts`, capped at `now + 10x`, warns `events.cooldown`
when under 10s, then `delay(timeout)` before `run`.

## 10. Events (`event/`, 6 files)

- `messages/upsert.ts` (`messages.upsert`): main pipeline. Skips empty messages; revoke-backup via
  `findKey(... 'protocolMessage')` type 0 -> `deletedStore.saveDeleted` (or promote pending);
  per-msg `getCtx` in try/catch; DEV-mode sender filter; metrics; group `countMsg` / DM history add;
  no-command -> `checkGroupAnnouncer`; binds `t/send/react/startTyping`; `checkPerms` gate;
  cooldown; `addCmd`; `cmd.run` in try/catch.
- `messages/update.ts` (`messages.update`): REVOKE archiver feeding `gotcha` (complements the upsert
  revoke path).
- `messaging-history/set.ts`: sync progress log only.
- `groups/update.ts` (`groups.update`): drops + refetches group cache on subject change, with
  anti-ban delay.
- `group-participants/update.ts`: in-memory member add/remove/promote/demote sync.
- `connection/update.ts` (`connection.update`): QR + reconnect lifecycle (see section 4), ends with
  `loadEvents()` + `reattachBridge()`.

## 11. Persistence

- `plugin/db.ts`: `drizzle` + `postgres-js` (`max: 5`), exported as `@db`. No `DATABASE_URL` ->
  warns once, `db = undefined`, everything degrades to cache/file mode. `getUser` (cache -> SELECT
  -> create), `getGroup` (cache -> `groupMetadata`, 403-safe null), `createUser`.
- `conf/schema.ts`: `users` (serial id, unique lid, name/memories/lang/prefix, cmds), `msgs`
  (author+group PK, count), `authCreds` (session PK, json data), `authKey` (session+category+key PK,
  indexed). `db:gen/push/pull` via drizzle-kit.
- `plugin/authState.ts`: Postgres auth backend used only with `DATABASE_URL` (hardcoded session
  `'2'`): creds row + per-key rows with BufferJSON round-trip; `app-state-sync-key` rehydrated via
  Baileys proto. File fallback: `useMultiFileAuthState('conf/gen/auth')` (creds + pre-key/identity/
  lid-mapping/app-state/device-list files).
- `plugin/cache.ts`: `CacheManager` - `cmds`/`wait` (unbounded), `users`/ `groups` (caps from
  defaults), `media` (100), `metrics` (msg/cmd per date), `events` map, `timeouts`. Only `metrics`
  hits disk (`conf/gen/cache/
  metrics.json`); `resume()` on boot, `save()` on exit and menu
  updates.
- `plugin/deletedStore.ts`: disk cache for `gotcha`: `conf/gen/deleted/<JID_SAFE>/index.json` +
  `media/` files, 100 entries per chat, max 200 chats (oldest pruned hourly), pending-quote
  speculation + promotion, `downloadContentFromMessage` retry fetch for expired buffers. Silent (no
  GOTCHA logs).
- `conf/gen/` runtime layout: `auth/` (file auth), `cache/` (metrics, menu.txt, calendar JSON,
  bulletin state), `temp/` (calendar PDFs, runCode sources, sticker intermediates), `deleted/`
  (recovery cache), `bridge.db` (Telegram pairing), `cookies.txt` (yt-dlp sessions), `out.log`,
  `python/` venv. `deno fmt` excludes generated dirs; `deno task reset` wipes auth/cache/temp.

## 12. Plugins

- `plugin/bot.ts`: one-line `new Baileys()` singleton shared by WA core and bridge (sharing avoids
  stream-conflict logouts a second socket would cause).
- `plugin/bridge.ts`: the bridge plugin facade. Re-exports
  `startBridge`/`reattachBridge`/`stopBridge` plus `relayCtx`/`groupNameCache` from `plugin/bridge/`
  so the bot owns the mirror lifecycle (boot, reconnect reattach, SIGINT/SIGTERM stop, pressure
  reads) through one entry instead of deep bridge imports.
- `plugin/memories.ts`: `{MEMORY:..}` protocol - extracts facts from AI output into `user.memories`
  (DB write-through), strips placeholders from reply text.
- `plugin/menuScraping.ts`: RU bulletin scheduler (Deno.cron: 09:00 UTC daily bulletin, 15-min
  weekday change checks, 06:00 UTC Sunday calendar refresh, 21:00 UTC Sunday weekly digest). Scrapes
  `restaurante.saomateus.ufes.br/cardapio/YYYY-MM-DD` and its RSS feed in parallel, keeps the more
  complete parse from `util/menuParser.ts`, loads the multi-year calendar cache, fetches tomorrow's
  menu, diffs against `conf/gen/cache/menu_parsed.json` via `util/menuDiff.ts`, composes via
  `util/dailySummary.ts` (weather + calendar inputs), sends to `GROUPS0` in DEV else `GROUPSMENU`,
  pins for 24h.
- `plugin/weeklyDigest.ts`: Sunday weekly digest sender; fetches next Mon-Fri menus sequentially,
  one weather call, one calendar load, composes via `util/dailySummary.ts`, one message per group,
  pins for 24h.
- `plugin/groupAnnouncer.ts`: `#diurno`/`#noturno`/`#todos` fan-out across `GROUPS1`/`GROUPS2` with
  media/quote support, FIFO queue with 1-2.5s pacing.
- `plugin/runCode.ts`: multi-language runner driven by `defaults.runner`. `eval` runs in-process
  with REPL scope; file langs go to `conf/gen/temp/exec.{ext}` via `Deno.Command`; `cpp`/`rs`
  compile-then-run; `includes`/`notIncludes` triggers wrap snippets (e.g. missing `main`).
- `plugin/calendarParser.ts` + `plugin/calendar/`: UFES academic-calendar pipeline. `fetch.ts`
  scrapes prograd links, `curl` + `pdftotext -layout` converts; `parseBase.ts`/`blocks.ts` parse
  layout-positioned table lines; `batch.ts` assigns activity blocks to date centers;
  `parseResolution.ts` applies amendment/exclusion resolutions; `expand.ts` expands day ranges into
  `DD/MM/YYYY` keys with dup detection; `cache.ts:updateCalendarCache(year?)` writes
  `conf/gen/cache/calendar_<year>.json` and refreshes the next year in December when the 7-day
  window crosses 31/12. Debug via `scripts/dump_calendar.ts`.
- `plugin/sticker/`: custom engine. `index.ts:createStickers` (pool size 2, quality 80, 1MB cap);
  `limits.ts` holds the shared 10s animated-sticker cap; `image.ts` sharp resize + SVG
  circle/rounded masks; `pool.ts`/`worker.ts` Deno worker queue (max 8) for ffmpeg jobs; `ffmpeg.ts`
  single-pass multi-format libwebp encodes with adaptive quality levels (60/15fps down to 15/8fps),
  10s video cap, 60s timeout; `audio.ts` extracts up to 10s into OGG/Opus and pads short tracks to
  the requested target duration for sound stickers; `audioSticker.ts` patches WAProto at runtime for
  Message field 134 and StickerMessage field 26 and builds/relays sound stickers; `exif.ts` EXIF via
  node-webpmux. `Buffer` (not `Uint8Array`) is required at the sharp/webpmux/Baileys boundary only.
- `plugin/removeBg.py`: rembg entry used by `sticker rmbg` and `remove`.

## 13. Telegram bridge (`plugin/bridge/`)

Same-process design: `wa.ts` starts `startBridge()` after `loadEvents()` (which resets listeners),
and `connection/update.ts` calls `reattachBridge()` after every reconnect - both through the
`plugin/bridge.ts` entry, which also owns `stopBridge()` on shutdown. Missing
`TELEGRAM_BOT_TOKEN`/`TELEGRAM_SUPERGROUP_PERSONAL` (legacy `TELEGRAM_SUPERGROUP_ID`) disables the
bridge (`null`) without stopping WA. `-- --find-id` CLI prints supergroup ids via `getUpdates`
without touching WA.

- `mod.ts`: builds `BridgeDB`, personal + business TG `RateLimiter`s (separate per-supergroup
  queues, shared instance in single-group mode), WA (500ms) `RateLimiter`, grammy `Bot`, registers
  both directions, `tg.start` long-poll with
  `allowed_updates: message, edited_message, message_reaction, callback_query, poll_answer`.
  `activeBridge` holds live refs for reattach (catch-up pacing covers both lanes). Boot warns when
  the bot lacks admin (reactions) or pin rights (pin sync), and resolves the owner TG identity
  (`TELEGRAM_OWNER_ID` else the personal supergroup creator) for @all/@mention pings.
- `db.ts`: SQLite WAL at `conf/gen/bridge.db`. `mappings` (WA JID <-> TG topic, chat type,
  archived/muted flags, last-active) and `reply_map` (TG msg <-> WA key + kind + text/entity
  snapshot + poll crypto columns + live poll vote roster + merged reaction roster
  - per-message secret for encrypted edits, pruned past 7d, weekly VACUUM). `jid_aliases` maps user
    LID<->PN only (group JIDs refused, boot purges mixed rows). Boot also folds a duplicate LID/PN
    pair onto the newest topic (replies repointed, loser JID aliased, loser row archived; no
    Telegram message or topic deletes). In-memory echo sets (`pendingTgEdits`, `pendingTgReacts`,
    `pendingTgPins`, `pendingFollowUps`, 1000-cap) suppress relaying our own TG edits/reactions/
    pins/caption-follow-ups back. `mappings` also keeps the pinned profile card state
    (`profile_pic_url`, `profile_about`, `profile_msg_id`, see D04). `contact_names` maps speaker
    JIDs to learned display names for @Name mention rendering (see D06).
- `format.ts`: pure converters - TG entities (UTF-16 offsets) to WA inline markers (`*bold*`,
  `_italic_`, `~strike~`, `` `code` ``, triple-backtick pre, links, `> quote`) and back (pre -> bold
  -> italic -> strike -> code passes).
- `rate-limiter.ts`: one FIFO queue per limiter (one limiter per Telegram supergroup, so each group
  spends its own flood budget); every `tg.api.*` call takes a slot; 429s retry with adaptive spacing
  (widens on flood, eases back after 50 clean sends, max 120s wait), and transient 5xx/network
  failures retry with exponential backoff (3 attempts for payload, 1 for droppable). Personal DMs
  insert ahead of group traffic (FIFO among priority items) but still respect the cap. Droppable
  (notice/service-line/prompt/edit-topic/new-topic/cleanup) gives up after 3 flood retries and sheds
  immediately when depth over 400. Queue cap 500, parked waiters cap 1000 with 60s max park;
  `isQueueDrop` marks intentional sheds. WA payload messages caught by such a shed are parked in
  `wa_outbox` and replayed by `wa-to-tg/outbox.ts` once both lanes are quiet (see D12).
- WA->TG (`wa-to-tg.ts` facade + 36 modules): `relay.ts` attaches eight socket listeners (upsert,
  reaction, update, delete, call, group-participants, groups, contacts); `incoming.ts` is the main
  loop (skip protocol/reaction/status, echo-dedupe via `reply_map`, canonicalize LID/PN via `jid.ts`
  with a short-lived negative cache so unresolved LID sightings retry the signal store,
  resolve/create topic in the chat's group, mentions, media download, special-content degrade, then
  hand off); `dispatch.ts` assembles the body (quote resolve, label, entities, sticker fallback),
  routes album-or-direct (classification buttons ride on the profile card); `chat.ts` owns name
  resolution (own pushName ignored for outgoing 1:1) and topic creation; `topics.ts` owns the
  mapping ensure (in-flight lock keyed by every known LID/PN variant, LID/PN alias healing with
  bucket kept and PN never downgraded to LID, outgoing never renames, 1:1 renames update the forum
  title); `routing.ts` resolves the personal/business home group
  (`TELEGRAM_SUPERGROUP_PERSONAL/_BUSINESS`, legacy fallback, single-group mode when equal);
  `move.ts` moves topics across groups (business: old topic wiped
  - known messages deleted, then the topic itself - plus a fresh profile card in the new topic;
    personal: newest-100 `copyMessage` replay sourced from each row's home group with re-threading,
    old topic closed with pointer); `profile.ts` carries the Personal/Business buttons on the card
    for undecided chats; `db.ts` `jid_aliases` maps user LID<->PN variants to the canonical JID
    (group sender alts are never stored; boot purges mixed rows) plus
    `bucket`/`telegram_chat_id`/`prompt_msg_id` routing columns and a composite
    `(tg_chat_id, tg_msg_id)` reply key; `contact-names.ts` learned speaker directory (bare-number
    tokens render as @Name); `text.ts` unwrap + `@Name (+phone)` annotation + owner `text_mention`
    spans (`@all` via `nonJidMentions`, direct via owner-JID match, merged into entities by
    `dispatch.ts`/`edits.ts`); `media.ts`/`media-utils.ts` download with 50MB cap, fileLength
    pre-check, max 2 concurrent buffers and a 30s per-attempt deadline plus a bounded 60s slot wait
    (a stalled fetch fails transient, is parked in `wa_outbox` and retried, so media can never block
    the relay; large videos fail fast with a notice instead of spiking RSS, see D21);
    `send.ts`/`send-media.ts` route by kind (photo/video/animation/voice/audio/sticker/document,
    1024-char caption overflow follow-ups, 4096-char body chunking into split messages via
    `chunk.ts`, round video-note fallback, stale-topic heal: thread-not-found recreates the forum
    topic once and retries); `quote.ts` reply-target gated on the destination group (stranded
    pre-move rows degrade to the header) or `author: preview` header; `album.ts`/`album-flush.ts`
    1.5s window -> `sendMediaGroup` (singletons arrive ~1.5s late by design, chunk send + caption
    follow-up in `album-send.ts`; failed album sends notify the topic for both singleton and grouped
    items (D21)); `coalesce.ts` (same-sender text bursts join into one send over a sliding window
    that stretches under queue pressure, see D11); `service-batch.ts` (membership events batch into
    one service line, see D11); `edits.ts` (text in place, caption fallback, sticker/special skip);
    `deletes.ts` (spoiler tombstone `... Deleted on WhatsApp` reusing stored snapshot, else hard
    delete + drop mapping); `reactions.ts` (WA emoji normalization for callers - native Telegram
    reactions are intentionally not set, see D09); `reaction-summary.ts` (merged reaction footer
    with counts inside the mirror plus a viewer button, roster persisted on the reply_map row - see
    D09); `pins.ts` (pin/unpin carriers resolve the mirror via `reply_map`, pin natively with a
    service line, TG echoes consumed via the `pendingTgPins` guard); `profile.ts` +
    `profile-events.ts` (pinned WA profile card per topic: photo plus about/desc on new topics,
    re-sent and re-pinned on `contacts.update` picture changes, text fallback when hidden,
    Personal/Business buttons on the card while undecided, see D04 and D05); `calls.ts` (one
    editable notice per call id across offer/ringing/ accept/reject/timeout/terminate, missed vs
    ended lines); `polls.ts` (poll crypto metadata, vote decrypt, result lines, vote encrypt +
    relay, tap-to-vote and voter-viewer buttons); `poll-tally.ts` (live per-poll tally - one edited
    counts-only message with vote buttons plus a voter viewer, folding to a one-off per-vote reply
    line when no tally message can be posted); `rich.ts` (contacts, invites, events, scheduled
    calls, sticker packs and offline call logs as text notices); `special.ts` (location/contact/poll
    mapping - every poll-creation version, V4 and the option-image variant unwrapped via
    `pollNodeOf`); `unsupported.ts`/`unsupported-preview.ts` friendly
    `type
  (rawKey) + preview + sender` notices; `errors.ts` log triage; `state.ts` shared ctx +
    `tgCall` queue (routes by destination chatId via `limiterFor` - business supergroup to the
    business lane, everything else personal) + `notifyTopic` (never throws/loops).
- TG->WA (`tg-to-wa.ts` facade + 11 modules): `handlers.ts` guards (either group, no bots, has
  topic, mapping active/unmuted), entity conversion, 20MB-capped download, `media_group_id` album
  buffering (1.2s window, ordered singles - Baileys has no album API), quote stub or fallback
  header, `waSend` + `saveReplyMap` (chat + reply target stored); `handler-events.ts`
  reaction/edit/pin/poll-answer handlers with echo marks (pin resolves `pinned_message` service
  posts back to the WA original, 30-day duration; poll answers rebuild the encrypted vote);
  `buckets.ts` Personal/Business buttons (`callback_query`, chat resolved via stored card ID) plus
  `/personal` `/business` topic commands, serialized per chat (double-tap never opens two topics),
  with a host-aware "already" check plus split-brain bucket repoint before every move; `content.ts`
  WA payload builders (`Buffer.from` at boundary, webm->webp transcode, tgs->document, native poll
  creation, contact text fallback); `media.ts` largest-photo pick + `getFile` fetch with double size
  caps; `replies.ts` notices + ffmpeg webm conversion; `album.ts` batching; `coalesce.ts`
  (same-author plain texts join into one WA send, see D11); `commands.ts` topic admin
  (`/start /id /topics /find (alias /search) /archive /close /reopen /mute /unmute`);
  `group-menu.ts` `/group` settings menu (one edited message: mute toggle, bucket move, member
  browser with pages, type-to-search intercept, member card with start-chat that bumps an
  already-bridged topic); `group-members.ts` WA roster source (60s metadata cache, learned labels,
  pure filter); `newchat.ts` `/new <phone> [name]` with `onWhatsApp` verification (inherits the
  group's bucket).
- Cross-cutting: pairing auto-creates on first WA sight (or `/new`) into the personal group as
  `undecided` until the buttons/commands classify it; a row whose bucket disagrees with the group
  that actually hosts its topic is repointed to the host at classify time, so `/business` only
  answers "Already" when the topic really is in the business group; renames sync, mute/archive pause
  both directions; edits bounded by TG 48h / WA ~15min windows; deletes are WA->TG only (TG exposes
  no delete event); pins sync both ways except TG->WA unpin (no Bot API update on unpin); WA
  reactions merge into the mirror with counts plus a viewer button (see D09) while TG->WA reactions
  need bot admin + opt-in `allowed_updates` (now including `callback_query`); every failure becomes
  a topic `warning` notice + log, never a throw or loop. `scripts/bridge_buckets.ts` bulk-classifies
  existing chats (dry-run default, `--yes` applies).

- Outbound ephemeral: bridge TG->WA sends (handlers, follow-up, album, coalesced) go through
  `plugin/bridge/tg-to-wa/send.ts` inside the existing `waSend` gate and attach the same chat
  expiration resolved via `util/ephemeral.ts`, so relayed messages follow the chat's disappearing
  setting.

## 14. Setup wizard (`setup.ts` + `setup/`)

`deno task wizard` runs `setup/wizard.ts:main()` - a 6-option loop (setup, update, start/restart
foreground vs PM2, stop, reset, exit). `env.ts` prompts language (discovers `locale/*.json`),
prefix, TZ, `DATABASE_URL`, `DEVS`, and optionally the Telegram bridge (token, personal/business
supergroup IDs, owner id, rate-limit tuning via `bridge.ts`); preserves unknown keys, writes
`conf/.env` + `defaults.json`. `runners.ts` implements Light (deps), Medium (+ Python venv), Strong
(+ `db:push`) setups and `git pull + reinstall + db:gen` updates without a shell. `reset.ts` does
Light reset (wipe `conf/gen/{auth,cache,temp}`) and Strong reset (truncate auth tables), plus a
manual `.env` parser.

## 15. Conventions AI agents must follow (`AGENTS.md`)

- Imports in every file sorted descending by line length (longest first), keeping logical statement
  order (do not break code to satisfy order).
- File size is a soft guideline, not a hard budget: about 150 lines per file, review for splitting
  near 300. Functions stay around 40 lines or less.
- Every file starts with a `//` header comment (what + why); functions and non-obvious code get
  comments.
- Clean Code, SOLID, KISS, YAGNI, DRY; small pure single-responsibility functions, composition over
  inheritance, explicit errors, early returns.
- Deno-only priority: (1) Deno/Web APIs (`Deno.*`, `fetch`), (2) std/JSR, (3) Deno-first packages,
  (4) npm last resort (current npm: baileys, grammy, genai, i18next, sharp, webpmux, drizzle,
  postgres).
- No em/en dashes in user-facing strings - use `-`.
- After code changes run in order with no file args: `deno check`, `deno lint`, `deno fmt`.
- Agent scratch/dev scripts live under `scripts/`, never repo root.
- Commits: atomic Conventional Commits (`type(scope): short description`), one logical change each;
  never bundle unrelated changes.

## 16. Research guide (start here per task)

- New command: `class/cmd.ts` + `util/handler.ts` + one `cmd/fun/choose.ts` (minimal example) +
  `conf/types/types.d.ts:CmdCtx`.
- Inbound debug: `event/messages/upsert.ts` -> `util/msgTools.ts:getCtx` ->
  `util/msgAbstractions.ts`.
- Outbound/send bug: `util/msgAbstractions.ts` only; check `checkPerms` in `class/cmd.ts` for silent
  gates.
- Reconnect/auth: `event/connection/update.ts` + `class/baileys.ts` + `plugin/authState.ts`.
- DB/cache: `conf/schema.ts` + `plugin/db.ts` + `plugin/cache.ts` + `class/user.ts` /
  `class/group.ts`.
- Stickers: `cmd/fun/sticker.ts` -> `plugin/sticker/index.ts` ->
  `image.ts`/`ffmpeg.ts`/`audio.ts`/`audioSticker.ts`/`pool.ts`/`exif.ts`.
- Bulletin wrong: `plugin/menuScraping.ts` -> `util/menuParser.ts`, `util/weather.ts`,
  `util/menuDates.ts`, `util/menuSummary.ts`, `util/menuDiff.ts`, `plugin/calendar/cache.ts`,
  `util/calendarCache.ts`, `util/calendarAnalytics.ts`, `util/dailySummary.ts`,
  `plugin/weeklyDigest.ts`.
- Bridge WA->TG: `plugin/bridge/wa-to-tg/relay.ts` -> `incoming.ts` -> `send.ts`; TG->WA:
  `plugin/bridge/tg-to-wa/handlers.ts` -> `content.ts`; pairing: `plugin/bridge/db.ts`.
- Deleted recovery: `plugin/deletedStore.ts` + `cmd/util/gotcha.ts` + `event/messages/update.ts`.
- Env/setup: `conf/.env.example` + `setup/env.ts` + `setup/runners.ts`.

## 17. Gotchas

- Bridge must attach after `loadEvents()`; reattach after every reconnect or relay listeners are
  silently gone.
- `loadEvents` wipes listeners per event name; anything else listening on `sock.ev` (bridge) must
  re-register too.
- `user.lid` vs phone JID: `checkMatch` merges `@lid` / `@s.whatsapp.net` duplicates; always compare
  via LID where possible.
- `rank` and `needsDb` commands silently degrade without `DATABASE_URL`.
- `cache.media` 20MB cap (8MB for cached video/document, heavy types return keys only) and bridge
  20MB TG cap plus 50MB WA cap with concurrency limit: over-cap media produce actionable oversize
  lines, other failures produce generic download lines, not crashes.
- Random delays are intentional anti-ban pacing; do not remove.
- View-once quotes from Nov 2026 arrive without usable media keys on web-class linked devices.
  `getMedia` still resolves a cached original by stanzaId; otherwise `.sticker` replies
  `sticker.viewOnceUnavailable` (`.reveal` is disabled). `WA_BROWSER=android` restores delivery for
  personal accounts but needs fresh auth and is rejected by WhatsApp Business.
- `sticker`/`Buffer`: `Buf` is `Uint8Array` everywhere except the sharp/webpmux/Baileys boundary,
  which needs real `Buffer`.
- Sound stickers are beta: WAProto lacks Message field 134 and StickerMessage field 26, so
  `plugin/sticker/audioSticker.ts` patches encode/decode at runtime. Remove the patch when Baileys
  ships the fields. Older clients may render only the silent sticker; the bridge posts a specific
  sound-sticker notice and skips outbox replay (deterministic, never transient) instead of the
  generic download line.
- `TODO.md` tracks open work.
