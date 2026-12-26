package com.gng.app.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.gng.app.R

/** Bricolage Grotesque (OFL): names and headings. Its letters get tighter as they get bigger. */
@OptIn(ExperimentalTextApi::class)
val NameFont = FontFamily(
    listOf(600, 700, 800).map { w ->
        Font(
            resId = R.font.bricolage_grotesque, weight = FontWeight(w),
            variationSettings = FontVariation.Settings(FontVariation.weight(w), FontVariation.Setting("opsz", 32f), FontVariation.width(100f)),
        )
    },
)

/** Geist (OFL): everything you read. */
@OptIn(ExperimentalTextApi::class)
val GngFont = FontFamily(
    listOf(400, 500, 600, 700).map { w ->
        Font(resId = R.font.geist, weight = FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
    },
)

private fun style(size: Int, line: Int, weight: Int, tracking: Float = 0f, family: FontFamily = GngFont) = TextStyle(
    fontFamily = family,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontWeight = FontWeight(weight),
    letterSpacing = tracking.em,
)

val GngTypography = Typography(
    displayLarge = style(57, 60, 800, -0.04f, NameFont),
    displayMedium = style(45, 48, 800, -0.04f, NameFont),
    displaySmall = style(36, 40, 800, -0.035f, NameFont),
    headlineLarge = style(32, 36, 800, -0.03f, NameFont),
    headlineMedium = style(28, 32, 800, -0.03f, NameFont),
    headlineSmall = style(24, 28, 800, -0.025f, NameFont),
    titleLarge = style(22, 26, 800, -0.02f, NameFont),
    titleMedium = style(17, 23, 600, -0.005f),
    titleSmall = style(15, 20, 600),
    bodyLarge = style(16, 23, 400),
    bodyMedium = style(15, 21, 400),
    bodySmall = style(13, 18, 400),
    labelLarge = style(15, 20, 600),
    labelMedium = style(13, 17, 500),
    labelSmall = style(12, 16, 500),
)
