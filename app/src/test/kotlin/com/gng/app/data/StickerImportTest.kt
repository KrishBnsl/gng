package com.gng.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals

class StickerImportTest {
    private val files = (1..250).map { "sticker $it" }

    @Test fun `stopping halfway leaves the rest for next time`() = runBlocking {
        val seen = mutableSetOf<String>()
        var written = emptySet<String>()
        val stuck = CompletableDeferred<Unit>()
        val job = launch {
            importEach(files, seen, { it }, checkpoint = { written = seen.toSet() }) {
                if (it == "sticker 151") { stuck.complete(Unit); awaitCancellation() }
                SaveResult.Added
            }
        }
        stuck.await()
        job.cancelAndJoin()
        assertEquals(files.take(150).toSet(), seen, "nothing after the stop counts as imported")
        assertEquals(files.take(100).toSet(), written, "and what was done before it is remembered")

        val again = importEach(files.filter { it !in seen }, seen, { it }, checkpoint = {}) { SaveResult.Added }
        assertEquals(mapOf(SaveResult.Added to 100), again)
        assertEquals(files.toSet(), seen)
    }

    @Test fun `a file that can't be read right now is tried again, a broken one isn't`() = runBlocking {
        val seen = mutableSetOf<String>()
        val counts = importEach(listOf("busy", "broken", "twice"), seen, { it }, checkpoint = {}) {
            when (it) { "busy" -> null; "broken" -> SaveResult.Unreadable; else -> SaveResult.Duplicate }
        }
        assertEquals(setOf("broken", "twice"), seen)
        assertEquals(mapOf(SaveResult.Unreadable to 2, SaveResult.Duplicate to 1), counts)
    }

    @Test fun `progress every hundred, and at the end`() = runBlocking {
        val at = mutableListOf<Int>()
        importEach(files, mutableSetOf(), { it }, checkpoint = { at += it.done }) { SaveResult.Added }
        assertEquals(listOf(100, 200, 250), at)
    }

    @Test fun `recent stickers - the last one used first, once each`() {
        assertEquals(listOf("b", "a", "c"), recentFirst("b", listOf("a", "b", "c")))
        assertEquals(listOf("a"), recentFirst("a", listOf("")))
        assertEquals(48, recentFirst("new", (1..100).map { "$it" }).size)
    }
}
