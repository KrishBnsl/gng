package com.gng.app.ui.settings

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.gng.app.update.AutoUpdate
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.TextButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.gng.app.BuildConfig
import com.gng.app.container
import com.gng.app.data.Profile
import com.gng.app.data.SharingMode
import com.gng.app.data.ThemeMode
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.Choice
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.SectionHeader
import com.gng.app.ui.components.SegmentedChoice
import com.gng.app.data.PersonCard
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.friendly
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.invite.scanQr
import com.gng.app.ui.theme.DynamicColorSupported
import com.gng.app.ui.theme.Accent
import com.gng.app.crypto.BackupState
import com.gng.app.ui.backup.BackupSheet
import com.gng.core.LinkCodes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.size
import androidx.compose.ui.draw.clip
import com.gng.app.ui.update.UpdateActions
import com.gng.app.ui.update.actions
import com.gng.app.ui.update.UpdateCard
import com.gng.app.update.UpdateState
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(me: Profile, onEditProfile: () -> Unit, onTimetable: () -> Unit, onBack: () -> Unit) {
    val c = LocalContext.current.container
    val theme by c.settings.theme.collectAsStateWithLifecycle(ThemeMode.System)
    val accentName by c.settings.accent.collectAsStateWithLifecycle(null)
    val scope = rememberCoroutineScope()

    val updates = c.updates
    val updateState by updates.state.collectAsStateWithLifecycle()
    val push by c.settings.push.collectAsStateWithLifecycle(true)
    val previews by c.settings.previews.collectAsStateWithLifecycle(true)
    val linkPreviews by c.settings.linkPreviews.collectAsStateWithLifecycle(true)
    val receipts by c.settings.readReceipts.collectAsStateWithLifecycle(true)
    val reminders by c.settings.reminders.collectAsStateWithLifecycle(true)
    val autoUpdate by c.settings.autoUpdate.collectAsStateWithLifecycle(true)
    val context = LocalContext.current
    // Re-checked whenever you come back from the system settings page.
    var restrictions by remember { mutableStateOf(DeliveryRestrictions.of(context)) }
    LifecycleResumeEffect(Unit) {
        restrictions = DeliveryRestrictions.of(context)
        onPauseOrDispose {}
    }
    // A browser that was just scanned, waiting for a yes.
    var scanned by remember { mutableStateOf<LinkCodes.Browser?>(null) }
    scanned?.let { browser ->
        val account = "${me.displayName}${me.handle?.let { " ($it)" }.orEmpty()}"
        AlertDialog(
            onDismissRequest = { scanned = null },
            icon = { GngIcon(GngIcons.Computer, null) },
            title = { Text(if (browser.login) "Log in to this browser?" else "Link this browser?") },
            text = {
                Text(
                    (if (browser.login) "It will be logged in as $account, without a password.\n\n"
                    else "It has to be logged in as $account too: this phone can only link its own account.\n\n") +
                        "It will be able to read and send your messages until you log out there. " +
                        "Only continue if you opened gng in that browser yourself. If someone sent you this code, cancel.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    scanned = null
                    scope.launch {
                        val message = runCatching {
                            if (browser.login) c.e2ee.logInBrowser(browser.key, me.id) else c.e2ee.linkBrowser(browser.key, me.id)
                        }.fold({
                            if (browser.login) "Done. Your chats are opening there."
                            else "Done. If the browser is logged in as ${me.displayName}, your chats are opening there."
                        }, { it.friendly() })
                        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
                    }
                }) { Text(if (browser.login) "Log in" else "Link") }
            },
            dismissButton = { TextButton(onClick = { scanned = null }) { Text("Cancel") } },
        )
    }
    var backup by remember { mutableStateOf<BackupState?>(null) }
    var showBackup by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { backup = runCatching { c.backup.state() }.getOrNull() }
    if (showBackup) BackupSheet(me.id, backup ?: BackupState.Off, onChanged = { backup = it }, onDismiss = { showBackup = false })
    val blocked by c.blocks.people.collectAsStateWithLifecycle()
    var showBlocked by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { runCatching { c.blocks.load() } }
    if (showBlocked) BlockedSheet(blocked, onDismiss = { showBlocked = false }) { p ->
        scope.launch { runCatching { c.blocks.set(p, false) }.onFailure { Toast.makeText(context, it.friendly(), Toast.LENGTH_LONG).show() } }
    }
    SettingsContent(
        blocked = blocked.size, onBlocked = { showBlocked = true },
        backup = backup, onBackup = { showBackup = true },
        privacy = PrivacySettings(
            pushAvailable = c.push.available, push = push, previews = previews, readReceipts = receipts,
            batteryRestricted = restrictions.battery, fullScreenBlocked = restrictions.fullScreen,
            onFixBattery = { DeliveryRestrictions.fixBattery(context) },
            onFixFullScreen = { DeliveryRestrictions.fixFullScreen(context) },
            onPush = { scope.launch { c.settings.setPush(it) } },
            onPreviews = { scope.launch { c.settings.setPreviews(it) } },
            linkPreviews = linkPreviews,
            onLinkPreviews = { scope.launch { c.settings.setLinkPreviews(it) } },
            reminders = reminders,
            onReminders = { scope.launch { c.settings.setReminders(it) } },
            onReadReceipts = { scope.launch { c.settings.setReadReceipts(it) } },
        ),
        updateState = updateState, updateActions = updates.actions(),
        currentVersion = updates.currentVersion, updatesEnabled = updates.enabled,
        autoUpdate = autoUpdate,
        onAutoUpdate = {
            scope.launch { c.settings.setAutoUpdate(it) }
            AutoUpdate.schedule(context, it)
        },
        me = me, theme = theme, accent = Accent.from(accentName),
        onTheme = { scope.launch { c.settings.setTheme(it) } },
        onAccent = { scope.launch { c.settings.setAccent(it.name) } },
        onEditProfile = onEditProfile, onTimetable = onTimetable, onBack = onBack,
        onLinkBrowser = {
            scope.launch {
                runCatching {
                    val text = scanQr(context, "Couldn't open the scanner") ?: return@launch
                    scanned = LinkCodes.read(text) ?: error("That isn't the code from gng in a browser")
                }.onFailure { Toast.makeText(context, it.friendly(), Toast.LENGTH_LONG).show() }
            }
        },
        onLogout = c.logout::start,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsContent(
    me: Profile,
    theme: ThemeMode,
    accent: Accent = Accent.Default,
    onTheme: (ThemeMode) -> Unit,
    onAccent: (Accent) -> Unit = {},
    onEditProfile: () -> Unit,
    onTimetable: () -> Unit,
    onBack: () -> Unit,
    onLogout: () -> Unit,
    updateState: UpdateState = UpdateState.Idle,
    updateActions: UpdateActions = UpdateActions(),
    currentVersion: String = BuildConfig.VERSION_NAME,
    updatesEnabled: Boolean = true,
    autoUpdate: Boolean = true,
    onAutoUpdate: (Boolean) -> Unit = {},
    privacy: PrivacySettings = PrivacySettings(),
    onLinkBrowser: () -> Unit = {},
    /** Null while it isn't known (or offline). */
    backup: BackupState? = null,
    onBackup: () -> Unit = {},
    /** How many people I've blocked. */
    blocked: Int = 0,
    onBlocked: () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Settings") },
                navigationIcon = { IconButton(onClick = onBack) { GngIcon(GngIcons.ArrowBack, "Back") } },
            )
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        ) {
            Card(
                colors = CardDefaults.cardColors(containerColor = scheme.surfaceContainer),
                shape = MaterialTheme.shapes.large,
                modifier = Modifier.fillMaxWidth(),
            ) {
                BoxWithConstraints(Modifier.fillMaxWidth().padding(16.dp)) {
                    val stackEdit = maxWidth < 210.dp * LocalDensity.current.fontScale
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Avatar(me.displayName, me.avatarUrl, size = 64.dp, colorKey = me.id)
                            Column(Modifier.padding(start = 16.dp, end = if (stackEdit) 0.dp else 16.dp).weight(1f)) {
                                Text(me.displayName, style = MaterialTheme.typography.titleLarge)
                                me.handle?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.primary) }
                                val line = listOfNotNull(me.college, me.branch, me.year?.let { "Year $it" }).joinToString(" · ")
                                if (line.isNotBlank()) {
                                    Text(line, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                                }
                            }
                            if (!stackEdit) FilledTonalButton(onClick = onEditProfile) { Text("Edit") }
                        }
                        if (stackEdit) {
                            FilledTonalButton(onClick = onEditProfile, modifier = Modifier.align(Alignment.End)) { Text("Edit") }
                        }
                    }
                }
            }

            SectionHeader("Appearance")
            SegmentedChoice(
                choices = listOf(
                    Choice(ThemeMode.System, "Auto", GngIcons.BrightnessAuto),
                    Choice(ThemeMode.Light, "Light", GngIcons.LightMode),
                    Choice(ThemeMode.Dark, "Dark", GngIcons.DarkMode),
                ),
                selected = theme, onSelect = onTheme, checkIcon = GngIcons.Check,
            )
            Spacer(Modifier.height(8.dp))
            Text("Theme colour", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp, bottom = 10.dp))
            AccentPicker(accent, onAccent)

            SectionHeader("Notifications & privacy")
            val clear = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent)
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.Notifications, null) },
                headlineContent = { Text("Push notifications") },
                supportingContent = {
                    Text(
                        if (privacy.pushAvailable) "Messages and calls, even when gng is closed"
                        else "Not set up in this build (needs Firebase, see docs/SETUP.md)",
                    )
                },
                trailingContent = {
                    Switch(checked = privacy.push && privacy.pushAvailable, onCheckedChange = privacy.onPush, enabled = privacy.pushAvailable)
                },
            )
            if (privacy.push && privacy.pushAvailable && privacy.batteryRestricted) {
                ListItem(
                    colors = clear,
                    modifier = Modifier.clickable(onClick = privacy.onFixBattery),
                    leadingContent = { GngIcon(GngIcons.Bolt, null, tint = scheme.error) },
                    headlineContent = { Text("Get notifications on time") },
                    supportingContent = {
                        Text("Your phone is saving battery on gng, which can hold back messages and calls. Tap and allow gng to run in the background.")
                    },
                    trailingContent = { GngIcon(GngIcons.ChevronRight, null) },
                )
            }
            if (privacy.push && privacy.pushAvailable && privacy.fullScreenBlocked) {
                ListItem(
                    colors = clear,
                    modifier = Modifier.clickable(onClick = privacy.onFixFullScreen),
                    leadingContent = { GngIcon(GngIcons.Call, null, tint = scheme.error) },
                    headlineContent = { Text("Show incoming calls full screen") },
                    supportingContent = { Text("Right now calls only show as a small banner, and won't light up a locked phone. Tap to allow.") },
                    trailingContent = { GngIcon(GngIcons.ChevronRight, null) },
                )
            }
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.Event, null) },
                headlineContent = { Text("Plan and exam reminders") },
                supportingContent = { Text("30 minutes before plans you're in on, and the evening before exams") },
                trailingContent = {
                    Switch(
                        checked = privacy.reminders && privacy.push && privacy.pushAvailable, onCheckedChange = privacy.onReminders,
                        enabled = privacy.push && privacy.pushAvailable,
                    )
                },
            )
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.Visibility, null) },
                headlineContent = { Text("Message previews") },
                supportingContent = { Text("Show who said what in notifications") },
                trailingContent = { Switch(checked = privacy.previews, onCheckedChange = privacy.onPreviews) },
            )
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.Link, null) },
                headlineContent = { Text("Link previews") },
                supportingContent = { Text("Your phone looks up links you send, to show their title and picture. Reading a chat never opens them.") },
                trailingContent = { Switch(checked = privacy.linkPreviews, onCheckedChange = privacy.onLinkPreviews) },
            )
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.DoneAll, null) },
                headlineContent = { Text("Send read receipts") },
                supportingContent = { Text("When off, people see Delivered but not Read") },
                trailingContent = { Switch(checked = privacy.readReceipts, onCheckedChange = privacy.onReadReceipts) },
            )
            ListItem(
                colors = clear,
                leadingContent = { GngIcon(GngIcons.Encrypted, null, tint = scheme.primary) },
                headlineContent = { Text("End-to-end encrypted") },
                supportingContent = {
                    Text("Messages, photos, files, stickers and reactions can only be read by the people in the chat. Calls are encrypted phone to phone.")
                },
            )

            ListItem(
                colors = clear,
                modifier = Modifier.clickable(onClick = onBlocked),
                leadingContent = { GngIcon(GngIcons.Block, null) },
                headlineContent = { Text("Blocked people") },
                supportingContent = { Text(if (blocked == 0) "Nobody" else if (blocked == 1) "1 person" else "$blocked people") },
                trailingContent = { GngIcon(GngIcons.ChevronRight, null) },
            )

            if (backup != null) ListItem(
                colors = clear,
                modifier = Modifier.clickable(onClick = onBackup),
                leadingContent = { GngIcon(GngIcons.Key, null) },
                headlineContent = { Text("Chat backup") },
                supportingContent = {
                    Text(
                        when (backup) {
                            BackupState.Off -> "Off. Make a recovery code, so a new phone opens your chats"
                            BackupState.On -> "On. Your recovery code opens your chats on a new phone"
                            BackupState.Outdated -> "Your recovery code is for an older phone. Make a new one"
                        },
                    )
                },
                trailingContent = { GngIcon(GngIcons.ChevronRight, null) },
            )

            SectionHeader("You")
            ListItem(
                modifier = Modifier.clickable(onClick = onTimetable),
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                leadingContent = { GngIcon(GngIcons.CalendarMonth, null) },
                headlineContent = { Text("My classes") },
                supportingContent = { Text("Your timetable and your attendance") },
                trailingContent = { GngIcon(GngIcons.ChevronRight, null, tint = scheme.onSurfaceVariant) },
            )
            ListItem(
                modifier = Modifier.clickable(onClick = onLinkBrowser),
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                leadingContent = { GngIcon(GngIcons.Computer, null) },
                headlineContent = { Text("Link a browser") },
                supportingContent = { Text("Use gng on a computer: open krishbnsl.github.io/gng and scan the code there") },
                trailingContent = { GngIcon(GngIcons.QrCodeScanner, null, tint = scheme.onSurfaceVariant) },
            )
            ListItem(
                modifier = Modifier.clickable(onClick = onLogout),
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                leadingContent = { GngIcon(GngIcons.Logout, null, tint = scheme.error) },
                headlineContent = { Text("Log out", color = scheme.error) },
            )
            SectionHeader("About")
            UpdateCard(updateState, updateActions)
            val busy = updateState is UpdateState.Checking || updateState is UpdateState.Downloading
            ListItem(
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                leadingContent = { GngIcon(GngIcons.Info, null) },
                headlineContent = { Text("gng $currentVersion") },
                supportingContent = {
                    Text(
                        when {
                            !updatesEnabled -> "Updates are switched off in test builds"
                            updateState is UpdateState.Checking -> "Checking for updates…"
                            updateState is UpdateState.UpToDate -> "You're on the latest version"
                            updateState is UpdateState.Available -> "Version ${updateState.info.version} is available"
                            else -> "Updates come from GitHub Releases"
                        },
                    )
                },
                trailingContent = {
                    if (updatesEnabled) TextButton(onClick = updateActions.onCheck, enabled = !busy) { Text("Check") }
                },
            )
            if (updatesEnabled) {
                ListItem(
                    colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                    leadingContent = { GngIcon(GngIcons.SystemUpdate, null) },
                    headlineContent = { Text("Update automatically") },
                    supportingContent = { Text("New versions install in the background when you're not using gng") },
                    trailingContent = { Switch(checked = autoUpdate, onCheckedChange = onAutoUpdate) },
                )
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
fun BlockedSheet(people: List<PersonCard>, onDismiss: () -> Unit, onUnblock: (PersonCard) -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    GngSheet(title = "Blocked people", onDismiss = onDismiss) {
        Text(
            if (people.isEmpty()) "Nobody. To block someone, tap their photo in a chat." else "You can't message or call each other in a DM. In gangs you're both in, nothing changes.",
            style = MaterialTheme.typography.bodyMedium, color = muted,
        )
        people.forEach { p ->
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(p.displayName, p.avatarUrl, size = 44.dp, colorKey = p.id)
                Column(Modifier.padding(horizontal = 14.dp).weight(1f)) {
                    Text(p.displayName, style = MaterialTheme.typography.titleSmall)
                    p.username?.let { Text("@$it", style = MaterialTheme.typography.bodySmall, color = muted) }
                }
                FilledTonalButton(onClick = { onUnblock(p) }) { Text("Unblock") }
            }
        }
    }
}

/** The notification and privacy switches; defaults are what a fresh install has. */
data class PrivacySettings(
    val pushAvailable: Boolean = true,
    val push: Boolean = true,
    val previews: Boolean = true,
    val readReceipts: Boolean = true,
    /** The phone's battery saver may hold back pushes. */
    val batteryRestricted: Boolean = false,
    /** Android 14+: incoming calls can't take over the screen. */
    val fullScreenBlocked: Boolean = false,
    val onFixBattery: () -> Unit = {},
    val onFixFullScreen: () -> Unit = {},
    val onPush: (Boolean) -> Unit = {},
    val onPreviews: (Boolean) -> Unit = {},
    val linkPreviews: Boolean = true,
    val onLinkPreviews: (Boolean) -> Unit = {},
    val onReadReceipts: (Boolean) -> Unit = {},
    val reminders: Boolean = true,
    val onReminders: (Boolean) -> Unit = {},
)

/** Phone settings that make pushes and calls arrive late or quietly. */
data class DeliveryRestrictions(val battery: Boolean, val fullScreen: Boolean) {
    companion object {
        fun of(context: Context): DeliveryRestrictions {
            val power = context.getSystemService(PowerManager::class.java)
            val battery = !power.isIgnoringBatteryOptimizations(context.packageName)
            val fullScreen = Build.VERSION.SDK_INT >= 34 &&
                !context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
            return DeliveryRestrictions(battery, fullScreen)
        }

        @SuppressLint("BatteryLife")
        fun fixBattery(context: Context) {
            val ask = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
            runCatching { context.startActivity(ask) }
                .recoverCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }

        fun fixFullScreen(context: Context) {
            if (Build.VERSION.SDK_INT < 34) return
            runCatching {
                context.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${context.packageName}")))
            }
        }
    }
}

/** A row of colour swatches; "Wallpaper" (Material You) only where Android supports it. */
@Composable
private fun AccentPicker(selected: Accent, onSelect: (Accent) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val choices = Accent.entries.filter { it != Accent.Wallpaper || DynamicColorSupported }
    androidx.compose.foundation.layout.Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.SpaceBetween,
    ) {
        choices.forEach { a ->
            androidx.compose.foundation.layout.Column(
                horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
                modifier = Modifier.clip(androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).clickable { onSelect(a) }.padding(4.dp),
            ) {
                val ring = if (a == selected) scheme.onSurface else androidx.compose.ui.graphics.Color.Transparent
                androidx.compose.foundation.layout.Box(
                    Modifier.size(44.dp).border(2.dp, ring, androidx.compose.foundation.shape.CircleShape).padding(4.dp)
                        .clip(androidx.compose.foundation.shape.CircleShape)
                        .background(
                            a.seed?.let { androidx.compose.ui.graphics.SolidColor(it) }
                                ?: androidx.compose.ui.graphics.Brush.sweepGradient(
                                    listOf(androidx.compose.ui.graphics.Color(0xFFE8506E), androidx.compose.ui.graphics.Color(0xFFF0B429),
                                        androidx.compose.ui.graphics.Color(0xFF00A884), androidx.compose.ui.graphics.Color(0xFF2F8CF0),
                                        androidx.compose.ui.graphics.Color(0xFF7C5CFA), androidx.compose.ui.graphics.Color(0xFFE8506E)),
                                ),
                        ),
                    contentAlignment = androidx.compose.ui.Alignment.Center,
                ) { if (a == selected) GngIcon(GngIcons.Check, null, size = 20.dp, tint = androidx.compose.ui.graphics.Color.White) }
                Text(a.label, style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}
