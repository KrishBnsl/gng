package com.gng.app.data

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** What makes a file a video that plays in the chat: how long it is, and a frame to show before it does. */
@Serializable
data class VideoInfo(@SerialName("ms") val durationMs: Long, val poster: MediaRef? = null)

class PreparedVideo(val bytes: ByteArray, val mime: String, val width: Int, val height: Int, val durationMs: Long, val poster: ByteArray)

/** Phone videos are far too big to send, so they're made smaller first: H.264, which phones and browsers all play. */
class Videos(private val context: Context) {
    suspend fun prepare(uri: Uri): PreparedVideo {
        val source = withContext(Dispatchers.IO) { facts { setDataSource(context, uri) } }
        require(source.durationMs in 1..MAX_MS) { if (source.durationMs > MAX_MS) "Videos can be up to 5 minutes. Trim it first, or share a link." else "Couldn't open that video" }
        val out = File(context.cacheDir, "video-${UUID.randomUUID()}.mp4")
        try {
            shrink(uri, source, out)
            return withContext(Dispatchers.IO) {
                val made = facts { setDataSource(out.path) }
                require(out.length() in 1..MAX_ATTACHMENT_BYTES) { "That video is too big, even made smaller. Trim it first, or share a link." }
                val poster = ByteArrayOutputStream().also { made.frame?.compress(Bitmap.CompressFormat.JPEG, 78, it) }.toByteArray()
                PreparedVideo(out.readBytes(), "video/mp4", made.width, made.height, made.durationMs, poster)
            }
        } finally {
            out.delete()
        }
    }

    private class Facts(val width: Int, val height: Int, val durationMs: Long, val frame: Bitmap?)

    private fun facts(open: MediaMetadataRetriever.() -> Unit): Facts {
        val r = MediaMetadataRetriever()
        try {
            runCatching { r.open() }.getOrElse { error("Couldn't open that video") }
            fun number(key: Int) = r.extractMetadata(key)?.toLongOrNull() ?: 0
            val sideways = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180 != 0L
            val w = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH).toInt()
            val h = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT).toInt()
            require(w > 0 && h > 0) { "Couldn't open that video" }
            return Facts(if (sideways) h else w, if (sideways) w else h, number(MediaMetadataRetriever.METADATA_KEY_DURATION), r.getFrameAtTime(0))
        } finally {
            r.release()
        }
    }

    @OptIn(UnstableApi::class)
    private suspend fun shrink(uri: Uri, source: Facts, out: File) = withContext(Dispatchers.Main) {
        val bitrate = bitrateFor(source.durationMs)
        // By the short side, so upright videos get the same quality.
        val short = minOf(source.width, source.height).coerceAtMost(if (bitrate >= 1_200_000) 720 else 480)
        val height = (source.height.toLong() * short / minOf(source.width, source.height)).toInt() / 2 * 2
        suspendCancellableCoroutine { done ->
            val transformer = Transformer.Builder(context)
                .setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
                .setEncoderFactory(
                    DefaultEncoderFactory.Builder(context)
                        .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(bitrate).build())
                        .setEnableFallback(true).build(),
                )
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) { if (done.isActive) done.resume(Unit) }
                    override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                        android.util.Log.w("gng-video", "couldn't make it smaller", exportException)
                        if (done.isActive) done.resumeWithException(IllegalStateException("Couldn't prepare that video"))
                    }
                }).build()
            val item = EditedMediaItem.Builder(MediaItem.fromUri(uri)).setEffects(Effects(emptyList(), listOf(Presentation.createForHeight(height)))).build()
            val composition = Composition.Builder(EditedMediaItemSequence.Builder(item).build())
                // HDR from newer cameras looks washed out in a normal video.
                .apply { if (Build.VERSION.SDK_INT >= 29) setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL) }.build()
            done.invokeOnCancellation { android.os.Handler(android.os.Looper.getMainLooper()).post { transformer.cancel() } }
            transformer.start(composition, out.path)
        }
    }

    companion object {
        const val MAX_MS = 5 * 60_000L + 999

        /** The best quality that still fits in one attachment, up to 2.5 Mbit/s. Leaves room for sound and overshoot. */
        fun bitrateFor(durationMs: Long): Int = (20_000_000L * 8 * 1000 / durationMs.coerceAtLeast(1) - 128_000).coerceIn(350_000L, 2_500_000L).toInt()
    }
}
