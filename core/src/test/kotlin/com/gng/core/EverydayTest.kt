package com.gng.core

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class EverydayTest {
    @Test fun `how many you can skip, and what you have to make up`() {
        assertEquals(2, AttendanceCount(24, 30).canSkip)
        assertEquals("You can skip 2 classes", AttendanceCount(24, 30).advice)
        assertEquals("You can skip 1 class", AttendanceCount(4, 4).advice)
        assertEquals("Don't miss the next one", AttendanceCount(3, 4).advice)
        assertEquals("Go to the next 4 to get back to 75%", AttendanceCount(8, 12).advice)
        assertEquals("Can't get back to 100%", AttendanceCount(3, 4, 100).advice)
        assertEquals("Nothing marked yet", AttendanceCount(0, 0).advice)
        assertNull(AttendanceCount(0, 0).percent)
        assertEquals(74, AttendanceCount(749, 1000).percent)
    }

    @Test fun `the advice is exactly right, whatever the numbers`() {
        fun ok(went: Int, total: Int, target: Int) = total == 0 || went * 100 >= target * total
        for (target in listOf(60, 75, 85, 100)) for (total in 0..40) for (went in 0..total) {
            val c = AttendanceCount(went, total, target)
            if (c.onTrack) {
                assertTrue(ok(went, total + c.canSkip, target), "$c")
                assertTrue(!ok(went, total + c.canSkip + 1, target), "$c could skip more")
            } else {
                val n = c.mustAttend ?: continue
                assertTrue(ok(went + n, total + n, target) && !ok(went + n - 1, total + n - 1, target), "$c $n")
            }
        }
    }

    @Test fun `splitting adds up to the paisa`() {
        assertEquals(mapOf("a" to 3334, "b" to 3333, "c" to 3333), Expenses.split(10000, listOf("a", "b", "c")))
    }

    @Test fun `who owes whom`() {
        val costs = listOf(
            SharedCost("aman", 60000, mapOf("aman" to 20000, "riya" to 20000, "dev" to 20000)),
            SharedCost("riya", 9000, mapOf("riya" to 3000, "dev" to 6000)),
        )
        val balances = Expenses.balances(costs)
        assertEquals(mapOf("aman" to 40000L, "riya" to -14000L, "dev" to -26000L), balances)
        assertEquals(listOf(Transfer("dev", "aman", 26000), Transfer("riya", "aman", 14000)), Expenses.settle(balances))
        val paid = costs + SharedCost("dev", 26000, mapOf("aman" to 26000)) + SharedCost("riya", 14000, mapOf("aman" to 14000))
        assertEquals(emptyMap(), Expenses.balances(paid))
    }

    @Test fun `settling always squares everyone, in fewer payments than people`() {
        val random = Random(7)
        repeat(200) {
            val people = List(random.nextInt(2, 9)) { "p$it" }
            val costs = List(random.nextInt(1, 12)) {
                val amount = random.nextInt(100, 500_000)
                SharedCost(people.random(random), amount, Expenses.split(amount, people.shuffled(random).take(random.nextInt(1, people.size + 1))))
            }
            val balances = Expenses.balances(costs)
            val transfers = Expenses.settle(balances)
            assertTrue(transfers.size < people.size)
            assertEquals(emptyMap(), Expenses.balances(costs + transfers.map { SharedCost(it.from, it.amount, mapOf(it.to to it.amount)) }))
        }
    }

    @Test fun amounts() {
        assertEquals(listOf(64000, 64050, 124050, 5, null, null, null, null, null),
            listOf("640", "640.5", "₹1,240.50", "0.05", "0", "", "abc", "1.234", "-5").map(Expenses::parse))
        assertEquals(listOf("₹640", "₹640.50", "₹0.05", "₹20"), listOf(64000L, 64050L, 5L, -2000L).map(Expenses::rupees))
    }

    private val monday = LocalDate.of(2026, 12, 28)
    private fun slot(from: Int, to: Int, day: DayOfWeek = DayOfWeek.MONDAY, subject: String = "DSA") = ClassSlot(day, LocalTime.of(from, 0), LocalTime.of(to, 0), subject)

    @Test fun `your next class, in words`() {
        val mine = listOf(slot(9, 10), slot(14, 15, subject = "OS"))
        fun label(h: Int, m: Int) = monday.atTime(h, m).let { now -> Today.current(mine, now)?.let { "${it.subject}: ${Today.whenLabel(it, now)}" } }
        assertEquals("DSA: In 20 min", label(8, 40))
        assertEquals("DSA: Now, until 10am", label(9, 0))
        assertEquals("OS: At 2pm", label(10, 0))
        assertNull(label(15, 0))
    }

    @Test fun `who's free now, longest first, and nobody at night`() {
        val friends = listOf(
            Today.Friend("Riya", listOf(slot(9, 10), slot(12, 13))), Today.Friend("Dev", listOf(slot(9, 10))),
            Today.Friend("Zoya", listOf(slot(10, 12))), Today.Friend("Kabir", emptyList()),
            Today.Friend("Aditi", listOf(slot(9, 10, DayOfWeek.TUESDAY))),
        )
        assertEquals(listOf("Aditi", "Dev", "Riya"), Today.freeNow(friends, monday.atTime(11, 0)))
        assertEquals(emptyList(), Today.freeNow(friends, monday.atTime(20, 0)))
        assertEquals(java.time.LocalTime.of(12, 0), Today.nextStart(friends[0].slots, monday.atTime(11, 0)))
        assertEquals(null, Today.nextStart(friends[1].slots, monday.atTime(11, 0)), "done for the day")
        assertEquals(null, Today.nextStart(friends[4].slots, monday.atTime(8, 0)), "that's tomorrow")
        assertEquals(monday.atTime(12, 0), Today.nextChange(friends.flatMap { it.slots }, monday.atTime(11, 0)))
        assertEquals(monday.plusDays(1).atStartOfDay(), Today.nextChange(friends.flatMap { it.slots }, monday.atTime(20, 0)))
    }

    @Test fun `names in a line`() {
        assertEquals(listOf("", "Riya", "Riya and Dev", "Riya, Dev and 2 more"),
            listOf(emptyList(), listOf("Riya"), listOf("Riya", "Dev"), listOf("Riya", "Dev", "A", "B")).map { Today.names(it) })
    }
}
