package com.gng.app.ui.root

import kotlinx.coroutines.delay
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import com.gng.app.ui.tide.rememberStage
import com.gng.app.ui.invite.JoinGangDialog
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.gng.app.data.Profile
import com.gng.app.data.SharedContent
import com.gng.app.ui.chat.ForwardSheet
import com.gng.app.container
import com.gng.app.ui.components.Loading
import com.gng.app.ui.friendly
import com.gng.app.ui.group.GroupHomeScreen
import com.gng.app.ui.group.GroupSettingsScreen
import com.gng.app.ui.groups.GroupsScreen
import com.gng.app.ui.profile.ProfileScreen
import com.gng.app.ui.settings.SettingsScreen
import com.gng.app.ui.timetable.TimetableScreen

private const val DURATION = 300

@Composable
fun MainNav(
    me: Profile,
    onProfileSaved: (Profile) -> Unit,
    openGroup: String? = null,
    onOpened: () -> Unit = {},
    openScreen: String? = null,
    onScreenOpened: () -> Unit = {},
    shared: SharedContent? = null,
    onSharedHandled: () -> Unit = {},
    inviteCode: String? = null,
    onInviteHandled: () -> Unit = {},
) {
    val nav = rememberNavController()
    val context = LocalContext.current
    // The open chat lives on top of home, not on a page of its own, so it can grow out of its card.
    val stage = rememberStage()
    val scope = rememberCoroutineScope()
    var photo by remember { mutableStateOf<SharedContent?>(null) }
    fun openChat(id: String, call: String? = null) {
        scope.launch {
            val hidden = context.container.hidden
            if (hidden.covers(id) != hidden.unlocked.value) {
                // Among your hidden chats and off to another one: they lock behind you.
                if (hidden.unlocked.value) hidden.close()
                else {
                    // From a profile, a link or an old notification. Nothing here says it's hidden.
                    nav.popBackStack("groups", inclusive = false)
                    Toast.makeText(context, "Couldn't open that chat", Toast.LENGTH_SHORT).show()
                    return@launch
                }
            }
            val (gang, _) = context.container.chat.gangAndChannel(id)
            nav.popBackStack("groups", inclusive = false)
            stage.open(id, card = gang, call = call)
        }
    }
    // While hidden chats are open: no picture of them among the recent apps, and no page of theirs left open after.
    val hiddenOpen by context.container.hidden.unlocked.collectAsStateWithLifecycle()
    val activity = androidx.activity.compose.LocalActivity.current
    DisposableEffect(hiddenOpen) {
        if (hiddenOpen) {
            if (Build.VERSION.SDK_INT >= 33) activity?.setRecentsScreenshotEnabled(false)
            else activity?.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        }
        onDispose {
            if (hiddenOpen) {
                if (Build.VERSION.SDK_INT >= 33) activity?.setRecentsScreenshotEnabled(true)
                else activity?.window?.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                runCatching { nav.popBackStack("groups", inclusive = false) }
            }
        }
    }
    // Checks in when gng is opened, and while you're live and it stays open, keeps up with where you are.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            val checkIn = context.container.checkIn
            runCatching { checkIn.onOpen() }
            while (true) {
                delay(30_000)
                runCatching { checkIn.follow() }
            }
        }
    }
    // Joining from a QR code, an invite link, or a typed code: show the gang, then join.
    var joinCode by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(inviteCode) {
        if (inviteCode != null) {
            joinCode = inviteCode
            onInviteHandled()
        }
    }
    joinCode?.let { code ->
        JoinGangDialog(
            code,
            onDismiss = { joinCode = null },
            onJoined = { g -> joinCode = null; openChat(g.id) },
            onOpenExisting = { id -> joinCode = null; openChat(id) },
        )
    }
    // Tapped a notification: jump into that chat.
    LaunchedEffect(openGroup) {
        if (openGroup != null) {
            openChat(openGroup.substringBefore("?call="), openGroup.substringAfter("?call=", "").ifEmpty { null })
            onOpened()
        }
    }
    // Shared from another app: pick a chat.
    (shared ?: photo)?.let { content ->
        val files = content.files.size
        val what = if (content.photo) (if (content.once) "Photo to view once" else "Photo") + content.text?.takeIf { it.isNotBlank() }?.let { ": $it" }.orEmpty() else listOfNotNull(content.text?.trim()?.ifEmpty { null }, if (files == 1) "1 file" else if (files > 1) "${files.coerceAtMost(10)} files" else null).joinToString(" · ")
        ForwardSheet(what, onDismiss = { onSharedHandled(); photo = null }) { to ->
            onSharedHandled()
            photo = null
            if (files > 0) Toast.makeText(context, "Sending…", Toast.LENGTH_SHORT).show()
            context.container.outbox.share(content, to) { Toast.makeText(context.applicationContext, it, Toast.LENGTH_LONG).show() }
            to.singleOrNull()?.let { openChat(it) }
        }
    }
    // Tapped something on the Today widget.
    LaunchedEffect(openScreen) {
        if (openScreen != null) {
            if (openScreen.startsWith("group/")) openChat(openScreen.removePrefix("group/")) else nav.navigate(openScreen) { launchSingleTop = true }
            onScreenOpened()
        }
    }
    // Ask once for notification permission (Android 13+), so pushes can show.
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    NavHost(
        nav,
        startDestination = "groups",
        // Forward navigation fades in with a short slide; going back mirrors it.
        enterTransition = { fadeIn(tween(DURATION)) + slideInHorizontally(tween(DURATION)) { it / 14 } },
        exitTransition = { fadeOut(tween(DURATION / 2)) },
        popEnterTransition = { fadeIn(tween(DURATION)) },
        popExitTransition = { fadeOut(tween(DURATION / 2)) + slideOutHorizontally(tween(DURATION)) { it / 14 } },
    ) {
        composable("groups") {
            GroupsScreen(
                me = me, stage = stage,
                onSettings = { nav.navigate("settings") },
                onJoinCode = { joinCode = it },
                onTimetable = { nav.navigate("timetable") },
                onPhoto = { uri, caption, once -> photo = SharedContent(caption, listOf(uri), photo = true, once = once) },
            ) { open ->
                GroupHomeScreen(
                    groupId = open.id,
                    startCall = open.call,
                    startTool = open.tool,
                    me = me,
                    onBack = stage::back,
                    onTimetable = { nav.navigate("timetable") },
                    onSettings = { gangId -> nav.navigate("group/$gangId/settings") },
                    onMessage = { nav.navigate("dm/$it") },
                )
            }
        }
        // Where chats were up to 0.8. Android brings back the pages that were open before an update, so it has to exist.
        composable(
            "group/{groupId}?call={call}",
            arguments = listOf(androidx.navigation.navArgument("call") { nullable = true; defaultValue = null }),
        ) { entry -> LaunchedEffect(Unit) { openChat(entry.arguments?.getString("groupId")!!) } }
        composable("group/{groupId}/settings") { entry ->
            GroupSettingsScreen(
                groupId = entry.arguments?.getString("groupId")!!,
                me = me,
                onBack = { nav.popBackStack() },
                // Leaving removes the gang from your list, so go all the way back to it.
                onLeft = { nav.popBackStack("groups", inclusive = false); stage.back() },
                onMessage = { nav.navigate("dm/$it") },
            )
        }
        // "Message" on someone's profile: find or create the DM, then show it like any other chat.
        composable("dm/{userId}") { entry ->
            OpenDm(
                userId = entry.arguments?.getString("userId")!!,
                onOpened = { dmId -> openChat(dmId) },
                onBack = { nav.popBackStack() },
            )
        }
        composable("timetable") { TimetableScreen(me = me, onBack = { nav.popBackStack() }) }
        composable("settings") {
            SettingsScreen(
                me = me,
                onEditProfile = { nav.navigate("profile") },
                onTimetable = { nav.navigate("timetable") },
                onBack = { nav.popBackStack() },
            )
        }
        composable("profile") {
            ProfileScreen(
                userId = me.id,
                existing = me,
                onSaved = {
                    onProfileSaved(it)
                    nav.popBackStack()
                },
                onBack = { nav.popBackStack() },
            )
        }
    }
}

@Composable
private fun OpenDm(userId: String, onOpened: (String) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    LaunchedEffect(userId) {
        runCatching { context.container.chat.openDm(userId) }
            .onSuccess { onOpened(it.id) }
            .onFailure {
                Toast.makeText(context, it.friendly(), Toast.LENGTH_LONG).show()
                onBack()
            }
    }
    Loading()
}
