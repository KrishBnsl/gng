package com.gng.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import io.github.jan.supabase.realtime.broadcastFlow
import io.github.jan.supabase.realtime.broadcast
import com.gng.app.crypto.Aead
import com.gng.app.crypto.ChatKeys
import com.gng.app.crypto.E2ee
import com.gng.app.crypto.b64
import com.gng.app.crypto.unb64
import com.gng.core.Polls
import com.gng.core.TextSearch
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.realtime.HasRecord
import io.github.jan.supabase.realtime.Realtime
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.decodeRecord
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.storage.storage
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

sealed interface LiveEvent {
    data class NewMessage(val row: MessageRow) : LiveEvent
    /** Edited or deleted. */
    data class MessageChanged(val row: MessageRow) : LiveEvent
    data class ReactionChanged(val row: ReactionRow) : LiveEvent
    data class Receipt(val state: ReadState) : LiveEvent
    data object KeysChanged : LiveEvent
    /** Connected, for the first time or again: anything may have happened before this. */
    data object Connected : LiveEvent
}

/** Something this phone did to a message of mine, for the chat if it's open. */
sealed interface OwnMessage {
    val groupId: String
    data class Put(val m: ChatMessage) : OwnMessage { override val groupId get() = m.groupId }
    /** [why]: for the person, or null if they shouldn't be bothered with it. */
    data class Failed(val m: ChatMessage, val why: String?) : OwnMessage { override val groupId get() = m.groupId }
}

/**
 * Where to look for edits and deletions from. Only the server's times count: a phone's clock can be minutes off, and
 * then changes were skipped for good.
 */
object ChangeMark {
    /** A change can become visible a moment after its time, and seeing one twice is harmless. */
    private const val OVERLAP_S = 120L

    fun since(mark: String): String = parseInstant(mark).minusSeconds(OVERLAP_S).toString()

    /** The newest change seen, or null if there never was one. */
    fun next(mark: String?, rows: List<MessageRow>): String? =
        (rows.flatMap { listOfNotNull(it.editedAt, it.deletedAt) } + listOfNotNull(mark)).maxByOrNull(::parseInstant)
}

/** Changes from the newer tables, on their own channel (see [ChatRepository.liveExtras]). */
sealed interface ExtraEvent {
    data object PinsChanged : ExtraEvent
    data class VoteChanged(val row: PollVoteRow) : ExtraEvent
}

/**
 * Messages, reactions and read receipts for gangs and DMs. Everything a person types is encrypted
 * on this phone before it's sent (see [E2ee]); decrypted copies are kept in [ChatCache].
 */
class ChatRepository(
    private val client: SupabaseClient,
    private val cache: ChatCache,
    private val e2ee: ChatKeys,
) {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    // --- loading -----------------------------------------------------------------

    private val started = Instant.now()
    private val swept = Mutex()
    private var sweptOnce = false

    suspend fun cached(groupId: String): List<ChatMessage> {
        // What gng was sending when it was closed can be sent again.
        swept.withLock { if (!sweptOnce) { cache.failInterrupted(started); sweptOnce = true } }
        return cache.latest(groupId)
    }

    private val _own = MutableSharedFlow<OwnMessage>(extraBufferCapacity = 256)
    /** My own messages as they go out. */
    val own: SharedFlow<OwnMessage> = _own.asSharedFlow()

    /**
     * Pulls everything we haven't synced yet. Returns the new messages, oldest first.
     *
     * "Synced up to" is kept separately from the newest message in the cache: messages also land in
     * the cache live, or when you send one, and taking the newest of those as the sync point used to
     * skip whatever arrived in between, so those messages vanished from the chat.
     * [onRestart]: there was too much to catch up on, so the saved history starts again from the newest messages.
     */
    suspend fun syncNewer(groupId: String, myId: String, onRestart: () -> Unit = {}): List<ChatMessage> = withContext(Dispatchers.IO) {
        val markKey = "synced:$groupId"
        val mark = cache.getRaw(markKey)?.toLongOrNull()
        val rows = if (mark == null) {
            // First sync (or first since this fix): take a generous recent window, which also fills any old gaps in it.
            fetch(groupId, desc = true, limit = REPAIR_WINDOW).reversed()
        } else {
            val newer = fetch(groupId, afterId = mark, limit = MAX_CATCH_UP)
            // Way behind: start the cache over rather than leave a hole in the history.
            if (newer.size >= MAX_CATCH_UP) {
                cache.clearGroup(groupId, keepUnsent = true)
                onRestart()
                fetch(groupId, desc = true, limit = PAGE).reversed()
            } else {
                newer
            }
        }
        val decrypted = rows.map { decrypt(it, myId) }
        cache.put(decrypted)
        cache.putRaw(markKey, maxOf(mark ?: 0, rows.maxOfOrNull { it.id } ?: 0).toString())
        decrypted
    }

    /** Messages edited or deleted since we last looked (realtime catches the rest while a chat is open). */
    suspend fun syncChanges(groupId: String, myId: String): List<ChatMessage> = withContext(Dispatchers.IO) {
        val key = "changed:$groupId" // up to 0.9.0 it was "changes:", with the phone's time in it
        val mark = cache.getRaw(key)
        val oldest = cache.oldestId(groupId) ?: return@withContext emptyList()
        val rows = client.from("messages").select {
            filter {
                eq("group_id", groupId)
                gte("id", oldest)
                or {
                    // The first time: everything that was ever changed in what's saved here.
                    val since = mark?.let(ChangeMark::since) ?: Instant.EPOCH.toString()
                    gt("edited_at", since)
                    gt("deleted_at", since)
                }
            }
        }.decodeList<MessageRow>()
        ChangeMark.next(mark, rows)?.let { cache.putRaw(key, it) }
        rows.map { decrypt(it, myId) }.also { cache.put(it) }
    }

    /** Older history for infinite scroll: from the server (so gaps fill in), the cache when offline. */
    suspend fun older(groupId: String, beforeId: Long, myId: String): List<ChatMessage> = try {
        withContext(Dispatchers.IO) {
            fetch(groupId, beforeId = beforeId, desc = true, limit = PAGE).reversed().map { decrypt(it, myId) }
                .also { cache.put(it) }
        }
    } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        cache.before(groupId, beforeId).ifEmpty { throw e }
    }

    /** Keeps a message that arrived live, so it's there next time without a refetch. */
    suspend fun remember(m: ChatMessage) {
        if (m.id > 0) cache.put(listOf(m))
    }

    /**
     * One message by id, e.g. when a push notification arrives. Not cached: the cache must stay a
     * gap-free tail of the chat, since [syncNewer] only asks the server for what's after it.
     */
    suspend fun fetchOne(id: Long, myId: String): ChatMessage? = withContext(Dispatchers.IO) {
        cache.get(id)?.takeIf { it.payload.t != "locked" }?.let { return@withContext it }
        client.from("messages").select { filter { eq("id", id) } }.decodeSingleOrNull<MessageRow>()
            ?.let { decrypt(it, myId) }
    }

    /** Tries again on messages we couldn't open, after a new key epoch shows up. */
    suspend fun retryLocked(groupId: String, myId: String): List<ChatMessage> = withContext(Dispatchers.IO) {
        val ids = cache.lockedIds(groupId)
        if (ids.isEmpty()) return@withContext emptyList()
        client.from("messages").select { filter { isIn("id", ids) } }.decodeList<MessageRow>()
            .map { decrypt(it, myId) }.filter { it.payload.t != "locked" }.also { cache.put(it) }
    }

    private suspend fun fetch(
        groupId: String,
        afterId: Long? = null,
        beforeId: Long? = null,
        desc: Boolean = false,
        limit: Long,
    ): List<MessageRow> = client.from("messages").select {
        filter {
            eq("group_id", groupId)
            afterId?.let { gt("id", it) }
            beforeId?.let { lt("id", it) }
        }
        order("id", if (desc) Order.DESCENDING else Order.ASCENDING)
        limit(limit)
    }.decodeList()

    suspend fun decrypt(row: MessageRow, myId: String): ChatMessage {
        val payload = when {
            row.deletedAt != null -> Payload("deleted")
            row.kind != "text" -> Payload("event", text = row.body)
            row.ciphertext == null || row.epoch == null -> Payload("legacy", text = row.body)
            else -> {
                val key = e2ee.keyFor(row.groupId, row.epoch, myId)
                if (key == null) {
                    Payload("locked")
                } else {
                    runCatching {
                        val aad = messageAad(row.groupId, row.epoch, row.userId.orEmpty(), row.clientId.orEmpty())
                        json.decodeFromString<Payload>(Aead.open(key, row.ciphertext.unb64(), aad).decodeToString())
                            .let { if (row.editedAt != null) it.copy(edited = true) else it }
                    }.getOrDefault(Payload("locked"))
                }
            }
        }
        return ChatMessage(
            id = row.id, clientId = row.clientId, groupId = row.groupId, userId = row.userId, kind = row.kind,
            createdAt = parseInstant(row.createdAt), payload = payload, refId = row.refId,
        )
    }

    // --- sending ------------------------------------------------------------------

    /** A local copy shown straight away as "Sending…", replaced once the server has it. */
    suspend fun draft(groupId: String, myId: String, payload: Payload): ChatMessage {
        val m = ChatMessage(
            id = -System.currentTimeMillis() * 1000 - (0..999).random(),
            clientId = UUID.randomUUID().toString(), groupId = groupId, userId = myId, kind = "text",
            createdAt = Instant.now(), payload = payload, state = SendState.Sending,
        )
        cache.put(listOf(m))
        _own.emit(OwnMessage.Put(m))
        return m
    }

    /** Shows it as going out. */
    suspend fun sending(m: ChatMessage): ChatMessage = m.copy(state = SendState.Sending).also { cache.put(listOf(it)); _own.emit(OwnMessage.Put(it)) }

    /** It didn't go out, and can be tried again. Also when the reason is that whoever was sending it was stopped. */
    suspend fun failed(m: ChatMessage, why: String?) = withContext(NonCancellable) {
        val now = m.copy(state = SendState.Failed)
        cache.setState(m.id, SendState.Failed)
        _own.emit(OwnMessage.Failed(now, why))
    }

    suspend fun send(draft: ChatMessage, myId: String): ChatMessage = withContext(Dispatchers.IO) {
        try {
            check(draft.payload.outgoing == null) { "The file isn't uploaded yet" }
            val clientId = draft.clientId!!
            val key = e2ee.sendingKey(draft.groupId, myId)
            val plaintext = json.encodeToString(Payload.serializer(), draft.payload).toByteArray()
            val ciphertext = Aead.seal(key.key, plaintext, messageAad(draft.groupId, key.epoch, myId, clientId)).b64()
            val row = try {
                client.from("messages")
                    .insert(NewEncryptedMessage(draft.groupId, key.epoch, ciphertext, clientId, draft.payload.mentions?.takeIf { it.isNotEmpty() })) { select() }
                    .decodeSingle<MessageRow>()
            } catch (e: PostgrestRestException) {
                // Sent before, but the answer never got here: it's there already.
                if (e.code != ALREADY_THERE) throw e
                client.from("messages").select { filter { eq("client_id", clientId) } }.decodeSingle<MessageRow>()
            }
            withContext(NonCancellable) {
                draft.copy(id = row.id, createdAt = parseInstant(row.createdAt), state = SendState.Sent)
                    .also { cache.put(listOf(it)); _own.emit(OwnMessage.Put(it)) }
            }
        } catch (e: Throwable) {
            failed(draft, null)
            throw e
        }
    }

    suspend fun outgoingFiles() = cache.outgoingFiles()

    suspend fun discard(draft: ChatMessage) = cache.remove(draft.id)

    /** Replaces the text of one of my messages (re-encrypted with the current key). */
    suspend fun edit(m: ChatMessage, text: String, mentions: List<String>?, myId: String): ChatMessage = withContext(Dispatchers.IO) {
        val key = e2ee.sendingKey(m.groupId, myId)
        val payload = m.payload.copy(text = text, mentions = mentions, edited = null)
        val plaintext = json.encodeToString(Payload.serializer(), payload).toByteArray()
        val ciphertext = Aead.seal(key.key, plaintext, messageAad(m.groupId, key.epoch, myId, m.clientId.orEmpty())).b64()
        client.postgrest.rpc("edit_message", buildJsonObject {
            put("p_id", m.id)
            put("p_epoch", key.epoch)
            put("p_ciphertext", ciphertext)
            if (mentions.isNullOrEmpty()) put("p_mentions", JsonNull)
            else put("p_mentions", kotlinx.serialization.json.JsonArray(mentions.map { kotlinx.serialization.json.JsonPrimitive(it) }))
        })
        m.copy(payload = payload.copy(edited = true)).also { cache.put(listOf(it)) }
    }

    /** Wipes one of my messages for everyone (the server keeps only "deleted"). */
    suspend fun deleteForEveryone(m: ChatMessage): ChatMessage = withContext(Dispatchers.IO) {
        client.postgrest.rpc("delete_message_for_everyone", buildJsonObject { put("p_id", m.id) })
        // The attachment can't be opened without the key that was in the message, but don't keep it around either.
        val files = listOfNotNull(m.payload.media, m.payload.once?.media, m.payload.video?.poster).map { it.path }
        if (files.isNotEmpty()) runCatching { client.storage.from("chat-media").delete(files) }
        m.copy(payload = Payload("deleted")).also { cache.put(listOf(it)) }
    }

    /** Takes a view-once photo I sent off the server. Once is enough, so that's remembered. */
    suspend fun clearOnce(m: ChatMessage) = withContext(Dispatchers.IO) {
        val path = m.payload.once?.media?.path ?: return@withContext
        if (cache.getRaw("once-cleared:${m.id}") != null) return@withContext
        client.storage.from("chat-media").delete(path)
        cache.putRaw("once-cleared:${m.id}", "1")
    }

    /** Hides a message on this phone only. */
    suspend fun deleteForMe(m: ChatMessage) {
        val ids = hiddenIds(m.groupId) + m.id
        cache.putRaw("hidden:${m.groupId}", ids.joinToString(","))
        cache.remove(m.id)
    }

    suspend fun hiddenIds(groupId: String): Set<Long> =
        cache.getRaw("hidden:$groupId")?.split(',')?.mapNotNull { it.toLongOrNull() }?.toSet().orEmpty()

    /** When each person got and saw [messageId]. */
    suspend fun receipts(groupId: String, messageId: Long): List<MessageReceipt> =
        client.postgrest.rpc("message_receipts", buildJsonObject {
            put("gid", groupId)
            put("mid", messageId)
        }).decodeList()

    // --- reactions (one tapback per person per message, encrypted) ---------------------

    suspend fun cachedReactions(groupId: String) = cache.reactions(groupId)

    suspend fun syncReactions(groupId: String, sinceMessageId: Long, myId: String): Map<Long, Map<String, String>> =
        withContext(Dispatchers.IO) {
            client.from("reactions").select {
                filter {
                    eq("group_id", groupId)
                    gte("message_id", sinceMessageId)
                }
            }.decodeList<ReactionRow>().forEach { applyReaction(it, myId) }
            cache.reactions(groupId)
        }

    /** Decrypts and caches a reaction row; returns the emoji (null = removed). */
    suspend fun applyReaction(row: ReactionRow, myId: String): String? {
        val userId = row.userId ?: return null
        val emoji = openReaction(row, myId)
        cache.putReaction(row.groupId, row.messageId, userId, emoji)
        return emoji
    }

    /** Just the emoji, or null if it was removed or can't be opened. */
    suspend fun openReaction(row: ReactionRow, myId: String): String? {
        val userId = row.userId ?: return null
        if (row.ciphertext == null || row.epoch == null) return null
        val key = e2ee.keyFor(row.groupId, row.epoch, myId) ?: return null
        return runCatching {
            Aead.open(key, row.ciphertext.unb64(), reactionAad(row.groupId, row.messageId, userId)).decodeToString()
        }.getOrNull()
    }

    /** A message we already have locally (e.g. to quote it in a reaction notification). */
    suspend fun cachedMessage(id: Long): ChatMessage? = cache.get(id)

    suspend fun react(groupId: String, messageId: Long, myId: String, emoji: String?) = withContext(Dispatchers.IO) {
        val row = if (emoji == null) {
            buildJsonObject {
                put("message_id", messageId)
                put("group_id", groupId)
                put("epoch", JsonNull)
                put("ciphertext", JsonNull)
                put("updated_at", Instant.now().toString())
            }
        } else {
            val key = e2ee.sendingKey(groupId, myId)
            buildJsonObject {
                put("message_id", messageId)
                put("group_id", groupId)
                put("epoch", key.epoch)
                put("ciphertext", Aead.seal(key.key, emoji.toByteArray(), reactionAad(groupId, messageId, myId)).b64())
                put("updated_at", Instant.now().toString())
            }
        }
        client.from("reactions").upsert(row) { onConflict = "message_id,user_id" }
        cache.putReaction(groupId, messageId, myId, emoji)
    }

    // --- read receipts ---------------------------------------------------------------

    suspend fun readStates(groupId: String): List<ReadState> =
        client.from("read_states").select { filter { eq("group_id", groupId) } }.decodeList()

    /** Reports what this phone has received (and, if [read] is set, seen). */
    suspend fun markSeen(groupId: String, delivered: Long, read: Long?) {
        if (delivered <= 0) return
        client.postgrest.rpc("mark_seen", buildJsonObject {
            put("gid", groupId)
            put("p_delivered", delivered)
            if (read == null) put("p_read", JsonNull) else put("p_read", read)
        })
    }

    // --- realtime ------------------------------------------------------------------

    /** Everything that changes while a chat is open, on one realtime channel. */
    fun live(groupId: String): Flow<LiveEvent> = flow {
        val channel = client.channel("chat-$groupId-${UUID.randomUUID()}")
        val messages = channel.postgresChangeFlow<PostgresAction.Insert>(schema = "public") {
            table = "messages"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        val edits = channel.postgresChangeFlow<PostgresAction.Update>(schema = "public") {
            table = "messages"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        val reactions = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "reactions"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        val receipts = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "read_states"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        // New epochs, and old ones re-wrapped for us (we joined late or are on a new phone).
        val keys = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "conversation_keys"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        channel.subscribe()
        try {
            emitAll(
                merge(
                    messages.map { LiveEvent.NewMessage(it.decodeRecord<MessageRow>()) },
                    edits.map { LiveEvent.MessageChanged(it.decodeRecord<MessageRow>()) },
                    reactions.mapNotNull { (it as? HasRecord)?.decodeRecord<ReactionRow>()?.let(LiveEvent::ReactionChanged) },
                    receipts.mapNotNull { (it as? HasRecord)?.decodeRecord<ReadState>()?.let(LiveEvent::Receipt) },
                    keys.map { LiveEvent.KeysChanged },
                    // The library reconnects by itself, without a word to the flows above.
                    combine(client.realtime.status, channel.status) { socket, room -> socket == Realtime.Status.CONNECTED && room == RealtimeChannel.Status.SUBSCRIBED }
                        .distinctUntilChanged().filter { it }.map { LiveEvent.Connected },
                ),
            )
        } finally {
            withContext(NonCancellable) { client.realtime.removeChannel(channel) }
        }
    }

    /**
     * Changes to things that came with migration 0013. On a channel of their own: if a server doesn't
     * have those tables yet, only this channel fails, and messages keep arriving on [live].
     */
    fun liveExtras(groupId: String): Flow<ExtraEvent> = flow {
        val channel = client.channel("chat-extras-$groupId-${UUID.randomUUID()}")
        val pins = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "message_pins"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        val votes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "poll_votes"
            filter("group_id", FilterOperator.EQ, groupId)
        }
        channel.subscribe()
        try {
            emitAll(
                merge(
                    pins.map { ExtraEvent.PinsChanged },
                    votes.mapNotNull { (it as? HasRecord)?.decodeRecord<PollVoteRow>()?.let(ExtraEvent::VoteChanged) },
                ),
            )
        } finally {
            withContext(NonCancellable) { client.realtime.removeChannel(channel) }
        }
    }

    // --- poll votes (one encrypted row per person per poll) ----------------------------

    private val votesLock = Mutex()
    private val votesSerializer =
        MapSerializer(Long.serializer(), MapSerializer(String.serializer(), ListSerializer(Int.serializer())))

    /** messageId -> (userId -> the options they picked), as last seen on this phone. */
    suspend fun cachedVotes(groupId: String): Map<Long, Map<String, List<Int>>> =
        cache.getRaw(votesKey(groupId))?.let { runCatching { json.decodeFromString(votesSerializer, it) }.getOrNull() }.orEmpty()

    suspend fun syncVotes(groupId: String, sinceMessageId: Long, myId: String): Map<Long, Map<String, List<Int>>> =
        withContext(Dispatchers.IO) {
            val rows = client.from("poll_votes").select {
                filter {
                    eq("group_id", groupId)
                    gte("message_id", sinceMessageId)
                }
            }.decodeList<PollVoteRow>().map { it to openVote(it, myId) }
            updateVotes(groupId) { all ->
                rows.forEach { (row, picks) -> if (picks != null) all.put(row.messageId, row.userId, picks) }
            }
        }

    /** Decrypts and remembers a vote; null if this phone doesn't have the key for it (yet). */
    suspend fun applyVote(row: PollVoteRow, myId: String): List<Int>? {
        val picks = openVote(row, myId) ?: return null
        updateVotes(row.groupId) { it.put(row.messageId, row.userId, picks) }
        return picks
    }

    /** Sets my vote; no picks takes it back. */
    suspend fun vote(groupId: String, messageId: Long, myId: String, picks: List<Int>) = withContext(Dispatchers.IO) {
        val key = if (picks.isEmpty()) null else e2ee.sendingKey(groupId, myId)
        client.from("poll_votes").upsert(buildJsonObject {
            put("message_id", messageId)
            put("group_id", groupId)
            if (key == null) {
                put("epoch", JsonNull)
                put("ciphertext", JsonNull)
            } else {
                put("epoch", key.epoch)
                put("ciphertext", Aead.seal(key.key, Polls.encode(picks).toByteArray(), voteAad(groupId, messageId, myId)).b64())
            }
            put("updated_at", Instant.now().toString())
        }) { onConflict = "message_id,user_id" }
        updateVotes(groupId) { it.put(messageId, myId, picks) }
    }

    private suspend fun openVote(row: PollVoteRow, myId: String): List<Int>? {
        if (row.ciphertext == null || row.epoch == null) return emptyList()
        val key = e2ee.keyFor(row.groupId, row.epoch, myId) ?: return null
        return runCatching {
            Polls.decode(Aead.open(key, row.ciphertext.unb64(), voteAad(row.groupId, row.messageId, row.userId)).decodeToString())
        }.getOrNull()
    }

    private suspend fun updateVotes(
        groupId: String,
        change: (MutableMap<Long, Map<String, List<Int>>>) -> Unit,
    ): Map<Long, Map<String, List<Int>>> = votesLock.withLock {
        val all = cachedVotes(groupId).toMutableMap()
        change(all)
        cache.putRaw(votesKey(groupId), json.encodeToString(votesSerializer, all))
        all
    }

    private fun MutableMap<Long, Map<String, List<Int>>>.put(messageId: Long, userId: String, picks: List<Int>) {
        val forMessage = this[messageId].orEmpty()
        this[messageId] = if (picks.isEmpty()) forMessage - userId else forMessage + (userId to picks)
    }

    private fun votesKey(groupId: String) = "votes:$groupId"

    // --- search (on this phone: the server can't read messages) --------------------------

    /** Matching message ids, newest first, and the id to go on from ([nextBefore]; null: nothing older). */
    class SearchPage(val hits: List<Long>, val nextBefore: Long?)

    /** Searches the messages saved on this phone. [SearchPage.nextBefore] is null if there are none. */
    suspend fun searchSaved(groupId: String, words: List<String>): SearchPage {
        val saved = cache.latest(groupId, ChatCache.KEEP_PER_GROUP).filter { it.id > 0 }
        return withContext(Dispatchers.Default) { SearchPage(matching(saved, words), saved.firstOrNull()?.id) }
    }

    /**
     * Searches one page of older messages from the server, decrypting them here. They aren't saved:
     * the cache has to stay an unbroken stretch of the newest messages.
     */
    suspend fun searchOlder(groupId: String, beforeId: Long?, words: List<String>, myId: String): SearchPage =
        withContext(Dispatchers.IO) {
            val rows = fetch(groupId, beforeId = beforeId, desc = true, limit = SEARCH_PAGE).reversed()
            SearchPage(matching(rows.map { decrypt(it, myId) }, words), if (rows.size < SEARCH_PAGE) null else rows.first().id)
        }

    /** [messages] oldest first. */
    private fun matching(messages: List<ChatMessage>, words: List<String>): List<Long> =
        messages.asReversed().filter { m -> m.payload.searchText()?.let { TextSearch.matches(words, it) } == true }.map { it.id }

    // --- pinned messages --------------------------------------------------------------

    /** This chat's pinned messages, newest pin first. */
    suspend fun pins(groupId: String, myId: String): List<ChatMessage> = withContext(Dispatchers.IO) {
        client.from("message_pins").select {
            filter {
                eq("group_id", groupId)
                exact("unpinned_at", null)
            }
            order("pinned_at", Order.DESCENDING)
        }.decodeList<PinRow>().mapNotNull { fetchOne(it.messageId, myId) }
    }

    suspend fun setMessagePinned(messageId: Long, pinned: Boolean) {
        client.postgrest.rpc(if (pinned) "pin_message" else "unpin_message", buildJsonObject { put("p_id", messageId) })
    }

    // --- typing… --------------------------------------------------------------------

    /**
     * "Aman is typing…": a private realtime channel for one chat (members only). [events] gives the
     * user id of whoever pings; [ping] says you're typing. Nothing is stored anywhere.
     */
    inner class TypingRoom(groupId: String) {
        private val channel = client.channel("typing:$groupId") {
            isPrivate = true
            broadcast { receiveOwnBroadcasts = false }
        }
        val events: Flow<String> = flow {
            val pings = channel.broadcastFlow<TypingPing>(event = "typing")
            channel.subscribe()
            emitAll(pings.map { it.userId })
        }

        suspend fun ping(myId: String) {
            runCatching { channel.broadcast(event = "typing", message = TypingPing(myId)) }
        }

        suspend fun close() {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    fun typingRoom(groupId: String) = TypingRoom(groupId)

    // --- drafts (what you'd typed but not sent, per chat, on this phone) -----------------

    suspend fun draftText(groupId: String): String = cache.getRaw("draft:$groupId").orEmpty()

    suspend fun saveDraftText(groupId: String, text: String) = cache.putRaw("draft:$groupId", text)

    // --- conversations ---------------------------------------------------------------

    suspend fun cachedConversations(): List<Conversation>? = savedConversations()?.withLocalReads(localReads())?.first

    /** As the server sent them. */
    private suspend fun savedConversations(): List<Conversation>? =
        cache.getRaw(KEY_CONVERSATIONS)?.let { runCatching { json.decodeFromString<List<Conversation>>(it) }.getOrNull() }

    private val readsLock = Mutex()
    private suspend fun localReads(): Map<String, LocalRead> =
        cache.getRaw(KEY_READS)?.let { runCatching { json.decodeFromString<Map<String, LocalRead>>(it) }.getOrNull() }.orEmpty()

    /** You've seen everything up to [latest]. The sender only hears about it if read [receipts] are on. */
    suspend fun markRead(groupId: String, latest: Long, receipts: Boolean) {
        if (latest <= 0) return
        readsLock.withLock {
            val reads = localReads()
            val was = reads[groupId]
            if (receipts) { if (was != null) cache.putRaw(KEY_READS, json.encodeToString(reads - groupId)) }
            else if (was == null || was.upto < latest) {
                val server = savedConversations()?.firstOrNull { it.id == groupId }
                cache.putRaw(KEY_READS, json.encodeToString(reads + (groupId to LocalRead(latest, server?.unreadCount ?: 0, server?.unreadMentions ?: 0))))
            }
        }
        markSeen(groupId, latest, if (receipts) latest else null)
    }

    /** Each chat's colour on this phone, as a place in the palette. */
    suspend fun chatColors(ids: List<String>): Map<String, Int> {
        val given = cache.getRaw(KEY_COLORS)?.let { runCatching { json.decodeFromString<Map<String, Int>>(it) }.getOrNull() }.orEmpty()
        val all = com.gng.app.ui.theme.assignColors(given, ids)
        if (all != given) cache.putRaw(KEY_COLORS, json.encodeToString(all))
        return all
    }

    suspend fun conversations(): List<Conversation> {
        val list = coroutineScope {
            val channels = async {
                // A server from before channels has no such function; a hiccup shouldn't make them vanish.
                runCatching { client.postgrest.rpc("my_channels").decodeList<Conversation>() }
                    .getOrElse { cachedConversations().orEmpty().filter { c -> c.isChannel } }
            }
            client.postgrest.rpc("my_conversations").decodeList<Conversation>() + channels.await()
        }
        cache.putRaw(KEY_CONVERSATIONS, json.encodeToString(kotlinx.serialization.builtins.ListSerializer(Conversation.serializer()), list))
        return readsLock.withLock {
            val reads = localReads()
            val (shown, now) = list.withLocalReads(reads)
            if (now != reads) cache.putRaw(KEY_READS, json.encodeToString(now))
            shown
        }
    }

    // --- channels ---

    suspend fun createChannel(gangId: String, name: String, adminsOnly: Boolean): Group =
        client.postgrest.rpc("create_channel", buildJsonObject {
            put("p_gang", gangId)
            put("p_name", name)
            put("p_admins_only", adminsOnly)
        }).decodeAs()

    suspend fun deleteChannel(id: String) {
        client.postgrest.rpc("delete_channel", buildJsonObject { put("p_channel", id) })
    }

    /** The gang [groupId] is or belongs to, and the channel if it is one. */
    suspend fun gangAndChannel(groupId: String): Pair<String, String?> {
        val parent = cachedConversations()?.firstOrNull { it.id == groupId }.let { known ->
            if (known != null) known.parentId
            else runCatching { client.from("groups").select { filter { eq("id", groupId) } }.decodeSingle<Group>().parentId }.getOrNull()
        }
        return if (parent != null) parent to groupId else groupId to null
    }

    /** Fires whenever a message lands in any conversation I'm in (RLS filters the rest). */
    fun anyMessage(): Flow<MessageRow> = flow {
        val channel = client.channel("inbox-${UUID.randomUUID()}")
        val inserts = channel.postgresChangeFlow<PostgresAction.Insert>(schema = "public") { table = "messages" }
        channel.subscribe()
        try {
            emitAll(inserts.map { it.decodeRecord<MessageRow>() })
        } finally {
            withContext(NonCancellable) { client.realtime.removeChannel(channel) }
        }
    }

    /** Calls starting or ending in any of my conversations. */
    fun callChanges(): Flow<CallRow> = flow {
        val channel = client.channel("calls-${UUID.randomUUID()}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") { table = "calls" }
        channel.subscribe()
        try {
            emitAll(changes.mapNotNull { (it as? HasRecord)?.decodeRecord<CallRow>() })
        } finally {
            withContext(NonCancellable) { client.realtime.removeChannel(channel) }
        }
    }

    /** Calls going on right now in my conversations (RLS limits it to mine). */
    suspend fun activeCalls(): List<CallRow> =
        client.from("calls").select {
            filter {
                exact("ended_at", null)
                gt("started_at", Instant.now().minusSeconds(3 * 3600).toString())
            }
        }.decodeList()

    /** Chats pinned to the top of the home list (kept on this phone). */
    suspend fun pinned(): Set<String> = cache.getRaw("pinned")?.split(',')?.filter { it.isNotBlank() }?.toSet().orEmpty()

    suspend fun setPinned(groupId: String, pinned: Boolean) {
        val now = if (pinned) pinned() + groupId else pinned() - groupId
        cache.putRaw("pinned", now.joinToString(","))
    }

    suspend fun call(id: String): CallRow? =
        client.from("calls").select { filter { eq("id", id) } }.decodeSingleOrNull()

    /** Opens a DM with anyone on gng: straight away with gang-mates, as a message request otherwise. */
    suspend fun openDm(otherUserId: String): Group =
        client.postgrest.rpc("request_direct_chat", buildJsonObject { put("p_other", otherUserId) }).decodeAs()

    /** Accept (it becomes a normal DM) or decline (it's deleted) a message request someone sent me. */
    suspend fun respondToRequest(groupId: String, accept: Boolean) {
        client.postgrest.rpc("respond_dm_request", buildJsonObject {
            put("gid", groupId)
            put("p_accept", accept)
        })
    }

    /** Anyone on gng, by @username or name. */
    suspend fun searchPeople(query: String): List<PersonCard> =
        client.postgrest.rpc("search_people", buildJsonObject { put("q", query) }).decodeList()

    /** Everyone I share a gang with (RLS only returns those), for starting a DM. */
    suspend fun people(myId: String): List<Profile> =
        client.from("profiles").select { filter { neq("id", myId) } }.decodeList<Profile>()
            .sortedBy { it.displayName.lowercase() }

    suspend fun mute(groupId: String, myId: String, until: Instant?) {
        client.from("group_members").update(buildJsonObject {
            if (until == null) put("muted_until", JsonNull) else put("muted_until", until.toString())
        }) {
            filter {
                eq("group_id", groupId)
                eq("user_id", myId)
            }
        }
    }

    // --- profiles kept on the phone, so names and photos show without waiting for the network ---

    suspend fun cachedProfile(id: String): Profile? =
        cache.getRaw("profile:$id")?.let { runCatching { json.decodeFromString<Profile>(it) }.getOrNull() }

    suspend fun rememberProfile(p: Profile) = cache.putRaw("profile:${p.id}", json.encodeToString(Profile.serializer(), p))

    suspend fun cachedMembers(groupId: String): List<Member>? =
        cache.getRaw("members:$groupId")?.let { runCatching { json.decodeFromString<List<Member>>(it) }.getOrNull() }

    suspend fun cacheMembers(groupId: String, members: List<Member>) =
        cache.putRaw("members:$groupId", json.encodeToString(kotlinx.serialization.builtins.ListSerializer(Member.serializer()), members))

    private fun messageAad(groupId: String, epoch: Int, senderId: String, clientId: String) =
        "gng-msg-v1|$groupId|$epoch|$senderId|$clientId"

    private fun reactionAad(groupId: String, messageId: Long, userId: String) = "gng-react-v1|$groupId|$messageId|$userId"

    private fun voteAad(groupId: String, messageId: Long, userId: String) = "gng-vote-v1|$groupId|$messageId|$userId"

    private companion object {
        const val PAGE = 60L
        /** Postgres: unique violation. Every message has its own client_id. */
        const val ALREADY_THERE = "23505"
        const val SEARCH_PAGE = 200L
        const val REPAIR_WINDOW = 200L
        const val MAX_CATCH_UP = 500L
        const val KEY_CONVERSATIONS = "conversations"
        const val KEY_READS = "local_reads"
        const val KEY_COLORS = "chat_colors"
    }
}

@Serializable
data class TypingPing(@SerialName("user_id") val userId: String)
