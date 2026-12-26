package com.gng.app.ui.group

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gng.app.data.Conversation
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons

/** What you can do with a channel. */
data class ChannelActions(
    /** Null: the gang's main chat. */
    val onSelect: (String?) -> Unit = {},
    val onCreate: (name: String, adminsOnly: Boolean) -> Unit = { _, _ -> },
    val onRename: (Conversation, String) -> Unit = { _, _ -> },
    val onDelete: (Conversation) -> Unit = {},
    val onMute: (Conversation, Boolean) -> Unit = { _, _ -> },
)

/** The gang's main chat and its channels, across the top of the chat. Hold one for more. */
@Composable
fun ChannelStrip(ctx: GroupContext, gang: Conversation?, channels: List<Conversation>, selected: String?, actions: ChannelActions) {
    if (channels.isEmpty()) return // a server from before channels
    var making by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<Conversation?>(null) }
    var deleting by remember { mutableStateOf<Conversation?>(null) }
    val all: List<Conversation?> = listOf<Conversation?>(null) + channels
    val list = rememberLazyListState()
    LaunchedEffect(selected) {
        val at = all.indexOfFirst { it?.id == selected }
        if (at >= 0 && list.layoutInfo.visibleItemsInfo.none { it.index == at && it.offset >= 0 && it.offset + it.size <= list.layoutInfo.viewportEndOffset }) list.animateScrollToItem(at)
    }
    LazyRow(
        state = list, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        itemsIndexed(all, key = { _, ch -> ch?.id ?: "general" }) { _, ch ->
            ChannelChip(ch, unreadIn = ch ?: gang, selected = ch?.id == selected, ctx = ctx, onClick = { actions.onSelect(ch?.id) },
                onMute = { ch?.let { actions.onMute(it, !it.isMuted) } }, onRename = { renaming = ch }, onDelete = { deleting = ch })
        }
        if (ctx.canEditGroup) item(key = "new") { IconButton(onClick = { making = true }) { GngIcon(GngIcons.Add, "New channel") } }
    }
    if (making) {
        ChannelDialog("New channel", "Make it", "", canLimit = ctx.isAdmin, onDismiss = { making = false }) { name, adminsOnly -> making = false; actions.onCreate(name, adminsOnly) }
    }
    renaming?.let { ch ->
        ChannelDialog("Rename channel", "Save", ch.name, canLimit = false, onDismiss = { renaming = null }) { name, _ -> renaming = null; actions.onRename(ch, name) }
    }
    deleting?.let { ch ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            icon = { GngIcon(GngIcons.Delete, null) },
            title = { Text("Delete ${ch.channelTitle}?") },
            text = { Text("Its messages are gone for everyone, for good.") },
            confirmButton = { TextButton(onClick = { deleting = null; actions.onDelete(ch) }) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Keep it") } },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChannelChip(
    channel: Conversation?,
    /** Whose unread count to show. */
    unreadIn: Conversation?,
    selected: Boolean,
    ctx: GroupContext,
    onClick: () -> Unit,
    onMute: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    var menu by remember { mutableStateOf(false) }
    val unread = if (selected) 0 else unreadIn?.unreadCount ?: 0
    val muted = unreadIn?.isMuted == true
    Box {
        Surface(
            color = if (selected) scheme.secondaryContainer else Color.Transparent,
            contentColor = if (selected) scheme.onSecondaryContainer else if (unread > 0 && !muted) scheme.onSurface else scheme.onSurfaceVariant,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.clip(RoundedCornerShape(12.dp)).combinedClickable(onClick = onClick, onLongClick = { if (channel != null) menu = true }, onLongClickLabel = "Channel options"),
        ) {
            Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                if (channel?.announcements == true) {
                    GngIcon(GngIcons.Campaign, null, size = 18.dp)
                    Spacer(Modifier.width(6.dp))
                }
                Text(
                    channel?.channelTitle ?: "General", style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = if (unread > 0 && !muted) FontWeight.ExtraBold else FontWeight.SemiBold, modifier = Modifier.widthIn(max = 180.dp),
                )
                if (muted && channel != null) GngIcon(GngIcons.NotificationsOff, "Muted", size = 14.dp, modifier = Modifier.padding(start = 6.dp))
                if (unread > 0) {
                    Badge(
                        containerColor = if (muted) scheme.outline else scheme.primary, contentColor = if (muted) scheme.surface else scheme.onPrimary,
                        modifier = Modifier.padding(start = 6.dp),
                    ) { Text(if ((unreadIn?.unreadMentions ?: 0) > 0) "@" else if (unread > 99) "99+" else unread.toString()) }
                }
            }
        }
        DropdownMenu(menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(
                text = { Text(if (muted) "Unmute" else "Mute") }, leadingIcon = { GngIcon(if (muted) GngIcons.Notifications else GngIcons.NotificationsOff, null) },
                onClick = { menu = false; onMute() },
            )
            if (channel?.announcements == false) {
                if (ctx.canEditGroup) DropdownMenuItem(text = { Text("Rename") }, leadingIcon = { GngIcon(GngIcons.Edit, null) }, onClick = { menu = false; onRename() })
                if (ctx.isAdmin) DropdownMenuItem(text = { Text("Delete channel") }, leadingIcon = { GngIcon(GngIcons.Delete, null) }, onClick = { menu = false; onDelete() })
            }
        }
    }
}

@Composable
private fun ChannelDialog(title: String, action: String, start: String, canLimit: Boolean, onDismiss: () -> Unit, onDone: (String, Boolean) -> Unit) {
    var name by remember { mutableStateOf(start) }
    var adminsOnly by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(name, { name = it.take(30) }, label = { Text("Name") }, placeholder = { Text("lunch") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (canLimit) {
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Only admins can post", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        Switch(adminsOnly, { adminsOnly = it })
                    }
                }
                if (start.isEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text("Everyone in the gang is in it. They can mute it.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        confirmButton = { TextButton(onClick = { onDone(name.trim(), adminsOnly) }, enabled = name.trim().trimStart('#').isNotBlank()) { Text(action) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
