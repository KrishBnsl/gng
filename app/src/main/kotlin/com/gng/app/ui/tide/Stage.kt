package com.gng.app.ui.tide

import android.app.Activity
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.spring
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.gng.app.ui.theme.ChatColor
import com.gng.app.ui.theme.LocalIsDark
import com.gng.app.ui.theme.LocalTide
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Tide's two springs: things that travel, and things that snap. */
object Motion {
    fun <T> travel(visibility: T? = null): FiniteAnimationSpec<T> = spring(dampingRatio = 0.86f, stiffness = 300f, visibilityThreshold = visibility)
    fun <T> snap(visibility: T? = null): FiniteAnimationSpec<T> = spring(dampingRatio = 0.72f, stiffness = 520f, visibilityThreshold = visibility)
}

/** 0 before [from], 1 after [to], straight in between. */
fun ramp(p: Float, from: Float, to: Float): Float = ((p - from) / (to - from)).coerceIn(0f, 1f)
fun mix(a: Float, b: Float, p: Float): Float = a + (b - a) * p

/** Home steps back a little behind an open chat. */
internal fun homeScale(p: Float) = mix(1f, 0.95f, p.coerceIn(0f, 1f))

/** The card a chat grows out of: where it is on screen, and where its name is written. */
data class CardSpot(
    val bounds: Rect,
    val color: Color,
    val ink: Color,
    /** The name's top left corner in the card, and its text size, in pixels. */
    val title: Offset,
    val titleSize: Float,
    val name: String,
    /** The name the way the card has it: with "…" if it didn't fit. */
    val written: String = name,
    /** The top of the card after it, which lies over the bottom of this one. */
    val next: Float? = null,
)

/** A chat to show: a gang, DM or channel id, the gang or DM it belongs to, "voice"/"video" to start a call, and a tool (a GroupTab) to open on. */
data class OpenChat(val id: String, val card: String = id, val call: String? = null, val tool: String? = null)

/**
 * Home, with the open chat growing out of its card on top. Home stays where it is underneath, so putting a chat
 * back follows your finger and can be caught halfway.
 */
@Stable
class StageState(private val scope: CoroutineScope, start: List<OpenChat>) {
    /** The chats on top of each other, the one you see last ("Message" on someone in a gang opens a second). */
    var stack by mutableStateOf(start)
        private set
    val current: OpenChat? get() = stack.lastOrNull()

    /** Where home drew each chat's card, by gang or DM id. */
    val cards = HashMap<String, () -> CardSpot?>()
    /** The gang or DM the open chat belongs to. */
    var cardId by mutableStateOf<String?>(null)
        private set
    var spot by mutableStateOf<CardSpot?>(null)
        private set

    var size = Size.Zero
        internal set
    /** 0: the card in the list. 1: the chat fills the screen. */
    val progress = Animatable(if (start.isEmpty()) 0f else 1f)
    /** What the chat covers right now. */
    val bounds = Animatable(Rect.Zero, Rect.VectorConverter)
    private var job: Job? = null
    /** On its way back into its card. */
    private var closing = false
    /** Everything the chat loaded can go. */
    var onClosed: (String) -> Unit = {}

    /** Where a card will be once home isn't pushed back any more. */
    private fun spotOf(card: String): CardSpot? = cards[card]?.invoke()?.let { s ->
        val k = homeScale(progress.value)
        val mid = Offset(size.width / 2, size.height / 2)
        fun still(at: Offset) = mid + (at - mid) / k
        val bounds = Rect(still(s.bounds.topLeft), s.bounds.size)
        val next = cards.filterKeys { it != card }.values.mapNotNull { it()?.bounds?.topLeft?.let(::still)?.y }.filter { it > bounds.top && it < bounds.bottom }.minOrNull()
        s.copy(bounds = bounds, next = next)
    }

    /**
     * Where the card after this one starts to lie over the chat, or null when it doesn't. In the list each card is
     * tucked under the next, but an open chat is on top of them all: it slides out from under it, and back in.
     */
    internal fun tuckedAt(): Float? {
        val spot = spot ?: return null
        val next = spot.next ?: return null
        val out = ramp(progress.value, 0f, 0.2f)
        if (out >= 1f) return null
        val top = size.height / 2 + (next - size.height / 2) * homeScale(progress.value)
        return maxOf(top, bounds.value.bottom - (spot.bounds.bottom - next) * (1f - out))
    }

    /** How much of the bottom of the screen the chat covers: the dock is gone when its message box is there. */
    fun covered(): Float = if (stack.isEmpty() || size.height <= 0f) 0f else ramp(bounds.value.bottom, size.height * 0.88f, size.height * 0.995f)

    private fun full() = Rect(0f, 0f, size.width, size.height)
    private fun resting() = Rect(size.width * 0.03f, size.height * 0.45f, size.width * 0.97f, size.height * 0.60f)

    internal fun resized(to: Size) {
        if (to == size) return
        size = to
        if (stack.isEmpty() || closing) return
        // The phone was turned, or the chat was opened before there was a screen (from a notification).
        job?.cancel()
        job = scope.launch { progress.snapTo(1f); bounds.snapTo(full()) }
    }

    /** [card]: the gang or DM it belongs to, when that isn't [id] itself. */
    fun open(id: String, card: String = id, call: String? = null, tool: String? = null) {
        val next = OpenChat(id, card, call, tool)
        if (current?.id == id && cardId == card && call == null) return settle()
        if (closing) {
            // Tapped another one while this was still going back: that one instead.
            val old = stack
            stack = emptyList()
            closing = false
            old.filterNot { it.id == id }.forEach { onClosed(it.id) }
        }
        if (stack.isNotEmpty()) {
            // Straight from one chat to another: no card to grow from.
            stack = stack.filterNot { it.id == id } + next
            cardId = card
            spot = spotOf(card)
            return settle()
        }
        cardId = card
        spot = spotOf(card)
        stack = listOf(next)
        if (size == Size.Zero) return
        job?.cancel()
        job = scope.launch {
            progress.snapTo(0f)
            bounds.snapTo(spot?.bounds ?: resting())
            launch { progress.animateTo(1f, Motion.travel(0.0005f)) }
            bounds.animateTo(full(), Motion.travel(Rect(0.5f, 0.5f, 0.5f, 0.5f)))
        }
    }

    /** Back: the chat under this one, or into its card. */
    fun back() {
        val top = current ?: return
        if (stack.size > 1) {
            stack = stack.dropLast(1)
            cardId = current?.card
            spot = null
            settle()
            onClosed(top.id)
            return
        }
        // The card may have moved since (a new message puts it on top).
        spot = cardId?.let(::spotOf) ?: spot
        job?.cancel()
        closing = true
        job = scope.launch {
            launch { progress.animateTo(0f, Motion.travel(0.002f)) }
            bounds.animateTo(spot?.bounds ?: resting(), Motion.travel(Rect(1f, 1f, 1f, 1f)))
            progress.snapTo(0f)
            stack = emptyList()
            cardId = null
            closing = false
            onClosed(top.id)
        }
    }

    /** Your finger has the chat, [dy] pixels down from the top. */
    fun drag(dy: Float) {
        if (size.height <= 0f) return
        job?.cancel()
        closing = false
        val y = dy.coerceAtLeast(0f)
        val f = (y / (size.height * 0.6f)).coerceIn(0f, 1f)
        val side = size.width * 0.03f * f
        job = scope.launch {
            bounds.snapTo(Rect(side, y, size.width - side, size.height + size.height * 0.05f * f))
            progress.snapTo(1f - 0.3f * f)
        }
    }

    fun settle() {
        job?.cancel()
        closing = false
        job = scope.launch {
            launch { progress.animateTo(1f, Motion.travel(0.0005f)) }
            bounds.animateTo(full(), Motion.travel(Rect(0.5f, 0.5f, 0.5f, 0.5f)))
        }
    }

    /** Gone at once, with no way back: a hidden chat when gng locks. */
    fun drop() {
        val old = stack
        job?.cancel()
        closing = false
        stack = emptyList()
        cardId = null
        spot = null
        job = scope.launch { progress.snapTo(0f) }
        old.forEach { onClosed(it.id) }
    }

    /** Let go after a drag. */
    fun release(dy: Float, velocity: Float) {
        if (velocity > 1400f || (dy > size.height * 0.16f && velocity > -600f)) back() else settle()
    }

    companion object {
        fun saver(scope: CoroutineScope) = listSaver<StageState, String>(
            save = { s -> s.stack.flatMap { listOf(it.id, it.card) } },
            restore = { saved -> StageState(scope, saved.chunked(2).map { (id, card) -> OpenChat(id, card) }).apply { cardId = current?.card } },
        )
    }
}

@Composable
fun rememberStage(): StageState {
    val scope = rememberCoroutineScope()
    return rememberSaveable(saver = StageState.saver(scope)) { StageState(scope, emptyList()) }
}

/** The stage a chat is on; null in previews, where it just fills the screen. */
val LocalStage = staticCompositionLocalOf<StageState?> { null }

/** Put this on whatever should pull the chat down when it's dragged. */
@Composable
fun Modifier.pullsChatDown(): Modifier {
    val stage = LocalStage.current ?: return this
    var y by remember { mutableStateOf(0f) }
    return draggable(
        rememberDraggableState { d -> y += d; stage.drag(y) }, Orientation.Vertical,
        onDragStarted = { y = stage.bounds.value.top },
        onDragStopped = { velocity -> stage.release(y, velocity) },
    )
}

/** A rounded rectangle somewhere inside the thing it clips, less what the next card covers from [tucked] down. */
private class PartOf(private val bounds: Rect, private val radius: Float, private val tucked: Float?) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val corner = CornerRadius(radius.coerceAtLeast(0f))
        val whole = RoundRect(bounds, corner)
        if (tucked == null || tucked >= bounds.bottom) return Outline.Rounded(whole)
        val next = Path().apply { addRoundRect(RoundRect(bounds.left, tucked, bounds.right, bounds.bottom + 2 * corner.y, corner)) }
        return Outline.Generic(Path.combine(PathOperation.Difference, Path().apply { addRoundRect(whole) }, next))
    }
}

@Composable
fun Stage(
    state: StageState,
    colorOf: (String?) -> ChatColor,
    home: @Composable () -> Unit,
    /** What the card said, fading out as the chat opens. */
    ghost: @Composable (cardId: String) -> Unit,
    chat: @Composable (OpenChat) -> Unit,
    dock: @Composable () -> Unit,
) {
    val tide = LocalTide.current
    val stores = viewModel<ChatStores>()
    SideEffect { state.onClosed = stores::clear }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val size = Size(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat())
        SideEffect { state.resized(size) }
        val open = state.current
        val color = colorOf(state.cardId)
        BarIcons(state, color)

        // Nothing to draw underneath a chat that fills the screen.
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                scaleX = homeScale(state.progress.value); scaleY = scaleX
            }.drawWithContent { if (state.progress.value < 0.999f || state.current == null) drawContent() }
                // Nor for a screen reader to find there.
                .then(if (open != null) Modifier.clearAndSetSemantics {} else Modifier),
        ) { home() }
        Box(Modifier.fillMaxSize().drawBehind { val p = state.progress.value; if (p > 0f && p < 0.999f) drawRect(tide.scrim, alpha = ramp(p, 0f, 1f) * 0.6f) })

        if (open != null) {
            PredictiveBackHandler { events ->
                try {
                    events.collect { state.drag(it.progress * size.height * 0.22f) }
                    state.back()
                } catch (e: CancellationException) {
                    state.settle()
                    throw e
                }
            }
            val corner = with(density) { 36.dp.toPx() }
            Box(
                Modifier.fillMaxSize().graphicsLayer {
                    val b = state.bounds.value
                    clip = true
                    // Square corners once it fills the screen.
                    shape = PartOf(if (b.width <= 0f) Rect(Offset.Zero, this.size) else b, corner * (1f - ramp(state.progress.value, 0.985f, 1f)), state.tuckedAt())
                }.drawBehind {
                    val p = state.progress.value
                    val from = state.spot?.color ?: color.color
                    drawRect(lerp(from, color.color, ramp(p, 0f, 0.35f)))
                },
            ) {
                Box(Modifier.fillMaxSize().graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; translationY = state.bounds.value.top; alpha = ramp(state.progress.value, 0.02f, 0.2f).let { if (state.spot == null) it else 1f } }) {
                    CompositionLocalProvider(LocalStage provides state) {
                        key(open.id) { ChatScope(open.id, stores) { chat(open) } }
                    }
                }
                state.spot?.let { spot ->
                    val fading by remember { derivedStateOf { state.progress.value < 0.4f } }
                    val id = state.cardId
                    if (fading && id != null) {
                        Box(
                            Modifier.width(with(density) { spot.bounds.width.toDp() })
                                .graphicsLayer { translationX = state.bounds.value.left; translationY = state.bounds.value.top },
                        ) { Box(Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.ModulateAlpha; alpha = 1f - ramp(state.progress.value, 0f, 0.3f) }) { ghost(id) } }
                    }
                }
            }
        }
        dock()
    }
}

/** Dark or light clock and battery, for whatever colour is behind them. */
@Composable
private fun BarIcons(state: StageState, color: ChatColor) {
    val dark = LocalIsDark.current
    val view = LocalView.current
    val overChat by remember { derivedStateOf { state.current != null && state.progress.value > 0.6f && state.bounds.value.top < 60f } }
    val lightBars = if (overChat) color.ink.luminance() < 0.5f else !dark
    DisposableEffect(lightBars, dark) {
        val bars = (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view) }
        bars?.isAppearanceLightStatusBars = lightBars
        // Another page (settings) goes by the theme.
        onDispose { bars?.isAppearanceLightStatusBars = !dark }
    }
}

/** Keeps each open chat's view models apart, so they stop listening when that chat is closed. */
class ChatStores : ViewModel() {
    private val stores = HashMap<String, ViewModelStore>()
    fun of(id: String): ViewModelStore = stores.getOrPut(id) { ViewModelStore() }
    fun clear(id: String) { stores.remove(id)?.clear() }
    override fun onCleared() { stores.values.forEach { it.clear() }; stores.clear() }
}

@Composable
private fun ChatScope(id: String, stores: ChatStores, content: @Composable () -> Unit) {
    val owner = remember(id) { object : ViewModelStoreOwner { override val viewModelStore = stores.of(id) } }
    CompositionLocalProvider(LocalViewModelStoreOwner provides owner, content = content)
}
