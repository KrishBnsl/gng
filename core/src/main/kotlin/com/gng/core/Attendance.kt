package com.gng.core

/** How one subject is going. [target] is the percentage you need. */
data class AttendanceCount(val went: Int, val total: Int, val target: Int = 75) {
    init {
        require(went in 0..total && target in 1..100)
    }

    /** Null before the first class. Rounded down, so 74.9% never looks like 75%. */
    val percent: Int? get() = if (total == 0) null else went * 100 / total
    val onTrack: Boolean get() = went * 100 >= target * total

    /** How many you can miss in a row and still have [target]. */
    val canSkip: Int get() = (went * 100 / target - total).coerceAtLeast(0)

    /** How many you have to go to in a row to be back at [target]. Null if that can't happen any more (100% and one missed). */
    val mustAttend: Int? get() {
        val short = target * total - went * 100
        if (short <= 0) return 0
        if (target == 100) return null
        return (short + (100 - target) - 1) / (100 - target)
    }

    /** "You can skip 2 more", "Go to the next 3". */
    val advice: String get() = when {
        total == 0 -> "Nothing marked yet"
        !onTrack -> when (val n = mustAttend) {
            null -> "Can't get back to $target%"
            1 -> "Go to the next one to get back to $target%"
            else -> "Go to the next $n to get back to $target%"
        }
        canSkip == 0 -> "Don't miss the next one"
        canSkip == 1 -> "You can skip 1 class"
        else -> "You can skip $canSkip classes"
    }
}
