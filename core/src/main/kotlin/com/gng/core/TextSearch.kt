package com.gng.core

import java.text.Normalizer

/** Finding words in messages, forgiving about case and accents. */
object TextSearch {
    // Latin-style accents only: Hindi vowel signs are "marks" too, and dropping those would change the word.
    private val accents = Regex("[\\u0300-\\u036f]+")
    private val spaces = Regex("\\s+")

    private fun fold(s: String) = Normalizer.normalize(s, Normalizer.Form.NFD).replace(accents, "").lowercase()

    /** The words of a search, ready for [matches]. Empty when there's nothing to look for. */
    fun words(query: String): List<String> = fold(query).split(spaces).filter { it.isNotEmpty() }

    /** True if every word appears somewhere in [text] (also inside a longer word), in any order. */
    fun matches(words: List<String>, text: String): Boolean {
        if (words.isEmpty() || text.isBlank()) return false
        val folded = fold(text)
        return words.all { it in folded }
    }
}
