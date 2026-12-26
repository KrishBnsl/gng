package com.gng.app.ui.group

import com.gng.app.data.Exam
import com.gng.app.data.IST
import com.gng.app.data.Plan
import com.gng.app.data.PlanKind
import com.gng.app.data.Presence
import com.gng.core.ClassSlot
import com.gng.core.Expenses
import com.gng.core.TimeWindow
import com.gng.core.Timetable
import com.gng.core.hhmm
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** What a tool says about itself before you open it: "You owe ₹240", "Split expenses". */
data class HubLine(val title: String, val note: String)

/** The words on the tiles behind the +, on their own so they can be tested. */
object HubLines {
    private val WEEKDAY = DateTimeFormatter.ofPattern("EEE")

    fun plan(plans: List<Plan>, going: Map<String, Int>, now: Instant): HubLine? {
        val next = plans.filter { it.startsInstant.isAfter(now.minusSeconds(1800)) }.minByOrNull { it.startsInstant } ?: return null
        val at = next.startsInstant.atZone(IST)
        val days = ChronoUnit.DAYS.between(now.atZone(IST).toLocalDate(), at.toLocalDate())
        val time = at.toLocalTime().hhmm()
        val whenever = when {
            days == 0L -> "at $time"
            days == 1L -> "tomorrow"
            days < 7 -> "on ${at.format(WEEKDAY)}"
            else -> "in $days days"
        }
        val kind = PlanKind.of(next.kind)
        val count = going[next.id] ?: 0
        return HubLine("${if (kind == PlanKind.Other) "Plan" else kind.label} $whenever", if (count > 0) "$count going" else "Who's in?")
    }

    /** [mine]: what I'm owed (or owe, below zero), in paise. */
    fun money(mine: Long, other: String?): HubLine {
        val sum = Expenses.rupees(mine)
        return HubLine(if (mine == 0L) "All square" else if (mine < 0) "You owe $sum" else if (other != null) "$other owes $sum" else "$sum for you", "Split expenses")
    }

    fun map(others: List<Presence>, other: String?): HubLine? {
        if (other != null) return others.firstOrNull()?.let { HubLine(it.zoneName?.let { z -> "At $z" } ?: "On the map", other) }
        val (place, people) = others.mapNotNull { it.zoneName }.groupBy { it }.maxByOrNull { it.value.size } ?: return others.size.takeIf { it > 0 }?.let { HubLine("$it on the map", "Campus map") }
        return HubLine("${people.size} at $place", "Campus map")
    }

    /** When everyone who added their classes is free today, from now on. */
    fun freeWindows(classes: Collection<List<ClassSlot>>, now: LocalDateTime): List<TimeWindow> {
        if (classes.isEmpty()) return emptyList()
        val from = maxOf(LocalTime.of(9, 0), now.toLocalTime().truncatedTo(ChronoUnit.MINUTES))
        val to = LocalTime.of(18, 0)
        return if (from.isBefore(to)) Timetable.commonFreeWindows(classes.toList(), now.dayOfWeek, from, to) else emptyList()
    }

    fun free(classes: Map<String, List<ClassSlot>>, people: Int, now: LocalDateTime): HubLine {
        val dm = people == 2
        if (classes.size < 2) return HubLine("Free time", "Add your classes")
        val first = freeWindows(classes.values, now).firstOrNull() ?: return HubLine("Not today", "Free time together")
        val who = if (dm) "Both of you" else if (classes.size == people) "All of you" else "${classes.size} of you"
        return if (first.start <= now.toLocalTime()) HubLine("Free till ${first.end.hhmm()}", who) else HubLine("Free at ${first.start.hhmm()}", who)
    }

    fun study(exams: List<Exam>, notes: Int, today: LocalDate): HubLine {
        val next = exams.filter { !LocalDate.parse(it.examDate).isBefore(today) }.minByOrNull { it.examDate }
        val shared = if (notes == 1) "1 note" else if (notes > 0) "$notes notes" else null
        if (next == null) return HubLine(shared ?: "Notes", if (shared != null) "Shared here" else "Exams and notes")
        val days = ChronoUnit.DAYS.between(today, LocalDate.parse(next.examDate))
        return HubLine(next.subject, listOfNotNull(if (days == 0L) "Today" else if (days == 1L) "Tomorrow" else "In $days days", shared).joinToString(", "))
    }
}
