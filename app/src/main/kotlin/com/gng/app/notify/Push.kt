package com.gng.app.notify

import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.async
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import com.gng.app.AppContainer
import com.gng.app.BuildConfig
import com.gng.app.call.CallActivity
import com.gng.app.container
import com.gng.app.data.CallRow
import com.gng.app.update.AutoUpdate
import com.gng.app.data.ChatMessage
import com.gng.app.data.Hush
import com.gng.app.data.MessageRow
import com.gng.app.data.Payload
import com.gng.app.data.ReactionRow
import com.gng.app.data.IST
import com.gng.app.data.parseInstant
import com.gng.core.hhmm
import com.gng.core.Reminders
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant

/** Keeps this phone's FCM token on the server while push is switched on, and off it otherwise. */
class PushRegistry(private val context: Context, private val client: SupabaseClient) {
    val available: Boolean
        get() = BuildConfig.HAS_FIREBASE && FirebaseApp.getApps(context).isNotEmpty()

    suspend fun sync(enabled: Boolean) {
        if (!available) return
        runCatching {
            if (enabled) register(FirebaseMessaging.getInstance().token.await()) else unregister()
        }
    }

    suspend fun register(token: String) {
        client.from("device_tokens").upsert(TokenRow(token, "android", java.time.Instant.now().toString())) {
            onConflict = "token"
        }
    }

    suspend fun token(): String? = if (available) withTimeoutOrNull(2_000) { runCatching { FirebaseMessaging.getInstance().token.await() }.getOrNull() } else null

    /** Throws if the server couldn't be told. */
    suspend fun unregister() {
        if (!available) return
        remove(client, FirebaseMessaging.getInstance().token.await())
        runCatching { FirebaseMessaging.getInstance().deleteToken().await() }
    }

    companion object {
        suspend fun remove(client: SupabaseClient, token: String) { client.from("device_tokens").delete { filter { eq("token", token) } } }
    }

    @Serializable
    private data class TokenRow(val token: String, val platform: String, @SerialName("updated_at") val updatedAt: String)
}

/**
 * Turns "something happened" into a notification. The server can't read messages, so a push
 * carries the encrypted message (plus names and unread counts, which aren't secret) and the phone
 * decrypts it and writes the notification itself. Everything needed usually arrives in the push and
 * the epoch key is cached on the phone, so nothing waits on the network before the notification shows.
 */
class Inbox(private val c: AppContainer) {
    /** Conversation currently on screen, so we don't notify about what you're already looking at. */
    @Volatile var openConversation: String? = null

    suspend fun onMessage(data: Map<String, String>) {
        val groupId = data["group_id"] ?: return
        val messageId = data["message_id"]?.toLongOrNull() ?: return
        val me = c.auth.awaitUserId() ?: return
        // What came with the push is shown first; only what needs the server waits for a renewed login.
        val m = fromPush(data, groupId, messageId, me) ?: run { c.auth.ensureFresh(); c.chat.fetchOne(messageId, me) } ?: return
        // Already decrypted: keep it, so the chat opens with it instantly.
        if (m.payload.t != "locked") c.chat.remember(m)
        // A message request from someone outside your gangs: no receipts until you accept.
        val isRequest = data["request_from"]?.let { it != me } == true
        try {
            if (m.userId == me) return
            if (openConversation == groupId && c.foreground) return
            if (!c.settings.push.first()) return
            // Read on another screen already (the server counts nothing unread): nothing to tell you.
            if (data["unread"] == "0") return

            val conversation = c.chat.cachedConversations()?.firstOrNull { it.id == groupId }
            val taggedMe = m.payload.mentions(me) || data["mentions"]?.split(',')?.contains(me) == true
            // Muted chats stay quiet, unless someone tags you. (The server already skips them; this covers old servers.)
            if (conversation?.isMuted == true && !taggedMe) return
            if (hushed(groupId)) return
            val members = c.chat.cachedMembers(groupId).orEmpty().associate { it.userId to it.profiles }
            val senderName = data["sender_name"] ?: m.userId?.let { uid ->
                members[uid]?.displayName ?: runCatching { c.profiles.get(uid)?.displayName }.getOrNull()
            }
            val myName = members[me]?.displayName ?: "You"
            val isDm = data["group_kind"]?.let { it == "dm" } ?: (conversation?.isDm == true)
            val title = when {
                isRequest -> "Message request · ${senderName ?: "someone new"}"
                isDm -> senderName ?: "Direct message"
                else -> data["group_name"] ?: conversation?.name ?: "gng"
            }
            val previews = c.settings.previews.first()
            val text = when {
                !previews -> if (taggedMe) "You were mentioned" else "New message"
                m.payload.t == "event" -> m.payload.text.orEmpty()
                else -> m.payload.preview()
            }
            val shownSender = when {
                m.userId == null -> "gng"
                previews -> (senderName ?: "Someone") + if (taggedMe && !isDm) " mentioned you" else ""
                else -> "Someone"
            }
            // Faces and the chat's picture, like a real messenger: loaded side by side, never holding things up for long.
            val senderProfile = m.userId?.let { members[it] ?: c.chat.cachedProfile(it) }
            val (senderIcon, chatIcon) = coroutineScope {
                val sender = async { m.userId?.let { NotificationArt.avatar(c.appContext, senderName ?: "?", senderProfile?.avatarUrl, it) } }
                val chat = async { if (isDm) null else NotificationArt.avatar(c.appContext, title, conversation?.photoUrl, groupId) }
                sender.await().let { it to (chat.await() ?: it) }
            }
            // Old messages arriving late (phone was off) show up, but quietly.
            val stale = java.time.Duration.between(m.createdAt, Instant.now()).toMinutes() > 10
            fun post(image: android.net.Uri?, replace: Boolean) = c.notifier.showMessage(
                groupId, title, isDm, shownSender, text, messageId, myName,
                unread = data["unread"]?.toIntOrNull(),
                totalUnread = data["unread_total"]?.toIntOrNull(),
                unreadChats = data["unread_chats"]?.toIntOrNull(),
                senderKey = m.userId, senderIcon = senderIcon, chatIcon = chatIcon, image = image,
                sentAt = m.createdAt.toEpochMilli(), silent = stale || replace, replaceLast = replace,
            )
            post(null, replace = false)
            // A photo: once it's downloaded, put it right in the notification (quietly; it already rang).
            (if (m.payload.t == "image") m.payload.media else m.payload.video?.poster)?.takeIf { previews && it.size in 1..4_000_000 }?.let { ref ->
                withTimeoutOrNull(5_000) { runCatching { NotificationArt.imageUri(c.appContext, c.media.file(ref)) }.getOrNull() }
                    ?.let { post(it, replace = true) }
            }
        } finally {
            // We've got it, so the sender can see "Delivered". After the notification, not before.
            if (!isRequest) runCatching { c.auth.ensureFresh(); c.chat.markSeen(groupId, messageId, null) }
        }
    }

    /** True for a hidden chat, after saying as much as may be said about it. */
    private suspend fun hushed(groupId: String, say: String? = "New message"): Boolean = when (c.hidden.hush(groupId)) {
        Hush.None -> false
        Hush.Nameless -> true.also { say?.let(c.notifier::showNameless) }
        Hush.Silent -> true
    }

    /** Decrypts the message carried in the push itself, if it fit. */
    private suspend fun fromPush(data: Map<String, String>, groupId: String, messageId: Long, me: String): ChatMessage? {
        val kind = data["kind"] ?: return null
        val hasBody = kind != "text" && data["body"] != null
        val hasCiphertext = kind == "text" && data["ciphertext"] != null && data["epoch"] != null
        if (!hasBody && !hasCiphertext) return null
        val row = MessageRow(
            id = messageId, groupId = groupId, userId = data["user_id"], body = data["body"], kind = kind,
            refId = data["ref_id"], epoch = data["epoch"]?.toIntOrNull(), ciphertext = data["ciphertext"],
            clientId = data["client_id"], createdAt = data["created_at"]?.takeIf { it.isNotBlank() } ?: Instant.now().toString(),
        )
        return runCatching { c.chat.decrypt(row, me) }.getOrNull()
    }

    /** "Aman reacted ❤️ to "see you at 6"", added to that chat's notification. */
    suspend fun onReaction(data: Map<String, String>) {
        val groupId = data["group_id"] ?: return
        val messageId = data["message_id"]?.toLongOrNull() ?: return
        val reactor = data["user_id"] ?: return
        val me = c.auth.awaitUserId() ?: return
        if (reactor == me || (openConversation == groupId && c.foreground) || !c.settings.push.first()) return
        val row = ReactionRow(messageId, reactor, groupId, data["epoch"]?.toIntOrNull(), data["ciphertext"])
        val emoji = c.chat.openReaction(row, me) ?: return
        if (hushed(groupId, say = null)) return
        val members = c.chat.cachedMembers(groupId).orEmpty().associate { it.userId to it.profiles }
        val name = data["sender_name"] ?: members[reactor]?.displayName ?: "Someone"
        val isDm = data["group_kind"] == "dm"
        val title = if (isDm) name else data["group_name"] ?: "gng"
        val quoted = c.chat.cachedMessage(messageId)?.payload?.preview()?.take(60)
        val text = when {
            !c.settings.previews.first() -> "Reacted to your message"
            quoted.isNullOrBlank() -> "Reacted $emoji to your message"
            else -> "Reacted $emoji to \u201c$quoted\u201d"
        }
        c.notifier.showMessage(
            groupId, title, isDm, name, text, 0, members[me]?.displayName ?: "You",
            counts = false,
        )
    }

    /** A call ended. If nobody picked up (and it wasn't you calling), "Missed call from Aman". */
    suspend fun onCallEnded(data: Map<String, String>) {
        val callId = data["call_id"] ?: return
        val answeredHere = c.calls.wasInCall(callId)
        c.calls.remoteEnded(callId)
        if (data["missed"] != "true" || answeredHere) return
        val me = c.auth.awaitUserId() ?: return
        val groupId = data["group_id"] ?: return
        if (data["started_by"] == me || !c.settings.push.first() || hushed(groupId, "Missed call")) return
        val isDm = data["group_kind"] != "gang"
        val caller = data["sender_name"] ?: "Someone"
        c.notifier.showMissedCall(groupId, callId, caller, if (isDm) null else data["group_name"], data["video"] == "true")
    }

    /** A plan you're in on starts soon, or there's an exam tomorrow. */
    suspend fun onReminder(data: Map<String, String>) {
        val groupId = data["group_id"] ?: return
        val refId = data["ref_id"] ?: return
        val title = data["title"] ?: return
        if (c.auth.awaitUserId() == null || !c.settings.push.first() || !c.settings.reminders.first() || hushed(groupId, "Reminder")) return
        val type = data["event_type"].orEmpty()
        val reminder = if (data["reminder"] == "plan") {
            val at = data["at"]?.let { runCatching { parseInstant(it) }.getOrNull() } ?: return
            Reminders.plan(type, title, data["place"], at, Instant.now()) ?: return
        } else {
            Reminders.exam(type, title)
        }
        c.notifier.showReminder(groupId, refId, reminder.title, reminder.text, data["group_name"])
    }

    /** Someone in the gang is bored, and I'm not in class. Replying goes to the gang's chat. */
    suspend fun onBored(data: Map<String, String>) {
        val groupId = data["group_id"] ?: return
        val who = data["user_id"] ?: return
        val until = data["free_until"]?.let { runCatching { parseInstant(it) }.getOrNull() } ?: return
        val me = c.auth.awaitUserId() ?: return
        if (who == me || until.isBefore(Instant.now()) || !c.settings.push.first() || hushed(groupId)) return
        val members = c.chat.cachedMembers(groupId).orEmpty().associate { it.userId to it.profiles }
        val name = data["sender_name"] ?: members[who]?.displayName ?: "Someone"
        c.notifier.showMessage(
            groupId, data["group_name"] ?: "gng", false, name, "I'm bored, and free until ${until.atZone(IST).toLocalTime().hhmm()}. Anyone up for something?",
            0, members[me]?.displayName ?: "You", counts = false,
        )
    }

    /** Sundays: what I owe the gang. */
    suspend fun onSettle(data: Map<String, String>) {
        val groupId = data["group_id"] ?: return
        val amount = data["amount"] ?: return
        if (c.auth.awaitUserId() == null || !c.settings.push.first() || !c.settings.reminders.first() || hushed(groupId, say = null)) return
        c.notifier.showReminder(groupId, "settle:$groupId", "Settle up?", "You owe $amount", data["group_name"])
    }

    /** Someone joined a chat or got a new phone: wrap the older keys for them so they can read the history. */
    suspend fun onShareKeys() {
        val me = c.auth.awaitUserId() ?: return
        runCatching { c.auth.ensureFresh(); c.e2ee.shareHistory(me) }
    }

    /** [callerName], [groupName], [isDm]: from the push, so the phone rings without looking anything up. */
    suspend fun onCall(call: CallRow, callerName: String? = null, groupName: String? = null, isDm: Boolean? = null) {
        val me = c.auth.awaitUserId() ?: return
        if (call.startedBy == me || call.endedAt != null) return
        val hush = c.hidden.hush(call.groupId)
        // Rings for them, not here: a ringing phone with a name on it isn't hidden.
        if (hush == Hush.Silent && !c.hidden.unlocked.value) return
        if (hush == Hush.Nameless && !c.hidden.unlocked.value) {
            // Declining or leaving a gang's call mustn't end it for the others, so that has to be right even here.
            val twoOfUs = isDm ?: (c.chat.cachedConversations()?.firstOrNull { it.id == call.groupId }?.isDm == true)
            if (!c.calls.ring(call, "gng", "Someone on gng", isDm = twoOfUs)) return
            if (c.foreground) c.appContext.startActivity(CallActivity.intent(c.appContext, call.id, CallActivity.ACTION_SHOW))
            else c.notifier.showIncomingCall(call.id, "Someone on gng", "Someone on gng", call.video)
            return
        }
        val conversation = if (isDm == null || (!isDm && groupName == null)) {
            (c.chat.cachedConversations() ?: runCatching { c.chat.conversations() }.getOrNull())?.firstOrNull { it.id == call.groupId }
        } else {
            null
        }
        // Cached names first, so the phone starts ringing without waiting on the network.
        val caller = callerName
            ?: c.chat.cachedMembers(call.groupId)?.firstOrNull { it.userId == call.startedBy }?.profiles?.displayName
            ?: runCatching { c.profiles.get(call.startedBy)?.displayName }.getOrNull()
            ?: "Someone"
        val dm = isDm ?: (conversation?.isDm != false)
        val title = if (dm) caller else groupName ?: conversation?.name ?: caller
        if (!c.calls.ring(call, title, caller, isDm = dm)) return
        if (c.foreground) {
            // App is open: go straight to the ringing screen.
            c.appContext.startActivity(CallActivity.intent(c.appContext, call.id, CallActivity.ACTION_SHOW))
        } else {
            c.notifier.showIncomingCall(call.id, title, caller, call.video)
        }
    }
}

class PushService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        scope.launch {
            val c = applicationContext.container
            if (c.auth.awaitUserId() != null && c.settings.push.first()) runCatching { c.auth.ensureFresh(); c.push.register(token) }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val c = applicationContext.container
        val data = message.data
        // We have roughly ten seconds here; everything below normally takes a fraction of that.
        runBlocking {
            withTimeoutOrNull(9_000) {
                runCatching {
                    when (data["type"]) {
                        "message" -> c.inbox.onMessage(data)
                        "reaction" -> c.inbox.onReaction(data)
                        "reminder" -> c.inbox.onReminder(data)
                        "bored" -> c.inbox.onBored(data)
                        "settle" -> c.inbox.onSettle(data)
                        "share_keys" -> c.inbox.onShareKeys()
                        // A new version was just released: fetch and install it in the background.
                        "update" -> AutoUpdate.runNow(applicationContext)
                        "call" -> c.inbox.onCall(
                            CallRow(
                                id = data["call_id"] ?: return@runCatching,
                                groupId = data["group_id"] ?: return@runCatching,
                                startedBy = data["started_by"] ?: return@runCatching,
                                video = data["video"] == "true",
                                startedAt = data["started_at"] ?: java.time.Instant.now().toString(),
                            ),
                            callerName = data["sender_name"],
                            groupName = data["group_name"],
                            isDm = data["group_kind"]?.let { it == "dm" },
                        )
                        "call_end" -> c.inbox.onCallEnded(data)
                    }
                }
            }
        }
    }
}

/** Reply / mark read / decline / hang up, straight from a notification. */
class NotificationActions : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val c = context.container
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (intent.action == REPLY || intent.action == MARK_READ) c.auth.ensureFresh()
                when (intent.action) {
                    REPLY -> reply(c, intent)
                    MARK_READ -> {
                        val groupId = intent.getStringExtra(EXTRA_GROUP) ?: return@launch
                        val lastId = intent.getLongExtra(EXTRA_LAST_ID, 0)
                        runCatching { c.chat.markRead(groupId, lastId, c.settings.readReceipts.first()) }
                        c.notifier.clearConversation(groupId)
                    }
                    DECLINE_CALL -> intent.getStringExtra(EXTRA_CALL)?.let { c.calls.decline(it) }
                    HANG_UP -> c.calls.hangUp()
                }
            } finally {
                pending.finish()
            }
        }
    }

    private suspend fun reply(c: AppContainer, intent: Intent) {
        val groupId = intent.getStringExtra(EXTRA_GROUP) ?: return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_TEXT)?.toString()?.trim()
        if (text.isNullOrEmpty()) return
        val me = c.auth.awaitUserId() ?: return
        val lastId = intent.getLongExtra(EXTRA_LAST_ID, 0)
        val draft = c.chat.draft(groupId, me, Payload("text", text = text))
        // Android gives this about ten seconds.
        val sent = withTimeoutOrNull(7_000) { c.outbox.deliver(draft, me) } == true
        if (sent) withTimeoutOrNull(2_000) { runCatching { c.chat.markRead(groupId, lastId, c.settings.readReceipts.first()) } }
        else SendLater.enqueue(c.appContext, draft.id)
        // Hidden since that notification: it's gone, and its name with it.
        if (c.hidden.hush(groupId) != Hush.None) return
        val conversation = c.chat.cachedConversations()?.firstOrNull { it.id == groupId }
        val members = c.chat.cachedMembers(groupId).orEmpty()
        val myName = members.firstOrNull { it.userId == me }?.profiles?.displayName ?: "You"
        val isDm = conversation?.isDm == true
        val title = conversation?.let { v -> if (isDm) members.firstOrNull { it.userId != me }?.profiles?.displayName ?: "Direct message" else v.name } ?: "gng"
        c.notifier.appendMyReply(groupId, title, isDm, myName, if (sent) text else "Not sent yet, waiting for a connection: $text")
    }

    companion object {
        const val REPLY = "com.gng.app.REPLY"
        const val MARK_READ = "com.gng.app.MARK_READ"
        const val DECLINE_CALL = "com.gng.app.DECLINE_CALL"
        const val HANG_UP = "com.gng.app.HANG_UP"
        const val KEY_TEXT = "text"
        const val EXTRA_GROUP = "group_id"
        const val EXTRA_LAST_ID = "last_id"
        const val EXTRA_CALL = "call_id"
    }
}
