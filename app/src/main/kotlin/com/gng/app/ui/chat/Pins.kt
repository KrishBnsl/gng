package com.gng.app.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gng.app.data.ChatMessage
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.group.GroupContext
import com.gng.app.ui.icons.GngIcons

/**
 * The strip above the chat with its pinned messages, newest first. Tapping it jumps to the one
 * shown and moves on to the next, so repeated taps walk through all of them.
 */
@Composable
internal fun PinnedBar(pinned: List<ChatMessage>, ctx: GroupContext, canUnpin: Boolean, onJump: (Long) -> Unit, onUnpin: (ChatMessage) -> Unit) {
    if (pinned.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    var next by remember { mutableIntStateOf(0) }
    val index = next % pinned.size
    val m = pinned[index]
    Surface(color = scheme.surfaceContainer) {
        Row(
            Modifier.fillMaxWidth()
                .clickable(onClickLabel = "Go to message") {
                    onJump(m.id)
                    next = (index + 1) % pinned.size
                }
                .padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            GngIcon(GngIcons.PushPinFill, null, tint = scheme.primary, size = 20.dp)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                val who = if (m.userId == ctx.me.id) "You" else ctx.nameOf(m.userId)
                Text(
                    if (pinned.size > 1) "Pinned ${index + 1} of ${pinned.size} · $who" else "Pinned · $who",
                    style = MaterialTheme.typography.labelMedium, color = scheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(m.payload.preview(), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            }
            if (canUnpin) IconButton(onClick = { onUnpin(m) }) { GngIcon(GngIcons.Close, "Unpin") }
        }
    }
}
