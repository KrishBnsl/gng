package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class WaveformTest {
    @Test fun `always the same number of bars`() {
        listOf(1, 7, 40, 41, 3000).forEach { n ->
            assertEquals(Waveform.BARS, Waveform.encode(List(n) { it }).length, "$n samples")
        }
        assertEquals("", Waveform.encode(emptyList()))
    }

    @Test fun `loud parts are tall and silence is flat`() {
        val bars = Waveform.decode(Waveform.encode(List(20) { 0 } + List(20) { 32_767 }))
        assertEquals(0f, bars.first())
        assertEquals(1f, bars.last())
    }

    @Test fun `background hiss isn't blown up to full height`() {
        assertTrue(Waveform.decode(Waveform.encode(List(50) { 40 })).all { it < 0.25f })
    }

    @Test fun `junk decodes to silence`() {
        assertEquals(listOf(0f, 0f), Waveform.decode("?!"))
    }

    @Test fun clock() {
        assertEquals("0:00", Waveform.clock(-5))
        assertEquals("0:07", Waveform.clock(7_900))
        assertEquals("5:00", Waveform.clock(300_000))
    }
}
