// ephemeral tests - inbound cache feed, TTLs, throttling and degradation
import {
	ephemeralSendOptions,
	rememberEphemeral,
	rememberEphemeralFromMessage,
	resetEphemeralCache,
	resolveEphemeralExpiration,
	setEphemeralDeps,
} from '@util/ephemeral.ts'
import { dropGroupMetaCache, getCachedGroupMeta, setCachedGroupMeta } from '@class/groupMeta.ts'
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import defaults from '@conf/defaults.json' with { type: 'json' }
import { proto } from 'baileys'

type Socket = {
	ws?: { isOpen?: bool }
	fetchDisappearingDuration?: (...jids: str[]) => Promise<unknown>
}

function openSocket(fetch: (...jids: str[]) => Promise<unknown>): Socket {
	return { ws: { isOpen: true }, fetchDisappearingDuration: fetch }
}

function resolved(value: unknown): Promise<unknown> {
	return Promise.resolve(value)
}

function resetAll(): void {
	resetEphemeralCache()
	setEphemeralDeps(null)
}

const MAX_ENTRIES = defaults.ephemeral.maxEntries

Deno.test('ephemeral: inbound contextInfo caches both JID aliases', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		getSocket: () => {
			fetches++
			return openSocket(() => resolved([]))
		},
	})
	rememberEphemeralFromMessage({
		key: { remoteJid: '111@s.whatsapp.net', remoteJidAlt: '222@lid' },
		message: { imageMessage: { contextInfo: { expiration: 86400 } } },
	})
	strictEqual(await resolveEphemeralExpiration('111@s.whatsapp.net'), 86400)
	strictEqual(await resolveEphemeralExpiration('222@lid'), 86400)
	deepStrictEqual(await ephemeralSendOptions('111@s.whatsapp.net'), {
		ephemeralExpiration: 86400,
	})
	strictEqual(fetches, 0)
})

Deno.test('ephemeral: unset contextInfo expiration does not clear the chat', async () => {
	resetAll()
	rememberEphemeral('n@s.whatsapp.net', 86400)
	rememberEphemeralFromMessage({
		key: { remoteJid: 'n@s.whatsapp.net' },
		message: {
			extendedTextMessage: { text: 'hi', contextInfo: { expiration: null, stanzaId: 's' } },
		},
	})
	strictEqual(await resolveEphemeralExpiration('n@s.whatsapp.net'), 86400)
})

Deno.test('ephemeral: EPHEMERAL_SETTING zero clears the chat', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		getSocket: () => {
			fetches++
			return openSocket(() => resolved([{ disappearing_mode: { duration: 86400 } }]))
		},
	})
	rememberEphemeral('chat@s.whatsapp.net', 86400)
	rememberEphemeralFromMessage({
		key: { remoteJid: 'chat@s.whatsapp.net' },
		message: {
			protocolMessage: {
				type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
				ephemeralExpiration: 0,
			},
		},
	})
	strictEqual(await resolveEphemeralExpiration('chat@s.whatsapp.net'), undefined)
	deepStrictEqual(await ephemeralSendOptions('chat@s.whatsapp.net'), {})
	strictEqual(fetches, 0)
})

Deno.test('ephemeral: positive entries expire after ttlMs', async () => {
	resetAll()
	let now = 1_000
	let fetches = 0
	setEphemeralDeps({
		now: () => now,
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved([{ disappearing_mode: { duration: 3600 } }])
			}),
	})
	rememberEphemeral('a@s.whatsapp.net', 86400)
	strictEqual(await resolveEphemeralExpiration('a@s.whatsapp.net'), 86400)
	strictEqual(fetches, 0)
	now += defaults.ephemeral.ttlMs + 1
	strictEqual(await resolveEphemeralExpiration('a@s.whatsapp.net'), 3600)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: zero is negative-cached until negativeTtlMs', async () => {
	resetAll()
	let now = 1_000
	let fetches = 0
	setEphemeralDeps({
		now: () => now,
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved([{ disappearing_mode: { duration: 86400 } }])
			}),
	})
	rememberEphemeral('b@s.whatsapp.net', 0)
	strictEqual(await resolveEphemeralExpiration('b@s.whatsapp.net'), undefined)
	deepStrictEqual(await ephemeralSendOptions('b@s.whatsapp.net'), {})
	rememberEphemeral('b2@s.whatsapp.net', null)
	strictEqual(await resolveEphemeralExpiration('b2@s.whatsapp.net'), undefined)
	strictEqual(fetches, 0)
	now += defaults.ephemeral.negativeTtlMs + 1
	strictEqual(await resolveEphemeralExpiration('b@s.whatsapp.net'), 86400)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: concurrent misses coalesce into one lookup', async () => {
	resetAll()
	let fetches = 0
	let release!: (value: unknown) => void
	const gate = new Promise((resolve) => {
		release = resolve
	})
	setEphemeralDeps({
		now: () => 1_000,
		getSocket: () =>
			openSocket(() => {
				fetches++
				return gate
			}),
	})
	const first = resolveEphemeralExpiration('c@s.whatsapp.net')
	const second = resolveEphemeralExpiration('c@s.whatsapp.net')
	release([{ disappearing_mode: { duration: 604800 } }])
	const [a, b] = await Promise.all([first, second])
	strictEqual(a, 604800)
	strictEqual(b, 604800)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: cache cap evicts the oldest chat', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		now: () => 1_000,
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved([{ disappearing_mode: { duration: 86400 } }])
			}),
	})
	for (let i = 0; i <= MAX_ENTRIES; i++) rememberEphemeral(`u${i}@s.whatsapp.net`, 86400)
	strictEqual(await resolveEphemeralExpiration(`u${MAX_ENTRIES}@s.whatsapp.net`), 86400)
	strictEqual(fetches, 0)
	strictEqual(await resolveEphemeralExpiration('u0@s.whatsapp.net'), 86400)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: groups read cached metadata and never issue USync', async () => {
	resetAll()
	let sockets = 0
	setEphemeralDeps({
		getSocket: () => {
			sockets++
			return openSocket(() => resolved([]))
		},
	})
	const jid = '120363000000000000@g.us'
	setCachedGroupMeta(jid, { id: jid, ephemeralDuration: 7776000 } as any)
	try {
		strictEqual(await resolveEphemeralExpiration(jid), 7776000)
		strictEqual(await resolveEphemeralExpiration('120363000000000001@g.us'), undefined)
		strictEqual(sockets, 0)
	} finally {
		dropGroupMetaCache(jid)
	}
})

Deno.test('ephemeral: group setting change drops stale group metadata', () => {
	resetAll()
	const jid = '120363000000000002@g.us'
	setCachedGroupMeta(jid, { id: jid, ephemeralDuration: 86400 } as any)
	rememberEphemeralFromMessage({
		key: { remoteJid: jid },
		message: {
			protocolMessage: {
				type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
				ephemeralExpiration: 0,
			},
		},
	})
	strictEqual(getCachedGroupMeta(jid), undefined)
	dropGroupMetaCache(jid)
})

Deno.test('ephemeral: closed socket degrades without throwing', async () => {
	resetAll()
	let calls = 0
	setEphemeralDeps({
		getSocket: () => ({
			ws: { isOpen: false },
			fetchDisappearingDuration: () => {
				calls++
				throw new Error('must not run')
			},
		}),
	})
	strictEqual(await resolveEphemeralExpiration('d@s.whatsapp.net'), undefined)
	strictEqual(calls, 0)
})

Deno.test('ephemeral: lookup attempts are globally throttled', async () => {
	resetAll()
	let now = 1_000
	let fetches = 0
	setEphemeralDeps({
		now: () => now,
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved(undefined)
			}),
	})
	strictEqual(await resolveEphemeralExpiration('e@s.whatsapp.net'), undefined)
	strictEqual(fetches, 1)
	strictEqual(await resolveEphemeralExpiration('f@s.whatsapp.net'), undefined)
	strictEqual(fetches, 1)
	now += defaults.ephemeral.minFetchIntervalMs + 1
	strictEqual(await resolveEphemeralExpiration('f@s.whatsapp.net'), undefined)
	strictEqual(fetches, 2)
})

Deno.test('ephemeral: lookup rejection degrades to undefined', async () => {
	resetAll()
	setEphemeralDeps({
		getSocket: () => openSocket(() => Promise.reject(new Error('boom'))),
	})
	strictEqual(await resolveEphemeralExpiration('g@s.whatsapp.net'), undefined)
})

Deno.test('ephemeral: lookup timeout degrades to undefined', async () => {
	resetAll()
	setEphemeralDeps({
		getSocket: () => openSocket(() => new Promise(() => {})),
	})
	strictEqual(await resolveEphemeralExpiration('h@s.whatsapp.net'), undefined)
})

Deno.test('ephemeral: reset clears cached settings', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved([{ disappearing_mode: { duration: 86400 } }])
			}),
	})
	rememberEphemeral('i@s.whatsapp.net', 86400)
	resetEphemeralCache()
	strictEqual(await resolveEphemeralExpiration('i@s.whatsapp.net'), 86400)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: non-chat JIDs never trigger a lookup', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		getSocket: () => {
			fetches++
			return openSocket(() => resolved(undefined))
		},
	})
	strictEqual(await resolveEphemeralExpiration('status@broadcast'), undefined)
	strictEqual(fetches, 0)
})

Deno.test('ephemeral: undefined setting stores nothing', async () => {
	resetAll()
	let fetches = 0
	setEphemeralDeps({
		getSocket: () =>
			openSocket(() => {
				fetches++
				return resolved([{ disappearing_mode: { duration: 86400 } }])
			}),
	})
	rememberEphemeral('j@s.whatsapp.net', undefined)
	strictEqual(await resolveEphemeralExpiration('j@s.whatsapp.net'), 86400)
	strictEqual(fetches, 1)
})

Deno.test('ephemeral: malformed inbound messages are ignored', () => {
	resetAll()
	rememberEphemeralFromMessage({})
	rememberEphemeralFromMessage({
		key: { remoteJid: null, remoteJidAlt: null },
		message: { protocolMessage: null, contextInfo: null },
	})
})
