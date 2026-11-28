// msgAbstractions sendMsg ephemeral outbound tests.
//
// Stubbed socket only: no wa.ts import, no live session, no network.
import bot from '@plugin/bot.ts'
import { sendMsg } from '@util/msgAbstractions.ts'
import { rememberEphemeral, resetEphemeralCache, setEphemeralDeps } from '@util/ephemeral.ts'
import { deepEqual, strictEqual } from 'node:assert/strict'

const sent: { jid: string; content: unknown; opts: unknown }[] = []
const relayed: { jid: string; message: unknown; opts: unknown }[] = []
;(bot as any).sock = {
	user: { id: 'me@s.whatsapp.net' },
	sendMessage: (jid: string, content: unknown, opts: unknown) => {
		sent.push({ jid, content, opts })
		return Promise.resolve({ key: { id: 'm1', remoteJid: jid } })
	},
	relayMessage: (jid: string, message: unknown, opts: unknown) => {
		relayed.push({ jid, message, opts })
		return Promise.resolve()
	},
	waUploadToServer: () =>
		Promise.resolve({ mediaUrl: 'https://mmg.whatsapp.net/test', directPath: '/test' }),
}

setEphemeralDeps({
	getSocket: () => (bot as any).sock,
	getGroupDuration: () => undefined,
	now: () => 1_000_000,
})

function reset(): void {
	sent.length = 0
	relayed.length = 0
	resetEphemeralCache()
}

Deno.test('sendMsg: known expiration reaches sendMessage', async () => {
	reset()
	rememberEphemeral('123@s.whatsapp.net', 86400)
	await sendMsg.bind('123@s.whatsapp.net')('hello')
	strictEqual(sent.length, 1)
	strictEqual(sent[0].jid, '123@s.whatsapp.net')
	deepEqual(sent[0].opts, { quoted: undefined, ephemeralExpiration: 86400 })
})

Deno.test('sendMsg: unknown expiration adds nothing', async () => {
	reset()
	await sendMsg.bind('123@s.whatsapp.net')('hello')
	strictEqual(sent.length, 1)
	deepEqual(sent[0].opts, { quoted: undefined })
})

Deno.test('sendMsg: quoted preserved', async () => {
	reset()
	rememberEphemeral('123@s.whatsapp.net', 3600)
	const quoted = { key: { id: 'q1', remoteJid: '123@s.whatsapp.net' } } as any
	await sendMsg.bind('123@s.whatsapp.net')('hi', { quoted })
	strictEqual(sent.length, 1)
	deepEqual((sent[0].opts as any).quoted, quoted)
	strictEqual((sent[0].opts as any).ephemeralExpiration, 3600)
})

Deno.test('sendMsg: non-chat JID normalization', async () => {
	reset()
	rememberEphemeral('456@s.whatsapp.net', 7200)
	await sendMsg.bind('456')('hello')
	strictEqual(sent[0].jid, '456@s.whatsapp.net')
})

Deno.test('sendMsg: sound sticker carries expiration in generated message', async () => {
	reset()
	rememberEphemeral('123@s.whatsapp.net', 86400)
	const content = {
		soundSticker: {
			sticker: new Uint8Array([1, 2, 3]),
			audio: new Uint8Array([4, 5, 6]),
			seconds: 5,
			isAnimated: true,
		},
	} as any
	await sendMsg.bind('123@s.whatsapp.net')(content)
	strictEqual(relayed.length, 1)
	const msg = relayed[0].message as any
	const ctxInfo = msg?.stickerMessage?.contextInfo
	strictEqual(ctxInfo?.expiration, 86400)
})
