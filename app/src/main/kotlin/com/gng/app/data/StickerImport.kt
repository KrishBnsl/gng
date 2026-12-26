package com.gng.app.data

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** What became of one file. */
enum class SaveResult { Added, Duplicate, Unreadable }

/** How far an import is. */
data class ImportProgress(val done: Int, val total: Int)

/**
 * Saves each of [items], remembering in [seen] the ones that never need looking at again.
 *
 * Only a file that was really dealt with counts as seen. If the import is stopped halfway, or a file can't be read
 * right now ([save] returns null), it's tried again next time. [checkpoint] runs every [every] files and at the end,
 * also when stopped, so what's done isn't done again.
 */
internal suspend fun <T> importEach(
    items: List<T>,
    seen: MutableSet<String>,
    keyOf: (T) -> String,
    checkpoint: suspend (ImportProgress) -> Unit,
    every: Int = 100,
    save: suspend (T) -> SaveResult?,
): Map<SaveResult, Int> {
    val counts = mutableMapOf<SaveResult, Int>()
    items.forEachIndexed { i, item ->
        currentCoroutineContext().ensureActive()
        val result = save(item)
        if (result != null) seen += keyOf(item)
        counts.merge(result ?: SaveResult.Unreadable, 1, Int::plus)
        if ((i + 1) % every == 0) checkpoint(ImportProgress(i + 1, items.size))
    }
    checkpoint(ImportProgress(items.size, items.size))
    return counts
}
