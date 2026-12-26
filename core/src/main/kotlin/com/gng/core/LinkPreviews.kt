package com.gng.core

import java.net.URI

/** What a web page says about itself. */
data class PagePreview(val title: String, val description: String?, val image: String?)

object LinkPreviews {
    val LINK = Regex("""(?i)\b(https?://|www\.)[^\s<>"]+[^\s<>".,;:!?)\]]""")

    /** The first link in [text], as an https address. */
    fun first(text: String): String? = LINK.find(text)?.value?.let(::https)

    fun https(link: String): String = when {
        link.startsWith("https://", ignoreCase = true) -> link
        link.startsWith("http://", ignoreCase = true) -> "https://" + link.substring(7)
        else -> "https://$link"
    }

    /** "youtube.com": what's shown under a preview. From the address itself, so a message can't pretend to go elsewhere. */
    fun host(url: String): String? = runCatching { URI(url).host }.getOrNull()?.lowercase()?.removePrefix("www.")

    private val HEAD_END = Regex("(?i)</head>|<body[\\s>]")
    private val META = Regex("(?is)<meta\\s[^>]*>")
    private val ATTRIBUTE = Regex("""(?is)([a-z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))""")
    private val TITLE = Regex("(?is)<title[^>]*>(.*?)</title>")

    /** From its Open Graph tags, or failing that its title. Null if there's nothing worth showing. */
    fun parse(html: String, url: String): PagePreview? {
        val tags = mutableMapOf<String, String>()
        META.findAll(html).forEach { tag ->
            val attributes = ATTRIBUTE.findAll(tag.value).associate { m ->
                m.groupValues[1].lowercase() to (m.groupValues[3].ifEmpty { m.groupValues[4].ifEmpty { m.groupValues[5] } })
            }
            val name = (attributes["property"] ?: attributes["name"])?.lowercase() ?: return@forEach
            val content = attributes["content"]?.let(::clean)?.ifEmpty { null } ?: return@forEach
            tags.putIfAbsent(name, content)
        }
        // Only a title in the head: icons further down have titles too.
        val head = HEAD_END.find(html)?.let { html.substring(0, it.range.first) } ?: html
        val title = tags["og:title"] ?: tags["twitter:title"] ?: TITLE.find(head)?.groupValues?.get(1)?.let(::clean)?.ifEmpty { null } ?: return null
        val image = (tags["og:image:secure_url"] ?: tags["og:image"] ?: tags["twitter:image"])
            ?.let { runCatching { URI(url).resolve(it.replace(" ", "%20")).toString() }.getOrNull() }?.let(::https)
        return PagePreview(title.take(120), (tags["og:description"] ?: tags["description"])?.take(200)?.takeIf { it != title }, image)
    }

    private val ENTITY = Regex("&(#x?[0-9a-fA-F]{1,6}|[a-z]{2,6});")
    private val NAMED = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ", "ndash" to "–", "mdash" to "—", "hellip" to "…", "rsquo" to "’", "lsquo" to "‘")

    private fun clean(text: String): String = ENTITY.replace(text) { m ->
        val e = m.groupValues[1]
        val code = when {
            e.startsWith("#x") || e.startsWith("#X") -> e.drop(2).toIntOrNull(16)
            e.startsWith("#") -> e.drop(1).toIntOrNull()
            else -> null
        }
        if (code != null) code.takeIf { Character.isValidCodePoint(it) && it >= 32 }?.let { String(Character.toChars(it)) } ?: "" else NAMED[e] ?: m.value
    }.replace(Regex("\\s+"), " ").trim()
}
