package com.gng.app.ui

import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import com.gng.app.ui.group.ChannelSwipe
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Duration
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Swiping the messages sideways for the next channel, with real touches on a real screen. Compose's own test rule runs
 * things at once that a phone puts off for a moment, and the bug this is about was in that moment.
 */
@RunWith(RobolectricTestRunner::class)
class ChannelSwipeTest {
    private var channel by mutableStateOf<String?>("b")
    private lateinit var chat: LayoutCoordinates
    private val x get() = chat.positionInRoot().x
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java)

    private fun show(from: String?) {
        channel = from
        activity.setup().get().setContent {
            ChannelSwipe(listOf(null, "a", "b"), channel, { channel = it }) { Box(Modifier.fillMaxSize().onGloballyPositioned { chat = it }) }
        }
        pass(500)
    }
    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    /** [by] is a share of the width per step. The last step and letting go come in the same moment, as on a phone. */
    private fun drag(by: Float, steps: Int = 8, everyMs: Long = 16, holdMs: Long = 0) {
        val view = activity.get().window.decorView
        val start = SystemClock.uptimeMillis()
        var at = view.width * if (by > 0) 0.1f else 0.9f
        fun touch(action: Int) = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, at, view.height / 2f, 0).let { view.dispatchTouchEvent(it); it.recycle() }
        touch(MotionEvent.ACTION_DOWN)
        repeat(steps) { pass(everyMs); at += view.width * by; touch(MotionEvent.ACTION_MOVE) }
        if (holdMs > 0) { pass(holdMs); touch(MotionEvent.ACTION_MOVE) }
        touch(MotionEvent.ACTION_UP)
    }

    @Test fun `a long swipe goes to the channel before`() {
        show("b")
        drag(0.09f)
        pass(3_000)
        assertEquals("a", channel)
        assertEquals(0f, x, 1f)
    }

    @Test fun `a short, slow one comes back`() {
        show("b")
        drag(0.02f, everyMs = 80, holdMs = 300)
        assertTrue(x > 0f)
        pass(3_000)
        assertEquals("b", channel)
        assertEquals(0f, x, 1f)
    }

    @Test fun `a flick to the left goes to the next one`() {
        show("a")
        drag(-0.05f, steps = 3)
        pass(3_000)
        assertEquals("b", channel)
        assertEquals(0f, x, 1f)
    }

    @Test fun `there is nothing past the last one, however often you try`() {
        show("b")
        repeat(4) { drag(-0.09f); pass(100) }
        pass(3_000)
        assertEquals("b", channel)
        assertEquals(0f, x, 1f)
    }

    @Test fun `touching it while it moves takes over, and it still ends up somewhere`() {
        show("b")
        drag(0.09f)
        pass(60)
        drag(0.03f, steps = 4)
        pass(3_000)
        assertEquals(0f, x, 1f)
    }
}
