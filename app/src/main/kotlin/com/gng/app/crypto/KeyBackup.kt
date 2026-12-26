package com.gng.app.crypto

import com.gng.core.RecoveryCodes
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

@Serializable
private data class BackupRow(@SerialName("key_id") val keyId: String, val sealed: String = "")

@Serializable
private data class BackedUpKey(val publicKey: String, val privateKeyset: String)

enum class BackupState { Off, On, /** Of a key this account no longer uses: it can't bring anything back. */ Outdated }

/**
 * A copy of this phone's encryption key on the server, locked with a recovery code that only the person has
 * (migration 0018). A new phone that's given the code reads everything the old one could: chats, synced stickers, and
 * the browsers linked to it stay linked. Without the code the copy is useless, also to whoever runs the server.
 */
class KeyBackup(private val client: SupabaseClient, private val e2ee: E2ee) {
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun state(): BackupState = when (row(Columns.list("key_id"))?.keyId) {
        null -> BackupState.Off
        e2ee.myKeyId -> BackupState.On
        else -> BackupState.Outdated
    }

    /** Makes (or replaces) the backup and returns its code. It isn't kept anywhere, so this is the only time to see it. */
    suspend fun create(userId: String): String {
        val code = RecoveryCodes.make()
        val secret = json.encodeToString(BackedUpKey.serializer(), BackedUpKey(e2ee.myPublicKey, e2ee.exportIdentity()))
        client.from("key_backups").upsert(buildJsonObject {
            put("key_id", e2ee.myKeyId)
            put("sealed", seal(code, secret, userId))
            put("created_at", Instant.now().toString())
        }) { onConflict = "user_id" }
        return code
    }

    suspend fun remove(userId: String) {
        client.from("key_backups").delete { filter { eq("user_id", userId) } }
    }

    /**
     * Whether to ask for the code: this phone's key is new to the account, and the backup is of the one the account uses
     * now. Asked before this phone's key is published, which would replace that one.
     */
    suspend fun canRestore(userId: String): Boolean {
        val current = e2ee.publicKeyOf(userId)?.keyId ?: return false
        return current != e2ee.myKeyId && row(Columns.list("key_id"))?.keyId == current
    }

    /** False if the code is wrong. */
    suspend fun restore(input: String, userId: String): Boolean {
        val code = RecoveryCodes.normalize(input) ?: return false
        val row = row(Columns.ALL) ?: error("There's no backup any more")
        val secret = withContext(Dispatchers.Default) { unseal(code, row.sealed, userId) } ?: return false
        val key = json.decodeFromString<BackedUpKey>(secret)
        check(IdentityKeys.keyIdOf(key.publicKey) == row.keyId) { "This backup is damaged" }
        e2ee.replaceIdentity(key.privateKeyset, row.keyId)
        return true
    }

    private suspend fun row(columns: Columns): BackupRow? =
        withContext(Dispatchers.IO) { client.from("key_backups").select(columns).decodeSingleOrNull<BackupRow>() }

    companion object {
        // The code is as strong as a key by itself (125 random bits), so there's nothing for a slow hash to add.
        private fun keyOf(code: String, userId: String) = "gng-key-backup-v1|$userId|${RecoveryCodes.normalize(code)}".toByteArray().sha256()

        internal fun seal(code: String, secret: String, userId: String): String =
            java.util.Base64.getEncoder().encodeToString(Aead.seal(keyOf(code, userId), secret.toByteArray(), "gng-key-backup-v1|$userId"))

        internal fun unseal(code: String, sealed: String, userId: String): String? =
            runCatching { Aead.open(keyOf(code, userId), java.util.Base64.getDecoder().decode(sealed), "gng-key-backup-v1|$userId").decodeToString() }.getOrNull()
    }
}
