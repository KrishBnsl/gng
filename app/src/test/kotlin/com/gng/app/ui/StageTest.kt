package com.gng.app.ui

import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import com.gng.app.ui.tide.CardSpot
import com.gng.app.ui.tide.StageState
import com.gng.app.ui.tide.homeScale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** An open chat is drawn over the whole list, but its card lies under the next one: neither end may jump. */
class StageTest {
    private val clock = BroadcastFrameClock()
    private var time = 0L
    private val stage: StageState = StageState(CoroutineScope(Dispatchers.Unconfined + clock), emptyList()).apply {
        resized(Size(1080f, 2400f))
        cards["first"] = { card(300f, 700f) }
        cards["second"] = { card(600f, 900f) }
        cards["third"] = { card(800f, 1100f) }
    }

    /** Where the card is on screen: home steps back a little behind an open chat. */
    private fun card(top: Float, bottom: Float): CardSpot {
        val middle = Offset(540f, 1200f)
        val at = middle + (Offset(30f, top) - middle) * homeScale(stage.progress.value)
        return CardSpot(Rect(at, Size(1020f, bottom - top)), Color.Yellow, Color.Black, Offset(66f, 54f), 75f, "gang")
    }
    private fun frame() { time += 16_666_667; clock.sendFrame(time) }

    @Test fun `a chat starts under the next card and slides out over it`() {
        stage.open("second")
        assertEquals(800f, stage.tuckedAt())
        repeat(120) { frame() }
        assertEquals(1f, stage.progress.value)
        assertNull(stage.tuckedAt())
    }

    @Test fun `going back it ends up under the next card before it's gone`() {
        stage.open("second")
        repeat(120) { frame() }
        stage.back()
        var last: Float? = null
        var frames = 0
        while (stage.current != null && frames++ < 200) {
            last?.let { was -> stage.tuckedAt()?.let { assertTrue(it <= was + 1f, "the next card only ever comes up") } }
            stage.tuckedAt()?.let { last = it }
            frame()
        }
        assertNull(stage.current)
        assertTrue(abs(last!! - 800f) < 1.5f, "$last")
    }

    @Test fun `nothing lies over the last card`() {
        stage.open("third")
        assertNull(stage.tuckedAt())
    }
}
