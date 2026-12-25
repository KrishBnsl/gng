package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class PollsTest {
    @Test fun `tidies a draft`() {
        assertEquals(
            PollDraft("Lunch?", listOf("Mic Mac", "Domino's")),
            Polls.draft("  Lunch? ", listOf("Mic Mac", " ", "mic mac", "Domino's ", "")),
        )
    }

    @Test fun `needs a question and two different options`() {
        assertNull(Polls.draft(" ", listOf("a", "b")))
        assertNull(Polls.draft("Lunch?", listOf("a", "A ", "")))
    }

    @Test fun `caps the number of options`() {
        assertEquals(Polls.MAX_OPTIONS, Polls.draft("?", (1..20).map { "option $it" })?.options?.size)
    }

    @Test fun `text for older versions lists every option`() {
        assertEquals("📊 Lunch?\n• A\n• B", Polls.asText(PollDraft("Lunch?", listOf("A", "B"))))
    }

    @Test fun `single choice replaces, multiple adds, tapping again takes it back`() {
        assertEquals(listOf(2), Polls.toggle(listOf(0), 2, multiple = false))
        assertEquals(listOf(0, 2), Polls.toggle(listOf(2), 0, multiple = true))
        assertEquals(emptyList(), Polls.toggle(listOf(1), 1, multiple = false))
        assertEquals(listOf(0), Polls.toggle(listOf(0, 1), 1, multiple = true))
    }

    @Test fun `counts votes, voters and ties`() {
        val t = Polls.tally(3, listOf(listOf(0), listOf(0, 1), listOf(1), emptyList(), listOf(9)))
        assertEquals(listOf(2, 2, 0), t.counts)
        assertEquals(3, t.voters)
        assertEquals(setOf(0, 1), t.leading)
    }

    @Test fun `nobody leads before anyone votes`() {
        assertEquals(PollTally(listOf(0, 0), 0, emptySet()), Polls.tally(2, emptyList()))
    }

    @Test fun `votes round-trip and are always the same length`() {
        assertEquals(listOf(0, 9), Polls.decode(Polls.encode(listOf(9, 0))))
        assertEquals(emptyList(), Polls.decode("junk"))
        assertEquals(Polls.encode(listOf(1)).length, Polls.encode(listOf(1, 2, 3)).length)
    }
}
