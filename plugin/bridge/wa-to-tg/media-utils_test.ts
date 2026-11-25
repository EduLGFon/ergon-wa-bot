// media-utils tests - download failure lines and undownloadable classifier
import { isUndownloadableType, waDownloadFailureLine } from '@plugin/bridge/wa-to-tg/media-utils.ts'
import { ok, strictEqual } from 'node:assert/strict'

Deno.test('waDownloadFailureLine: generic attachment line', () => {
	strictEqual(
		waDownloadFailureLine('image', 1024, false),
		"⚠️ Couldn't download a WhatsApp image (1.0 KB) - it didn't cross.",
	)
})

Deno.test('waDownloadFailureLine: omits size when unknown', () => {
	strictEqual(
		waDownloadFailureLine('video', null, false),
		"⚠️ Couldn't download a WhatsApp video - it didn't cross.",
	)
})

Deno.test('waDownloadFailureLine: oversize names the 50 MB limit', () => {
	ok(
		waDownloadFailureLine('document "a.apk"', 69_000_000, true).includes('50 MB'),
		'oversize line must name the limit',
	)
})

Deno.test('waDownloadFailureLine: sound sticker gets a specific notice', () => {
	strictEqual(
		waDownloadFailureLine('sound sticker', 340494, false),
		"⚠️ A WhatsApp sound sticker (333 KB) can't be relayed yet - it didn't cross. Open it on the phone to view it with sound.",
	)
})

Deno.test('waDownloadFailureLine: sound sticker without size', () => {
	strictEqual(
		waDownloadFailureLine('sound sticker', null, false),
		"⚠️ A WhatsApp sound sticker can't be relayed yet - it didn't cross. Open it on the phone to view it with sound.",
	)
})

Deno.test('waDownloadFailureLine: oversize wins over the sound sticker line', () => {
	ok(
		waDownloadFailureLine('sound sticker', 60_000_000, true).includes('50 MB'),
		'oversize stays actionable',
	)
})

Deno.test('isUndownloadableType: Baileys type rejection is permanent', () => {
	ok(
		isUndownloadableType(new Error('"audioStickerMessage" message is not a media message')),
		'wrapper key rejection must classify permanent',
	)
	ok(
		isUndownloadableType({
			message: 'x',
			cause: { message: '"foo" message is not a media message' },
		}),
		'cause text must count',
	)
})

Deno.test('isUndownloadableType: transient errors stay transient', () => {
	ok(!isUndownloadableType(new Error('fetch failed')), 'fetch failure must stay transient')
	ok(!isUndownloadableType(new Error('bad decrypt')), 'bad decrypt is handled elsewhere')
	ok(!isUndownloadableType(null), 'null must not throw')
	ok(!isUndownloadableType(undefined), 'undefined must not throw')
})
