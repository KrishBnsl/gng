package com.gng.core

import java.time.LocalDateTime
import java.time.LocalTime

/** What the home screen widget and the card in the app say about your day. */
object Today {
    /** Someone else's classes. */
    data class Friend(val name: String, val slots: List<ClassSlot>)

    /** The class you're in or the next one today. Null when there are none left. */
    fun current(mine: List<ClassSlot>, now: LocalDateTime): ClassSlot? =
        (Timetable.status(mine, now) as? ClassStatus.InClass)?.slot ?: (Timetable.status(mine, now) as? ClassStatus.Free)?.nextClass

    /** "Now, until 11am", "In 20 min", "At 2pm". */
    fun whenLabel(slot: ClassSlot, now: LocalDateTime): String {
        val time = now.toLocalTime()
        if (slot.contains(time)) return "Now, until ${slot.end.hhmm()}"
        val minutes = (java.time.Duration.between(time, slot.start).seconds + 59) / 60
        return if (minutes in 1..45) "In $minutes min" else "At ${slot.start.hhmm()}"
    }

    /**
     * Friends who are free right now, those free longest first. Only people who added classes, and only while there
     * are still classes that day, or everyone would be "free" all evening.
     */
    fun freeNow(friends: List<Friend>, now: LocalDateTime): List<String> = free(friends, now, { it.name }, { it.slots }).map { it.name }

    /** [freeNow] for whatever holds the friends. */
    fun <T> free(friends: List<T>, now: LocalDateTime, name: (T) -> String, slots: (T) -> List<ClassSlot>): List<T> {
        val time = now.toLocalTime()
        val today = friends.map { f -> f to slots(f).filter { it.day == now.dayOfWeek } }
        if (today.none { (_, slots) -> slots.any { it.end.isAfter(time) } }) return emptyList()
        return today
            .filter { (f, today) -> slots(f).isNotEmpty() && today.none { it.contains(time) } }
            .sortedWith(compareByDescending<Pair<T, List<ClassSlot>>> { (_, today) -> nextStart(today, now) ?: LocalTime.MAX }.thenBy { name(it.first).lowercase() })
            .map { it.first }
    }

    /** When someone's next class today starts, or null if there are none left. */
    fun nextStart(slots: List<ClassSlot>, now: LocalDateTime): LocalTime? =
        slots.filter { it.day == now.dayOfWeek && it.start.isAfter(now.toLocalTime()) }.minOfOrNull { it.start }

    /** "Riya, Dev and 3 more". */
    fun names(people: List<String>, show: Int = 2): String = when {
        people.isEmpty() -> ""
        people.size == 1 -> people[0]
        people.size <= show -> people.dropLast(1).joinToString(", ") + " and " + people.last()
        else -> people.take(show).joinToString(", ") + " and ${people.size - show} more"
    }

    /** When something here changes next: a class of anyone's starting or ending. */
    fun nextChange(all: List<ClassSlot>, now: LocalDateTime): LocalDateTime {
        val time = now.toLocalTime()
        val next = all.filter { it.day == now.dayOfWeek }.flatMap { listOf(it.start, it.end) }.filter { it.isAfter(time) }.minOrNull()
        return if (next != null) now.toLocalDate().atTime(next) else now.toLocalDate().plusDays(1).atStartOfDay()
    }
}
