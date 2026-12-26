package com.gng.app.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gng.app.AppContainer
import com.gng.app.container
import com.gng.app.data.Conversation
import com.gng.app.data.GroupPermission
import com.gng.app.data.GroupRole
import com.gng.app.data.Profile
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.GroupAvatar
import com.gng.app.ui.icons.GngIcons

private data class Target(val chat: Conversation, val title: String, val other: Profile?)

/** Every chat I may write in, the most recent first. */
private suspend fun targets(c: AppContainer): List<Target> {
    val all = c.chat.cachedConversations() ?: runCatching { c.chat.conversations() }.getOrDefault(emptyList())
    val me = c.auth.userId
    val names = all.associate { it.id to it.name }
    val hidden = if (c.hidden.unlocked.value) emptySet() else c.hidden.load().ids
    return all.filterNot { it.isDm && it.dmStatus == "pending" || (it.parentId ?: it.id) in hidden }.filter { chat ->
        chat.messagePermission == GroupPermission.EVERYONE ||
            c.chat.cachedMembers(chat.parentId ?: chat.id).orEmpty().any { it.userId == me && it.role == GroupRole.ADMIN }
    }.map { chat ->
        val other = chat.otherUserId?.takeIf { chat.isDm }?.let { id ->
            c.chat.cachedMembers(chat.id)?.firstOrNull { it.userId == id }?.profiles ?: c.chat.cachedProfile(id)
        }
        Target(chat, if (chat.isDm) other?.displayName ?: "Direct message" else if (chat.isChannel) "${names[chat.parentId] ?: "Gang"} · ${chat.channelTitle}" else chat.name, other)
    }.sortedByDescending { it.chat.lastMessageAt.orEmpty() }
}

/** Pick chats to send something to. */
@Composable
fun ForwardSheet(what: String, onDismiss: () -> Unit, onSend: (List<String>) -> Unit) {
    val c = LocalContext.current.container
    val all by produceState<List<Target>?>(null) { value = targets(c) }
    var query by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<Set<String>>(emptySet()) }
    GngSheet(title = "Send to", onDismiss = onDismiss) {
        Text(what, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(12.dp))
        // Up here, so it's in reach however many chats there are.
        Button(enabled = chosen.isNotEmpty(), onClick = { onSend(chosen.toList()) }, modifier = Modifier.fillMaxWidth().height(52.dp)) {
            Text(if (chosen.size > 1) "Send to ${chosen.size} chats" else "Send")
        }
        Spacer(Modifier.height(12.dp))
        if (all.orEmpty().size > 8) {
            OutlinedTextField(query, { query = it }, placeholder = { Text("Search chats") }, leadingIcon = { GngIcon(GngIcons.Search, null) }, singleLine = true, modifier = Modifier.fillMaxWidth())
        }
        val shown = all.orEmpty().filter { query.isBlank() || it.title.contains(query.trim(), ignoreCase = true) }
        if (all != null && shown.isEmpty()) Text("No chats to send to", Modifier.padding(vertical = 16.dp))
        shown.forEach { t ->
            val id = t.chat.id
            fun toggle() { chosen = if (id in chosen) chosen - id else if (chosen.size < MAX) chosen + id else chosen }
            Row(Modifier.fillMaxWidth().clickable(onClick = ::toggle).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (t.chat.isDm) Avatar(t.title, t.other?.avatarUrl, size = 40.dp, colorKey = t.other?.id ?: t.title)
                else GroupAvatar(t.chat.emoji, t.chat.photoUrl, size = 40.dp, colorKey = t.chat.parentId ?: id)
                Column(Modifier.weight(1f).padding(horizontal = 14.dp)) { Text(t.title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                Checkbox(id in chosen, onCheckedChange = { toggle() })
            }
        }
    }
}

private const val MAX = 5
