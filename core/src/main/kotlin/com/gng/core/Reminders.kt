package com.gng.core

import java.time.Duration
import java.time.Instant

data class ReminderText(val title: String, val text: String)

/** The wording of reminder notifications. */
object Reminders {
    /** Null once the plan has started: a reminder that arrives late is no use. */
    fun plan(type: String, title: String, place: String?, startsAt: Instant, now: Instant): ReminderText? {
        val seconds = Duration.between(now, startsAt).seconds
        if (seconds <= 0) return null
        val minutes = (seconds + 59) / 60
        val what = when (type) {
            "lunch" -> "Lunch"
            "snacks" -> "Snacks"
            "outing" -> "Outing"
            "study" -> "Study session"
            else -> "Plan"
        }
        return ReminderText("$what in $minutes min", title + if (place.isNullOrBlank()) "" else " at $place")
    }

    fun exam(type: String, subject: String): ReminderText {
        val what = when (type) {
            "midterm" -> "Midterm"
            "endterm" -> "Endterm"
            "quiz" -> "Quiz"
            "lab" -> "Lab exam"
            else -> "Exam"
        }
        return ReminderText("$what tomorrow", subject)
    }
}
