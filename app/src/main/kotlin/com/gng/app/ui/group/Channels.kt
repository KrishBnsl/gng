package com.gng.app.ui.group

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gng.app.data.Conversation
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.LocalChatColor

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
    val color = LocalChatColor.current
    Row(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp).fillMaxWidth().height(48.dp).clip(CircleShape).background(color.veil).padding(3.dp), verticalAlignment = Alignment.CenterVertically) {
        val chip = @Composable { ch: Conversation?, share: Modifier? ->
            ChannelChip(ch, unreadIn = ch ?: gang, selected = ch?.id == selected, ctx = ctx, onClick = { actions.onSelect(ch?.id) },
                onMute = { ch?.let { actions.onMute(it, !it.isMuted) } }, onRename = { renaming = ch }, onDelete = { deleting = ch }, modifier = share ?: Modifier, stretch = share != null)
        }
        if (all.size * all.maxOf { it?.name?.length ?: 7 } <= 22) all.forEach { ch -> chip(ch, Modifier.weight(1f)) }
        else LazyRow(state = list, modifier = Modifier.weight(1f).clip(CircleShape)) { itemsIndexed(all, key = { _, ch -> ch?.id ?: "general" }) { _, ch -> chip(ch, null) } }
        if (ctx.canEditGroup) Box(Modifier.size(42.dp).clip(CircleShape).clickable { making = true }, contentAlignment = Alignment.Center) { GngIcon(GngIcons.Add, "New channel", size = 20.dp) }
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
    modifier: Modifier = Modifier,
    /** Fills its share of the row, instead of being as wide as its name. */
    stretch: Boolean = false,
) {
    val color = LocalChatColor.current
    val back by animateColorAsState(if (selected) color.pill else color.pill.copy(alpha = 0f), tween(220), label = "tab")
    var menu by remember { mutableStateOf(false) }
    val unread = if (selected) 0 else unreadIn?.unreadCount ?: 0
    val muted = unreadIn?.isMuted == true
    Box(modifier) {
        Surface(
            color = back, contentColor = if (selected) color.onPill else color.ink, shape = CircleShape,
            modifier = Modifier.clip(CircleShape).combinedClickable(onClick = onClick, onLongClick = { if (channel != null) menu = true }, onLongClickLabel = "Channel options"),
        ) {
            Row(Modifier.then(if (stretch) Modifier.fillMaxWidth() else Modifier).height(42.dp).padding(horizontal = 14.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                if (channel?.announcements == true) {
                    GngIcon(GngIcons.Campaign, null, size = 18.dp)
                    Spacer(Modifier.width(6.dp))
                }
                Text(
                    channel?.name ?: "General", style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = if (unread > 0 && !muted || selected) FontWeight.Bold else FontWeight.SemiBold, modifier = (if (stretch) Modifier.weight(1f, fill = false) else Modifier).widthIn(max = 180.dp),
                )
                if (muted && channel != null) GngIcon(GngIcons.NotificationsOff, "Muted", size = 14.dp, modifier = Modifier.padding(start = 6.dp))
                if (unread > 0) Text(if ((unreadIn?.unreadMentions ?: 0) > 0) "@" else if (unread > 99) "99+" else unread.toString(), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 7.dp))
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
