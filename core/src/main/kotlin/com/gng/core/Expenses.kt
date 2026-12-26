package com.gng.core

/** Who paid, how much, and what each person's part of it is. All amounts are in paise. */
data class SharedCost(val paidBy: String, val amount: Int, val shares: Map<String, Int>)

data class Transfer(val from: String, val to: String, val amount: Int)

object Expenses {
    const val MAX = 100_000_000

    /** Equal parts that add up exactly: the odd paise go to the first few. */
    fun split(amount: Int, people: List<String>): Map<String, Int> {
        require(people.isNotEmpty() && amount >= people.size)
        val each = amount / people.size
        val odd = amount % people.size
        return people.mapIndexed { i, who -> who to each + if (i < odd) 1 else 0 }.toMap()
    }

    /** What each person is owed (positive) or owes (negative). Square people are left out. */
    fun balances(costs: List<SharedCost>): Map<String, Long> {
        val out = mutableMapOf<String, Long>()
        costs.forEach { c ->
            out.merge(c.paidBy, c.amount.toLong(), Long::plus)
            c.shares.forEach { (who, part) -> out.merge(who, -part.toLong(), Long::plus) }
        }
        return out.filterValues { it != 0L }
    }

    /** Few payments that settle everything: whoever owes most pays whoever is owed most, and so on. */
    fun settle(balances: Map<String, Long>): List<Transfer> {
        val order = compareByDescending<Pair<String, Long>> { it.second }.thenBy { it.first }
        var owed = balances.filterValues { it > 0 }.toList().sortedWith(order)
        var owes = balances.filterValues { it < 0 }.map { it.key to -it.value }.sortedWith(order)
        val out = mutableListOf<Transfer>()
        while (owed.isNotEmpty() && owes.isNotEmpty()) {
            val (to, credit) = owed.first()
            val (from, debt) = owes.first()
            val pay = minOf(credit, debt)
            out += Transfer(from, to, pay.toInt())
            owed = (owed.drop(1) + (to to credit - pay)).filter { it.second > 0 }.sortedWith(order)
            owes = (owes.drop(1) + (from to debt - pay)).filter { it.second > 0 }.sortedWith(order)
        }
        return out
    }

    /** "640", "640.5" or "₹1,240.50" in paise. Null if it isn't an amount. */
    fun parse(text: String): Int? {
        val clean = text.trim().removePrefix("₹").replace(",", "").trim()
        val match = Regex("(\\d{1,7})(?:\\.(\\d{0,2}))?").matchEntire(clean) ?: return null
        val paise = match.groupValues[1].toInt() * 100L + match.groupValues[2].padEnd(2, '0').toInt()
        return paise.toInt().takeIf { paise in 1..MAX }
    }

    /** "₹640", "₹640.50". */
    fun rupees(paise: Long): String {
        val p = kotlin.math.abs(paise)
        return "₹" + p / 100 + if (p % 100 == 0L) "" else ".%02d".format(p % 100)
    }
}
