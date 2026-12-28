package com.gng.app.data

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RemovalTest {
    private val removed = Removal("g", "2026-12-28T10:00:00+00:00")
    private fun at(iso: String) = Instant.parse(iso)

    @Test fun `asking to come back takes a day`() {
        assertEquals("You can ask to come back in 24 hours.", removed.note(at("2026-12-28T10:00:00Z")))
        assertEquals("You can ask to come back in 2 hours.", removed.note(at("2026-12-29T08:30:00Z")))
        assertEquals("You can ask to come back in 20 min.", removed.note(at("2026-12-29T09:40:00Z")))
        assertFalse(removed.canAsk(at("2026-12-29T09:59:59Z")))
        assertTrue(removed.canAsk(at("2026-12-29T10:00:00Z")))
        assertEquals("You can ask to come back. An admin decides.", removed.note(at("2026-12-29T10:00:00Z")))
    }

    @Test fun `once asked, there's nothing to do but wait`() {
        val asked = removed.copy(askedAt = "2026-12-29T10:05:00+00:00")
        assertFalse(asked.canAsk(at("2026-12-30T10:00:00Z")))
        assertEquals("You've asked to come back. An admin still has to say yes.", asked.note(at("2026-12-30T10:00:00Z")))
    }
}
