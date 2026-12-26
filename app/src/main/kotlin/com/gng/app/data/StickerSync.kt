package com.gng.app.data

import android.util.Log
import com.gng.app.crypto.Aead
import com.gng.app.crypto.E2ee
import com.gng.app.crypto.hex
import com.gng.app.crypto.randomBytes
import com.gng.app.crypto.sha256
import com.gng.core.RemoteSticker
import com.gng.core.StickerMerge
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.storage.storage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

@Serializable
private data class StickerKeyRow(@SerialName("key_id") val keyId: String, @SerialName("wrapped_key") val wrappedKey: String)

@Serializable
private data class StickerRow(
    val id: String,
    @SerialName("updated_at") val updatedAt: String,
    @SerialName("deleted_at") val deletedAt: String? = null,
)

/**
 * The stickers you made or saved, on all your devices (migration 0016): encrypted with a key only your phone
 * and the browsers you linked can open. Packs you imported, like WhatsApp's, stay on this phone.
 * The web app's side is syncStickers in web/js/library.js.
 */
class StickerSync(
    private val client: SupabaseClient,
    private val e2ee: E2ee,
    private val store: StickerStore,
    private val myId: () -> String?,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private var known: Pair<String, ByteArray>? = null // whose key, and the key

    /** Quietly, in the background: stickers work without it, also when offline or on a server without the tables. */
    fun soon() {
        scope.launch { runCatching { sync() }.onFailure { Log.w("gng-stickers", "sync failed", it) } }
    }

    private suspend fun sync() = lock.withLock {
        val me = myId() ?: return@withLock
        val key = stickerKey(me)
        val files = store.synced().associateBy { StickerMerge.id(key, it.nameWithoutExtension) }
        val removed = store.removed().associateBy { StickerMerge.id(key, it) }
        val remote = rows(me)
        val plan = StickerMerge.plan(files.mapValues { it.value.lastModified() }, remote.map { RemoteSticker(it.id, it.deletedAt?.let(::millis)) }, removed.keys)

        plan.remove.forEach { id ->
            client.from("stickers").update(buildJsonObject { put("deleted_at", Instant.now().toString()) }) { filter { eq("user_id", me); eq("id", id) } }
            runCatching { client.storage.from(BUCKET).delete("$me/$id") }
        }
        store.forgetRemoved(removed.values)
        plan.drop.forEach { id -> files[id]?.let { store.dropSynced(it) } }
        plan.upload.forEach { id ->
            val bytes = files[id]?.takeIf { it.exists() }?.readBytes() ?: return@forEach
            client.storage.from(BUCKET).upload("$me/$id", Aead.seal(key, bytes, aad(me, id))) { upsert = true }
            client.from("stickers").upsert(buildJsonObject { put("user_id", me); put("id", id); put("deleted_at", JsonNull) }) { onConflict = "user_id,id" }
        }
        // Not the ones already here in an imported pack.
        val here = if (plan.download.isEmpty()) emptySet() else store.names().mapTo(mutableSetOf()) { StickerMerge.id(key, it) }
        val dates = remote.associate { it.id to millis(it.updatedAt) }
        plan.download.filter { it !in here }.forEach { id ->
            // One that can't be read doesn't keep the others from coming.
            runCatching {
                val bytes = Aead.open(key, client.storage.from(BUCKET).downloadAuthenticated("$me/$id"), aad(me, id))
                val name = bytes.sha256().hex().take(24)
                check(StickerMerge.id(key, name) == id) { "Not the sticker it says it is" }
                store.addSynced(name, bytes, dates.getValue(id))
            }.onFailure { Log.w("gng-stickers", "couldn't fetch one", it) }
        }
        if (plan.download.isNotEmpty() || plan.drop.isNotEmpty()) store.load()
    }

    private suspend fun rows(me: String): List<StickerRow> {
        val columns = Columns.list("id", "updated_at", "deleted_at")
        val live = client.from("stickers").select(columns) { filter { eq("user_id", me); exact("deleted_at", null) } }.decodeList<StickerRow>()
        val gone = client.from("stickers").select(columns) {
            filter { eq("user_id", me); gte("deleted_at", "2000-01-01") }
            order("deleted_at", Order.DESCENDING)
            limit(1000)
        }.decodeList<StickerRow>()
        return live + gone
    }

    /** The account's sticker key. The first device makes it; a new phone can't open the old one, so it starts over. */
    private suspend fun stickerKey(me: String): ByteArray {
        known?.let { (user, key) -> if (user == me) return key }
        e2ee.publishIdentity(me)
        repeat(3) {
            val row = client.from("sticker_keys").select { filter { eq("user_id", me) } }.decodeSingleOrNull<StickerKeyRow>()
            val key = if (row?.keyId == e2ee.myKeyId) {
                e2ee.openForMe(row.wrappedKey, "gng-sticker-key-v1|$me")
            } else {
                val fresh = randomBytes(32)
                val wrapped = e2ee.sealForMe(fresh, "gng-sticker-key-v1|$me")
                val mine = if (row == null) {
                    runCatching { client.from("sticker_keys").insert(buildJsonObject { put("key_id", e2ee.myKeyId); put("wrapped_key", wrapped) }) }.isSuccess
                } else {
                    client.postgrest.rpc("replace_sticker_key", buildJsonObject {
                        put("p_old_key_id", row.keyId)
                        put("p_key_id", e2ee.myKeyId)
                        put("p_wrapped_key", wrapped)
                    }).decodeAs<Boolean>()
                }
                fresh.takeIf { mine }
            }
            // Null: another device got there first, so use theirs.
            if (key != null) return key.also { known = me to it }
        }
        error("Couldn't agree on a sticker key")
    }

    private fun aad(me: String, id: String) = "gng-sticker-v1|$me|$id"
    private fun millis(iso: String) = parseInstant(iso).toEpochMilli()

    private companion object {
        const val BUCKET = "stickers"
    }
}
