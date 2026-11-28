// Ephemeral (disappearing messages) chat cache.
// Inbound messages and protocol setting changes feed a bounded, in-memory
// per-chat expiration map; outbound senders ask for the value and attach
// `ephemeralExpiration` only when the chat is ephemeral. A cache miss for a
// 1:1 chat performs one throttled USync lookup; groups read the existing
// group metadata cache and never issue a USync (Baileys adds the stanza
// attribute from cached group metadata on send).
// PRIVACY: keys are chat JIDs and values are chat settings. Memory only,
// bounded, never persisted, never logged; cleared by resetEphemeralCache().
import { dropGroupMetaCache, getCachedGroupMeta } from '@class/groupMeta.ts'
import defaults from '@conf/defaults.json' with { type: 'json' }
import { findKey } from '@util/functions.ts'
import { proto } from 'baileys'

// Tunables from conf/defaults.json. Fallbacks keep older config files (no
// `ephemeral` section) on safe behavior without a startup failure.
type EphemeralConfig = {
	ttlMs?: num
	negativeTtlMs?: num
	fetchTimeoutMs?: num
	minFetchIntervalMs?: num
	maxEntries?: num
}

function positive(raw: unknown, fallback: num, min = 1): num {
	return typeof raw === 'number' && Number.isFinite(raw) && raw >= min
		? Math.floor(raw)
		: fallback
}

const conf = ((defaults as { ephemeral?: EphemeralConfig }).ephemeral ?? {}) as EphemeralConfig
const TTL_MS = positive(conf.ttlMs, 5 * 60_000)
const NEGATIVE_TTL_MS = positive(conf.negativeTtlMs, 60_000)
const FETCH_TIMEOUT_MS = positive(conf.fetchTimeoutMs, 1_500)
// Global window between USync lookups across all chats: an anti-ban throttle,
// not a per-chat cache TTL (positive/negative entries already cover those).
const MIN_FETCH_INTERVAL_MS = positive(conf.minFetchIntervalMs, 30_000, 0)
const MAX_ENTRIES = positive(conf.maxEntries, 500)

// Minimal socket surface needed here; avoids importing the live bot at load.
type EphemeralSocket = {
	ws?: { isOpen?: bool }
	fetchDisappearingDuration?: (...jids: str[]) => Promise<unknown>
}

type EphemeralDeps = {
	now?: () => num
	getSocket?: () => EphemeralSocket | undefined | Promise<EphemeralSocket | undefined>
	getGroupDuration?: (jid: str) => num | undefined
}

type Entry = { expiration: num; expiresAt: num }

const cache = new Map<str, Entry>()
const inflight = new Map<str, Promise<num | undefined>>()
let lastFetchAt = Number.NEGATIVE_INFINITY
let deps: EphemeralDeps = {}

// Test seam: inject the clock, socket access and group lookup so the module
// runs without the live bot. Production never calls this.
function setEphemeralDeps(next: EphemeralDeps | null): void {
	deps = next ?? {}
}

function nowMs(): num {
	return deps.now ? deps.now() : Date.now()
}

// normalizeSeconds: null is an explicit "not ephemeral"; undefined is
// unknown; any non-finite or non-numeric value is ignored.
function normalizeSeconds(value: num | null | undefined): num | undefined {
	if (value === null) return 0
	if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
	return Math.max(0, Math.floor(value))
}

// rememberEphemeral: positive seconds store a positive entry; 0/null store a
// negative entry so callers stop attaching expiration. undefined means the
// setting is unknown and stores nothing.
function rememberEphemeral(
	jid: str | null | undefined,
	expiration: num | null | undefined,
): void {
	if (typeof jid !== 'string' || !jid) return
	const value = normalizeSeconds(expiration)
	if (value === undefined) return
	const ttl = value > 0 ? TTL_MS : NEGATIVE_TTL_MS
	cache.delete(jid)
	cache.set(jid, { expiration: value, expiresAt: nowMs() + ttl })
	// Bounded FIFO eviction; delete+set above refreshes recency on updates.
	while (cache.size > MAX_ENTRIES) {
		const oldest = cache.keys().next().value
		if (oldest === undefined) break
		cache.delete(oldest)
	}
}

// messageSeconds: protobuf leaves an unset contextInfo.expiration as null
// (ContextInfo.prototype default), so only an explicit number is a setting
// here. null/undefined mean "this message says nothing" - not zero.
function messageSeconds(value: unknown): num | undefined {
	if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
	return Math.max(0, Math.floor(value))
}

// rememberEphemeralFromMessage: feed the cache from one inbound message.
// Reads the inner contextInfo.expiration and protocol EPHEMERAL_SETTING,
// storing under remoteJid and remoteJidAlt (LID/PN twin). Never throws.
function rememberEphemeralFromMessage(
	m: {
		key?: { remoteJid?: str | null; remoteJidAlt?: str | null } | null
		message?: unknown
	},
): void {
	try {
		const jids = [m?.key?.remoteJid, m?.key?.remoteJidAlt]
		const protocol = findKey(m?.message, 'protocolMessage')
		// EPHEMERAL_SETTING carries the new chat value; 0 means turned off.
		if (protocol?.type === proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING) {
			const value = messageSeconds(protocol.ephemeralExpiration)
			if (value !== undefined) {
				for (const jid of jids) {
					rememberEphemeral(jid, value)
					// Baileys does not emit groups.update for ephemeral changes, so
					// drop the shared group metadata cache here. Otherwise
					// cachedGroupMetadata keeps the old expiration on group sends
					// for up to its 5 min TTL. No USync is issued by this module.
					if (typeof jid === 'string' && jid.endsWith('@g.us')) dropGroupMetaCache(jid)
				}
			}
			return
		}
		// Regular inbound messages expose the chat setting on the inner
		// content. findKey skips quotedMessage, so a quote cannot leak its
		// own chat setting into this one.
		const context = findKey(m?.message, 'contextInfo')
		const value = messageSeconds(context?.expiration)
		if (value !== undefined) {
			for (const jid of jids) rememberEphemeral(jid, value)
		}
	} catch {
		// inbound ingestion must never break the upsert loop
	}
}

// fetchDisappearingDuration returns USyncQueryResultList[]:
// [{ id, disappearing_mode: { duration, setAt } }]. Accept the bare
// { duration } shape too so a stub can be injected in tests.
function normalizeDuration(result: unknown): num | undefined {
	const first = Array.isArray(result) ? result[0] : result
	const node = (first as any)?.disappearing_mode ?? first
	const duration = (node as any)?.duration
	if (typeof duration !== 'number' || !Number.isFinite(duration)) return undefined
	return Math.max(0, Math.floor(duration))
}

// withTimeout: a slow lookup resolves undefined after the budget. Rejections
// are also flattened to undefined so a failure degrades to today's permanent
// send instead of throwing into the caller.
function withTimeout<T>(task: Promise<T>, timeoutMs: num): Promise<T | undefined> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(undefined), timeoutMs)
		task.then(
			(value) => {
				clearTimeout(timer)
				resolve(value)
			},
			() => {
				clearTimeout(timer)
				resolve(undefined)
			},
		)
	})
}

// Lazy import keeps the live bot out of the module graph at load time and
// avoids an import cycle with the outbound send path.
async function defaultGetSocket(): Promise<EphemeralSocket | undefined> {
	try {
		const { default: bot } = await import('@plugin/bot.ts')
		return bot.sock as EphemeralSocket | undefined
	} catch {
		return undefined
	}
}

async function lookupDuration(jid: str): Promise<num | undefined> {
	try {
		const sock = await (deps.getSocket ?? defaultGetSocket)()
		// A closed socket would reject or queue the USync; degrade instead.
		if (!sock || sock.ws?.isOpen === false) return undefined
		const fetchFn = sock.fetchDisappearingDuration
		if (typeof fetchFn !== 'function') return undefined
		const result = await withTimeout(fetchFn.call(sock, jid), FETCH_TIMEOUT_MS)
		const duration = normalizeDuration(result)
		if (duration === undefined) return undefined
		rememberEphemeral(jid, duration)
		return duration > 0 ? duration : undefined
	} catch {
		return undefined
	}
}

// fetchOnce: coalesce concurrent misses for the same chat into one lookup.
function fetchOnce(jid: str): Promise<num | undefined> {
	const pending = inflight.get(jid)
	if (pending) return pending
	const task = lookupDuration(jid)
	inflight.set(jid, task)
	const clear = () => {
		if (inflight.get(jid) === task) inflight.delete(jid)
	}
	task.then(clear, clear)
	return task
}

function groupDuration(jid: str): num | undefined {
	try {
		const raw = deps.getGroupDuration
			? deps.getGroupDuration(jid)
			: getCachedGroupMeta(jid)?.ephemeralDuration
		if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
		return Math.max(0, Math.floor(raw))
	} catch {
		return undefined
	}
}

// resolveEphemeralExpiration: cached positive seconds, otherwise a lazy
// lookup for 1:1 chats (throttled, timed out, negative cached). Groups only
// read cached metadata. Any failure returns undefined and never throws.
async function resolveEphemeralExpiration(jid: str): Promise<num | undefined> {
	if (typeof jid !== 'string' || !jid) return undefined

	const hit = cache.get(jid)
	if (hit) {
		if (hit.expiresAt > nowMs()) return hit.expiration > 0 ? hit.expiration : undefined
		cache.delete(jid)
	}

	if (jid.endsWith('@g.us')) {
		const duration = groupDuration(jid)
		if (duration === undefined || duration <= 0) return undefined
		rememberEphemeral(jid, duration)
		return duration
	}

	if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) return undefined

	const pending = inflight.get(jid)
	if (pending) return await pending

	// Global throttle: at most one USync per window across all chats.
	const now = nowMs()
	if (now - lastFetchAt < MIN_FETCH_INTERVAL_MS) return undefined
	lastFetchAt = now
	return await fetchOnce(jid)
}

// ephemeralSendOptions: spreadable Baileys send options; empty when the chat
// is unknown or non-ephemeral.
async function ephemeralSendOptions(jid: str): Promise<{ ephemeralExpiration?: num }> {
	const expiration = await resolveEphemeralExpiration(jid)
	return expiration !== undefined && expiration > 0 ? { ephemeralExpiration: expiration } : {}
}

// resetEphemeralCache: drop all cached settings and throttle state.
function resetEphemeralCache(): void {
	cache.clear()
	inflight.clear()
	lastFetchAt = Number.NEGATIVE_INFINITY
}

export {
	ephemeralSendOptions,
	rememberEphemeral,
	rememberEphemeralFromMessage,
	resetEphemeralCache,
	resolveEphemeralExpiration,
	setEphemeralDeps,
}
