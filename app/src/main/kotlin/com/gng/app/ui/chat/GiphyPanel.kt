package com.gng.app.ui.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.gng.app.data.Giphy
import com.gng.app.data.GiphyResult
import com.gng.app.data.Payload
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first

private enum class PanelTab(val label: String) { Emoji("Emoji"), Mine("My stickers"), Gifs("GIFs"), Stickers("More stickers") }

/** Under the message box: emoji, your own stickers, and GIPHY's GIFs and stickers when there's a key for it. */
@Composable
fun StickersAndGifs(giphy: Giphy, onSend: (Payload) -> Unit, onEmoji: (String) -> Unit, mine: @Composable () -> Unit) {
    var tab by rememberSaveable { mutableStateOf(PanelTab.Emoji) }
    Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
        Column {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PanelTab.entries.filter { giphy.available || it == PanelTab.Emoji || it == PanelTab.Mine }.forEach { t -> FilterChip(tab == t, onClick = { tab = t }, label = { Text(t.label) }) }
            }
            when (tab) {
                PanelTab.Emoji -> EmojiGrid(Modifier.fillMaxWidth().height(300.dp), onEmoji)
                PanelTab.Mine -> mine()
                else -> GiphySearch(giphy, stickers = tab == PanelTab.Stickers, onSend)
            }
        }
    }
}

@Composable
private fun GiphySearch(giphy: Giphy, stickers: Boolean, onSend: (Payload) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val keyboard = LocalSoftwareKeyboardController.current
    var query by rememberSaveable(stickers) { mutableStateOf("") }
    var results by remember(stickers) { mutableStateOf(emptyList<GiphyResult>()) }
    var problem by remember(stickers) { mutableStateOf<String?>(null) }
    var loading by remember(stickers) { mutableStateOf(true) }
    val grid = rememberLazyGridState()

    LaunchedEffect(stickers, query.trim()) {
        val q = query.trim()
        // Every request counts towards GIPHY's limit: wait until you've stopped typing.
        if (q.isNotEmpty()) delay(450)
        loading = true
        problem = null
        var offset = 0
        var more = true
        while (more) {
            val page = try {
                giphy.find(stickers, q, offset)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (offset == 0) results = emptyList()
                problem = e.message?.takeIf { "GIF" in it || "GIPHY" in it } ?: "Couldn't reach GIPHY. Check your connection."
                loading = false
                return@LaunchedEffect
            }
            if (offset == 0) {
                results = page
                grid.scrollToItem(0)
            } else {
                results = results + page
            }
            loading = false
            offset += Giphy.PAGE
            more = page.size >= Giphy.PAGE / 2
            // The next page only once you've scrolled close to the end of this one.
            if (more) snapshotFlow { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.first { it >= results.size - 6 }
        }
    }

    Column(Modifier.fillMaxWidth().height(300.dp)) {
        TextField(
            value = query, onValueChange = { query = it.take(50) }, singleLine = true,
            placeholder = { Text("Search GIPHY") },
            leadingIcon = { GngIcon(GngIcons.Search, null) },
            trailingIcon = if (query.isEmpty()) null else ({ IconButton(onClick = { query = "" }) { GngIcon(GngIcons.Close, "Clear") } }),
            shape = RoundedCornerShape(28.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = scheme.surfaceContainerHighest, unfocusedContainerColor = scheme.surfaceContainerHighest,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
        )
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            when {
                results.isNotEmpty() -> LazyVerticalGrid(
                    GridCells.Adaptive(if (stickers) 84.dp else 110.dp), state = grid, contentPadding = PaddingValues(horizontal = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxSize(),
                ) {
                    // By position: GIPHY can return the same GIF on two pages.
                    itemsIndexed(results) { _, r ->
                        AsyncImage(
                            model = r.preview, contentDescription = r.title, contentScale = if (stickers) ContentScale.Fit else ContentScale.Crop,
                            modifier = Modifier.aspectRatio(1f).clip(RoundedCornerShape(12.dp))
                                .background(if (stickers) Color.Transparent else scheme.surfaceContainerHigh)
                                .clickable { keyboard?.hide(); onSend(r.payload) },
                        )
                    }
                }
                loading -> CircularProgressIndicator()
                else -> Text(problem ?: "Nothing like that on GIPHY", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(24.dp))
            }
        }
        Text("Powered by GIPHY", style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
    }
}
