package com.gng.core

/** The QR code a browser shows to be linked: gng://link/ and its throwaway public key. */
object LinkCodes {
    private val pattern = Regex("""^gng://link/([A-Za-z0-9_-]{80,400})$""")

    /** The browser's public key as ordinary base64, or null if [text] isn't a link code. */
    fun publicKey(text: String): String? {
        val code = pattern.find(text.trim())?.groupValues?.get(1) ?: return null
        if (code.length % 4 == 1) return null // no base64 has this length
        return code.replace('-', '+').replace('_', '/').padEnd((code.length + 3) / 4 * 4, '=')
    }
}
