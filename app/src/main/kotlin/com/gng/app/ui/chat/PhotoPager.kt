package com.gng.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.gng.app.data.ChatMessage
import com.gng.app.data.MediaRef
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import kotlinx.coroutines.flow.first

/** The photos you can swipe through: not videos, and not the ones that can only be seen once. */
fun List<ChatMessage>.photoRefs(): List<MediaRef> = mapNotNull { m -> m.payload.media.takeIf { m.payload.t == "image" && m.payload.once == null } }

/**
 * Photos full screen, starting at [first]: swipe sideways for the others, pinch or double-tap to look closer.
 * [all] has the ones on this phone. Close to the first of them, [older] is asked for the ones before; nothing means
 * there are none.
 */
@Composable
internal fun ImageViewer(first: MediaRef, all: suspend () -> List<MediaRef>, media: MediaAccess, onSave: (MediaRef) -> Unit, onDismiss: () -> Unit, older: suspend () -> List<MediaRef> = { emptyList() }) {
    // Starts with the one that was tapped. The others come in around it, and it stays where it is: pages are kept by their key.
    var photos by remember(first) { mutableStateOf(listOf(first)) }
    val pager = rememberPagerState { photos.size }
    LaunchedEffect(first) {
        photos = all().distinctBy { it.path }.takeIf { found -> found.any { it.path == first.path } } ?: return@LaunchedEffect
        while (true) {
            repeat(2) { withFrameNanos { } } // until the pager knows about them
            snapshotFlow { pager.currentPage }.first { it <= 1 }
            val more = older().ifEmpty { return@LaunchedEffect }
            photos = (more + photos).distinctBy { it.path }
        }
    }
    var zoomed by remember { mutableStateOf(false) }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            HorizontalPager(pager, Modifier.fillMaxSize(), pageSpacing = 16.dp, beyondViewportPageCount = 1, userScrollEnabled = !zoomed, key = { photos[it].path }) { page ->
                ZoomablePhoto(photos[page], media, shown = pager.settledPage == page, onZoomed = { if (pager.currentPage == page) zoomed = it }, about = "Photo ${page + 1} of ${photos.size}")
            }
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                if (photos.size > 1) Text("${pager.currentPage + 1} of ${photos.size}", color = Color.White, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 8.dp))
                Spacer(Modifier.weight(1f))
                FilledTonalButton(onClick = { onSave(photos[pager.currentPage]) }) {
                    GngIcon(GngIcons.Download, null, size = 18.dp)
                    Spacer(Modifier.width(6.dp))
                    Text("Save")
                }
                Spacer(Modifier.width(8.dp))
                IconButton(onClick = onDismiss) { GngIcon(GngIcons.Close, "Close", tint = Color.White) }
            }
        }
    }
}

@Composable
private fun ZoomablePhoto(ref: MediaRef, media: MediaAccess, shown: Boolean, onZoomed: (Boolean) -> Unit, about: String) {
    var scale by remember { mutableFloatStateOf(1f) }
    var at by remember { mutableStateOf(Offset.Zero) }
    fun zoom(to: Float, pan: Offset, size: IntSize) {
        scale = to.coerceIn(1f, 5f)
        // No further than the edge of the photo.
        val far = Offset(size.width * (scale - 1) / 2, size.height * (scale - 1) / 2)
        at = Offset((at.x + pan.x).coerceIn(-far.x, far.x), (at.y + pan.y).coerceIn(-far.y, far.y))
        onZoomed(scale > 1.01f)
    }
    // Swiped away: it's back to normal when you return.
    LaunchedEffect(shown) { if (!shown) { scale = 1f; at = Offset.Zero } else onZoomed(false) }
    EncryptedImage(
        ref, media,
        Modifier.fillMaxSize().semantics { contentDescription = about }
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { zoom(if (scale > 1.01f) 1f else 2.5f, Offset.Zero, size) }) }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        // One finger on a photo that isn't zoomed is a swipe to the next one: that's the pager's.
                        if (scale > 1.01f || event.changes.count { it.pressed } > 1) {
                            zoom(scale * event.calculateZoom(), event.calculatePan(), size)
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                }
            }
            .graphicsLayer { scaleX = scale; scaleY = scale; translationX = at.x; translationY = at.y },
        ContentScale.Fit,
    )
}
