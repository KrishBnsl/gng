package com.gng.app.ui

import com.gng.app.data.ChatMessage
import com.gng.app.data.Conversation
import com.gng.app.data.MediaRef
import com.gng.app.data.Payload
import com.gng.app.ui.chat.photoRefs
import java.time.Instant
import com.gng.app.data.LocalRead
import com.gng.app.data.withLocalReads
import com.gng.app.ui.chat.emojiOnlyCount
import com.gng.app.ui.theme.ChatColors
import com.gng.app.ui.theme.TideDark
import com.gng.app.ui.theme.TideLight
import com.gng.app.ui.theme.assignColors
import com.gng.app.ui.theme.contrast
import com.gng.app.ui.theme.readableOn
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class TideTest {
    @Test fun `you swipe through photos, not videos, stickers or what can be seen once`() {
        fun m(id: Long, p: Payload) = ChatMessage(id, "c$id", "g", "u", "text", Instant.EPOCH, p)
        fun ref(name: String) = MediaRef(name, "k", "s", "image/png")
        val all = listOf(m(1, Payload("image", media = ref("a"))), m(2, Payload("text", text = "hi")), m(3, Payload("sticker", media = ref("s"))), m(4, Payload("file", media = ref("v"))), m(5, Payload("image", media = ref("b"))))
        assertEquals(listOf("a", "b"), all.photoRefs().map { it.path })
    }

    @Test fun `messages of nothing but emoji are counted`() {
        assertEquals(1, emojiOnlyCount("😭"))
        assertEquals(3, emojiOnlyCount("😂 😂😂"))
        assertEquals(1, emojiOnlyCount("❤️"))
        assertEquals(1, emojiOnlyCount("👍🏽"), "a skin tone isn't another one")
        assertEquals(1, emojiOnlyCount("👨‍👩‍👧‍👦"), "a family is one")
        assertEquals(1, emojiOnlyCount("🏳️‍🌈"))
        assertEquals(2, emojiOnlyCount("🇮🇳🇮🇳"), "flags are two letters each")
        assertEquals(1, emojiOnlyCount("1️⃣"))
        assertEquals(1, emojiOnlyCount("‼️"))
        assertEquals(1, emojiOnlyCount("🏴󠁧󠁢󠁥󠁮󠁧󠁿"))
        assertEquals(1, emojiOnlyCount("🫶"))
    }

    @Test fun `anything else in the message makes it text`() {
        listOf("", "  ", "ok 👍", "1", "123", "#", "!!", "©", "haan", "हाँ", "5 😂", "…", "👍.").forEach { assertEquals(0, emojiOnlyCount(it), it) }
    }

    @Test fun `every chat gets its own colour until they run out, and keeps it`() {
        val eight = ('a'..'h').map { "chat-$it" }
        val first = assignColors(emptyMap(), eight, 8)
        assertEquals(8, first.values.toSet().size)
        val more = assignColors(first, listOf("new") + eight, 8)
        eight.forEach { assertEquals(first[it], more[it]) }
        assertTrue(more.getValue("new") in 0..7)
        // Saved by a version with more colours.
        assertTrue(assignColors(mapOf("chat-a" to 99), eight, 8).values.all { it in 0..7 })
    }

    @Test fun `what's written in or on every colour can be read`() {
        ChatColors.forEach { c ->
            assertTrue(contrast(c.ink, c.color) >= 4.5f, "ink on ${c.color}")
            assertTrue(contrast(c.onPill, c.pill) >= 4.5f, "tab on ${c.color}")
            listOf(TideLight.paper, TideDark.paper).forEach { assertTrue(contrast(c.color.readableOn(it), it) >= 4.5f, "${c.color} on $it") }
        }
    }

    private fun conv(last: Long, unread: Long, mentions: Long = 0) =
        Conversation("g", "Gang", "x", inviteCode = "", createdBy = "me", lastMessageId = last, unreadCount = unread, unreadMentions = mentions)

    @Test fun `with read receipts off, what you've read isn't unread`() {
        // The server never hears it was read, so it keeps counting all of them.
        val (read, kept) = listOf(conv(10, 4, 1)).withLocalReads(mapOf("g" to LocalRead(10)))
        assertEquals(0, read[0].unreadCount)
        assertEquals(0, read[0].unreadMentions)
        assertEquals(LocalRead(10, 4, 1), kept["g"])
        // Two more arrive: just those.
        val (later, _) = listOf(conv(12, 6, 2)).withLocalReads(kept)
        assertEquals(2, later[0].unreadCount)
        assertEquals(1, later[0].unreadMentions)
    }

    @Test fun `once the server knows more, its count is the one`() {
        val (list, kept) = listOf(conv(15, 1)).withLocalReads(mapOf("g" to LocalRead(10, 4, 1)))
        assertEquals(1, list[0].unreadCount)
        assertTrue(kept.isEmpty())
        // Chats it knows nothing about are left alone.
        assertEquals(3, listOf(conv(5, 3)).withLocalReads(emptyMap()).first[0].unreadCount)
    }
}
