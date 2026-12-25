package com.gng.app.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import java.io.File

/** A finished recording, still only on this phone. */
class VoiceClip(val file: File, val durationMs: Long, val levels: List<Int>)

/**
 * Records one voice note at a time into the cache folder. Needs the microphone permission.
 * Call [sample] regularly while recording: it returns how loud it is now and builds the waveform.
 */
class VoiceRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var startedAt = 0L
    private val levels = mutableListOf<Int>()
    private val audio = context.getSystemService(AudioManager::class.java)
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
        )
        .build()

    val elapsedMs: Long get() = if (recorder == null) 0 else SystemClock.elapsedRealtime() - startedAt

    fun start() {
        check(recorder == null) { "Already recording" }
        val dir = File(context.cacheDir, "voice").apply { mkdirs() }
        val target = File(dir, "${System.currentTimeMillis()}.m4a")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
        try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioChannels(1)
            r.setAudioSamplingRate(44_100)
            r.setAudioEncodingBitRate(48_000)
            r.setOutputFile(target.path)
            r.prepare()
            r.start()
        } catch (e: Exception) {
            r.release()
            target.delete()
            throw IllegalStateException("Couldn't use the microphone", e)
        }
        // Music pauses while you talk.
        audio.requestAudioFocus(focus)
        recorder = r
        file = target
        levels.clear()
        startedAt = SystemClock.elapsedRealtime()
    }

    fun sample(): Int {
        val level = runCatching { recorder?.maxAmplitude ?: 0 }.getOrDefault(0)
        levels += level
        return level
    }

    /** Ends the recording. Null if nothing was being recorded or it's too short to be meant. */
    fun stop(): VoiceClip? {
        val r = recorder ?: return null
        val target = file ?: return null
        val duration = elapsedMs
        recorder = null
        file = null
        // stop() throws if no sound was captured at all.
        val ok = runCatching { r.stop() }.isSuccess
        r.release()
        audio.abandonAudioFocusRequest(focus)
        if (!ok || duration < MIN_MS) {
            target.delete()
            return null
        }
        return VoiceClip(target, duration, levels.toList())
    }

    fun cancel() {
        stop()?.file?.delete()
    }

    companion object {
        const val MAX_MS = 5 * 60_000L
        private const val MIN_MS = 500L
    }
}
