// media-utils tests - download failure lines, undownloadable classifier and
// the shared album relay failure notice
import {
	albumRelayFailureLine,
	isUndownloadableType,
	waDownloadFailureLine,
} from '@plugin/bridge/wa-to-tg/media-utils.ts'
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

Deno.test('albumRelayFailureLine: singleton line names one attachment', () => {
	const line = albumRelayFailureLine(1, 'FLOOD_WAIT 5')
	strictEqual(line, "⚠️ Couldn't relay a WhatsApp attachment: FLOOD_WAIT 5")
	ok(line.includes('FLOOD_WAIT 5'), 'the error text must be included')
})

Deno.test('albumRelayFailureLine: group line carries the count', () => {
	strictEqual(
		albumRelayFailureLine(3, 'MEDIA_INVALID'),
		"⚠️ Couldn't relay a group of 3 WhatsApp attachments: MEDIA_INVALID",
	)
})

Deno.test('albumRelayFailureLine: passes long errText through untruncated', () => {
	const longErr = 'x'.repeat(300)
	ok(
		albumRelayFailureLine(1, longErr).endsWith(longErr),
		'no truncation here - shortErr already caps at 160',
	)
})
