package com.gng.app.voice

import kotlin.test.Test
import kotlin.test.assertEquals

class VoicePlaybackTest {
    private fun progress(positionMs: Int, durationMs: Int) = VoicePlayback("k", true, positionMs, durationMs, 1f).progress

    @Test fun `progress stays between 0 and 1`() {
        assertEquals(0.25f, progress(1_000, 4_000))
        assertEquals(1f, progress(4_100, 4_000)) // players can overshoot a little
        assertEquals(0f, progress(500, 0)) // length not known
        assertEquals(0f, progress(500, -1))
    }
}
