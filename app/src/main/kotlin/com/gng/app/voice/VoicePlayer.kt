package com.gng.app.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.File

/** The voice note that's playing or paused. [key] says which one. */
data class VoicePlayback(val key: String, val playing: Boolean, val positionMs: Int, val durationMs: Int, val speed: Float) {
    val progress: Float get() = if (durationMs <= 0) 0f else (positionMs.toFloat() / durationMs).coerceIn(0f, 1f)
}

/** Plays one voice note at a time for the whole app; starting another stops the first. Main thread only. */
class VoicePlayer(context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val audio = context.getSystemService(AudioManager::class.java)
    private var player: MediaPlayer? = null
    private var ticker: Job? = null
    private var speed = 1f
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        // A call, or another app starting to play: pause rather than talk over it.
        .setOnAudioFocusChangeListener { change -> if (change < 0) pause() }
        .build()

    private val _state = MutableStateFlow<VoicePlayback?>(null)
    val state: StateFlow<VoicePlayback?> = _state.asStateFlow()

    /** Plays [file], or pauses / resumes it if it's the current one. Throws if it can't be played. */
    fun toggle(key: String, file: File) {
        val current = _state.value
        if (current?.key == key && player != null) {
            if (current.playing) pause() else resume()
            return
        }
        stop()
        val p = MediaPlayer()
        try {
            p.setAudioAttributes(attributes)
            p.setDataSource(file.path)
            p.prepare()
        } catch (e: Exception) {
            p.release()
            throw IllegalStateException("Couldn't play that voice message", e)
        }
        p.setOnCompletionListener { stop() }
        p.setOnErrorListener { _, _, _ ->
            stop()
            true
        }
        player = p
        _state.value = VoicePlayback(key, false, 0, p.duration, speed)
        resume()
    }

    private fun resume() {
        val p = player ?: return
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return
        p.start()
        applySpeed(p)
        _state.value = _state.value?.copy(playing = true)
        ticker?.cancel()
        ticker = scope.launch {
            while (true) {
                delay(80)
                _state.value = _state.value?.copy(positionMs = p.currentPosition)
            }
        }
    }

    fun pause() {
        val p = player ?: return
        ticker?.cancel()
        runCatching { if (p.isPlaying) p.pause() }
        _state.value = _state.value?.copy(playing = false)
        audio.abandonAudioFocusRequest(focus)
    }

    /** Jumps to [fraction] (0 to 1) of the current voice note. */
    fun seek(fraction: Float) {
        val p = player ?: return
        val to = (p.duration * fraction.coerceIn(0f, 1f)).toInt()
        p.seekTo(to)
        _state.value = _state.value?.copy(positionMs = to)
    }

    /** 1x, 1.5x, 2x and back. Remembered for the next one too. */
    fun nextSpeed() {
        speed = when (speed) {
            1f -> 1.5f
            1.5f -> 2f
            else -> 1f
        }
        val playing = _state.value?.playing == true
        _state.value = _state.value?.copy(speed = speed)
        // Setting a speed on a paused player would start it, so that waits until it resumes.
        if (playing) player?.let(::applySpeed)
    }

    private fun applySpeed(p: MediaPlayer) {
        // Some phones refuse unusual speeds; then it just plays normally.
        runCatching { p.playbackParams = p.playbackParams.setSpeed(speed) }
    }

    fun stop() {
        ticker?.cancel()
        ticker = null
        val p = player ?: return
        player = null
        p.release()
        _state.value = null
        audio.abandonAudioFocusRequest(focus)
    }
}
