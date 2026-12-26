package com.gng.app.ui.chat

/**
 * How many emoji [text] is, if it's nothing but emoji (and spaces); 0 if there's anything else in it.
 * Flags, skin tones, and families joined into one count as one.
 */
fun emojiOnlyCount(text: String): Int {
    if (text.isBlank() || text.length > 80) return 0
    var count = 0
    var joined = false
    var flagHalf = false
    var i = 0
    while (i < text.length) {
        val c = text.codePointAt(i)
        val next = i + Character.charCount(c)
        when {
            Character.isWhitespace(c) -> { joined = false; flagHalf = false }
            c == 0x200D -> { if (count == 0) return 0; joined = true }
            c == 0xFE0F || c == 0x20E3 || c in 0x1F3FB..0x1F3FF || c in 0xE0020..0xE007F -> if (count == 0) return 0
            c in 0x1F1E6..0x1F1FF -> { if (flagHalf) flagHalf = false else { count++; flagHalf = true } }
            // 1️⃣: a digit only counts with the key around it.
            (c in 0x30..0x39 || c == 0x23 || c == 0x2A) && text.startsWith("\uFE0F\u20E3", next) -> count++
            isEmoji(c, text, next) -> { if (joined) joined = false else count++; flagHalf = false }
            else -> return 0
        }
        i = next
    }
    return count
}

private fun isEmoji(c: Int, text: String, next: Int): Boolean =
    c in 0x1F300..0x1FAFF || c in 0x1F000..0x1F2FF || c in 0x2600..0x27BF || c in 0x2B00..0x2BFF || c in 0x2300..0x23FF ||
        // Symbols that are only emoji when followed by the emoji mark: ©️ ‼️ ↗️ ▶️ ㊗️
        ((c == 0xA9 || c == 0xAE || c in 0x2000..0x2BFF || c in 0x3000..0x32FF) && text.startsWith("\uFE0F", next))
