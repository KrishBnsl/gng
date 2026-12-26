package com.gng.app.data

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** How channels show up in the home list. */
class HomeChatsTest {
    private val later = Instant.now().plusSeconds(3600).toString()

    private fun chat(id: String, at: String, unread: Long = 0, parent: String? = null, muted: Boolean = false, last: Long? = 1, mentions: Long = 0) = Conversation(
        id = id, name = id, emoji = "forum", inviteCode = id, createdBy = "a", kind = if (parent == null) "gang" else "channel", parentId = parent,
        mutedUntil = later.takeIf { muted }, lastMessageId = last, lastMessageAt = "2026-01-01T$at:00Z", unreadCount = unread, unreadMentions = mentions,
    )

    @Test fun `a gang stands for its channels, and moves up with them`() {
        val home = listOf(chat("dm", "11:00"), chat("gang", "09:00", unread = 2), chat("lunch", "12:00", unread = 3, parent = "gang", mentions = 1)).homeChats()
        assertEquals(listOf("gang", "dm"), home.map { it.summary.id })
        val gang = home.first()
        assertEquals("lunch", gang.newest.id)
        assertEquals(listOf(5L, 1L), listOf(gang.summary.unreadCount, gang.summary.unreadMentions))
        assertEquals("2026-01-01T12:00:00Z", gang.summary.lastMessageAt)
        assertEquals(listOf(2L, 3L), gang.parts.map { it.unreadCount }, "each part keeps its own")
    }

    @Test fun `muted channels only count when nothing else is unread`() {
        val muted = chat("memes", "10:00", unread = 40, parent = "gang", muted = true)
        val loud = listOf(chat("gang", "09:00", unread = 2), muted).homeChats().single()
        assertEquals(2, loud.summary.unreadCount)
        assertFalse(loud.quiet)
        val quiet = listOf(chat("gang", "09:00"), muted).homeChats().single()
        assertEquals(40, quiet.summary.unreadCount)
        assertTrue(quiet.quiet)
    }

    @Test fun `a channel nobody wrote in yet isn't news`() {
        val home = listOf(chat("gang", "09:00"), chat("Announcements", "13:00", parent = "gang", last = null)).homeChats().single()
        assertEquals("gang", home.newest.id)
    }

    @Test fun `names`() {
        assertEquals("#lunch", chat("lunch", "09:00", parent = "g").channelTitle)
        assertEquals("Announcements", chat("Announcements", "09:00", parent = "g").copy(announcements = true).channelTitle)
        assertTrue(chat("lunch", "09:00", parent = "g").copy(messagePermission = "admins").toGroup().let { it.isChannel && it.messagePermission == "admins" })
    }
}
