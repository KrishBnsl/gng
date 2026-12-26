package com.gng.core

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** A sticker as the server knows it: an opaque id, and when it was removed (if it was). Times are epoch milliseconds. */
data class RemoteSticker(val id: String, val deletedAt: Long? = null)

/**
 * Keeps your stickers the same on every device. The web app does exactly this too (web/js/library.js),
 * so a change here needs the same change there.
 */
object StickerMerge {
    /** [remove]: delete from the server. [drop]: delete from this phone. */
    data class Plan(val upload: List<String>, val download: List<String>, val drop: List<String>, val remove: List<String>)

    /**
     * [local]: id to when it was added here. [removed]: ids removed here that the server may not know about yet.
     * Whichever happened last wins: adding a sticker again after removing it elsewhere brings it back.
     */
    fun plan(local: Map<String, Long>, remote: List<RemoteSticker>, removed: Set<String>): Plan {
        val upload = mutableListOf<String>()
        val download = mutableListOf<String>()
        val drop = mutableListOf<String>()
        val remove = mutableListOf<String>()
        remote.forEach { r ->
            val added = local[r.id]
            val deletedAt = r.deletedAt
            when {
                deletedAt != null -> if (added != null) (if (added > deletedAt) upload else drop) += r.id
                r.id in removed -> remove += r.id
                added == null -> download += r.id
            }
        }
        val there = remote.mapTo(mutableSetOf()) { it.id }
        upload += local.keys.filter { it !in there }
        return Plan(upload, download, drop, remove)
    }

    /** The server's name for a sticker: keyed, so it can't recognise the picture. [name]: the first 24 hex digits of its SHA-256. */
    fun id(key: ByteArray, name: String): String {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }
        return mac.doFinal("gng-sticker-v1|$name".toByteArray()).joinToString("") { "%02x".format(it) }.take(32)
    }
}
