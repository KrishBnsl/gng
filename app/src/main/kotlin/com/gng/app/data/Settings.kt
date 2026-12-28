package com.gng.app.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.time.Instant

enum class ThemeMode { System, Light, Dark }

/** How much of your whereabouts the gang sees. */
enum class SharingMode(val db: String) { Off("off"), Zone("zone"), Live("live") }

data class SharingState(val mode: SharingMode, val liveUntil: Instant?) {
    /** Live sharing quietly falls back to zone-only once its timer runs out. */
    fun effective(now: Instant = Instant.now()): SharingMode =
        if (mode == SharingMode.Live && (liveUntil == null || !liveUntil.isAfter(now))) SharingMode.Zone else mode
}

private val Context.dataStore by preferencesDataStore("gng_settings")

class SettingsStore(private val context: Context) {
    private val themeKey = stringPreferencesKey("theme")
    private val dynamicColorKey = booleanPreferencesKey("dynamic_color")
    private val accentKey = stringPreferencesKey("accent")
    private val lastUpdateCheckKey = longPreferencesKey("last_update_check")
    private val skippedVersionKey = stringPreferencesKey("skipped_update_version")
    private val sharingKey = stringPreferencesKey("sharing")
    private val liveUntilKey = longPreferencesKey("live_until")
    private val dmSpotsKey = stringPreferencesKey("dm_spots")
    private val dmSpotsUsedKey = booleanPreferencesKey("dm_spots_used")
    private val sharingToldKey = booleanPreferencesKey("sharing_told")
    private val farewellKey = stringPreferencesKey("farewell")
    private val pushKey = booleanPreferencesKey("push")
    private val linkPreviewsKey = booleanPreferencesKey("link_previews")
    private val previewsKey = booleanPreferencesKey("previews")
    private val receiptsKey = booleanPreferencesKey("read_receipts")
    private val remindersKey = booleanPreferencesKey("reminders")
    private val autoUpdateKey = booleanPreferencesKey("auto_update")

    /** Push notifications on this phone. Off = the token is removed from the server, so nothing is sent. */
    val push: Flow<Boolean> = context.dataStore.data.map { it[pushKey] ?: true }

    /** Show who said what in notifications, or just "New message". */
    val previews: Flow<Boolean> = context.dataStore.data.map { it[previewsKey] ?: true }

    /** Look up the page behind a link you're sending. */
    val linkPreviews: Flow<Boolean> = context.dataStore.data.map { it[linkPreviewsKey] ?: true }
    suspend fun setLinkPreviews(on: Boolean) = context.dataStore.edit { it[linkPreviewsKey] = on }

    /** Let others see "Read" (like iMessage). Delivered is always shared. */
    val readReceipts: Flow<Boolean> = context.dataStore.data.map { it[receiptsKey] ?: true }

    /** Remind me before plans I'm in on, and the evening before exams. */
    val reminders: Flow<Boolean> = context.dataStore.data.map { it[remindersKey] ?: true }
    suspend fun setReminders(on: Boolean) = context.dataStore.edit { it[remindersKey] = on }

    suspend fun setPush(on: Boolean) = context.dataStore.edit { it[pushKey] = on }
    suspend fun setPreviews(on: Boolean) = context.dataStore.edit { it[previewsKey] = on }
    suspend fun setReadReceipts(on: Boolean) = context.dataStore.edit { it[receiptsKey] = on }

    /** Install new versions in the background as soon as they're released. */
    val autoUpdate: Flow<Boolean> = context.dataStore.data.map { it[autoUpdateKey] ?: true }
    suspend fun setAutoUpdate(on: Boolean) = context.dataStore.edit { it[autoUpdateKey] = on }

    val theme: Flow<ThemeMode> = context.dataStore.data.map { prefs ->
        prefs[themeKey]?.let { runCatching { ThemeMode.valueOf(it) }.getOrNull() } ?: ThemeMode.System
    }

    /** Use wallpaper colours on Android 12+. On by default; the brand palette is the alternative. */
    val dynamicColor: Flow<Boolean> = context.dataStore.data.map { it[dynamicColorKey] ?: true }

    /** The theme colour (a [com.gng.app.ui.theme.Accent] name). Blue unless picked. */
    val accent: Flow<String?> = context.dataStore.data.map { it[accentKey] }
    suspend fun setAccent(name: String) = context.dataStore.edit { it[accentKey] = name }

    val sharing: Flow<SharingState> = context.dataStore.data.map { prefs ->
        SharingState(
            mode = prefs[sharingKey]?.let { runCatching { SharingMode.valueOf(it) }.getOrNull() } ?: SharingMode.Off,
            liveUntil = prefs[liveUntilKey]?.let(Instant::ofEpochMilli),
        )
    }

    suspend fun currentSharing(): SharingState = sharing.first()

    /** Whether the server has taken off what I stopped sharing. Until then the others may still see it. */
    val sharingTold: Flow<Boolean> = context.dataStore.data.map { it[sharingToldKey] ?: true }
    suspend fun setSharingTold(told: Boolean) { context.dataStore.edit { it[sharingToldKey] = told } }

    /** What's left to do on the server for an account that was logged out offline (see [com.gng.app.data.Logout]). */
    suspend fun farewell(): String? = context.dataStore.data.first()[farewellKey]
    suspend fun setFarewell(json: String?) { context.dataStore.edit { if (json == null) it.remove(farewellKey) else it[farewellKey] = json } }

    suspend fun setTheme(mode: ThemeMode) {
        context.dataStore.edit { it[themeKey] = mode.name }
    }

    /** Hidden chats, for the account [me]. Not in the message cache, which can be cleared: that would show them again. */
    suspend fun hidden(me: String): String? = context.dataStore.data.first()[stringPreferencesKey("hidden_$me")]
    suspend fun setHidden(me: String, json: String) { context.dataStore.edit { it[stringPreferencesKey("hidden_$me")] = json } }

    /** DMs you share your spot in (group ids), and whether the server was ever told "only there". */
    val dmSpots: Flow<Set<String>> = context.dataStore.data.map { it[dmSpotsKey]?.split(',')?.filter(String::isNotBlank)?.toSet().orEmpty() }
    suspend fun setDmSpot(id: String, on: Boolean) = context.dataStore.edit {
        val now = it[dmSpotsKey]?.split(',')?.filter(String::isNotBlank)?.toSet().orEmpty()
        it[dmSpotsKey] = (if (on) now + id else now - id).joinToString(",")
        if (on) it[dmSpotsUsedKey] = true
    }
    suspend fun clearDmSpots() { context.dataStore.edit { it.remove(dmSpotsKey) } }
    suspend fun dmSpotsUsed(): Boolean = context.dataStore.data.first()[dmSpotsUsedKey] == true

    suspend fun lastUpdateCheck(): Long = context.dataStore.data.first()[lastUpdateCheckKey] ?: 0L

    suspend fun setLastUpdateCheck(epochMillis: Long) {
        context.dataStore.edit { it[lastUpdateCheckKey] = epochMillis }
    }

    /** A version the person chose "Skip" on, so we don't nag about it again. */
    suspend fun skippedUpdateVersion(): String? = context.dataStore.data.first()[skippedVersionKey]

    suspend fun skipUpdateVersion(version: String) {
        context.dataStore.edit { it[skippedVersionKey] = version }
    }

    suspend fun setDynamicColor(enabled: Boolean) {
        context.dataStore.edit { it[dynamicColorKey] = enabled }
    }

    suspend fun setSharing(mode: SharingMode, liveUntil: Instant? = null) {
        context.dataStore.edit {
            it[sharingKey] = mode.name
            if (liveUntil == null) it.remove(liveUntilKey) else it[liveUntilKey] = liveUntil.toEpochMilli()
        }
    }
}
