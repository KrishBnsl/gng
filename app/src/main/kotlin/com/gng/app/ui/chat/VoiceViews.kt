package com.gng.app.ui.chat

import com.gng.app.ui.theme.LocalChatColor
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.gng.app.data.MediaRef
import com.gng.app.data.VoiceInfo
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.voice.VoicePlayback
import com.gng.app.voice.VoiceRecorder
import com.gng.core.Waveform
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** A voice note being recorded, or [done] and waiting to be sent or thrown away. */
data class RecordingUi(
    val elapsedMs: Long = 0,
    /** How loud it is right now, 0 to 1. */
    val level: Float = 0f,
    /** Hands-free: keeps going without holding the button. */
    val locked: Boolean = false,
    val done: Boolean = false,
)

data class VoiceActions(
    /** False if recording couldn't start (no permission yet, on a call). */
    val onStart: () -> Boolean = { false },
    val onLock: () -> Unit = {},
    val onCancel: () -> Unit = {},
    val onSend: () -> Unit = {},
)

/** A voice note in its bubble: play / pause, a waveform you can tap to skip around, and the speed. */
@Composable
internal fun VoiceBody(ref: MediaRef, voice: VoiceInfo, media: MediaAccess, onLongPress: () -> Unit) {
    val content = LocalContentColor.current
    val scope = rememberCoroutineScope()
    val player = media.voice
    val now by remember(player, ref.sha256) {
        // Only this note's playback: the others don't redraw while it plays.
        player?.state?.map { s -> s?.takeIf { it.key == ref.sha256 } }?.distinctUntilChanged() ?: flowOf<VoicePlayback?>(null)
    }.collectAsState(null)
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var waveformFocused by remember { mutableStateOf(false) }
    val bars = remember(voice.wave) { Waveform.decode(voice.wave).ifEmpty { List(Waveform.BARS) { 0f } } }
    val progress = now?.progress ?: 0f
    val canSeek = (now?.durationMs ?: 0) > 0
    val longPress by rememberUpdatedState(onLongPress)

    fun seek(fraction: Float): Boolean {
        val playback = player?.state?.value ?: return false
        if (playback.key != ref.sha256 || playback.durationMs <= 0) return false
        player.seek(fraction)
        return true
    }

    Row(Modifier.width(256.dp).padding(start = 4.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(
            enabled = !loading,
            onClick = {
                scope.launch {
                    loading = media.cached(ref) == null
                    failed = runCatching { player?.toggle(ref.sha256, media.load(ref)) }.isFailure
                    loading = false
                }
            },
        ) {
            if (loading) CircularProgressIndicator(Modifier.size(22.dp), color = content, strokeWidth = 2.dp)
            else GngIcon(
                if (now?.playing == true) GngIcons.Pause else GngIcons.PlayArrow,
                if (now?.playing == true) "Pause" else "Play voice message", size = 30.dp,
            )
        }
        Column(Modifier.weight(1f)) {
            Canvas(
                Modifier.fillMaxWidth().height(30.dp)
                    .then(if (canSeek && waveformFocused) Modifier.border(1.dp, content, RoundedCornerShape(6.dp)) else Modifier)
                    .semantics(mergeDescendants = canSeek) {
                        if (canSeek) {
                            contentDescription = "Voice message playback position"
                            progressBarRangeInfo = ProgressBarRangeInfo(progress, 0f..1f)
                            setProgress { seek(it) }
                        }
                    }
                    .onKeyEvent { event ->
                        if (!canSeek || event.type != KeyEventType.KeyDown) return@onKeyEvent false
                        val position = player?.state?.value?.progress ?: return@onKeyEvent false
                        when (event.key) {
                            Key.DirectionLeft -> seek(position - 0.05f)
                            Key.DirectionRight -> seek(position + 0.05f)
                            Key.MoveHome -> seek(0f)
                            Key.MoveEnd -> seek(1f)
                            else -> false
                        }
                    }
                    .onFocusChanged { waveformFocused = it.isFocused }
                    .focusable(enabled = canSeek)
                    .pointerInput(ref.sha256, player) {
                        detectTapGestures(
                            onLongPress = { longPress() },
                            onTap = { at -> seek(at.x / size.width) },
                        )
                    },
            ) {
                val slot = size.width / bars.size
                val thick = slot * 0.6f
                bars.forEachIndexed { i, h ->
                    val tall = (size.height * h).coerceAtLeast(thick)
                    drawRoundRect(
                        content.copy(alpha = if ((i + 0.5f) / bars.size <= progress) 1f else 0.4f),
                        topLeft = Offset(i * slot + (slot - thick) / 2, (size.height - tall) / 2),
                        size = Size(thick, tall),
                        cornerRadius = CornerRadius(thick / 2),
                    )
                }
            }
            Text(
                when {
                    failed -> "Couldn't play it, tap to try again"
                    now != null -> Waveform.clock(now?.positionMs?.toLong() ?: 0L)
                    else -> Waveform.clock(voice.durationMs)
                },
                style = MaterialTheme.typography.labelSmall, modifier = Modifier.alpha(0.8f),
            )
        }
        now?.let { n ->
            Spacer(Modifier.width(8.dp))
            Surface(onClick = { player?.nextSpeed() }, shape = CircleShape, color = content.copy(alpha = 0.16f), contentColor = content) {
                Text(
                    when (n.speed) { 1f -> "1×"; 2f -> "2×"; else -> "1.5×" },
                    style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                )
            }
        }
    }
}

/** Takes the text box's place while recording. */
@Composable
internal fun RecordingStrip(recording: RecordingUi, onDiscard: () -> Unit, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(28.dp), color = scheme.surfaceContainerHigh, modifier = modifier) {
        Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (recording.locked || recording.done) {
                IconButton(onClick = onDiscard) { GngIcon(GngIcons.Delete, "Delete recording", tint = scheme.error) }
            } else {
                Spacer(Modifier.width(12.dp))
            }
            // A dot that swells with your voice.
            Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                val dot = if (recording.done) 8.dp else (8 + 14 * recording.level.coerceIn(0f, 1f)).dp
                Box(Modifier.size(dot).clip(CircleShape).background(if (recording.done) scheme.outline else scheme.error))
            }
            Text(Waveform.clock(recording.elapsedMs), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 8.dp))
            Text(
                when {
                    recording.done && recording.elapsedMs >= VoiceRecorder.MAX_MS -> "That's the limit. Send or delete it."
                    recording.done -> "Ready to send"
                    recording.locked -> "Recording…"
                    else -> "Slide away to cancel"
                },
                style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Hold to record and let go to send, slide towards the text box to cancel, or just tap to record
 * hands-free. The button has to stay on screen while it's held, or the gesture ends.
 */
@Composable
internal fun MicButton(actions: VoiceActions, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val latest by rememberUpdatedState(actions)
    val towardsText = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 1f else -1f
    Box(
        modifier.size(40.dp).clip(CircleShape).background(LocalChatColor.current.color)
            .semantics {
                role = Role.Button
                contentDescription = "Record a voice message"
                // Screen readers can't hold: this records hands-free.
                onClick {
                    if (latest.onStart()) latest.onLock()
                    true
                }
            }
            .pointerInput(towardsText) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    if (latest.onStart()) {
                        var holding = true
                        while (holding) {
                            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
                            when {
                                // The system took the touch away: keep what's being said, hands-free.
                                change == null || (!change.pressed && change.isConsumed) -> {
                                    latest.onLock()
                                    holding = false
                                }
                                !change.pressed -> {
                                    change.consume()
                                    if (change.uptimeMillis - down.uptimeMillis < TAP_MS) latest.onLock() else latest.onSend()
                                    holding = false
                                }
                                (change.position.x - down.position.x) * towardsText > CANCEL_DISTANCE.toPx() -> {
                                    latest.onCancel()
                                    holding = false
                                }
                                else -> change.consume()
                            }
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) { GngIcon(GngIcons.Mic, null, tint = LocalChatColor.current.ink) }
}

private const val TAP_MS = 350L
private val CANCEL_DISTANCE = 96.dp
