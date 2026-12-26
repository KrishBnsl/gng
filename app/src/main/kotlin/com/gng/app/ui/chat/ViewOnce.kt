package com.gng.app.ui.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import coil3.compose.AsyncImage
import com.gng.app.data.ChatMessage
import com.gng.app.data.OnceState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The photo you just took (or picked), before it goes out: a caption, and whether it can only be opened once. */
@Composable
fun PhotoReview(photo: Uri, startOnce: Boolean, startCaption: String, onDismiss: () -> Unit, onSend: (caption: String, once: Boolean) -> Unit) {
    var caption by rememberSaveable { mutableStateOf(startCaption) }
    var once by rememberSaveable { mutableStateOf(startOnce) }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding().imePadding()) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss) { GngIcon(GngIcons.Close, "Don't send", tint = Color.White) }
                Spacer(Modifier.weight(1f))
                FilterChip(
                    selected = once, onClick = { once = !once }, label = { Text("View once") }, leadingIcon = { GngIcon(GngIcons.Timer, null, size = 18.dp) },
                    colors = FilterChipDefaults.filterChipColors(labelColor = Color.White, iconColor = Color.White),
                )
            }
            AsyncImage(model = photo, contentDescription = "Your photo", contentScale = ContentScale.Fit, modifier = Modifier.weight(1f).fillMaxWidth())
            Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                TextField(
                    caption, { caption = it.take(1000) }, placeholder = { Text("Add a caption") }, maxLines = 3, shape = RoundedCornerShape(28.dp),
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                FilledIconButton(onClick = { onSend(caption.trim(), once) }) { GngIcon(GngIcons.Send, "Send") }
            }
        }
    }
}

/** What a view-once photo looks like in the chat: never the photo itself. */
@Composable
fun OnceBody(state: OnceState) {
    Row(Modifier.padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
        GngIcon(if (state is OnceState.Ready) GngIcons.Timer else GngIcons.Image, null, size = 20.dp)
        Spacer(Modifier.width(10.dp))
        Column {
            Text(if (state is OnceState.Ready) "Tap to view photo" else "Photo", style = MaterialTheme.typography.bodyLarge)
            Text(
                when (state) {
                    OnceState.Ready -> "You can open it once"
                    OnceState.Opened -> "Opened"
                    OnceState.Expired -> "Expired"
                    is OnceState.Mine -> when {
                        state.opened == 0 -> "View once · not opened yet"
                        state.of <= 1 -> "View once · opened"
                        else -> "View once · opened by ${state.opened} of ${state.of}"
                    }
                },
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}

/** Shows it, this one time. No screenshots, nothing kept on the phone. */
@Composable
fun OnceViewer(m: ChatMessage, open: suspend (ChatMessage) -> ByteArray?, onDismiss: () -> Unit) {
    var picture by remember { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(m.id) {
        val bytes = open(m)
        picture = bytes?.let { withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(it, 0, it.size) } }
        if (picture == null) onDismiss()
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn)) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            picture?.let { Image(it.asImageBitmap(), "Photo", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize()) } ?: CircularProgressIndicator()
            IconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(8.dp)) { GngIcon(GngIcons.Close, "Close", tint = Color.White) }
            m.payload.once?.text?.takeIf { it.isNotBlank() && picture != null }?.let {
                Text(it, color = Color.White, modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = 0.55f)).navigationBarsPadding().padding(16.dp))
            }
        }
    }
}
