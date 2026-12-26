package com.gng.app.ui

import com.gng.app.data.Exam
import com.gng.app.data.Plan
import com.gng.app.data.Presence
import com.gng.app.ui.group.HubLine
import com.gng.app.ui.group.HubLines
import com.gng.core.ClassSlot
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class HubLinesTest {
    private val noon = Instant.parse("2026-12-28T06:30:00Z") // Monday, 12:00 in Delhi
    private val monday = LocalDateTime.of(2026, 12, 28, 12, 0)
    private fun plan(id: String, at: String, kind: String = "lunch") = Plan(id, "g", "u", kind, "x", null, at)
    private fun slot(from: Int, to: Int) = ClassSlot(DayOfWeek.MONDAY, LocalTime.of(from, 0), LocalTime.of(to, 0), "DSA")

    @Test fun `the next plan, and when`() {
        assertEquals(HubLine("Lunch at 1pm", "4 going"), HubLines.plan(listOf(plan("b", "2026-12-29T07:30:00Z"), plan("a", "2026-12-28T07:30:00Z")), mapOf("a" to 4), noon))
        assertEquals(HubLine("Study tomorrow", "Who's in?"), HubLines.plan(listOf(plan("a", "2026-12-29T07:30:00Z", "study")), emptyMap(), noon))
        assertEquals("Plan on Thu", HubLines.plan(listOf(plan("a", "2026-12-31T07:30:00Z", "other")), emptyMap(), noon)?.title)
        assertNull(HubLines.plan(listOf(plan("a", "2026-12-28T05:00:00Z")), emptyMap(), noon), "that one's over")
    }

    @Test fun `who owes whom`() {
        assertEquals("All square", HubLines.money(0, null).title)
        assertEquals("You owe ₹240", HubLines.money(-24_000, "Riya").title)
        assertEquals("Riya owes ₹120", HubLines.money(12_000, "Riya").title)
        assertEquals("₹80 for you", HubLines.money(8_000, null).title)
    }

    @Test fun `where people are`() {
        fun at(who: String, place: String?) = Presence(who, "zone", place, updatedAt = "2026-12-28T06:00:00Z")
        assertEquals("2 at Library", HubLines.map(listOf(at("a", "Library"), at("b", "Mic Mac"), at("c", "Library")), null)?.title)
        assertEquals(HubLine("At Library", "Riya"), HubLines.map(listOf(at("a", "Library")), "Riya"))
        assertEquals("1 on the map", HubLines.map(listOf(at("a", null)), null)?.title)
        assertNull(HubLines.map(emptyList(), null))
        assertNull(HubLines.map(emptyList(), "Riya"))
    }

    @Test fun `when you're all free`() {
        val two = mapOf("a" to listOf(slot(11, 14)), "b" to listOf(slot(15, 16)))
        assertEquals(HubLine("Free at 2pm", "Both of you"), HubLines.free(two, 2, monday))
        assertEquals("2 of you", HubLines.free(two, 6, monday).note)
        assertEquals("Free till 3pm", HubLines.free(mapOf("a" to listOf(slot(9, 10)), "b" to listOf(slot(15, 16))), 2, monday).title)
        assertEquals("Not today", HubLines.free(mapOf("a" to listOf(slot(9, 18)), "b" to emptyList()), 2, monday).title)
        assertEquals("Not today", HubLines.free(two, 2, monday.withHour(20)).title)
        assertEquals("Add your classes", HubLines.free(mapOf("a" to listOf(slot(9, 10))), 5, monday).note)
    }

    @Test fun `exams and notes`() {
        val today = LocalDate.of(2026, 12, 28)
        fun exam(subject: String, day: String) = Exam("e", "g", subject, "midterm", day)
        assertEquals(HubLine("DSA", "In 4 days, 3 notes"), HubLines.study(listOf(exam("OS", "2027-01-09"), exam("DSA", "2027-01-01"), exam("Old", "2026-12-20")), 3, today))
        assertEquals(HubLine("DSA", "Tomorrow"), HubLines.study(listOf(exam("DSA", "2026-12-29")), 0, today))
        assertEquals(HubLine("1 note", "Shared here"), HubLines.study(emptyList(), 1, today))
        assertEquals(HubLine("Notes", "Exams and notes"), HubLines.study(emptyList(), 0, today))
    }
}
