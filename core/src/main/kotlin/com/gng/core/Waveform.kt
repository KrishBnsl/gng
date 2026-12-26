package com.gng.core

import kotlin.math.roundToInt
import kotlin.math.sqrt

/** The little loudness picture on a voice note, small enough to travel inside the message. */
object Waveform {
    const val BARS = 40
    private const val STEPS = 31
    /** Quieter than this overall (out of 32767) is treated as near silence, not blown up to full height. */
    private const val QUIET = 1_500

    /** Loudness samples (0 to 32767, any number of them) as [bars] characters, each 0 to 31 in base 32. */
    fun encode(samples: List<Int>, bars: Int = BARS): String {
        if (samples.isEmpty()) return ""
        val loudest = maxOf(samples.max(), QUIET).toDouble()
        return (0 until bars).joinToString("") { i ->
            val from = i * samples.size / bars
            val to = maxOf(from + 1, (i + 1) * samples.size / bars)
            val peak = samples.subList(from, to).max().coerceAtLeast(0)
            // Square root: speech looks flat on a linear scale.
            (sqrt(peak / loudest) * STEPS).roundToInt().coerceIn(0, STEPS).toString(32)
        }
    }

    /** Bar heights from 0 to 1. Anything unreadable counts as silence. */
    fun decode(wave: String): List<Float> = wave.map { (it.digitToIntOrNull(32) ?: 0) / STEPS.toFloat() }

    /** "0:07", "4:59". */
    fun clock(ms: Long): String {
        val seconds = (ms.coerceAtLeast(0) / 1000).toInt()
        return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
    }
}
