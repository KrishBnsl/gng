package com.gng.core

/** The QR code a browser shows: gng://link/ (already logged in) or gng://login/ (not yet), and its throwaway public key. */
object LinkCodes {
    /** [key]: the browser's public key as ordinary base64. [login]: whether it also has to be logged in. */
    data class Browser(val key: String, val login: Boolean)

    private val pattern = Regex("""^gng://(link|login)/([A-Za-z0-9_-]{80,400})$""")

    /** The browser that's showing [text], or null if it isn't one of these codes. */
    fun read(text: String): Browser? {
        val (kind, code) = pattern.find(text.trim())?.destructured ?: return null
        if (code.length % 4 == 1) return null // no base64 has this length
        return Browser(code.replace('-', '+').replace('_', '/').padEnd((code.length + 3) / 4 * 4, '='), login = kind == "login")
    }
}
