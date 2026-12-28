package com.gng.app.ui.tide

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.activity.compose.BackHandler
import com.gng.app.ui.components.AvatarInfo
import com.gng.app.ui.components.AvatarStack
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.LocalTide
import com.gng.core.Today

/** What the dock is showing: its buttons, or a panel it grew into. */
enum class DockPanel { Buttons, Today, Free, Card, New, Hide, Code, Unlock, Owed, Bored, Maps }

val DOCK_HEIGHT = 68.dp

/**
 * The bar at the bottom of home. It grows into panels instead of opening sheets over the screen, and when a chat
 * opens it turns into that chat's message box.
 */
@Composable
fun Dock(
    panel: DockPanel,
    onPanel: (DockPanel) -> Unit,
    /** Friends who aren't in class right now, for the middle. */
    free: List<AvatarInfo>,
    onYou: () -> Unit,
    stage: StageState?,
    /** Among your hidden chats: the first button locks them again. */
    onLock: (() -> Unit)? = null,
    panels: @Composable ColumnScope.(DockPanel) -> Unit,
) {
    val tide = LocalTide.current
    val open = panel != DockPanel.Buttons
    BackHandler(open) { onPanel(DockPanel.Buttons) }
    val gone by remember(stage) { derivedStateOf { stage != null && stage.covered() >= 1f } }
    if (gone) return
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        androidx.compose.animation.AnimatedVisibility(open, enter = fadeIn(tween(220)), exit = fadeOut(tween(220))) {
            Box(Modifier.fillMaxSize().background(tide.scrim).clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Close") { onPanel(DockPanel.Buttons) })
        }
        Box(
            Modifier.navigationBarsPadding().padding(start = 14.dp, end = 14.dp, bottom = 14.dp).fillMaxWidth()
                .graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = 1f - (stage?.covered() ?: 0f) }
                .drawBehind {
                    val p = ramp(stage?.progress?.value ?: 0f, 0.1f, 0.75f)
                    val trim = mix(0f, 8.dp.toPx(), p)
                    drawRoundRect(lerp(tide.dock, tide.well, p), topLeft = androidx.compose.ui.geometry.Offset(0f, trim), size = size.copy(height = size.height - trim), cornerRadius = CornerRadius(34.dp.toPx()))
                }
                .clip(RoundedCornerShape(34.dp)),
        ) {
            androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides tide.dockInk) {
                AnimatedContent(
                    panel, label = "dock", contentAlignment = Alignment.BottomCenter,
                    transitionSpec = {
                        (fadeIn(tween(200, 90)) + scaleIn(Motion.travel(), initialScale = 0.96f) togetherWith fadeOut(tween(90)))
                            .using(SizeTransform(clip = false) { _, _ -> Motion.travel(IntSize(1, 1)) })
                    },
                    modifier = Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = 1f - ramp(stage?.progress?.value ?: 0f, 0f, 0.25f) },
                ) { shown ->
                    if (shown == DockPanel.Buttons) Buttons(onLock ?: { onPanel(DockPanel.Today) }, onLock != null, free, { onPanel(if (free.isEmpty()) DockPanel.Bored else DockPanel.Free) }, onYou)
                    else Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 20.dp, bottom = 14.dp)) {
                        panels(shown)
                    }
                }
            }
        }
    }
}

@Composable
private fun Buttons(onToday: () -> Unit, lock: Boolean, free: List<AvatarInfo>, onFree: () -> Unit, onYou: () -> Unit) {
    val tide = LocalTide.current
    BoxWithConstraints(Modifier.fillMaxWidth().height(DOCK_HEIGHT)) {
        // A small phone, or big letters: fewer faces, and just how many.
        val tight = maxWidth / LocalDensity.current.fontScale < 330.dp
        Row(Modifier.fillMaxSize().padding(horizontal = if (tight) 2.dp else 8.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.clip(CircleShape).clickable(onClick = onToday).height(52.dp).padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (lock) GngIcon(GngIcons.Lock, null, size = 20.dp, modifier = Modifier.padding(end = 8.dp))
            Text(if (lock) "Lock" else "Today", style = MaterialTheme.typography.titleMedium)
            if (!lock) GngIcon(GngIcons.ExpandLess, null, size = 22.dp, modifier = Modifier.padding(start = 6.dp))
        }
        if (!lock) Surface(onClick = onFree, color = tide.dockTile, contentColor = tide.dockInk, shape = CircleShape, modifier = Modifier.height(48.dp)) {
            if (free.isEmpty()) Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                GngIcon(GngIcons.SentimentSatisfied, if (tight) "I'm bored" else null, size = 22.dp)
                if (!tight) Text("I'm bored", style = MaterialTheme.typography.titleSmall, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
            } else Row(
                Modifier.padding(start = 8.dp, end = 16.dp).clearAndSetSemantics { contentDescription = "Free now: " + Today.names(free.map { it.name }) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AvatarStack(free.take(if (tight) 2 else 3), size = 28.dp, ringColor = tide.dockTile)
                Text(if (tight) "${free.size}" else "${free.size} free", style = MaterialTheme.typography.titleSmall, maxLines = 1, modifier = Modifier.padding(start = 6.dp))
            }
        }
        Box(Modifier.clip(CircleShape).clickable(onClick = onYou).height(52.dp).padding(horizontal = if (tight) 18.dp else 24.dp), contentAlignment = Alignment.Center) {
            Text("You", style = MaterialTheme.typography.titleMedium)
        }
        }
    }
}

@Composable
fun PanelTitle(text: String, note: String? = null) {
    Column(Modifier.padding(start = 6.dp, end = 6.dp, bottom = 16.dp)) {
        Text(text, style = MaterialTheme.typography.headlineMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        note?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = LocalTide.current.dockMuted, modifier = Modifier.padding(top = 4.dp)) }
    }
}

/** A button on one of the dock's panels. */
@Composable
fun PanelTile(icon: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, note: String? = null) {
    val tide = LocalTide.current
    Surface(onClick = onClick, color = tide.dockTile, contentColor = tide.dockInk, shape = RoundedCornerShape(24.dp), modifier = modifier.heightIn(min = 66.dp)) {
        Row(Modifier.padding(horizontal = 18.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(icon, null, size = 23.dp)
            Spacer(Modifier.width(12.dp))
            Column {
                Text(label, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = tide.dockMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
        }
    }
}

/** Tiles two by two. */
@Composable
fun PanelGrid(tiles: List<@Composable (Modifier) -> Unit>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { it(Modifier.weight(1f)) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}
