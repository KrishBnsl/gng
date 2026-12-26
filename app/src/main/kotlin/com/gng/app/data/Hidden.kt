package com.gng.app.data

import android.util.Base64
import android.util.Log
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.from
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** What this phone knows about hidden chats. */
@Serializable
data class HiddenState(
    /** Gangs and DMs. A gang's channels are hidden with it. */
    val ids: Set<String> = emptySet(),
    /** Those that may still say "New message", without saying where. */
    val loud: Set<String> = emptySet(),
    val salt: String? = null,
    val hash: String? = null,
    /** Wrong codes in a row, and until when to wait. */
    val fails: Int = 0,
    val waitUntil: Long = 0,
    /** Hidden (true) or shown again (false) here, and the server doesn't know yet. */
    val unsent: Map<String, Boolean> = emptyMap(),
) {
    val hasCode get() = hash != null
}

/** How a notification about a chat may look. */
enum class Hush { None, Nameless, Silent }

sealed interface CodeCheck {
    data object Right : CodeCheck
    data object Wrong : CodeCheck
    data class Wait(val seconds: Long) : CodeCheck
}

/** The code's rules, on their own so they can be tested. */
object CodeLock {
    const val LENGTH = 4
    private const val ROUNDS = 120_000

    fun hash(code: String, salt: ByteArray): ByteArray =
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(code.toCharArray(), salt, ROUNDS, 256)).encoded

    fun matches(code: String, salt: ByteArray, hash: ByteArray) = MessageDigest.isEqual(hash(code, salt), hash)

    /** Five tries, then half a minute, doubling with every one after, up to an hour. */
    fun waitAfter(fails: Int): Long = if (fails < 5) 0 else (30_000L shl (fails - 5).coerceAtMost(7)).coerceAtMost(3_600_000L)
}

/**
 * Chats you've hidden: not on the list, not in search or sharing, nameless or silent in notifications, until you hold
 * the logo and unlock them. Locked again as soon as you leave gng.
 */
class HiddenChats(private val settings: SettingsStore, private val client: SupabaseClient, private val gangOf: suspend (String) -> String, private val myId: () -> String?) {
    private val json = Json { ignoreUnknownKeys = true }
    private val lock = Mutex()
    private var whose: String? = null
    private val _state = MutableStateFlow<HiddenState?>(null)
    /** Null until it's been read: show nothing rather than something that should be hidden. */
    val state: StateFlow<HiddenState?> = _state.asStateFlow()

    private val _unlocked = MutableStateFlow(false)
    val unlocked: StateFlow<Boolean> = _unlocked.asStateFlow()

    /** Told when what's hidden changed. */
    var onChanged: () -> Unit = {}

    suspend fun load(): HiddenState = lock.withLock { read() }

    private suspend fun read(): HiddenState {
        val me = myId() ?: return HiddenState()
        _state.value?.takeIf { whose == me }?.let { return it }
        val saved = settings.hidden(me)?.let { runCatching { json.decodeFromString<HiddenState>(it) }.getOrNull() } ?: HiddenState()
        if (whose != me) _unlocked.value = false
        whose = me
        _state.value = saved
        return saved
    }

    private suspend fun change(edit: (HiddenState) -> HiddenState): HiddenState = lock.withLock {
        val new = edit(read())
        whose?.let { settings.setHidden(it, json.encodeToString(HiddenState.serializer(), new)) }
        _state.value = new
        new
    }

    /** Whether [groupId] (a gang, DM or channel) is hidden. */
    suspend fun covers(groupId: String): Boolean {
        val ids = load().ids
        return ids.isNotEmpty() && (groupId in ids || gangOf(groupId) in ids)
    }

    suspend fun hush(groupId: String): Hush {
        val s = load()
        if (s.ids.isEmpty()) return Hush.None
        val gang = if (groupId in s.ids) groupId else gangOf(groupId)
        return if (gang !in s.ids) Hush.None else if (gang in s.loud) Hush.Nameless else Hush.Silent
    }

    suspend fun hide(id: String, quiet: Boolean) {
        change { it.copy(ids = it.ids + id, loud = if (quiet) it.loud - id else it.loud + id, unsent = it.unsent + (id to true)) }
        onChanged()
        sync()
    }

    suspend fun show(id: String) {
        change { it.copy(ids = it.ids - id, loud = it.loud - id, unsent = it.unsent + (id to false)) }
        onChanged()
        sync()
    }

    // --- the code ---

    suspend fun setCode(code: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = withContext(Dispatchers.Default) { CodeLock.hash(code, salt) }
        change { it.copy(salt = Base64.encodeToString(salt, Base64.NO_WRAP), hash = Base64.encodeToString(hash, Base64.NO_WRAP), fails = 0, waitUntil = 0) }
    }

    /** Also when there's no code yet, or nothing hidden: then every code is wrong, and nobody learns anything. */
    suspend fun tryCode(code: String, now: Long = System.currentTimeMillis()): CodeCheck {
        val s = load()
        if (s.waitUntil > now) return CodeCheck.Wait((s.waitUntil - now + 999) / 1000)
        val salt = s.salt?.let { Base64.decode(it, Base64.NO_WRAP) } ?: ByteArray(16)
        val hash = s.hash?.let { Base64.decode(it, Base64.NO_WRAP) } ?: ByteArray(32)
        val right = withContext(Dispatchers.Default) { CodeLock.matches(code, salt, hash) }
        if (right) {
            change { it.copy(fails = 0, waitUntil = 0) }
            _unlocked.value = true
            return CodeCheck.Right
        }
        val after = change { it.copy(fails = it.fails + 1, waitUntil = CodeLock.waitAfter(it.fails + 1).let { w -> if (w > 0) now + w else 0 }) }
        return if (after.waitUntil > now) CodeCheck.Wait((after.waitUntil - now + 999) / 1000) else CodeCheck.Wrong
    }

    /** The phone recognised you, or you gave your gng password. */
    suspend fun openWithoutCode() { change { it.copy(fails = 0, waitUntil = 0) }; _unlocked.value = true }

    fun close() { _unlocked.value = false }

    // --- leaving gng ---

    @Volatile private var steppedOut = 0L
    /** About to open the gallery or a file picker: coming straight back shouldn't find the chat closed. */
    fun stepOut() { steppedOut = System.currentTimeMillis() }
    fun onBackground() { if (System.currentTimeMillis() - steppedOut > 3_000) close() }
    fun onForeground() {
        // Back from the picker, or from somewhere else entirely.
        if (steppedOut > 0 && System.currentTimeMillis() - steppedOut > 180_000) close()
        steppedOut = 0
    }

    // --- your other devices ---

    /** Sends what's new here and takes over what was hidden elsewhere. Only on this phone if the server can't. */
    suspend fun sync() {
        val me = myId() ?: return
        runCatching {
            // First, so a server without hidden chats changes nothing here.
            client.from("hidden_chats").select().decodeList<Row>()
            load().unsent.forEach { (id, hide) ->
                try {
                    if (hide) client.from("hidden_chats").upsert(Row(id)) { onConflict = "user_id,group_id"; ignoreDuplicates = true }
                    else client.from("hidden_chats").delete { filter { eq("user_id", me); eq("group_id", id) } }
                } catch (e: RestException) {
                    // Refused: a chat you've left since. Nothing to hide any more, and it mustn't hold up the others.
                    Log.i("gng-hidden", "refused: ${e.statusCode}")
                    if (e.statusCode !in listOf(403, 409)) throw e
                }
                change { if (it.unsent[id] == hide) it.copy(unsent = it.unsent - id) else it }
            }
            val server = client.from("hidden_chats").select().decodeList<Row>().map { it.groupId }.toSet()
            val before = load().ids
            val after = change { s -> s.copy(ids = server + s.unsent.filterValues { it }.keys - s.unsent.filterValues { !it }.keys) }
            if (after.ids != before) onChanged()
        }.onFailure { Log.i("gng-hidden", "only on this phone: ${it::class.simpleName}") }
    }

    @Serializable
    private data class Row(@SerialName("group_id") val groupId: String)
}
