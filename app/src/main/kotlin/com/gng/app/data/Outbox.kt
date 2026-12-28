package com.gng.app.data

import android.content.Context
import android.net.Uri
import android.util.Log
import com.gng.app.ui.friendly
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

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

/**
 * Everything I send goes through here, so it carries on when I leave the chat. A message is in the chat from the start:
 * a file is copied first and uploaded after, and whatever doesn't go out stays, to be tried again.
 */
class Outbox(
    private val context: Context,
    private val chat: ChatRepository,
    private val media: MediaRepository,
    private val myId: () -> String?,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val videos = Videos(context)
    private val dir get() = File(context.filesDir, "outgoing").apply { mkdirs() }
    private val jobs = ConcurrentHashMap<String, Job>()
    private val going = ConcurrentHashMap.newKeySet<String>()

    // --- messages in a chat ---------------------------------------------------------------

    fun send(group: String, payload: Payload) {
        val me = myId() ?: return
        // Undispatched: the drafts are made in the order things were sent.
        scope.launch(start = CoroutineStart.UNDISPATCHED) { start(chat.draft(group, me, payload), me) }
    }

    /** Files from other apps, or the camera. [each]: what goes with each one. [onError]: for one that can't be read. */
    fun send(group: String, files: List<Pair<Uri, Payload>>, caption: String = "", once: Boolean = false, onKept: () -> Unit = {}, onError: (String) -> Unit) {
        val me = myId() ?: return
        scope.launch {
            var kept = 0
            for ((uri, base) in files) runCatching { keep(uri, caption.trim(), once, asFile = base.t == "file") }
                .onSuccess { o ->
                    kept++
                    val t = if (o.asPhoto) "image" else "file"
                    start(chat.draft(group, me, base.copy(t = t, text = o.caption.takeUnless { once }, outgoing = o)), me)
                }
                .onFailure { withContext(Dispatchers.Main) { onError(it.friendly()) } }
            if (kept == files.size) onKept() // a camera photo may exist nowhere else
        }
    }

    /** A recording (which is moved here) or a sticker (which is copied). */
    fun send(group: String, file: File, mime: String, base: Payload, sticker: Boolean = false, onError: (String) -> Unit) {
        val me = myId() ?: return
        scope.launch {
            runCatching {
                val copy = File(dir, UUID.randomUUID().toString())
                file.copyTo(copy)
                if (!sticker) file.delete()
                Outgoing(copy.path, file.name, mime, sticker = sticker, asFile = !sticker)
            }.onSuccess { start(chat.draft(group, me, base.copy(outgoing = it)), me) }
                .onFailure { withContext(Dispatchers.Main) { onError(it.friendly()) } }
        }
    }

    /** Finishes even if whoever asked for it goes away. */
    suspend fun <T> carryOn(work: suspend () -> T): T = scope.async { work() }.await()

    fun retry(m: ChatMessage) { myId()?.let { start(m, it) } }

    suspend fun discard(m: ChatMessage) {
        m.clientId?.let { jobs[it]?.cancelAndJoin() }
        chat.discard(m)
        m.payload.outgoing?.let(::drop)
    }

    private fun start(m: ChatMessage, me: String) {
        val id = m.clientId ?: return
        val job = scope.launch(start = CoroutineStart.LAZY) { deliver(m, me) }
        if (jobs.putIfAbsent(id, job) != null) return job.cancel() // it's being sent already
        job.invokeOnCompletion { jobs.remove(id, job) }
        job.start()
    }

    /** True once the server has it. */
    suspend fun deliver(m: ChatMessage, me: String): Boolean {
        if (!going.add(m.clientId ?: return false)) return false
        var now = m
        try {
            now = chat.sending(m)
            m.payload.outgoing?.let { o ->
                now = chat.sending(now.copy(payload = upload(m.groupId, m.payload, o)))
                drop(o)
            }
            chat.send(now, me)
            return true
        } catch (e: Throwable) {
            chat.failed(now, if (e is CancellationException) null else e.friendly())
            if (e is CancellationException) throw e
            Log.w("gng-send", "couldn't send", e)
            return false
        } finally {
            going.remove(m.clientId)
        }
    }

    /** A copy of our own, as the other app may only lend it to us for a moment. */
    private suspend fun keep(uri: Uri, caption: String, once: Boolean, asFile: Boolean): Outgoing = withContext(Dispatchers.IO) {
        val (name, size) = media.describe(uri)
        val mime = context.contentResolver.getType(uri) ?: MediaRepository.mimeFromName(name)
        val video = mime.startsWith("video/")
        // Videos are made smaller before they're sent. A huge one isn't worth a second copy.
        if (video && size > MAX_COPY) return@withContext Outgoing(uri.toString(), name, mime, caption.ifEmpty { null }, once)
        val limit = if (video) MAX_COPY else MAX_ATTACHMENT_BYTES
        require(size <= limit) { TOO_BIG }
        val file = File(dir, UUID.randomUUID().toString())
        try {
            (context.contentResolver.openInputStream(uri) ?: error("Couldn't read that file")).use { from -> file.outputStream().use { to ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val n = from.read(buffer)
                    if (n < 0) break
                    total += n
                    require(total <= limit) { TOO_BIG } // the size isn't always known
                    to.write(buffer, 0, n)
                }
            } }
        } catch (e: Throwable) {
            file.delete()
            throw e
        }
        val (w, h) = if (mime.startsWith("image/")) media.sizeOf(file) else null to null
        Outgoing(file.path, name, mime, caption.ifEmpty { null }, once, asFile = asFile, w = w, h = h)
    }

    private fun drop(o: Outgoing) { if (!o.path.startsWith("content:")) File(o.path).delete() }

    private suspend fun upload(group: String, draft: Payload, o: Outgoing): Payload {
        val base = draft.copy(outgoing = null, text = null)
        suspend fun bytes() = withContext(Dispatchers.IO) { File(o.path).takeIf { it.exists() }?.readBytes() ?: error("That file isn't on this phone any more") }
        return when {
            o.sticker -> base.copy(media = media.uploadSticker(group, bytes()))
            base.voice != null -> base.copy(media = media.upload(group, bytes(), "audio/mp4", "Voice message.m4a"))
            o.isVideo -> video(group, o.uri, base)
            o.asPhoto -> photo(group, o.uri, o.caption.orEmpty(), o.once, base.copy(t = "image"), o.name)
            else -> base.copy(t = "file", media = media.upload(group, bytes(), o.mime, o.name))
        }
    }

    /** Copies nothing needs any more, for example because gng was closed at the wrong moment. */
    suspend fun tidy() = withContext(Dispatchers.IO) {
        val wanted = chat.outgoingFiles()
        dir.listFiles { f -> f.path !in wanted && System.currentTimeMillis() - f.lastModified() > 86_400_000 }?.forEach { it.delete() }
    }

    fun wipe() { jobs.values.forEach { it.cancel() }; dir.deleteRecursively() }

    // --- other chats: forwarding, and sharing from other apps -----------------------------------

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
    suspend fun photo(group: String, uri: Uri, caption: String, once: Boolean, base: Payload = Payload("image"), name: String = "photo.jpg"): Payload {
        val image = media.prepareImage(media.read(uri).bytes)
        val ref = media.upload(group, image.bytes, "image/jpeg", name, image.width, image.height, image.thumb.takeUnless { once })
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

    private companion object {
        const val MAX_TEXT = 8_000
        const val MAX_COPY = 300L * 1024 * 1024
        const val TOO_BIG = "That's over 25 MB, share a Drive link instead"
    }
}
