package com.gng.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class RemindersTest {
    private val now = Instant.parse("2026-10-13T07:00:00Z")

    @Test fun `plans say how long is left and where`() {
        assertEquals(
            ReminderText("Lunch in 28 min", "Lunch together? at Mic Mac"),
            Reminders.plan("lunch", "Lunch together?", "Mic Mac", now.plusSeconds(27 * 60 + 10), now),
        )
        assertEquals(ReminderText("Plan in 1 min", "Movie"), Reminders.plan("other", "Movie", " ", now.plusSeconds(5), now))
    }

    @Test fun `every kind of plan and exam has a name`() {
        val plans = listOf("lunch", "snacks", "outing", "study", "other").map { Reminders.plan(it, "x", null, now.plusSeconds(600), now)?.title }
        assertEquals(listOf("Lunch", "Snacks", "Outing", "Study session", "Plan").map { "$it in 10 min" }, plans)
        val exams = listOf("midterm", "endterm", "quiz", "lab", "other").map { Reminders.exam(it, "x").title }
        assertEquals(listOf("Midterm", "Endterm", "Quiz", "Lab exam", "Exam").map { "$it tomorrow" }, exams)
    }

    @Test fun `nothing once it has started`() {
        assertNull(Reminders.plan("study", "DSA", null, now, now))
        assertNull(Reminders.plan("study", "DSA", null, now.minusSeconds(60), now))
    }

    @Test fun exams() {
        assertEquals(ReminderText("Midterm tomorrow", "Data Structures"), Reminders.exam("midterm", "Data Structures"))
        assertEquals(ReminderText("Exam tomorrow", "Viva"), Reminders.exam("other", "Viva"))
    }
}
