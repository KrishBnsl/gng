package com.gng.app.ui.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gng.app.data.LinkInfo
import com.gng.app.data.decodeThumb
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.core.LinkPreviews

/** The page behind a link, above the message. Where it goes is read from the address, whatever the title claims. */
@Composable
fun LinkCard(link: LinkInfo, onLongPress: () -> Unit) {
    val uri = LocalUriHandler.current
    Row(
        Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, top = 6.dp).clip(RoundedCornerShape(14.dp)).background(LocalContentColor.current.copy(alpha = 0.10f))
            .combinedClickable(onLongClick = onLongPress, onClickLabel = "Open link") { runCatching { uri.openUri(link.url) } },
        verticalAlignment = Alignment.CenterVertically,
    ) { LinkFace(link) }
}

@Composable
private fun LinkFace(link: LinkInfo) {
    val picture = remember(link.pic) { decodeThumb(link.pic)?.asImageBitmap() }
    if (picture != null) Image(picture, null, Modifier.size(76.dp), contentScale = ContentScale.Crop)
    Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
        Text(link.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
        LinkPreviews.host(link.url)?.let { Text(it, style = MaterialTheme.typography.labelSmall, maxLines = 1, modifier = Modifier.alpha(0.75f)) }
    }
}

/** While writing: what will go along with the link, and a way to leave it out. */
@Composable
fun LinkDraft(link: LinkInfo, onRemove: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) { LinkFace(link) }
            IconButton(onClick = onRemove) { GngIcon(GngIcons.Close, "Leave the preview out") }
        }
    }
}
