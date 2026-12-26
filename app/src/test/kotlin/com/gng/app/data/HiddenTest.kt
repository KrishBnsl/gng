package com.gng.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HiddenTest {
    @Test fun `only the right code opens it`() {
        val salt = ByteArray(16) { it.toByte() }
        val hash = CodeLock.hash("2468", salt)
        assertTrue(CodeLock.matches("2468", salt, hash))
        assertFalse(CodeLock.matches("2469", salt, hash))
        assertFalse(CodeLock.matches("2468", ByteArray(16), hash), "another salt")
        // No code set yet: nothing fits.
        assertFalse(CodeLock.matches("0000", ByteArray(16), ByteArray(32)))
    }

    @Test fun `guessing gets slower and slower`() {
        assertEquals(listOf(0L, 0, 0, 0, 0), (0..4).map(CodeLock::waitAfter))
        assertEquals(30_000, CodeLock.waitAfter(5))
        assertEquals(60_000, CodeLock.waitAfter(6))
        assertEquals(3_600_000, CodeLock.waitAfter(12))
        assertEquals(3_600_000, CodeLock.waitAfter(5_000))
    }

    @Test fun `plans of hidden chats stay off the home screen`() {
        fun plan(id: String, group: String) = Plan(id, group, "u", "lunch", "Lunch", null, "2026-12-26T12:00:00Z", null)
        val today = TodayData("me", plans = listOf(plan("a", "g1"), plan("b", "g2")))
        assertEquals(listOf("a"), today.without(setOf("g2")).plans.map { it.id })
        assertEquals(today, today.without(emptySet()))
    }
}
