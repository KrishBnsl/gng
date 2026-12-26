package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals

class StickerMergeTest {
    private fun plan(local: Map<String, Long> = emptyMap(), remote: List<RemoteSticker> = emptyList(), removed: Set<String> = emptySet()) =
        StickerMerge.plan(local, remote, removed)

    @Test fun `new ones go both ways, shared ones stay`() {
        assertEquals(
            StickerMerge.Plan(upload = listOf("mine"), download = listOf("theirs"), drop = emptyList(), remove = emptyList()),
            plan(mapOf("mine" to 1L, "both" to 1L), listOf(RemoteSticker("both"), RemoteSticker("theirs"))),
        )
    }

    @Test fun `removed elsewhere goes here too, unless it was added again since`() {
        val p = plan(mapOf("old" to 5L, "again" to 15L), listOf(RemoteSticker("old", 10), RemoteSticker("again", 10), RemoteSticker("never had", 10)))
        assertEquals(StickerMerge.Plan(upload = listOf("again"), download = emptyList(), drop = listOf("old"), remove = emptyList()), p)
    }

    @Test fun `removed here is removed on the server, not downloaded again`() {
        val p = plan(remote = listOf(RemoteSticker("x"), RemoteSticker("y", 10)), removed = setOf("x", "y", "z"))
        assertEquals(StickerMerge.Plan(emptyList(), emptyList(), emptyList(), remove = listOf("x")), p)
    }

    /** The same numbers are in web/test/campus.test.mjs: both have to give a sticker the same id. */
    @Test fun `ids match the web app's`() {
        assertEquals("fb6ce2d3bcf1faa568d0e32c0b4c3454", StickerMerge.id(ByteArray(32) { it.toByte() }, "0123456789abcdef01234567"))
    }
}
