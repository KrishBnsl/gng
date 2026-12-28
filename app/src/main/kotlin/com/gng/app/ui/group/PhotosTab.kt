package com.gng.app.ui.group

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.gng.app.container
import com.gng.app.data.ChatMessage
import com.gng.app.data.MediaRef
import com.gng.app.ui.chat.rememberGallerySaver
import com.gng.app.ui.chat.EncryptedImage
import com.gng.app.ui.chat.ImageViewer
import com.gng.app.ui.chat.MediaAccess
import com.gng.app.ui.chat.photoRefs
import com.gng.app.ui.chat.VideoPlayer
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.Loading
import com.gng.app.ui.components.LocalSnackbar
import com.gng.app.ui.friendly
import com.gng.app.ui.icons.GngIcons
import kotlinx.coroutines.launch

/** Every photo and video sent here (in [ids]: a gang and its channels) that this phone knows, newest first. */
@Composable
fun PhotosTab(ids: List<String>) {
    val c = LocalContext.current.container
    val snackbar = LocalSnackbar.current
    val scope = rememberCoroutineScope()
    val all by produceState<List<ChatMessage>?>(null, ids) { value = c.cache.photos(ids) }
    val media = remember(c) {
        object : MediaAccess {
            override fun cached(ref: MediaRef) = c.media.cachedFile(ref)
            override suspend fun load(ref: MediaRef) = c.media.file(ref)
            override val voice = c.voicePlayer
        }
    }
    var viewing by remember { mutableStateOf<ChatMessage?>(null) }
    val shown = all ?: return Loading()
    if (shown.isEmpty()) return Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { EmptyState(GngIcons.PhotoLibrary, "No photos yet", "Photos and videos sent here show up in this grid.") }
    LazyVerticalGrid(
        GridCells.Adaptive(110.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        items(shown, key = { it.id }) { m ->
            val video = m.payload.video
            Box(Modifier.aspectRatio(1f).clip(RoundedCornerShape(18.dp)).clickable { viewing = m }.semantics { contentDescription = if (video != null) "Video" else "Photo" }, contentAlignment = Alignment.Center) {
                (video?.poster ?: m.payload.media.takeIf { video == null })?.let { EncryptedImage(it, media, Modifier.fillMaxSize(), ContentScale.Crop) }
                if (video != null) GngIcon(GngIcons.PlayArrow, null, size = 34.dp, tint = Color.White, modifier = Modifier.padding(4.dp))
            }
        }
    }
    val say: (String) -> Unit = { scope.launch { snackbar.showSnackbar(it) } }
    val saver = rememberGallerySaver(say) { ref -> scope.launch { snackbar.showSnackbar(runCatching { c.media.saveToGallery(ref); "Saved to your gallery" }.getOrElse { it.friendly() }) } }
    viewing?.let { m ->
        val ref = m.payload.media ?: return@let
        fun save() = saver(ref)
        if (m.payload.video != null) VideoPlayer(ref, media, onSave = ::save, onFailed = { scope.launch { snackbar.showSnackbar(it) } }, onDismiss = { viewing = null })
        else ImageViewer(ref, { shown.photoRefs() }, media, onSave = saver, onDismiss = { viewing = null })
    }
}
