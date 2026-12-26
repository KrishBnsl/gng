package com.gng.app.data

import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class EverydayDataTest {
    private val monday = LocalDate.of(2026, 12, 28)
    private fun slot(id: String, starts: String, ends: String, subject: String = "DSA", day: Int = 1, user: String = "me") = TimetableSlot(id, user, day, starts, ends, subject)
    private val dsa = slot("1", "09:00:00", "10:00:00")
    private val os = slot("2", "11:00:00", "12:00:00", "OS")
    private val data = TodayData("me", listOf(os, dsa))

    @Test fun `asks about classes once they've started, the first one first`() {
        assertNull(data.toMark(monday.atTime(8, 59)))
        assertEquals(dsa, data.toMark(monday.atTime(9, 0)))
        assertEquals(dsa, data.toMark(monday.atTime(15, 0)))
        val marked = data.with(monday, dsa, Attended.MISSED)
        assertEquals(os, marked.toMark(monday.atTime(15, 0)))
        assertNull(marked.with(monday, os, Attended.CANCELLED).toMark(monday.atTime(15, 0)))
        assertNull(data.toMark(monday.plusDays(1).atTime(15, 0)))
    }

    @Test fun `changing a mark replaces it, taking it off removes it`() {
        val d = data.with(monday, dsa, Attended.WENT).with(monday, dsa, Attended.MISSED)
        assertEquals(1, d.marks.size)
        assertEquals(Attended.MISSED, d.statusOf(monday, dsa.copy(starts = "09:00", subject = " dsa")))
        assertTrue(d.with(monday, dsa, null).marks.isEmpty())
        assertNull(d.statusOf(monday.plusDays(7), dsa))
    }

    @Test fun `attendance counts what came before, and leaves out cancelled classes`() {
        val marks = listOf(
            AttendanceMark("2026-12-21", "09:00:00", "dsa", Attended.WENT), AttendanceMark("2026-12-28", "09:00:00", "DSA", Attended.MISSED),
            AttendanceMark("2026-12-14", "09:00:00", "DSA", Attended.CANCELLED),
        )
        val list = attendanceBySubject(listOf(dsa, os), marks, listOf(AttendanceSubject("DSA", 8, 10, 80)))
        assertEquals(listOf("DSA" to (9 to 12), "OS" to (0 to 0)), list.map { it.subject to (it.count.went to it.count.total) })
        assertEquals(80, list[0].count.target)
    }

    @Test fun `today's plan is the next one, not tomorrow's`() {
        fun plan(id: String, at: String) = Plan(id, "g", "a", "lunch", id, startsAt = at)
        val d = data.copy(plans = listOf(plan("tomorrow", "2026-12-29T07:30:00Z"), plan("snacks", "2026-12-28T12:00:00Z"), plan("lunch", "2026-12-28T07:30:00Z")))
        assertEquals("lunch", d.nextPlan(java.time.Instant.parse("2026-12-28T06:00:00Z"))?.id)
        assertEquals("snacks", d.nextPlan(java.time.Instant.parse("2026-12-28T09:00:00Z"))?.id)
        assertNull(d.nextPlan(java.time.Instant.parse("2026-12-28T15:00:00Z")))
    }

    @Test fun `forwarding drops who it answered and tagged, and says it was forwarded`() {
        val p = Payload("text", text = "hi", replyTo = 1, replyUser = "a", replyText = "x", mentions = listOf("b"), all = true, edited = true)
        assertEquals(Payload("text", text = "hi", forwarded = true), p.toForward())
        fun m(p: Payload, kind: String = "text") = ChatMessage(1, "c", "g", "me", kind, java.time.Instant.now(), p)
        assertTrue(m(p).canForward)
        assertEquals(listOf(false, false, false), listOf(m(Payload("deleted")), m(Payload("event"), "plan"), m(Payload("text", once = OnceInfo(MediaRef("p", "k", "s", "image/jpeg"))))).map { it.canForward })
    }

    @Test fun `videos keep what fits in one attachment`() {
        assertEquals(2_500_000, Videos.bitrateFor(10_000))
        for (seconds in listOf(30, 60, 120, 300)) assertTrue((Videos.bitrateFor(seconds * 1000L) + 128_000L) * seconds / 8 <= 21_000_000, "$seconds s")
    }

    @Test fun `a video is a file to older versions, and says how long it is`() {
        val v = Payload("file", media = MediaRef("p", "k", "s", "video/mp4", "Video.mp4"), video = VideoInfo(65_000))
        assertEquals("🎥 Video (1:05)", v.preview())
        assertNull(v.searchText())
    }

    @Test fun `only the latest word on a class waits to be sent`() {
        val d = data.marked(monday, dsa, Attended.WENT).marked(monday, os, Attended.WENT).marked(monday, dsa.copy(subject = "dsa"), null)
        assertEquals(listOf("OS" to Attended.WENT, "dsa" to null), d.unsent.map { it.subject to it.status })
        assertEquals(listOf("OS"), d.marks.map { it.subject })
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        assertEquals(d, json.decodeFromString<TodayData>(json.encodeToString(TodayData.serializer(), d)))
        assertEquals(emptyList(), json.decodeFromString<TodayData>("""{"me":"me"}""").unsent)
    }
}
