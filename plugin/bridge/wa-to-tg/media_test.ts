// media tests - bounded WA downloads: timeout, slot release and success path
//
// A stalled Baileys fetch used to hold one of the two download slots forever,
// silently blocking every later media message. These tests inject a downloader
// so the deadline and semaphore behavior run without a socket or network. The
// socket is stubbed so an accidental default call fails cleanly.
import { downloadWaMedia } from '@plugin/bridge/wa-to-tg/media.ts'
import bot from '@plugin/bot.ts'
import { ok, strictEqual } from 'node:assert/strict'
;(bot as any).sock = { updateMediaMessage: () => Promise.resolve(undefined) }

function imageMessage(): any {
	return {
		key: { id: 'TESTMEDIA', remoteJid: '123@s.whatsapp.net', fromMe: false },
		message: {
			imageMessage: {
				url: 'https://example.invalid/x',
				mediaKey: new Uint8Array(32),
				fileLength: 10,
				mimetype: 'image/jpeg',
			},
		},
	}
}

const never = () => new Promise<Uint8Array | null>(() => {})

Deno.test('downloadWaMedia: stalled download times out as a transient failure', async () => {
	;(globalThis as any).__waDlFail = 0
	const startedAt = Date.now()
	const dl = await downloadWaMedia(imageMessage(), { download: never, timeoutMs: 25 })
	strictEqual(dl?.media, null)
	strictEqual(dl?.permanent, false, 'a timeout must stay transient')
	strictEqual(dl?.tooLarge, false)
	strictEqual(dl?.label, 'image')
	strictEqual((globalThis as any).__waDlFail, 1, 'timeout must increment __waDlFail')
	ok(Date.now() - startedAt < 2_000, 'must return near the deadline, not hang')
})

Deno.test('downloadWaMedia: a timed-out download releases its concurrency slot', async () => {
	const stuck = { download: never, timeoutMs: 25 }
	const results = await Promise.all([
		downloadWaMedia(imageMessage(), stuck),
		downloadWaMedia(imageMessage(), stuck),
	])
	strictEqual(results[0]?.media, null)
	strictEqual(results[1]?.media, null)

	const bytes = new Uint8Array([1, 2, 3])
	const dl = await downloadWaMedia(imageMessage(), {
		download: () => Promise.resolve(bytes),
		timeoutMs: 25,
	})
	strictEqual(dl?.media?.kind, 'image')
	ok(dl?.media?.buffer === bytes, 'a later download must get the bytes')
})

Deno.test('downloadWaMedia: successful download returns media without a refresh', async () => {
	let refreshes = 0
	const bytes = new Uint8Array([7, 8, 9])
	const dl = await downloadWaMedia(imageMessage(), {
		download: () => Promise.resolve(bytes),
		refresh: () => {
			refreshes++
			return Promise.resolve(null)
		},
		timeoutMs: 25,
	})
	strictEqual(dl?.media?.kind, 'image')
	strictEqual(dl?.media?.mime, 'image/jpeg')
	strictEqual(dl?.label, 'image')
	strictEqual(dl?.bytes, 10)
	strictEqual(dl?.tooLarge, false)
	strictEqual(dl?.permanent, false)
	ok(dl?.media?.buffer === bytes, 'buffer must be the downloaded bytes')
	strictEqual(refreshes, 0, 'success must not refresh the URL')
})

Deno.test('downloadWaMedia: declared oversize still fails fast as tooLarge', async () => {
	let downloads = 0
	const m = imageMessage()
	m.message.imageMessage.fileLength = 60_000_000
	const dl = await downloadWaMedia(m, {
		download: () => {
			downloads++
			return Promise.resolve(new Uint8Array(1))
		},
		timeoutMs: 25,
	})
	strictEqual(dl?.media, null)
	strictEqual(dl?.tooLarge, true)
	strictEqual(downloads, 0, 'oversize must not download')
})
