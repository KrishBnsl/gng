package com.gng.core

import java.security.SecureRandom

/** The code that unlocks a chat backup: 25 letters and digits (125 random bits), in groups of five. */
object RecoveryCodes {
    /** Without I, L, O and U, which are easy to misread. */
    private const val ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    const val LENGTH = 25

    fun make(random: SecureRandom = SecureRandom()): String = pretty(String(CharArray(LENGTH) { ALPHABET[random.nextInt(ALPHABET.length)] }))

    fun pretty(code: String): String = code.chunked(5).joinToString("-")

    /** However it was typed: small letters, spaces, O for 0. Null if it can't be a code. */
    fun normalize(input: String): String? {
        val clean = input.uppercase().filter { it.isLetterOrDigit() }.map { when (it) { 'O' -> '0'; 'I', 'L' -> '1'; else -> it } }.joinToString("")
        return clean.takeIf { it.length == LENGTH && it.all(ALPHABET::contains) }
    }
}
