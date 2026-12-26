package com.gng.app.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance

/** The neutrals of the Tide look: warm paper by day, ink by night. Colour comes from the chats. */
@Immutable
data class TideTokens(
    val bg: Color,
    val ink: Color,
    val muted: Color,
    /** The sheet messages are on. */
    val paper: Color,
    /** Set into the paper: other people's messages, the message box. */
    val well: Color,
    /** A person's card on the home list. */
    val person: Color,
    val dock: Color,
    val dockInk: Color,
    val dockMuted: Color,
    val dockTile: Color,
    /** The round camera button on the dock. */
    val camera: Color,
    val cameraInk: Color,
    val scrim: Color,
)

val TideLight = TideTokens(
    bg = Color(0xFFF4F2F0), ink = Color(0xFF120D0A), muted = Color(0xFF635B56), paper = Color(0xFFFFFFFF), well = Color(0xFFF1EFED),
    person = Color(0xFFFFFFFF), dock = Color(0xFF120D0A), dockInk = Color(0xFFFFFFFF), dockMuted = Color(0xFFB9B1AC), dockTile = Color(0xFF2B2421),
    camera = Color(0xFFFFFFFF), cameraInk = Color(0xFF120D0A), scrim = Color(0x57120D0A),
)
val TideDark = TideTokens(
    bg = Color(0xFF000000), ink = Color(0xFFF8F3F0), muted = Color(0xFFAAA09A), paper = Color(0xFF121010), well = Color(0xFF262120),
    person = Color(0xFF1D1A18), dock = Color(0xFF2A2522), dockInk = Color(0xFFF8F3F0), dockMuted = Color(0xFFB5ABA5), dockTile = Color(0xFF3D3632),
    camera = Color(0xFFF8F3F0), cameraInk = Color(0xFF120D0A), scrim = Color(0x99000000),
)

/** Among your hidden chats: always dark, and a little warm, so you can tell where you are. */
val TideHidden = TideDark.copy(bg = Color(0xFF1F1713))

val LocalTide = staticCompositionLocalOf { TideLight }

/** A chat's colour, and what's readable on it. */
@Immutable
data class ChatColor(val color: Color, val ink: Color) {
    /** Buttons and tiles on the colour. */
    val veil: Color get() = if (ink.luminance() > 0.5f) Color.White.copy(alpha = 0.18f) else ink.copy(alpha = 0.10f)
    /** The picked channel: a solid pill in the ink, with the colour (or ink on white) for its text. */
    val pill: Color get() = ink
    val onPill: Color get() = if (ink.luminance() > 0.5f) Color(0xFF120D0A) else color
}

val ChatColors = listOf(
    ChatColor(Color(0xFFFF6A2B), Color(0xFF1A0B04)), // orange
    ChatColor(Color(0xFF5B34F2), Color(0xFFFFFFFF)), // violet
    ChatColor(Color(0xFFC8F03C), Color(0xFF151A04)), // lime
    ChatColor(Color(0xFFFF8FC7), Color(0xFF29091B)), // pink
    ChatColor(Color(0xFF5FD9C2), Color(0xFF04201A)), // teal
    ChatColor(Color(0xFFFFD02E), Color(0xFF1F1600)), // yellow
    ChatColor(Color(0xFF7DB4FF), Color(0xFF04182F)), // sky
    ChatColor(Color(0xFFD3122F), Color(0xFFFFFFFF)), // cherry
)

/** The colour of the chat being shown. */
val LocalChatColor = staticCompositionLocalOf { ChatColors[0] }

/**
 * Which of [size] colours each chat has. Ones already given stay as they are; a new chat gets the one its id
 * picks, or the least used if that one is taken, so chats look different for as long as there are colours left.
 */
fun assignColors(given: Map<String, Int>, ids: List<String>, size: Int = ChatColors.size): Map<String, Int> {
    val out = given.filterValues { it in 0 until size }.toMutableMap()
    val used = IntArray(size)
    ids.forEach { id -> out[id]?.let { used[it]++ } }
    ids.distinct().filter { it !in out }.forEach { id ->
        val own = Math.floorMod(id.hashCode(), size)
        val least = used.min()
        val pick = (0 until size).map { (own + it) % size }.first { used[it] == least }
        out[id] = pick
        used[pick]++
    }
    return out
}

fun chatColor(index: Int?): ChatColor = ChatColors[Math.floorMod(index ?: 0, ChatColors.size)]

/** [this] moved towards black or white until it can be read on [on] (4.5:1), for text in a chat's colour. */
fun Color.readableOn(on: Color): Color {
    val to = if (on.luminance() > 0.4f) Color(0xFF120D0A) else Color.White
    var step = 0f
    while (step < 1f) {
        val c = lerp(this, to, step)
        if (contrast(c, on) >= 4.5f) return c
        step += 0.06f
    }
    return to
}

fun contrast(a: Color, b: Color): Float {
    val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
    return (hi + 0.05f) / (lo + 0.05f)
}

/** Everything inside an open chat: on paper, with the chat's own colour as the accent. */
fun ColorScheme.inChat(chat: ChatColor, tide: TideTokens): ColorScheme {
    val dark = tide.paper.luminance() < 0.5f
    val text = chat.color.readableOn(tide.paper)
    val soft = lerp(tide.paper, chat.color, if (dark) 0.32f else 0.22f)
    return copy(
        primary = text, onPrimary = if (contrast(Color.White, text) >= 4.5f) Color.White else Color(0xFF120D0A),
        primaryContainer = soft, onPrimaryContainer = tide.ink, secondaryContainer = soft, onSecondaryContainer = tide.ink,
        background = tide.paper, surface = tide.paper, onBackground = tide.ink, onSurface = tide.ink, onSurfaceVariant = tide.muted,
        surfaceContainerLowest = tide.paper, surfaceContainerLow = tide.paper, surfaceContainer = tide.well, surfaceContainerHigh = tide.well,
        surfaceContainerHighest = lerp(tide.well, tide.ink, 0.07f),
    )
}
