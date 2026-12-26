package com.gng.app.data

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Something shared to gng from another app. */
data class SharedContent(
    val text: String? = null, val files: List<Uri> = emptyList(),
    /** A photo from gng's camera: [text] is its caption, and it can be for looking at once. */
    val photo: Boolean = false, val once: Boolean = false,
) {
    val isEmpty get() = text.isNullOrBlank() && files.isEmpty()
}

/** Whether a message can go to another chat. Not view-once photos, and nothing this phone couldn't read. */
val ChatMessage.canForward: Boolean
    get() = isUserMessage && !isPending && payload.once == null && payload.t in setOf("text", "legacy", "image", "file", "sticker")

/** What's left of a message in another chat: not who it answered or tagged. */
fun Payload.toForward(): Payload = copy(
    t = if (t == "legacy") "text" else t, replyTo = null, replyUser = null, replyText = null, mentions = null, edited = null, all = null, forwarded = true,
)

/** Sends to chats that aren't open: forwarding, and sharing from other apps. Carries on when you leave the screen. */
class Outbox(
    private val context: Context,
    private val chat: ChatRepository,
    private val media: MediaRepository,
    private val myId: () -> String?,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val videos = Videos(context)

    /** [onDone] gets what to tell the person. */
    fun forward(m: ChatMessage, to: List<String>, onDone: (String) -> Unit) = each(to, onDone) { group -> listOf(m.payload.toForward().uploadedTo(group)) }

    fun share(content: SharedContent, to: List<String>, onDone: (String) -> Unit) = each(to, onDone) { group ->
        if (content.photo) return@each content.files.take(1).map { photo(group, it, content.text?.trim().orEmpty(), content.once) }
        content.files.take(10).map { attachment(group, it) } +
            listOfNotNull(content.text?.trim()?.take(MAX_TEXT)?.ifEmpty { null }?.let { Payload("text", text = it) })
    }

    private fun each(to: List<String>, onDone: (String) -> Unit, build: suspend (String) -> List<Payload>) {
        val me = myId() ?: return
        scope.launch {
            var failure: Throwable? = null
            val sent = to.count { group ->
                runCatching { build(group).forEach { chat.send(chat.draft(group, me, it), me) } }.onFailure { failure = it }.isSuccess
            }
            val message = when {
                sent == to.size -> if (sent == 1) "Sent" else "Sent to $sent chats"
                sent > 0 -> "Sent to $sent of ${to.size} chats"
                else -> failure?.message?.lineSequence()?.first()?.take(120) ?: "Couldn't send that"
            }
            withContext(Dispatchers.Main) { onDone(message) }
        }
    }

    /** Files belong to one chat, so another one gets its own copy, with a new key. */
    private suspend fun Payload.uploadedTo(group: String): Payload {
        val ref = media ?: return this
        val bytes = this@Outbox.media.file(ref).readBytes()
        val again = if (t == "sticker") this@Outbox.media.uploadSticker(group, bytes) else this@Outbox.media.upload(group, bytes, ref.mime, ref.name, ref.w, ref.h, ref.thumb)
        val poster = video?.poster?.let { p -> this@Outbox.media.upload(group, this@Outbox.media.file(p).readBytes(), p.mime, p.name, p.w, p.h, p.thumb) }
        return copy(media = again, video = video?.copy(poster = poster))
    }

    /** One photo with a caption. One to be seen once is never kept here, and has no thumbnail that could be. */
    suspend fun photo(group: String, uri: Uri, caption: String, once: Boolean, base: Payload = Payload("image")): Payload {
        val image = media.prepareImage(media.read(uri).bytes)
        val ref = media.upload(group, image.bytes, "image/jpeg", "photo.jpg", image.width, image.height, image.thumb.takeUnless { once })
        if (!once) return base.copy(media = ref, text = caption.ifBlank { null })
        media.forget(ref)
        return base.copy(t = "text", text = OnceInfo.FALLBACK, once = OnceInfo(ref, caption.ifBlank { null }))
    }

    /** A photo, a video or any other file, uploaded and ready to send. */
    suspend fun attachment(group: String, uri: Uri, base: Payload = Payload("file")): Payload {
        val mime = context.contentResolver.getType(uri).orEmpty()
        if (mime.startsWith("video/")) return video(group, uri, base)
        val picked = media.read(uri)
        if (picked.mime.startsWith("image/") && "gif" !in picked.mime && "svg" !in picked.mime) {
            val image = media.prepareImage(picked.bytes)
            return base.copy(t = "image", media = media.upload(group, image.bytes, "image/jpeg", picked.name, image.width, image.height, image.thumb))
        }
        return base.copy(t = "file", media = media.upload(group, picked.bytes, picked.mime, picked.name))
    }

    private suspend fun video(group: String, uri: Uri, base: Payload): Payload {
        val v = videos.prepare(uri)
        val poster = v.poster.takeIf { it.isNotEmpty() }?.let { media.prepareImage(it) }
        return base.copy(
            t = "file", media = media.upload(group, v.bytes, v.mime, "Video.mp4", v.width, v.height, poster?.thumb),
            video = VideoInfo(v.durationMs, poster?.let { media.upload(group, it.bytes, "image/jpeg", "poster.jpg", it.width, it.height, it.thumb) }),
        )
    }

    private companion object { const val MAX_TEXT = 8_000 }
}
