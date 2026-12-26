package com.gng.app.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import com.materialkolor.PaletteStyle
import com.materialkolor.dynamicColorScheme

/**
 * The colour the app is themed around, picked in Settings. Like Telegram and WhatsApp: one accent
 * on clean neutral surfaces. [Wallpaper] follows the phone's Material You colours instead.
 */
enum class Accent(val label: String, val seed: Color?) {
    Blue("Blue", Color(0xFF2F8CF0)),
    Green("Green", Color(0xFF00A884)),
    Purple("Purple", Color(0xFF7C5CFA)),
    Orange("Orange", Color(0xFFF07B2F)),
    Pink("Pink", Color(0xFFE8506E)),
    Wallpaper("Wallpaper", null),
    ;

    companion object {
        val Default = Blue
        fun from(name: String?) = entries.firstOrNull { it.name == name } ?: Default
    }
}

/** [accent]'s colours on Tide's neutral surfaces. */
fun accentScheme(accent: Accent, dark: Boolean, tide: TideTokens = if (dark) TideDark else TideLight): ColorScheme {
    val seed = accent.seed ?: Accent.Default.seed!!
    // Fidelity keeps the accent close to the seed, so blue looks like blue rather than a pastel of it.
    val generated = dynamicColorScheme(seedColor = seed, isDark = dark, isAmoled = false, style = PaletteStyle.Fidelity)
    val t = tide
    // Neutral, slightly warm surfaces, with cards on paper.
    val high = lerp(t.bg, t.ink, if (dark) 0.15f else 0.06f)
    return generated.copy(
        background = t.bg, onBackground = t.ink, surface = t.bg, onSurface = t.ink,
        surfaceVariant = high, onSurfaceVariant = t.muted, surfaceTint = Color.Transparent,
        surfaceContainerLowest = t.paper, surfaceContainerLow = t.person, surfaceContainer = t.person,
        surfaceContainerHigh = high, surfaceContainerHighest = lerp(t.bg, t.ink, if (dark) 0.21f else 0.10f),
        surfaceBright = t.person, surfaceDim = lerp(t.bg, t.ink, 0.12f),
        inverseSurface = t.dock, inverseOnSurface = t.dockInk,
        outline = lerp(t.bg, t.ink, 0.45f), outlineVariant = lerp(t.bg, t.ink, if (dark) 0.2f else 0.13f),
    )
}
