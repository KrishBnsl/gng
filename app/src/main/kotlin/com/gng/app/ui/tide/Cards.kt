package com.gng.app.ui.tide

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.groups.CALL_GREEN
import com.gng.app.ui.groups.ConversationRow
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.ChatColor
import com.gng.app.ui.theme.LocalTide
import com.gng.app.ui.theme.NameFont

/** How much of each card is hidden behind the one after it. */
val CARD_TUCK = 34.dp
private val CARD = RoundedCornerShape(36.dp)

/** The first gang is big; the rest are lines you can scan. */
enum class CardKind { Big, Gang, Person }

fun kindOf(row: ConversationRow, index: Int) = when {
    row.conversation.isDm -> CardKind.Person
    index == 0 -> CardKind.Big
    else -> CardKind.Gang
}

private fun nameSize(kind: CardKind, name: String) = when (kind) {
    CardKind.Big -> if (name.length <= 11) 44 else if (name.length <= 17) 36 else 30
    CardKind.Gang -> if (name.length <= 17) 30 else 25
    CardKind.Person -> 22
}

/** One chat on the home list. Tap it and it becomes the chat. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ChatCard(
    row: ConversationRow,
    kind: CardKind,
    color: ChatColor,
    pinned: Boolean,
    inCall: Boolean,
    last: Boolean,
    stage: StageState?,
    onClick: () -> Unit,
    onHold: () -> Unit,
    onJoinCall: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tide = LocalTide.current
    val id = row.conversation.id
    val density = LocalDensity.current
    val back = if (kind == CardKind.Person) tide.person else color.color
    val ink = if (kind == CardKind.Person) tide.ink else color.ink
    var at by remember { mutableStateOf<LayoutCoordinates?>(null) }
    var written by remember { mutableStateOf(row.title) }
    var name by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val spot by rememberUpdatedState<() -> CardSpot?> {
        at?.takeIf { it.isAttached }?.let { c ->
            val title = name?.takeIf { it.isAttached }?.let { c.localPositionOf(it, Offset.Zero) } ?: Offset.Zero
            CardSpot(Rect(c.positionInWindow(), androidx.compose.ui.geometry.Size(c.size.width.toFloat(), c.size.height.toFloat())), back, ink, title, with(density) { nameSize(kind, row.title).sp.toPx() }, row.title, written)
        }
    }
    if (stage != null) {
        DisposableEffect(id) {
            val mine = { spot() }
            stage.cards[id] = mine
            onDispose { if (stage.cards[id] === mine) stage.cards.remove(id) }
        }
    }
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.975f else 1f, Motion.snap(), label = "press")
    val haptics = LocalHapticFeedback.current
    Surface(
        color = back, contentColor = ink, shape = CARD,
        modifier = modifier.fillMaxWidth().onGloballyPositioned { at = it }
            // While it's open, the chat is this card.
            .graphicsLayer { scaleX = scale; scaleY = scale; alpha = if (stage?.cardId == id && stage.current != null) 0f else 1f }
            .clip(CARD)
            .combinedClickable(press, null, onClick = onClick, onLongClickLabel = "Options", onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); onHold() }),
    ) {
        Column {
            CardBody(row, kind, color, pinned, inCall, onJoinCall, onName = { written = it }, onNamePlaced = { name = it })
            if (!last) Spacer(Modifier.height(CARD_TUCK))
        }
    }
}

/** A line of text the way it was drawn: with "…" where it was cut short. */
internal fun TextLayoutResult.written(): String = layoutInput.text.text.let { if (isLineEllipsized(0)) it.take(getLineEnd(0, visibleEnd = true)) + "…" else it }

/** What's written on a card. [named] false leaves a gap for the name, which flies into the chat on its own; [onName] hears what fitted of it, [onNamePlaced] where it is. */
@Composable
fun CardBody(row: ConversationRow, kind: CardKind, color: ChatColor, pinned: Boolean, inCall: Boolean, onJoinCall: () -> Unit, named: Boolean = true, onName: (String) -> Unit = {}, onNamePlaced: (LayoutCoordinates) -> Unit = {}) {
    val tide = LocalTide.current
    val conv = row.conversation
    val unread = conv.unreadCount > 0
    val name = @Composable { modifier: Modifier ->
        val size = nameSize(kind, row.title)
        Text(
            row.title, fontFamily = NameFont, fontWeight = FontWeight.ExtraBold, fontSize = size.sp, lineHeight = (size * 1.08f).sp, letterSpacing = (-0.03).em,
            maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (named) LocalContentColor.current else Color.Transparent, modifier = modifier.onPlaced(onNamePlaced),
            style = LocalTextStyle.current.copy(textMotion = TextMotion.Animated), onTextLayout = { onName(it.written()) },
        )
    }
    val marks = @Composable {
        val ink = LocalContentColor.current.copy(alpha = 0.75f)
        if (conv.isMuted) GngIcon(GngIcons.NotificationsOff, "Muted", size = 17.dp, tint = ink, modifier = Modifier.padding(start = 8.dp))
        if (pinned) GngIcon(GngIcons.PushPinFill, "Pinned", size = 17.dp, tint = ink, modifier = Modifier.padding(start = 8.dp))
    }
    if (kind == CardKind.Person) {
        Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 20.dp, top = 14.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(row.title, row.other?.avatarUrl, size = 46.dp, colorKey = conv.otherUserId ?: conv.id, color = color)
            Column(Modifier.padding(start = 14.dp).weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) { name(Modifier.weight(1f, fill = false)); marks() }
                Spacer(Modifier.height(1.dp))
                Text(row.preview, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (unread) tide.ink else tide.muted, fontWeight = if (unread) FontWeight.Medium else null)
            }
            if (inCall) JoinPill(onJoinCall)
            else if (unread) Count(conv.unreadCount, conv.unreadMentions > 0, if (row.quiet) tide.well else color.color, if (row.quiet) tide.muted else color.ink)
        }
        return
    }
    Column(Modifier.fillMaxWidth().padding(start = 22.dp, end = 18.dp, top = 17.dp, bottom = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) { name(Modifier.weight(1f, fill = false)); marks() }
            conv.photoUrl?.let {
                AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.padding(start = 12.dp).size(if (kind == CardKind.Big) 44.dp else 36.dp).clip(CircleShape).background(color.veil))
            }
            Box(Modifier.padding(start = 12.dp)) {
                if (inCall) JoinPill(onJoinCall)
                else if (unread) Count(conv.unreadCount, conv.unreadMentions > 0, if (row.quiet) color.veil else color.pill, if (row.quiet) color.ink else color.onPill, big = kind == CardKind.Big)
            }
        }
        if (kind == CardKind.Big) {
            Spacer(Modifier.height(12.dp))
            row.channel?.let { Text(it, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold) }
            Text(row.preview, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp), maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
            Spacer(Modifier.height(6.dp))
        } else {
            Row(Modifier.padding(top = 3.dp)) {
                row.channel?.let { Text("$it  ", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, maxLines = 1) }
                Text(row.preview, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (unread) FontWeight.Medium else null)
            }
        }
    }
}

@Composable
private fun Count(count: Long, tagged: Boolean, back: Color, ink: Color, big: Boolean = false) {
    val size = if (big) 40.dp else 28.dp
    Box(
        Modifier.defaultMinSize(size, size).background(back, CircleShape).padding(horizontal = 8.dp).semantics { contentDescription = "$count unread" + if (tagged) ", you're tagged" else "" },
        contentAlignment = Alignment.Center,
    ) {
        Text((if (tagged) "@" else "") + if (count > 99) "99+" else "$count", color = ink, fontWeight = FontWeight.Bold, fontSize = if (big) 17.sp else 14.sp, lineHeight = 18.sp)
    }
}

@Composable
private fun JoinPill(onClick: () -> Unit) {
    Surface(onClick = onClick, color = CALL_GREEN, contentColor = Color.White, shape = CircleShape) {
        Row(Modifier.height(40.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.Call, null, size = 18.dp)
            Spacer(Modifier.width(6.dp))
            Text("Join", style = MaterialTheme.typography.labelLarge)
        }
    }
}
