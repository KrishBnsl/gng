package com.gng.app.ui.chat

import android.net.Uri
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.gng.app.data.MediaRef
import com.gng.app.data.VideoInfo
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.core.Waveform
import java.io.File

/** A video in the chat: a frame of it, how long it is, and a play button. It downloads when you tap. */
@Composable
fun VideoBody(ref: MediaRef, video: VideoInfo, media: MediaAccess) {
    val ratio = ((ref.w ?: 16).toFloat() / (ref.h ?: 9).coerceAtLeast(1)).coerceIn(0.7f, 1.78f)
    Box(Modifier.width(232.dp).aspectRatio(ratio).padding(3.dp).clip(RoundedCornerShape(17.dp)).background(Color.Black)) {
        video.poster?.let { EncryptedImage(it, media, Modifier.fillMaxSize(), ContentScale.Crop) }
        Box(Modifier.align(Alignment.Center).size(52.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)), contentAlignment = Alignment.Center) {
            GngIcon(GngIcons.PlayArrow, "Play video", tint = Color.White, size = 32.dp)
        }
        Text(
            Waveform.clock(video.durationMs), color = Color.White, style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.align(Alignment.BottomStart).padding(8.dp).clip(RoundedCornerShape(8.dp)).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

/** Full screen, with the usual controls. */
@Composable
fun VideoPlayer(ref: MediaRef, media: MediaAccess, onSave: () -> Unit, onFailed: (String) -> Unit, onDismiss: () -> Unit) {
    var file by remember { mutableStateOf<File?>(media.cached(ref)) }
    LaunchedEffect(ref.sha256) {
        if (file == null) runCatching { media.load(ref) }.onSuccess { file = it }.onFailure { onFailed("Couldn't download that video"); onDismiss() }
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding(), contentAlignment = Alignment.Center) {
            file?.let { video ->
                AndroidView(
                    // As big as fits: by itself a VideoView is only as big as the video.
                    modifier = Modifier.aspectRatio((ref.w ?: 16).toFloat() / (ref.h ?: 9).coerceAtLeast(1)),
                    factory = { context ->
                        VideoView(context).apply {
                            setMediaController(MediaController(context).also { it.setAnchorView(this) })
                            setOnErrorListener { _, _, _ -> onFailed("This phone can't play that video"); onDismiss(); true }
                            setVideoURI(Uri.fromFile(video))
                            start()
                        }
                    },
                    onRelease = { it.stopPlayback() },
                )
            } ?: CircularProgressIndicator()
            Row(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                IconButton(onClick = onSave) { GngIcon(GngIcons.Download, "Save to gallery", tint = Color.White) }
                IconButton(onClick = onDismiss) { GngIcon(GngIcons.Close, "Close", tint = Color.White) }
            }
        }
    }
}
