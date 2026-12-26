package com.gng.app.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.gng.app.crypto.b64
import com.gng.core.LinkPreviews
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL

/**
 * A link's preview. The sender's phone looks the page up and puts what it found in the (encrypted) message, so
 * reading a chat never contacts the site.
 */
@Serializable
data class LinkInfo(val url: String, val title: String, val desc: String? = null, /** A small JPEG, base64. */ val pic: String? = null)

class LinkPreviewer {
    private val known = object : LinkedHashMap<String, LinkInfo?>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<String, LinkInfo?>) = size > 30
    }

    /** Null if there's nothing to show: no answer, not a page, or a page without a title. */
    suspend fun find(url: String): LinkInfo? {
        synchronized(known) { if (url in known) return known[url] }
        return withContext(Dispatchers.IO) { runCatching { look(url) } }.onSuccess { synchronized(known) { known[url] = it } }.getOrNull()
    }

    private fun look(url: String): LinkInfo? {
        val (page, at) = get(url, MAX_PAGE, "text/html", cut = true) ?: return null
        val found = LinkPreviews.parse(page.decodeToString(), at) ?: return null
        val picture = found.image?.let { runCatching { get(it, MAX_PICTURE, "image/")?.first?.let(::shrink) }.getOrNull() }
        return LinkInfo(url, found.title, found.description, picture)
    }

    /** What's at [url], and where it was in the end. [cut]: the first part is enough. */
    private fun get(url: String, max: Int, type: String, cut: Boolean = false): Pair<ByteArray, String>? {
        var at = url
        repeat(5) {
            val address = URL(at)
            // Nothing on your own Wi-Fi: only real websites.
            if (address.protocol != "https" || InetAddress.getAllByName(address.host).any { it.isLoopbackAddress || it.isSiteLocalAddress || it.isLinkLocalAddress || it.isAnyLocalAddress }) return null
            val c = (address.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 5_000
                readTimeout = 5_000
                setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; LinkPreview/1.0)")
                setRequestProperty("Accept", if (cut) "text/html" else "image/*")
            }
            try {
                val code = c.responseCode
                if (code in 300..399) {
                    at = LinkPreviews.https(URL(address, c.getHeaderField("Location") ?: return null).toString())
                    return@repeat
                }
                if (code != 200 || c.contentType?.startsWith(type) != true) return null
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                c.inputStream.use { input ->
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        if (out.size() >= max) return if (cut) out.toByteArray() to at else null
                    }
                }
                return out.toByteArray() to at
            } finally {
                c.disconnect()
            }
        }
        return null
    }

    /** A square from the middle, small enough to travel inside the message. */
    private fun shrink(bytes: ByteArray): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
        val full = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val side = minOf(full.width, full.height)
        val square = Bitmap.createBitmap(full, (full.width - side) / 2, (full.height - side) / 2, side, side)
        val small = if (side > SIDE) Bitmap.createScaledBitmap(square, SIDE, SIDE, true) else square
        return listOf(75, 50, 30).firstNotNullOfOrNull { quality ->
            ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray().b64().takeIf { it.length <= MAX_PIC }
        }
    }

    private companion object {
        const val MAX_PAGE = 1_000_000
        const val MAX_PICTURE = 5_000_000
        const val SIDE = 192
        /** The server takes messages of up to 24,000 characters. */
        const val MAX_PIC = 9_000
    }
}
