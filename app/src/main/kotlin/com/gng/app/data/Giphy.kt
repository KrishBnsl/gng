package com.gng.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

@Serializable
private data class GiphyRendition(val url: String? = null, val webp: String? = null, val width: String? = null, val height: String? = null)

@Serializable
private data class GiphyImages(@SerialName("fixed_width") val fixedWidth: GiphyRendition? = null, val downsized: GiphyRendition? = null)

@Serializable
private data class GiphyGif(val url: String, val title: String = "", val images: GiphyImages = GiphyImages())

@Serializable
private data class GiphyReply(val data: List<GiphyGif> = emptyList())

/** One search result: [preview] is the small one for the grid, [payload] the message it's sent as. */
data class GiphyResult(val preview: String, val title: String, val payload: Payload)

/**
 * GIFs and stickers from GIPHY. Their rules: ask them straight from the phone, show their files from their
 * address, and don't keep copies. So a chosen one is sent as an (encrypted) address, not as a file.
 * The web app does the same (web/js/giphy.js).
 */
class Giphy(private val key: String) {
    private val json = Json { ignoreUnknownKeys = true }

    /** Without a key there's no search, and the panel only has your own stickers. */
    val available get() = key.isNotBlank()

    /** [PAGE] results for [query], or what's popular when it's blank. */
    suspend fun find(stickers: Boolean, query: String, offset: Int = 0): List<GiphyResult> = withContext(Dispatchers.IO) {
        val connection = (URL(address(stickers, query, offset)).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 15_000
        }
        try {
            when (connection.responseCode) {
                200 -> parse(connection.inputStream.bufferedReader().use { it.readText() }, stickers)
                429 -> throw IOException("Too many GIF searches right now. Try again in a while.")
                else -> throw IOException("GIPHY isn't answering right now")
            }
        } finally {
            connection.disconnect()
        }
    }

    internal fun address(stickers: Boolean, query: String, offset: Int): String {
        val q = query.trim().take(50)
        return "https://api.giphy.com/v1/${if (stickers) "stickers" else "gifs"}/${if (q.isEmpty()) "trending" else "search"}" +
            "?api_key=$key&limit=$PAGE&offset=$offset&rating=pg-13" + if (q.isEmpty()) "" else "&q=" + URLEncoder.encode(q, "UTF-8")
    }

    internal fun parse(body: String, stickers: Boolean): List<GiphyResult> = json.decodeFromString<GiphyReply>(body).data.mapNotNull { g ->
        val small = g.images.fixedWidth ?: return@mapNotNull null
        val full = g.images.downsized?.takeIf { !it.url.isNullOrEmpty() } ?: small
        val preview = small.webp?.ifEmpty { null } ?: small.url ?: return@mapNotNull null
        val gif = GifInfo(full.url ?: return@mapNotNull null, full.width?.toIntOrNull(), full.height?.toIntOrNull(), sticker = true.takeIf { stickers })
        if (!gif.isGiphy || !GifInfo(preview).isGiphy) return@mapNotNull null
        GiphyResult(preview, g.title.ifBlank { if (stickers) "Sticker" else "GIF" }, Payload("text", text = g.url, gif = gif))
    }

    companion object {
        const val PAGE = 24
    }
}
