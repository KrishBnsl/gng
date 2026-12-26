package com.gng.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** What travels inside the encryption: older and newer app versions have to understand each other. */
class PayloadTest {
    // Same settings as ChatRepository.
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val audio = MediaRef("g/1", "key", "hash", "audio/mp4", "Voice message.m4a", 1234)
    private val voice = Payload("file", media = audio, voice = VoiceInfo(67_000, "0fv"))
    private val poll = Payload(
        "text", text = "📊 Lunch?\n• Mic Mac\n• Domino's", poll = PollInfo("Lunch?", listOf("Mic Mac", "Domino's"), multiple = true),
    )

    /** The parts of a payload that versions from before polls and voice notes know about. */
    @Serializable
    private data class OldPayload(val t: String, val text: String? = null, val media: MediaRef? = null)

    @Test fun `polls and voice notes survive the trip`() {
        listOf(poll, voice).forEach {
            assertEquals(it, json.decodeFromString(Payload.serializer(), json.encodeToString(Payload.serializer(), it)))
        }
    }

    @Test fun `the names on the wire stay the same`() {
        assertEquals(
            """{"t":"text","text":"Q","poll":{"question":"Q","options":["a","b"],"multiple":true}}""",
            json.encodeToString(Payload.serializer(), Payload("text", text = "Q", poll = PollInfo("Q", listOf("a", "b"), true))),
        )
        assertEquals(
            """{"t":"file","voice":{"ms":1500,"wave":"0v"}}""",
            json.encodeToString(Payload.serializer(), Payload("file", voice = VoiceInfo(1500, "0v"))),
        )
    }

    @Test fun `older versions see a poll as text and a voice note as a file`() {
        fun old(p: Payload) = json.decodeFromString(OldPayload.serializer(), json.encodeToString(Payload.serializer(), p))
        assertEquals(OldPayload("text", poll.text), old(poll))
        assertEquals(OldPayload("file", media = audio), old(voice))
    }

    @Test fun `messages from older versions are neither polls nor voice notes`() {
        val p = json.decodeFromString(Payload.serializer(), """{"t":"text","text":"hi"}""")
        assertNull(p.poll)
        assertNull(p.voice)
    }

    @Test fun `a GIF is a link to older versions, and only ever loaded from GIPHY`() {
        val p = json.decodeFromString(Payload.serializer(), """{"t":"text","text":"https://giphy.com/x","gif":{"url":"https://media2.giphy.com/media/v1.a/giphy.gif?cid=1","w":200,"h":100}}""")
        assertEquals("🎞️ GIF", p.preview())
        assertEquals("Sticker", p.copy(gif = p.gif!!.copy(sticker = true)).preview())
        assertNull(p.searchText())
        assertEquals(OldPayload("text", "https://giphy.com/x"), json.decodeFromString(OldPayload.serializer(), json.encodeToString(Payload.serializer(), p)))
        assertEquals(true, p.gif!!.isGiphy)
        listOf("http://media.giphy.com/a.gif", "https://evil.co/media.giphy.com/a.gif", "https://media.giphy.com.evil.co/a.gif", "https://media.giphy.com@evil.co/a.gif", "https://evil.co\\media.giphy.com/")
            .forEach { assertEquals(false, GifInfo(it).isGiphy, it) }
    }

    private val once = Payload("text", text = OnceInfo.FALLBACK, once = OnceInfo(audio.copy(mime = "image/jpeg"), "look"))
    private fun sent(p: Payload, daysAgo: Long = 0) =
        ChatMessage(1, "c", "g", "me", "text", java.time.Instant.now().minusSeconds(daysAgo * 86_400), p)

    @Test fun `a view-once photo only says so - to older versions, in previews and in search`() {
        assertEquals("""{"t":"text","text":"${OnceInfo.FALLBACK}","once":{"media":{"path":"g/1","key":"key","sha256":"hash","mime":"image/jpeg","name":"Voice message.m4a","size":1234},"text":"look"}}""", json.encodeToString(Payload.serializer(), once))
        assertEquals(OldPayload("text", OnceInfo.FALLBACK), json.decodeFromString(OldPayload.serializer(), json.encodeToString(Payload.serializer(), once)))
        assertEquals("📷 View-once photo", once.preview())
        assertNull(once.searchText())
    }

    @Test fun `each person can open it once, for two weeks`() {
        val people = listOf("me", "asha", "dev")
        assertEquals(OnceState.Ready, onceState(sent(once), "asha", people, emptySet()))
        assertEquals(OnceState.Opened, onceState(sent(once), "asha", people, setOf("asha")))
        assertEquals(OnceState.Ready, onceState(sent(once), "dev", people, setOf("asha")))
        assertEquals(OnceState.Expired, onceState(sent(once, daysAgo = 15), "dev", people, setOf("asha")))
        assertEquals(OnceState.Mine(1, 2), onceState(sent(once), "me", people, setOf("asha")))
    }

    @Test fun `the file goes when everyone has opened it, or nobody can any more`() {
        val people = listOf("me", "asha", "dev")
        assertEquals(false, onceDone(sent(once), people, setOf("asha")))
        assertEquals(true, onceDone(sent(once), people, setOf("asha", "dev")))
        assertEquals(true, onceDone(sent(once, daysAgo = 15), people, emptySet()))
        assertEquals(false, onceDone(sent(once), listOf("me"), emptySet()), "nobody else is here yet")
    }

    @Test fun previews() {
        assertEquals("🎤 Voice message (1:07)", voice.preview())
        assertEquals("📎 notes.pdf", Payload("file", media = audio.copy(name = "notes.pdf")).preview())
        assertEquals("📊 Lunch?", poll.preview())
        assertEquals("hi", Payload("text", text = "hi").preview())
    }

    @Test fun `search looks through text, captions, poll options and file names`() {
        assertEquals("hi", Payload("text", text = "hi").searchText())
        assertEquals("at the fest", Payload("image", text = "at the fest").searchText())
        assertEquals(poll.text, poll.searchText())
        assertEquals("notes.pdf", Payload("file", media = audio.copy(name = "notes.pdf")).searchText())
    }

    @Test fun `search skips what has no words of its own`() {
        assertNull(voice.searchText()) // every voice note has the same file name
        listOf("locked", "deleted", "sticker").forEach { assertNull(Payload(it, text = "x").searchText(), it) }
        assertNull(Payload("image").searchText())
    }

    @Test fun `reads votes and pins as the server sends them`() {
        assertEquals(
            PollVoteRow(7, "u", "g", 2, "abc"),
            json.decodeFromString(
                PollVoteRow.serializer(),
                """{"message_id":7,"user_id":"u","group_id":"g","epoch":2,"ciphertext":"abc","updated_at":"2026-10-13T07:00:00Z"}""",
            ),
        )
        assertEquals(
            PollVoteRow(7, "u", "g"), // taken back
            json.decodeFromString(PollVoteRow.serializer(), """{"message_id":7,"user_id":"u","group_id":"g","epoch":null,"ciphertext":null}"""),
        )
        assertEquals(
            PinRow(7, "g", "2026-10-13T07:00:00Z"),
            json.decodeFromString(
                PinRow.serializer(),
                """{"message_id":7,"group_id":"g","pinned_by":null,"pinned_at":"2026-10-13T07:00:00Z","unpinned_at":null}""",
            ),
        )
    }
}
