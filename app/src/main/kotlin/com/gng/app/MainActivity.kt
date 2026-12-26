package com.gng.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.gng.app.data.SharedContent
import com.gng.app.data.ThemeMode
import com.gng.app.ui.root.RootScreen
import com.gng.app.ui.theme.Accent
import com.gng.app.ui.theme.GngTheme
import com.gng.core.InviteCodes
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

class MainActivity : ComponentActivity() {
    private var openGroup by mutableStateOf<String?>(null)
    /** A place in the app from the Today widget: "timetable" or "group/<id>". */
    private var openScreen by mutableStateOf<String?>(null)
    /** Shared from another app, waiting for you to pick a chat. */
    private var shared by mutableStateOf<SharedContent?>(null)
    /** From an invite link or QR code (gng://join/CODE or the https link). Waits through sign-in if needed. */
    private var inviteCode by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        container.updates.checkIfDue()
        handle(intent, again = savedInstanceState != null)
        // Read the look before the first frame (a few ms, behind the splash), so it never flashes the default.
        val cachedAccent = runBlocking { container.settings.accent.first() }
        val cachedTheme = runBlocking { container.settings.theme.first() }
        setContent {
            val theme by container.settings.theme.collectAsStateWithLifecycle(cachedTheme)
            val accent by container.settings.accent.collectAsStateWithLifecycle(initialValue = cachedAccent)
            GngTheme(theme, Accent.from(accent)) {
                RootScreen(
                    openGroup = openGroup, onOpened = { openGroup = null },
                    openScreen = openScreen, onScreenOpened = { openScreen = null },
                    shared = shared, onSharedHandled = { shared = null },
                    inviteCode = inviteCode, onInviteHandled = { inviteCode = null },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** [again]: the phone was turned, which starts the activity over with the same intent. Don't share or import twice. */
    private fun handle(intent: Intent, again: Boolean = false) {
        intent.getStringExtra(EXTRA_OPEN_GROUP)?.let { group ->
            // "Call back" from a missed call: open the chat and start the call there.
            openGroup = intent.getStringExtra(EXTRA_CALL_BACK)?.let { "$group?call=$it" } ?: group
        }
        if (!again) intent.getStringExtra(EXTRA_OPEN_SCREEN)?.takeIf { it == "timetable" || SCREEN.matches(it) }?.let { openScreen = it }
        val data = intent.data
        if (intent.action == Intent.ACTION_VIEW && data != null && (data.scheme == "gng" || data.host == INVITE_HOST)) {
            InviteCodes.fromScan(data.toString())?.let { inviteCode = it }
            return
        }
        if (again) return
        // "Send in gng".
        if (intent.component?.className?.endsWith(".ShareToChat") == true) {
            val files = when (intent.action) {
                Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
                else -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            }
            // Only what the other app handed over, never a path into gng's own files.
            shared = SharedContent(intent.getStringExtra(Intent.EXTRA_TEXT), files.filter { it.scheme == "content" && it.authority?.startsWith(packageName) != true })
                .takeIf { !it.isEmpty }
            return
        }
        // Images or sticker packs shared to gng go into your sticker library.
        val stickers: List<Uri> = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            Intent.ACTION_VIEW -> listOfNotNull(intent.data)
            else -> emptyList()
        }
        if (stickers.isEmpty()) return
        lifecycleScope.launch {
            val msg = runCatching { container.stickers.importFiles(stickers) }
                .fold({ it.describe() + " to your gng stickers" }, { it.message ?: "Couldn't import that" })
            Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
        }
    }

    companion object {
        const val EXTRA_OPEN_GROUP = "open_group"
        const val EXTRA_OPEN_SCREEN = "open_screen"
        const val EXTRA_CALL_BACK = "call_back"
        /** Any app can start this activity, so only places that exist. */
        private val SCREEN = Regex("group/[0-9a-f-]{36}")
        private const val INVITE_HOST = "krishbnsl.github.io"
    }
}
