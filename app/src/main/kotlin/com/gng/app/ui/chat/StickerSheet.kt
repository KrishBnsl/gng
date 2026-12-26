package com.gng.app.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import java.io.File

/** A sticker up close: save it (or take it out again), and send it. Null actions aren't offered. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StickerSheet(
    load: suspend () -> File?,
    saved: Boolean,
    onDismiss: () -> Unit,
    onSave: () -> Unit,
    onUnsave: () -> Unit,
    onSend: ((File) -> Unit)?,
    /** For one that's in an imported pack: takes it off this phone. */
    onDelete: (() -> Unit)? = null,
) {
    val file by produceState<File?>(null) { value = runCatching { load() }.getOrNull() }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp).navigationBarsPadding().padding(bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(220.dp), contentAlignment = Alignment.Center) {
                file?.let { AsyncImage(model = it, contentDescription = "Sticker", contentScale = ContentScale.Fit, modifier = Modifier.size(220.dp)) } ?: CircularProgressIndicator()
            }
            Spacer(Modifier.height(4.dp))
            if (saved) {
                OutlinedButton(onClick = onUnsave, modifier = Modifier.fillMaxWidth()) { Label(GngIcons.StarFill, "Remove from saved") }
            } else {
                Button(onClick = onSave, enabled = file != null, modifier = Modifier.fillMaxWidth()) { Label(GngIcons.Star, "Save sticker") }
            }
            if (onSend != null) {
                OutlinedButton(onClick = { file?.let(onSend) }, enabled = file != null, modifier = Modifier.fillMaxWidth()) { Label(GngIcons.Send, "Send") }
            }
            if (onDelete != null) TextButton(onClick = onDelete) { Text("Delete from this phone", color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun Label(icon: Int, text: String) {
    GngIcon(icon, null, size = 18.dp)
    Spacer(Modifier.width(8.dp))
    Text(text)
}
