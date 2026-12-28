package com.gng.app.ui.tide

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.ChatColor
import com.gng.app.ui.theme.LocalChatColor
import com.gng.app.ui.theme.LocalTide
import com.gng.app.ui.theme.NameFont
import com.gng.app.ui.theme.inChat

private val NAME = 25.sp

/**
 * An open chat: its colour on top, paper below. The tools ([hub]) are printed on the colour behind the paper, and
 * the paper slides down to show them.
 */
@Composable
fun ChatFrame(
    title: String,
    subtitle: @Composable () -> Unit,
    onTitle: () -> Unit,
    onBack: () -> Unit,
    /** Buttons before the +. */
    actions: @Composable RowScope.() -> Unit,
    /** Under the name: channel tabs, or the tool that's open. */
    strip: (@Composable () -> Unit)?,
    hubOpen: Boolean,
    onHub: (Boolean) -> Unit,
    hub: @Composable () -> Unit,
    content: @Composable () -> Unit,
) {
    val color = LocalChatColor.current
    val tide = LocalTide.current
    val stage = LocalStage.current
    val density = LocalDensity.current
    // Read while drawing, not here: the chat shouldn't be put together again for every frame.
    val shown = animateFloatAsState(if (hubOpen) 1f else 0f, Motion.travel(0.001f), label = "hub")
    val hubThere by remember { derivedStateOf { shown.value > 0f } }
    val hubDone by remember { derivedStateOf { shown.value >= 1f } }
    var hubHeight by remember { mutableFloatStateOf(0f) }
    // Not state: the name needs it in the very first frame, before anything could be put together again.
    val frame = remember { arrayOfNulls<LayoutCoordinates>(1) }
    fun open() = stage?.progress?.value ?: 1f

    Box(Modifier.fillMaxSize().then(if (stage == null) Modifier.background(color.color) else Modifier).onPlaced { frame[0] = it }) {
        androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides color.ink) {
            Column(Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxWidth().pullsChatDown().statusBarsPadding().padding(top = 8.dp)) {
                    Box(Modifier.align(Alignment.CenterHorizontally).graphicsLayer { alpha = ramp(open(), 0.6f, 1f) }.size(40.dp, 5.dp).background(color.ink.copy(alpha = 0.28f), CircleShape))
                    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 8.dp).height(52.dp), verticalAlignment = Alignment.CenterVertically) {
                        VeilButton(GngIcons.ExpandMore, "Back to chats", color, onBack, Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = ramp(open(), 0.4f, 0.9f) })
                        Column(
                            // Not clipped: the name flies in from outside.
                            Modifier.padding(start = 6.dp).weight(1f).clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClick = onTitle).padding(horizontal = 6.dp),
                            verticalArrangement = Arrangement.Center,
                        ) {
                            FlyingName(title, color, stage, frame)
                            Box(Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = ramp(open(), 0.4f, 0.9f) }) { subtitle() }
                        }
                        Row(Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = ramp(open(), 0.4f, 0.9f) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            actions()
                            val turn by animateFloatAsState(if (hubOpen) 45f else 0f, Motion.snap(), label = "plus")
                            VeilButton(GngIcons.Add, if (hubOpen) "Close tools" else "Plans, money, map and more", color, { onHub(!hubOpen) }, turned = { turn })
                        }
                    }
                    strip?.let { Box(Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = ramp(open(), 0.4f, 0.9f) }) { it() } }
                }
                Box(Modifier.weight(1f)) {
                    if (hubOpen || hubThere) {
                        Box(
                            Modifier.fillMaxWidth().onSizeChanged { hubHeight = it.height.toFloat() }
                                .graphicsLayer { alpha = ramp(shown.value, 0.1f, 0.8f); translationY = -24.dp.toPx() * (1f - shown.value) },
                        ) { hub() }
                    }
                    val corner = with(density) { 34.dp.toPx() }
                    val rise = with(density) { 160.dp.toPx() }
                    // Once it's down, the paper really ends there, so screen readers (and fingers) can get at the tools.
                    val down = hubOpen && hubDone
                    Box(
                        Modifier.padding(top = if (down) with(density) { hubHeight.toDp() } else 0.dp).fillMaxSize().graphicsLayer {
                            val p = open()
                            // Fading each thing on its own spares the phone a second copy of the whole screen.
                            compositingStrategy = CompositingStrategy.ModulateAlpha
                            translationY = rise * (1f - p.coerceIn(0f, 1f))
                            alpha = if (stage == null || stage.spot == null) 1f else ramp(p, 0.04f, 0.3f)
                            clip = true
                            shape = From(if (down) 0f else hubHeight * shown.value, corner)
                        }.background(tide.paper).navigationBarsPadding(),
                    ) {
                        MaterialTheme(MaterialTheme.colorScheme.inChat(color, tide)) {
                            androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides tide.ink) { content() }
                        }
                    }
                }
            }
        }
    }
}

/** Rounded on top, [top] pixels down; the bottom corners are out of sight. */
private class From(private val top: Float, private val corner: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density) =
        Outline.Rounded(RoundRect(0f, top.coerceIn(0f, size.height), size.width, size.height + corner, CornerRadius(corner)))
}

/**
 * The chat's name. While the chat opens it comes from where it was on the card, shrinking on the way. The card and
 * the top of the chat have different room for it, so what one of them cuts off fades instead of jumping.
 */
@Composable
private fun FlyingName(title: String, color: ChatColor, stage: StageState?, frame: Array<LayoutCoordinates?>) {
    var home by remember { mutableStateOf(Offset.Zero) }
    val density = LocalDensity.current
    val own = with(density) { NAME.toPx() }
    val style = TextStyle(fontFamily = NameFont, fontWeight = FontWeight.ExtraBold, fontSize = NAME, lineHeight = 27.sp, letterSpacing = (-0.03).em, textMotion = TextMotion.Animated)
    val measurer = rememberTextMeasurer(2)
    val written = stage?.spot?.written
    val onCard = remember(written, measurer, density) { written?.let { measurer.measure(it, style, softWrap = false, maxLines = 1) } }
    var here by remember { mutableStateOf<TextLayoutResult?>(null) }
    fun ink() = stage?.spot?.let { lerp(it.ink, color.ink, ramp(stage.progress.value, 0f, 0.35f)) } ?: color.ink
    Box(Modifier.onPlaced { c -> frame[0]?.takeIf { it.isAttached }?.let { home = it.localPositionOf(c, Offset.Zero) } }) {
        BasicText(
            title,
            style = style,
            maxLines = 1, overflow = TextOverflow.Ellipsis, onTextLayout = { here = it },
            color = { ink() },
            modifier = Modifier.semantics { heading() }.graphicsLayer {
                val spot = stage?.spot ?: return@graphicsLayer
                val p = stage.progress.value.coerceIn(0f, 1f)
                transformOrigin = TransformOrigin(0f, 0f)
                scaleX = mix(spot.titleSize / own, 1f, p); scaleY = scaleX
                translationX = mix(stage.bounds.value.left + spot.title.x - home.x, 0f, p)
                translationY = mix(spot.title.y - home.y, 0f, p)
            }.drawWithContent {
                val to = ramp(stage?.progress?.value ?: 1f, 0.3f, 0.6f)
                val card = onCard
                val chat = here
                val now = chat?.written()
                if (to >= 1f || card == null || chat == null || now == written) return@drawWithContent drawContent()
                val same = now!!.commonPrefixWith(written!!).length
                val cut = if (same == 0) 0f else chat.getHorizontalPosition(same, true)
                val far = maxOf(size.width, card.size.width.toFloat()) + own
                clipRect(-own, -own, cut, size.height + own) { this@drawWithContent.drawContent() }
                clipRect(cut, -own, far, size.height + own) {
                    drawText(card, ink(), alpha = 1f - to)
                    if (to > 0f) drawText(chat, ink(), alpha = to)
                }
            },
        )
    }
}

/** A round button on the chat's colour. */
@Composable
fun VeilButton(icon: Int, label: String, color: ChatColor, onClick: () -> Unit, modifier: Modifier = Modifier, turned: () -> Float = { 0f }) {
    Surface(onClick = onClick, color = color.veil, contentColor = color.ink, shape = CircleShape, modifier = modifier.size(48.dp)) {
        Box(contentAlignment = Alignment.Center) { GngIcon(icon, label, modifier = Modifier.graphicsLayer { rotationZ = turned() }) }
    }
}

/** One of a chat's tools, on the colour behind the paper. */
data class HubTile(val label: String, val note: String, val onClick: () -> Unit)

@Composable
fun Hub(tiles: List<HubTile>, more: @Composable RowScope.() -> Unit) {
    val color = LocalChatColor.current
    Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { t ->
                    Surface(onClick = t.onClick, color = color.veil, contentColor = color.ink, shape = RoundedCornerShape(26.dp), modifier = Modifier.weight(1f)) {
                        Row(Modifier.height(74.dp).padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(t.label, fontFamily = NameFont, fontWeight = FontWeight.ExtraBold, fontSize = (19f / (LocalDensity.current.fontScale / 1.1f).coerceAtLeast(1f)).sp, lineHeight = 22.sp, letterSpacing = (-0.02).em, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(t.note, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), content = more)
    }
}

/** A small button in the row under the tiles. */
@Composable
fun RowScope.HubButton(icon: Int, label: String, onClick: () -> Unit) {
    val color = LocalChatColor.current
    Surface(onClick = onClick, color = color.veil, contentColor = color.ink, shape = CircleShape, modifier = Modifier.weight(1f)) {
        Row(Modifier.height(48.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            if (LocalDensity.current.fontScale < 1.15f) {
                GngIcon(icon, null, size = 18.dp)
                Spacer(Modifier.width(5.dp))
            }
            Text(label, style = MaterialTheme.typography.labelLarge, maxLines = 1)
        }
    }
}
