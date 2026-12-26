package com.gng.app.ui.theme

import android.app.Activity
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import com.gng.app.data.ThemeMode

val LocalIsDark = staticCompositionLocalOf { false }

/** Dynamic colour needs Android 12+. Older phones always get the brand palette. */
val DynamicColorSupported: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

@Composable
fun GngTheme(mode: ThemeMode, accent: Accent, content: @Composable () -> Unit) {
    val dark = when (mode) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    val context = LocalContext.current
    val colors = remember(accent, dark) {
        if (accent == Accent.Wallpaper && DynamicColorSupported) {
            if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        } else {
            accentScheme(accent, dark)
        }
    }

    // The activity is edge-to-edge; make the system bar icons readable when the app theme
    // is forced light or dark against the system setting.
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !dark
            controller.isAppearanceLightNavigationBars = !dark
        }
    }

    CompositionLocalProvider(LocalIsDark provides dark, LocalTide provides if (dark) TideDark else TideLight) {
        MaterialTheme(colorScheme = colors, typography = GngTypography, shapes = GngShapes, content = content)
    }
}

/** Stable per-person colours for avatars and chat names. */
data class AvatarColor(val container: Color, val content: Color)

private val AvatarColors = ChatColors.map { AvatarColor(it.color, it.ink) }

fun avatarColors(@Suppress("UNUSED_PARAMETER") scheme: ColorScheme): List<AvatarColor> = AvatarColors

fun pickAvatarColor(palette: List<AvatarColor>, key: String): AvatarColor =
    palette[Math.floorMod(key.hashCode(), palette.size)]
