- Rotate the leaked GEMINI key: every generateContent call returns 403 PERMISSION_DENIED.
- Restore translate: Google's gtx endpoint returns HTTP 429 from the production IP.
- Update yt-dlp: YouTube fails bot/SABR checks while SoundCloud and direct URLs work.
- Store group keys before sending messages.
- Validate automatic sound stickers on Android beta (DM/group, silent mode, older clients, ptt path)
  and remove the proto patch when Baileys supports Message field 134.
- Preserve sound-sticker audio in bridge/reveal.
- Use the encoded visual duration when media metadata lacks duration, so padded sticker audio cannot
  outlast a short video.
- Harden deviceSentMessage wrapper coverage for quoted view-once in util/msgTools.ts.
- Test the 60s bridge media slot-wait deadline in plugin/bridge/wa-to-tg/media_test.ts.
- Reorder the new import in util/msgAbstractions.ts to strict descending line length.
- Assert in util/msgAbstractions_test.ts that relayMessage options stay { messageId }.
- Manually verify on a real device that bot replies disappear in a 1:1 chat and a group with
  temporary messages enabled.
