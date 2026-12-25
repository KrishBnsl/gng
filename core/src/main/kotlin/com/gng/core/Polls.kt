package com.gng.core

/** A poll that's ready to send. */
data class PollDraft(val question: String, val options: List<String>)

/** How a poll stands: votes per option, how many people voted, and the option(s) in the lead. */
data class PollTally(val counts: List<Int>, val voters: Int, val leading: Set<Int>)

object Polls {
    const val MIN_OPTIONS = 2
    const val MAX_OPTIONS = 10
    const val MAX_QUESTION = 200
    const val MAX_OPTION = 80

    /** Tidies up what was typed (blank and repeated options go); null if that isn't a poll yet. */
    fun draft(question: String, options: List<String>): PollDraft? {
        val q = question.trim().take(MAX_QUESTION)
        val o = options.map { it.trim().take(MAX_OPTION) }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }.take(MAX_OPTIONS)
        return if (q.isEmpty() || o.size < MIN_OPTIONS) null else PollDraft(q, o)
    }

    /** The poll as plain text, which is what app versions from before polls show. */
    fun asText(poll: PollDraft): String = "📊 " + poll.question + poll.options.joinToString("") { "\n• $it" }

    /** Your picks after tapping [option]: tapping a pick again takes it back. */
    fun toggle(picks: List<Int>, option: Int, multiple: Boolean): List<Int> = when {
        option in picks -> picks - option
        multiple -> (picks + option).sorted()
        else -> listOf(option)
    }

    /** [votes]: each voter's picks. Picks that aren't options of this poll are ignored. */
    fun tally(optionCount: Int, votes: Collection<List<Int>>): PollTally {
        val counts = MutableList(optionCount) { 0 }
        var voters = 0
        votes.forEach { picks ->
            val valid = picks.distinct().filter { it in 0 until optionCount }
            valid.forEach { counts[it]++ }
            if (valid.isNotEmpty()) voters++
        }
        val top = counts.maxOrNull() ?: 0
        return PollTally(counts, voters, if (top == 0) emptySet() else counts.indices.filter { counts[it] == top }.toSet())
    }

    /**
     * Picks as they go into the encryption: one 0 or 1 per possible option. Always the same length,
     * so the size of the ciphertext doesn't give away how many options someone picked.
     */
    fun encode(picks: Collection<Int>): String = (0 until MAX_OPTIONS).joinToString("") { if (it in picks) "1" else "0" }

    fun decode(vote: String): List<Int> = vote.take(MAX_OPTIONS).mapIndexedNotNull { i, c -> i.takeIf { c == '1' } }
}
