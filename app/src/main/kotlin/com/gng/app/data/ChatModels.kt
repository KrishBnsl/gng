package com.gng.app.data

import android.net.Uri
import com.gng.core.Waveform
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.io.File
import java.time.Instant

// --- rows as they live in Postgres -----------------------------------------

@Serializable
data class MessageRow(
    val id: Long,
    @SerialName("group_id") val groupId: String,
    @SerialName("user_id") val userId: String? = null,
    val body: String? = null,
    val kind: String = "text",
    @SerialName("ref_id") val refId: String? = null,
    val epoch: Int? = null,
    val ciphertext: String? = null,
    @SerialName("client_id") val clientId: String? = null,
    @SerialName("created_at") val createdAt: String,
    /** Who was @mentioned (user ids). Plain, so the server can notify them; the text itself is encrypted. */
    val mentions: List<String>? = null,
    @SerialName("edited_at") val editedAt: String? = null,
    @SerialName("deleted_at") val deletedAt: String? = null,
)

/** When each person got and saw one message (null: not yet). */
@Serializable
data class MessageReceipt(
    @SerialName("user_id") val userId: String,
    @SerialName("delivered_at") val deliveredAt: String? = null,
    @SerialName("read_at") val readAt: String? = null,
)

@Serializable
data class NewEncryptedMessage(
    @SerialName("group_id") val groupId: String,
    val epoch: Int,
    val ciphertext: String,
    @SerialName("client_id") val clientId: String,
    val mentions: List<String>? = null,
)

@Serializable
data class ReactionRow(
    @SerialName("message_id") val messageId: Long,
    @SerialName("user_id") val userId: String? = null,
    @SerialName("group_id") val groupId: String,
    val epoch: Int? = null,
    val ciphertext: String? = null,
)

/** One person's encrypted vote in a poll; no ciphertext means they took it back. */
@Serializable
data class PollVoteRow(
    @SerialName("message_id") val messageId: Long,
    @SerialName("user_id") val userId: String,
    @SerialName("group_id") val groupId: String,
    val epoch: Int? = null,
    val ciphertext: String? = null,
)

/** A pinned message (just its id; the message itself is fetched and decrypted like any other). */
@Serializable
data class PinRow(
    @SerialName("message_id") val messageId: Long,
    @SerialName("group_id") val groupId: String,
    @SerialName("pinned_at") val pinnedAt: String,
)

@Serializable
data class ReadState(
    @SerialName("group_id") val groupId: String,
    @SerialName("user_id") val userId: String,
    @SerialName("delivered_id") val deliveredId: Long = 0,
    @SerialName("read_id") val readId: Long = 0,
    @SerialName("delivered_at") val deliveredAt: String? = null,
    @SerialName("read_at") val readAt: String? = null,
)

@Serializable
data class Conversation(
    val id: String,
    val name: String,
    /** Icon key for gangs (the column is called `emoji` for history). */
    val emoji: String,
    @SerialName("photo_url") val photoUrl: String? = null,
    val kind: String = "gang",
    @SerialName("invite_code") val inviteCode: String,
    @SerialName("created_by") val createdBy: String,
    @SerialName("other_user_id") val otherUserId: String? = null,
    @SerialName("muted_until") val mutedUntil: String? = null,
    @SerialName("last_message_id") val lastMessageId: Long? = null,
    @SerialName("last_message_at") val lastMessageAt: String? = null,
    @SerialName("last_message_kind") val lastMessageKind: String? = null,
    @SerialName("last_message_user_id") val lastMessageUserId: String? = null,
    @SerialName("last_message_body") val lastMessageBody: String? = null,
    @SerialName("unread_count") val unreadCount: Long = 0,
    /** Unread messages that @mention you. */
    @SerialName("unread_mentions") val unreadMentions: Long = 0,
    @SerialName("dm_status") val dmStatus: String = "accepted",
    @SerialName("requested_by") val requestedBy: String? = null,
    /** For a channel: the gang it belongs to. */
    @SerialName("parent_id") val parentId: String? = null,
    val announcements: Boolean = false,
    @SerialName("message_permission") val messagePermission: String = "everyone",
) {
    val isChannel get() = parentId != null
    val channelTitle get() = if (announcements) name else "#$name"
    fun isRequestFor(myId: String) = isDm && dmStatus == "pending" && requestedBy != myId
    val isDm get() = kind == "dm"
    val isMuted get() = mutedUntil?.let { parseInstant(it).isAfter(Instant.now()) } ?: false
    fun toGroup() = Group(
        id = id, name = name, icon = emoji, inviteCode = inviteCode, createdBy = createdBy, photoUrl = photoUrl, kind = kind,
        dmStatus = dmStatus, requestedBy = requestedBy, messagePermission = messagePermission, parentId = parentId, announcements = announcements,
    )
}

/** One line of the home list. A gang's stands for its channels too. */
data class HomeChat(
    /** The gang or DM, with the unread counts of all its channels and the last message of whichever is newest. */
    val summary: Conversation,
    /** Where that last message is: the gang itself, or a channel. */
    val newest: Conversation,
    /** The gang (or DM) and its channels, as they are. */
    val parts: List<Conversation>,
    /** Everything unread is in something you muted. */
    val quiet: Boolean,
)

/**
 * How far you've read a chat, kept on this phone. With read receipts off the server isn't told, so its count would
 * never go down. [unread] and [mentions] are what the server counted for the messages up to [upto].
 */
@Serializable
data class LocalRead(val upto: Long, val unread: Long = 0, val mentions: Long = 0)

/** What's really unread, and [reads] brought up to date with what the server says now. */
fun List<Conversation>.withLocalReads(reads: Map<String, LocalRead>): Pair<List<Conversation>, Map<String, LocalRead>> {
    val now = reads.toMutableMap()
    val list = map { c ->
        val r = reads[c.id] ?: return@map c
        when {
            // Nothing new since.
            (c.lastMessageId ?: 0) <= r.upto -> {
                now[c.id] = r.copy(unread = c.unreadCount, mentions = c.unreadMentions)
                c.copy(unreadCount = 0, unreadMentions = 0)
            }
            // The server knows more than this phone: read on another one, or receipts are back on.
            c.unreadCount < r.unread -> { now -= c.id; c }
            else -> c.copy(unreadCount = c.unreadCount - r.unread, unreadMentions = (c.unreadMentions - r.mentions).coerceAtLeast(0))
        }
    }
    return list to now
}

/** Folds channels into their gangs, most recently active first. */
fun List<Conversation>.homeChats(): List<HomeChat> {
    val channels = filter { it.isChannel }.groupBy { it.parentId }
    fun at(c: Conversation) = c.lastMessageAt?.let(::parseInstant) ?: Instant.EPOCH
    return filterNot { it.isChannel }.map { top ->
        val parts = listOf(top) + channels[top.id].orEmpty()
        // A channel nobody has written in yet isn't news.
        val newest = parts.filter { it === top || it.lastMessageId != null }.maxBy(::at)
        val loud = parts.filterNot { it.isMuted }.sumOf { it.unreadCount }
        HomeChat(
            summary = top.copy(
                unreadCount = if (loud > 0) loud else parts.sumOf { it.unreadCount }, unreadMentions = parts.sumOf { it.unreadMentions },
                lastMessageId = newest.lastMessageId, lastMessageAt = newest.lastMessageAt, lastMessageKind = newest.lastMessageKind,
                lastMessageUserId = newest.lastMessageUserId, lastMessageBody = newest.lastMessageBody,
            ),
            newest = newest, parts = parts, quiet = loud == 0L,
        )
    }.sortedByDescending { at(it.newest) }
}

@Serializable
data class CallRow(
    val id: String,
    @SerialName("group_id") val groupId: String,
    @SerialName("started_by") val startedBy: String,
    val video: Boolean = false,
    @SerialName("started_at") val startedAt: String,
    @SerialName("ended_at") val endedAt: String? = null,
    @SerialName("answered_at") val answeredAt: String? = null,
)

// --- what's inside the encryption -------------------------------------------

/** An encrypted attachment: the blob in the `chat-media` bucket plus the key to open it. */
@Serializable
data class MediaRef(
    val path: String,
    val key: String,
    val sha256: String,
    val mime: String,
    val name: String? = null,
    val size: Long = 0,
    val w: Int? = null,
    val h: Int? = null,
    /** A ~24px JPEG, base64, shown blurred while the real image downloads. */
    val thumb: String? = null,
)

/** What makes an audio attachment a voice note: its length and loudness bars (see core's Waveform). */
@Serializable
data class VoiceInfo(@SerialName("ms") val durationMs: Long, val wave: String = "")

@Serializable
data class PollInfo(val question: String, val options: List<String>, val multiple: Boolean = false)

/**
 * A GIF or sticker picked from GIPHY. GIPHY's rules are that it's shown from their address and not
 * copied, so the message carries the address.
 */
@Serializable
data class GifInfo(val url: String, val w: Int? = null, val h: Int? = null, val sticker: Boolean? = null) {
    /** Only GIPHY's own files are ever loaded, so nobody can send an address that tells them who looked. */
    val isGiphy: Boolean get() = GIPHY.matches(url)

    private companion object {
        val GIPHY = Regex("""https://(media\d*|i)\.giphy\.com/[^\s\\]*""")
    }
}

/**
 * A photo each person can open once. Opening it is recorded like a poll vote (one small encrypted row per person:
 * picks [0]), so everyone's devices know. There's no blurred preview, and the file goes once everybody has opened it.
 */
@Serializable
data class OnceInfo(val media: MediaRef, val text: String? = null) {
    companion object {
        const val FALLBACK = "📷 View-once photo. Update gng to open it."
        const val DAYS = 14L
    }
}

/** What can still be done with a view-once photo. */
sealed interface OnceState {
    data object Ready : OnceState
    data object Opened : OnceState
    data object Expired : OnceState
    /** One I sent: how many of the others opened it. */
    data class Mine(val opened: Int, val of: Int) : OnceState
}

/** [members]: everyone in the chat. [votes]: who opened it. */
fun onceState(m: ChatMessage, myId: String, members: Collection<String>, votes: Set<String>, now: Instant = Instant.now()): OnceState {
    val others = members.filter { it != m.userId }
    return when {
        m.userId == myId -> OnceState.Mine(others.count { it in votes }, others.size)
        myId in votes -> OnceState.Opened
        m.createdAt.isBefore(now.minusSeconds(OnceInfo.DAYS * 86_400)) -> OnceState.Expired
        else -> OnceState.Ready
    }
}

/** Whether the photo I sent can go from the server: everybody has opened it, or nobody can any more. */
fun onceDone(m: ChatMessage, members: Collection<String>, votes: Set<String>, now: Instant = Instant.now()): Boolean {
    val others = members.filter { it != m.userId }
    return (others.isNotEmpty() && others.all { it in votes }) || m.createdAt.isBefore(now.minusSeconds(OnceInfo.DAYS * 86_400))
}

/** A copy of a file I'm sending, kept by gng until it's uploaded: [path] on this phone. */
@Serializable
data class Outgoing(
    val path: String, val name: String, val mime: String, val caption: String? = null, val once: Boolean = false, val sticker: Boolean = false,
    /** One to send as it is, even if it's a picture. */
    val asFile: Boolean = false,
    val w: Int? = null, val h: Int? = null,
) {
    /** A big video stays where it is: then this is its address in the gallery. */
    val uri: Uri get() = if (path.startsWith("content:")) Uri.parse(path) else Uri.fromFile(File(path))
    val isImage get() = mime.startsWith("image/")
    val isVideo get() = mime.startsWith("video/")
    /** Kinds of picture that are more than a photo, and are sent as they are. */
    private val isMoving get() = "gif" in mime || "svg" in mime
    /** Whether it arrives as a photo in the chat. */
    val asPhoto get() = isImage && (!asFile || !isMoving)
}

@Serializable
data class Payload(
    /** text | image | file | sticker | reaction, or locally: event | locked | legacy */
    val t: String,
    val text: String? = null,
    @SerialName("reply_to") val replyTo: Long? = null,
    @SerialName("reply_user") val replyUser: String? = null,
    @SerialName("reply_text") val replyText: String? = null,
    val media: MediaRef? = null,
    /** User ids @mentioned in [text]; each appears in the text as "@" + their display name. */
    val mentions: List<String>? = null,
    /** Set on this phone (never sent): the sender changed it after sending. */
    val edited: Boolean? = null,
    /** The message tags everyone (@all). */
    val all: Boolean? = null,
    /** A poll. [t] is still "text", with the poll written out in [text], so older versions show something readable. */
    val poll: PollInfo? = null,
    /** A voice note. [t] is still "file", so older versions show an audio file they can open. */
    val voice: VoiceInfo? = null,
    /** A GIF from GIPHY. [t] is still "text", with a link to it in [text], for older versions. */
    val gif: GifInfo? = null,
    /** A view-once photo. [t] is still "text", saying so, for older versions. */
    val once: OnceInfo? = null,
    /** A video that plays in the chat. [t] is still "file", so older versions can open it in another app. */
    val video: VideoInfo? = null,
    /** What the first link in [text] leads to. */
    val link: LinkInfo? = null,
    /** Sent on from another chat. */
    @SerialName("fwd") val forwarded: Boolean? = null,
    /** Only on this phone, never sent: the file of a message I'm sending, until it's uploaded. */
    val outgoing: Outgoing? = null,
) {
    val isDeleted get() = t == "deleted"
    fun mentions(userId: String) = mentions?.contains(userId) == true

    /** What searching a chat looks through; null if there's nothing readable here. */
    fun searchText(): String? = when (t) {
        "locked", "deleted", "sticker" -> null
        "file" -> if (voice != null || video != null) null else media?.name
        else -> text.takeIf { gif == null && once == null } // captions, and for polls the question and every option
    }

    /** One line for previews, notifications and reply quotes. */
    fun preview(): String = if (outgoing?.once == true) "📷 View-once photo" else when (t) {
        "image" -> "📷 Photo" + (text?.let { " · $it" } ?: "")
        "file" -> if (voice != null) "🎤 Voice message (${Waveform.clock(voice.durationMs)})" else if (video != null) "🎥 Video (${Waveform.clock(video.durationMs)})" else "📎 ${media?.name ?: outgoing?.name ?: "File"}"
        "sticker" -> "Sticker"
        "locked" -> "🔒 Message (waiting to unlock)"
        "deleted" -> "This message was deleted"
        else -> once?.let { "📷 View-once photo" } ?: gif?.let { if (it.sticker == true) "Sticker" else "🎞️ GIF" } ?: poll?.let { "📊 ${it.question}" } ?: text.orEmpty()
    }
}

// --- what the UI shows ---------------------------------------------------------

enum class SendState { Sending, Sent, Failed }

data class ChatMessage(
    /** Server id, or a negative local id while it's still sending. */
    val id: Long,
    val clientId: String?,
    val groupId: String,
    val userId: String?,
    val kind: String,
    val createdAt: Instant,
    val payload: Payload,
    val refId: String? = null,
    val state: SendState = SendState.Sent,
) {
    val isUserMessage get() = kind == "text"
    val isPending get() = id < 0
}
