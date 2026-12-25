package com.gng.app.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons

/** A search inside one chat. */
data class ChatSearchUi(
    val query: String = "",
    /** Ids of matching messages, newest first. */
    val hits: List<Long> = emptyList(),
    val index: Int = 0,
    /** Going through older messages on the server. */
    val busy: Boolean = false,
    /** Everything has been searched, back to the first message you can read. */
    val complete: Boolean = false,
) {
    val current: Long? get() = hits.getOrNull(index)
}

data class SearchActions(
    val onQuery: (String) -> Unit = {},
    /** Move through the results: +1 is older, -1 is newer. */
    val onStep: (Int) -> Unit = {},
    val onOlder: () -> Unit = {},
    val onClose: () -> Unit = {},
)

/** The search field above the chat: type, then step through the matches with the arrows. */
@Composable
internal fun ChatSearchBar(search: ChatSearchUi, actions: SearchActions) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        runCatching { focus.requestFocus() }
        keyboard?.show()
    }
    Surface(color = scheme.surfaceContainer) {
        Column {
            Row(Modifier.fillMaxWidth().padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                TextField(
                    value = search.query,
                    onValueChange = actions.onQuery,
                    placeholder = { Text("Search this chat") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = Color.Transparent,
                        unfocusedContainerColor = Color.Transparent,
                        focusedIndicatorColor = Color.Transparent,
                        unfocusedIndicatorColor = Color.Transparent,
                    ),
                    modifier = Modifier.weight(1f).focusRequester(focus),
                )
                if (search.hits.isNotEmpty()) {
                    Text("${search.index + 1} of ${search.hits.size}", style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant)
                }
                IconButton(onClick = { actions.onStep(1) }, enabled = search.index < search.hits.lastIndex) {
                    GngIcon(GngIcons.ExpandLess, "Older match")
                }
                IconButton(onClick = { actions.onStep(-1) }, enabled = search.index > 0) {
                    GngIcon(GngIcons.ExpandMore, "Newer match")
                }
                IconButton(onClick = actions.onClose) { GngIcon(GngIcons.Close, "Close search") }
            }
            // At the last match (or without any): offer the messages this phone doesn't have.
            if (search.query.isNotBlank() && search.index >= search.hits.lastIndex) {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        when {
                            search.busy -> "Searching older messages…"
                            search.complete && search.hits.isEmpty() -> "Nothing found"
                            search.complete -> "That's the oldest match"
                            search.hits.isEmpty() -> "Nothing in recent messages"
                            else -> "Oldest match so far"
                        },
                        style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, modifier = Modifier.weight(1f).padding(vertical = 8.dp),
                    )
                    if (search.busy) CircularProgressIndicator(Modifier.padding(12.dp).size(20.dp), strokeWidth = 2.dp)
                    else if (!search.complete) TextButton(onClick = actions.onOlder) { Text("Search older") }
                }
            }
        }
    }
}
