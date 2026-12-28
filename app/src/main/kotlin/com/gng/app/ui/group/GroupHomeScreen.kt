package com.gng.app.ui.group

import com.gng.app.data.balances
import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.gng.app.AppContainer
import com.gng.app.call.CallActivity
import com.gng.app.call.CallPhase
import com.gng.app.call.callPermissions
import com.gng.app.container
import com.gng.app.crypto.IdentityKeys
import com.gng.app.data.Conversation
import com.gng.app.data.Group
import com.gng.app.data.GroupPermission
import com.gng.app.data.GroupRole
import com.gng.app.data.Profile
import com.gng.app.data.parseInstant
import com.gng.app.ui.chat.ChatScreen
import com.gng.app.ui.components.AvatarInfo
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.Loading
import com.gng.app.ui.components.LocalSnackbar
import com.gng.app.ui.components.MessageEffect
import com.gng.app.ui.friendly
import com.gng.app.ui.gngViewModel
import com.gng.app.ui.groups.OngoingCallBar
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.invite.InviteSheet
import com.gng.app.ui.people.LocalOpenPerson
import com.gng.app.ui.people.BlockDialog
import com.gng.app.ui.people.PersonSheet
import com.gng.app.ui.people.card
import com.gng.app.ui.theme.LocalChatColor
import com.gng.app.ui.tide.ChatFrame
import com.gng.app.ui.tide.Hub
import com.gng.app.ui.tide.LocalStage
import com.gng.app.ui.tide.HubButton
import com.gng.app.ui.tide.HubTile
import com.gng.app.ui.tide.Motion
import com.gng.app.ui.tide.VeilButton
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch

/** Everything the tabs share: the group and who's in it. */
data class GroupContext(
    val group: Group,
    val me: Profile,
    val members: Map<String, Profile>,
    /** user id to "admin" or "member". */
    val roles: Map<String, String> = emptyMap(),
) {
    val isAdmin: Boolean get() = roles[me.id] == GroupRole.ADMIN
    val canEditGroup: Boolean get() = isAdmin || group.editPermission == GroupPermission.MEMBERS
    val canSendMessages: Boolean get() = isAdmin || group.messagePermission == GroupPermission.EVERYONE
    fun isAdmin(userId: String): Boolean = roles[userId] == GroupRole.ADMIN

    /** A two-person direct message rather than a gang. */
    val isDm: Boolean get() = group.isDm
    /** In a DM, the other person. */
    val other: Profile? get() = if (isDm) members.values.firstOrNull { it.id != me.id } else null
    val title: String get() = if (isDm) other?.displayName ?: "Direct message" else if (group.isChannel) group.channelTitle else group.name

    fun nameOf(userId: String?): String = members[userId]?.displayName ?: "Someone"
    fun person(userId: String?): AvatarInfo =
        AvatarInfo(userId ?: "?", nameOf(userId), members[userId]?.avatarUrl)
}

@OptIn(FlowPreview::class)
class GroupHomeViewModel(private val c: AppContainer, private val groupId: String) : ViewModel() {
    var ctx by mutableStateOf<GroupContext?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    private var watching = false

    /** Reloads the gang whenever its row changes (photo, name, permissions), so everyone sees it live. */
    fun watch(me: Profile) {
        if (watching) return
        watching = true
        viewModelScope.launch {
            runCatching { c.groups.changes(groupId).collect { load(me).join() } }
        }
        viewModelScope.launch {
            while (true) {
                runCatching { c.groups.removals(me.id).collect { refreshChannels() } }
                delay(5_000)
            }
        }
        // Unread counts on the channels, and channels that come and go (both post a message).
        viewModelScope.launch {
            while (true) {
                runCatching { c.chat.anyMessage().debounce(400).collect { refreshChannels() } }
                delay(5_000)
            }
        }
    }

    /** In a DM: you're in a gang together, so you can already see each other's spots and classes there. */
    var sharesGang by mutableStateOf(false)
        private set

    /** What the tools say about themselves, by tab. From last time until the new ones are in. */
    var lines by mutableStateOf<Map<GroupTab, HubLine>>(emptyMap())
        private set

    /** Each on its own: one that can't be reached mustn't hold up the rest. */
    fun loadLines() = viewModelScope.launch {
        val g = ctx ?: return@launch
        val other = g.other?.displayName?.substringBefore(' ')
        val now = Instant.now()
        fun put(tab: GroupTab, line: HubLine?) { lines = if (line == null) lines - tab else lines + (tab to line) }
        launch { runCatching { c.cache.photos(listOf(groupId) + channels.map { it.id }).size }.onSuccess { put(GroupTab.Photos, HubLine("Photos", if (it == 0) "None yet" else "$it shared")) } }
        launch {
            runCatching { c.plans.upcoming(groupId) to c.plans.rsvps(groupId) }
                .onSuccess { (plans, answers) -> put(GroupTab.Plans, HubLines.plan(plans, answers.filter { it.answer == "in" }.groupingBy { it.planId }.eachCount(), now)) }
        }
        launch { runCatching { c.expenses.all(groupId) }.onSuccess { put(GroupTab.Money, HubLines.money(it.balances()[g.me.id] ?: 0, other)) } }
        launch {
            runCatching { c.locations.presence(groupId).filter { it.userId != g.me.id } }.onSuccess { there ->
                val sharing = !g.isDm || sharesGang || runCatching { g.me.id in c.locations.spots(groupId) }.getOrDefault(true)
                put(GroupTab.Map, HubLines.map(there, other) ?: if (sharing) null else HubLine("Share my spot", "Only $other sees it"))
            }
        }
        launch {
            runCatching { c.timetable.forUsers(g.members.keys.toList()).groupBy({ it.userId }, { it.toCore() }) }
                .onSuccess { put(GroupTab.Squad, HubLines.free(it, g.members.size, java.time.LocalDateTime.ofInstant(now, com.gng.app.data.IST))) }
        }
        launch { runCatching { c.study.exams(groupId) to c.study.materials(groupId) }.onSuccess { (exams, notes) -> put(GroupTab.Study, HubLines.study(exams, notes.size, java.time.LocalDate.now(com.gng.app.data.IST))) } }
    }

    var mutedUntil by mutableStateOf<Instant?>(null)
        private set

    /** The gang itself in the chat list (for its unread count), and its channels. */
    var gang by mutableStateOf<Conversation?>(null)
        private set
    var channels by mutableStateOf<List<Conversation>>(emptyList())
        private set
    /** The server has answered, so a channel that isn't in [channels] really is gone. */
    var channelsLoaded by mutableStateOf(false)
        private set

    private fun show(all: List<Conversation>) {
        gang = all.firstOrNull { it.id == groupId }
        channels = all.filter { it.parentId == groupId }
    }

    suspend fun refreshChannels() {
        val before = channels
        runCatching { c.chat.conversations() }.onSuccess {
            show(it)
            channelsLoaded = true
            if (gang == null && !leaving && gone == null) {
                val removed = runCatching { c.groups.removal(groupId, c.auth.userId!!) }.getOrNull() != null
                (before.map { ch -> ch.id } + groupId).forEach { id -> c.cache.clearGroup(id) }
                gone = if (removed) "You were removed from ${ctx?.group?.name ?: "this gang"}" else ""
            }
        }
    }

    /** Not null once I'm not in here any more, with what to say about it (nothing if I left on another device). */
    var gone by mutableStateOf<String?>(null)
        private set
    private var leaving = false

    fun createChannel(name: String, adminsOnly: Boolean, onMade: (String) -> Unit) = act { c.chat.createChannel(groupId, name, adminsOnly).id.also { refreshChannels(); onMade(it) } }
    fun renameChannel(channel: Conversation, name: String) = act { c.groups.updateInfo(channel.id, name = name.trimStart('#').trim()) }
    fun deleteChannel(channel: Conversation) = act { c.chat.deleteChannel(channel.id); c.cache.clearGroup(channel.id) }
    fun muteChannel(channel: Conversation, mute: Boolean) =
        act { c.chat.mute(channel.id, c.auth.userId!!, if (mute) Instant.now().plus(Duration.ofDays(3650)) else null) }

    var notice by mutableStateOf<String?>(null)
        private set
    fun dismissNotice() { notice = null }
    private fun act(block: suspend () -> Unit) = viewModelScope.launch {
        runCatching { block() }.onFailure { notice = it.friendly() }
        refreshChannels()
    }

    fun load(me: Profile) = viewModelScope.launch {
        c.chat.cachedConversations()?.let(::show)
        launch { refreshChannels() }
        // Open instantly from the cache, then refresh from the server.
        val cachedConversation = c.chat.cachedConversations()?.firstOrNull { it.id == groupId }
        if (ctx == null && cachedConversation != null) {
            c.chat.cachedMembers(groupId)?.let { rows ->
                ctx = GroupContext(cachedConversation.toGroup(), me, rows.associate { it.userId to it.profiles }, rows.associate { it.userId to it.role })
            }
        }
        cachedConversation?.let { mutedUntil = it.mutedUntil?.let(::parseInstant)?.takeIf { t -> t.isAfter(Instant.now()) } }
        runCatching {
            // Both at once: on a first open this is all that stands between you and the chat.
            val (group, rows) = kotlinx.coroutines.coroutineScope {
                val g = async { c.groups.get(groupId) }
                val m = async { c.groups.members(groupId) }
                g.await() to m.await()
            }
            c.chat.cacheMembers(groupId, rows)
            GroupContext(group, me, rows.associate { it.userId to it.profiles }, rows.associate { it.userId to it.role })
        }.onSuccess {
            ctx = it; error = null
            it.other?.let { other -> sharesGang = c.chat.cachedConversations().orEmpty().any { g -> g.kind == "gang" && c.chat.cachedMembers(g.id).orEmpty().any { m -> m.userId == other.id } } }
        }.onFailure { if (ctx == null) error = it.friendly() }
    }

    fun leave(onLeft: () -> Unit) = viewModelScope.launch {
        leaving = true
        runCatching { c.groups.leave(groupId, c.auth.userId!!) }
            .onSuccess {
                (channels.map { it.id } + groupId).forEach { c.cache.clearGroup(it) }
                onLeft()
            }
            .onFailure { leaving = false; error = it.friendly() }
    }

    fun setBlocked(blocked: Boolean) = act { ctx?.other?.let { c.blocks.set(it.card(), blocked) } }

    fun mute(forHow: Duration?) = viewModelScope.launch {
        val until = forHow?.let { Instant.now().plus(it) }
        runCatching { c.chat.mute(groupId, c.auth.userId!!, until) }
            .onSuccess {
                mutedUntil = until
                runCatching { c.chat.conversations() }
            }
            .onFailure { error = it.friendly() }
    }

    /** In [channel], or in the gang's main chat. */
    fun call(video: Boolean, channel: Conversation? = null) = viewModelScope.launch {
        val title = (ctx?.title ?: return@launch) + (channel?.let { " · ${it.channelTitle}" } ?: "")
        runCatching { c.calls.start(channel?.id ?: groupId, title, video, isDm = ctx?.isDm == true) }.onFailure { error = it.friendly() }
    }

    /** The code both people should see in a DM, if nobody's key was swapped. */
    suspend fun safetyCode(): String? {
        val other = ctx?.other ?: return null
        val theirs = runCatching { c.e2ee.publicKeyOf(other.id) }.getOrNull() ?: return null
        return IdentityKeys.safetyCode(c.e2ee.myPublicKey, theirs.publicKey)
    }
}

enum class GroupTab(val label: String, val icon: Int, val iconSelected: Int) {
    Chat("Chat", GngIcons.Forum, GngIcons.ForumFill),
    Plans("Plans", GngIcons.Event, GngIcons.EventFill),
    Map("Map", GngIcons.Map, GngIcons.MapFill),
    Squad("Squad", GngIcons.Groups, GngIcons.GroupsFill),
    Study("Study", GngIcons.School, GngIcons.SchoolFill),
    Money("Money", GngIcons.ReceiptLong, GngIcons.ReceiptLong),
    Photos("Photos", GngIcons.PhotoLibrary, GngIcons.PhotoLibrary),
}

/** Large text on a small screen: controls that sit side by side need room to wrap. */
@Composable
internal fun compactGroupControls() = LocalConfiguration.current.screenWidthDp / LocalDensity.current.fontScale < 240

/** A gang or DM. [groupId] can also be one of a gang's channels (from a notification): then it opens on that. */
@Composable
fun GroupHomeScreen(
    groupId: String,
    me: Profile,
    onBack: () -> Unit,
    onTimetable: () -> Unit,
    /** With the gang's id. */
    onSettings: (String) -> Unit,
    onMessage: (userId: String) -> Unit,
    /** "voice" or "video": start a call as soon as the chat opens (Call back from a missed call). */
    startCall: String? = null,
    /** A tool to open on instead of the messages. */
    startTool: String? = null,
) {
    val chat = LocalContext.current.container.chat
    // Opened from home, the stage knows which gang it is.
    val card = LocalStage.current?.current?.takeIf { it.id == groupId }?.card
    val place by produceState(card?.let { it to groupId.takeIf { id -> id != it } }, groupId) { if (value == null) value = chat.gangAndChannel(groupId) }
    val (gangId, channelId) = place ?: return Loading()
    GangScreen(gangId, channelId, me, onBack, onTimetable, { onSettings(gangId) }, onMessage, startCall, GroupTab.entries.firstOrNull { it.name == startTool } ?: GroupTab.Chat)
}

private fun toolName(tab: GroupTab, dm: Boolean) = when (tab) { GroupTab.Squad -> if (dm) "You two" else "Everyone"; GroupTab.Study -> "Notes"; else -> tab.label }

/** Which tool is on the paper, and the way back to the messages. */
@Composable
private fun ToolStrip(name: String, onChat: () -> Unit) {
    val color = LocalChatColor.current
    Row(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Surface(onClick = onChat, color = color.veil, contentColor = color.ink, shape = CircleShape) {
            Row(Modifier.height(48.dp).padding(start = 14.dp, end = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                GngIcon(GngIcons.ArrowBack, null, size = 20.dp)
                Text("Chat", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 8.dp))
            }
        }
        Text(name, style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(start = 16.dp))
    }
}

/** Swipe the messages sideways for the next channel. (To the right, a message itself is a reply.) */
@Composable
internal fun ChannelSwipe(all: List<String?>, current: String?, onSelect: (String?) -> Unit, content: @Composable () -> Unit) {
    if (all.size < 2) return content()
    val scope = rememberCoroutineScope()
    // Set right as the finger moves. Doing that in a coroutine puts the last bit of a swipe after letting go, where it
    // would stop the chat on its way to the next channel, or back.
    var dx by remember { mutableFloatStateOf(0f) }
    var settling by remember { mutableStateOf<Job?>(null) }
    val at = all.indexOf(current)
    val latest by rememberUpdatedState(at)
    val channels by rememberUpdatedState(all)
    BoxWithConstraints {
        val width = constraints.maxWidth.toFloat()
        val flick = with(LocalDensity.current) { 300.dp.toPx() } // a second
        Box(
            Modifier.fillMaxSize().draggable(
                rememberDraggableState { d ->
                    // Nothing that way: it gives a little and comes back.
                    val stuck = (latest == 0 && dx + d > 0) || (latest == channels.lastIndex && dx + d < 0)
                    dx = (dx + if (stuck) d * 0.25f else d).coerceIn(-width, width)
                },
                Orientation.Horizontal,
                onDragStarted = { settling?.cancel() },
                onDragStopped = { velocity ->
                    val step = when {
                        dx < -width * 0.22f || (velocity < -flick && dx < 0) -> 1
                        dx > width * 0.22f || (velocity > flick && dx > 0) -> -1
                        else -> 0
                    }
                    val next = latest + step
                    settling?.cancel()
                    settling = scope.launch {
                        if (step != 0 && next in channels.indices) {
                            animate(dx, -step * width, velocity, Motion.snap(4f)) { to, _ -> dx = to }
                            onSelect(channels[next])
                            dx = step * width * 0.35f
                        }
                        animate(dx, 0f, 0f, Motion.travel(0.5f)) { to, _ -> dx = to }
                    }
                },
            ).graphicsLayer { translationX = dx; alpha = 1f - 0.5f * (kotlin.math.abs(dx) / width).coerceIn(0f, 1f) },
        ) { content() }
    }
}

@Composable
private fun GangScreen(
    groupId: String,
    startChannel: String?,
    me: Profile,
    onBack: () -> Unit,
    onTimetable: () -> Unit,
    onSettings: () -> Unit,
    onMessage: (userId: String) -> Unit,
    startCall: String?,
    startTab: GroupTab,
) {
    val vm = gngViewModel(key = "group-$groupId") { GroupHomeViewModel(it, groupId) }
    LaunchedEffect(groupId, me) {
        vm.load(me)
        vm.watch(me)
    }
    val appContext = LocalContext.current.applicationContext
    LaunchedEffect(vm.gone) {
        val why = vm.gone ?: return@LaunchedEffect
        if (why.isNotEmpty()) android.widget.Toast.makeText(appContext, why, android.widget.Toast.LENGTH_LONG).show()
        onBack()
    }
    // Coming back from group settings: pick up whatever changed.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.load(me) }
    var tab by rememberSaveable { mutableIntStateOf(startTab.ordinal) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var channelId by rememberSaveable { mutableStateOf(startChannel) }
    val channel = vm.channels.firstOrNull { it.id == channelId }
    // Deleted by an admin: back to the main chat.
    LaunchedEffect(channelId, vm.channels, vm.channelsLoaded) { if (channelId != null && channel == null && vm.channelsLoaded) channelId = null }
    var safetyCode by remember { mutableStateOf<String?>(null) }
    var pendingCall by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ctx = vm.ctx
    val blocked by context.container.blocks.people.collectAsStateWithLifecycle()
    val isBlocked = ctx?.other?.let { o -> blocked.any { it.id == o.id } } == true

    fun startCall(video: Boolean) {
        // Announcements are for reading: a call from there is in the gang's main chat.
        vm.call(video, channel?.takeIf { !it.announcements })
        context.startActivity(CallActivity.intent(context, "", CallActivity.ACTION_SHOW))
    }
    val askCallPermissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val video = pendingCall ?: return@rememberLauncherForActivityResult
        pendingCall = null
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            startCall(video)
        }
    }
    fun requestCall(video: Boolean) {
        val missing = callPermissions(video).filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) startCall(video) else {
            pendingCall = video
            askCallPermissions.launch(missing.toTypedArray())
        }
    }

    // Tap anyone (in chat, Squad, the DM header) to see their profile.
    var personFor by remember { mutableStateOf<String?>(null) }
    CompositionLocalProvider(LocalOpenPerson provides { personFor = it }) {
    // Opened with "Call back": start the call once the chat has loaded.
    var autoCalled by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ctx != null, startCall, channel != null) {
        if (ctx != null && (startChannel == null || channel != null) && startCall != null && !autoCalled) {
            autoCalled = true
            requestCall(startCall == "video")
        }
    }
    fun pickChannel(id: String?) { channelId = id; searching = false; scope.launch { delay(1_000); vm.refreshChannels() } }
    GroupScaffold(
        ctx = ctx,
        error = vm.error,
        lines = vm.lines, onHubOpened = { vm.loadLines() },
        strip = if (ctx == null || ctx.isDm || vm.channels.isEmpty()) null else ({
            ChannelStrip(
                ctx, vm.gang, vm.channels, channelId,
                ChannelActions(
                    onSelect = ::pickChannel,
                    onCreate = { name, adminsOnly -> vm.createChannel(name, adminsOnly) { channelId = it } },
                    onRename = { ch, name -> vm.renameChannel(ch, name) }, onDelete = { vm.deleteChannel(it) }, onMute = { ch, on -> vm.muteChannel(ch, on) },
                ),
            )
        }),
        tab = GroupTab.entries[tab],
        onTab = { tab = it.ordinal; searching = false },
        onSearch = { tab = GroupTab.Chat.ordinal; searching = true },
        onBack = onBack,
        onTimetable = onTimetable,
        onSettings = onSettings,
        onLeave = { vm.leave(onBack) },
        mutedUntil = vm.mutedUntil,
        onMute = vm::mute,
        onCall = if (isBlocked) null else ::requestCall,
        blocked = isBlocked, onBlock = { vm.setBlocked(it) },
        onVerify = {
            scope.launch { safetyCode = vm.safetyCode() ?: "They haven't opened the new version of gng yet, so there's no key to check." }
        },
    ) { current ->
        if (ctx != null) {
          Column {
            // You're on a call (maybe from another chat): one tap back to it.
            val ongoing by context.container.calls.state.collectAsStateWithLifecycle()
            ongoing?.takeIf { it.phase != CallPhase.Ended && it.phase != CallPhase.Ringing }?.let { call ->
                OngoingCallBar(call) { context.startActivity(CallActivity.intent(context, call.callId, CallActivity.ACTION_SHOW)) }
            }
            when (current) {
                GroupTab.Chat -> {
                    MessageEffect(vm.notice, vm::dismissNotice)
                    // A channel is a chat of its own with the gang's people in it.
                    val shown = if (channel != null) ctx.copy(group = channel.toGroup()) else ctx
                    val all = listOf<String?>(null) + vm.channels.map { it.id }
                    if (channelId == null || channel != null) ChannelSwipe(all, channelId, ::pickChannel) { key(shown.group.id) {
                        ChatScreen(
                            shown, onOpenEvent = { m -> tab = tabForEvent(m.kind).ordinal; searching = false }, onClosed = onBack,
                            searching = searching, onSearchClosed = { searching = false },
                        )
                    } } else {
                        Loading()
                    }
                }
                GroupTab.Plans -> PlansTab(ctx, onMessage)
                GroupTab.Photos -> PhotosTab(listOf(groupId) + vm.channels.map { it.id })
                GroupTab.Map -> MapTab(ctx, vm.sharesGang, onOpenSquad = { tab = GroupTab.Squad.ordinal }, onMessage = onMessage)
                GroupTab.Squad -> SquadTab(ctx, onTimetable, onMessage)
                GroupTab.Study -> StudyTab(ctx)
                GroupTab.Money -> ExpensesScreen(ctx, gngViewModel(key = "expenses-${ctx.group.id}") { ExpensesViewModel(it, ctx.group.id) }, titled = false) { tab = GroupTab.Chat.ordinal }
            }
          }
        }
    }
    }
    personFor?.let { id ->
        val p = ctx?.members?.get(id)
        if (p == null) {
            LaunchedEffect(id) { personFor = null }
        } else {
            PersonSheet(p, isMe = id == ctx.me.id, onDismiss = { personFor = null }, onMessage = { personFor = null; onMessage(it) })
        }
    }

    safetyCode?.let { code ->
        AlertDialog(
            onDismissRequest = { safetyCode = null },
            icon = { GngIcon(GngIcons.VerifiedUser, null) },
            title = { Text("Safety code") },
            text = {
                Column {
                    Text("Compare this with ${ctx?.other?.displayName ?: "them"}, in person or on a call. If it matches on both phones, nobody is listening in.")
                    Text(code, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
                }
            },
            confirmButton = { TextButton(onClick = { safetyCode = null }) { Text("Done") } },
        )
    }
}

private fun tabForEvent(kind: String): GroupTab = when (kind) {
    "plan" -> GroupTab.Plans
    else -> GroupTab.Study
}

/** An open gang or DM: its name on its colour, the tools behind the paper, and what's on the paper. */
@Composable
fun GroupScaffold(
    ctx: GroupContext?,
    error: String?,
    tab: GroupTab,
    onTab: (GroupTab) -> Unit,
    onBack: () -> Unit,
    onTimetable: () -> Unit,
    onSettings: () -> Unit,
    onLeave: () -> Unit,
    mutedUntil: Instant? = null,
    onMute: (Duration?) -> Unit = {},
    onCall: ((video: Boolean) -> Unit)? = null,
    onVerify: () -> Unit = {},
    /** In a DM: whether I've blocked them. */
    blocked: Boolean = false,
    onBlock: (Boolean) -> Unit = {},
    onSearch: (() -> Unit)? = null,
    /** The gang's channels. */
    strip: (@Composable () -> Unit)? = null,
    /** What the tools have to say. */
    lines: Map<GroupTab, HubLine> = emptyMap(),
    onHubOpened: () -> Unit = {},
    startHub: Boolean = false,
    content: @Composable (GroupTab) -> Unit,
) {
    val dm = ctx?.isDm == true
    val snackbar = remember { SnackbarHostState() }
    var hub by rememberSaveable { mutableStateOf(startHub) }
    var muting by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf(false) }
    var inviting by remember { mutableStateOf(false) }
    var confirmBlock by remember { mutableStateOf(false) }
    val openPerson = LocalOpenPerson.current
    val color = LocalChatColor.current
    if (inviting && ctx != null) InviteSheet(ctx.group, onDismiss = { inviting = false })
    BackHandler(enabled = tab != GroupTab.Chat) { onTab(GroupTab.Chat) }
    BackHandler(enabled = hub) { hub = false }
    fun show(t: GroupTab) { hub = false; onTab(t) }
    val waiting = ctx?.group?.dmStatus == "pending"
    LaunchedEffect(hub, ctx != null) { if (hub && ctx != null) onHubOpened() }
    fun tile(t: GroupTab, title: String, note: String) = lines[t].let { HubTile(it?.title ?: title, it?.note ?: note) { show(t) } }.takeUnless { waiting }

    ChatFrame(
        // From the card until the chat has loaded, so the name is there from the first frame.
        title = ctx?.title ?: LocalStage.current?.spot?.name.orEmpty(),
        subtitle = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (mutedUntil != null) {
                    GngIcon(GngIcons.NotificationsOff, "Muted", size = 14.dp)
                    Spacer(Modifier.width(4.dp))
                }
                // An empty line until it has loaded, so the name above doesn't move.
                Text(if (ctx == null) "" else if (dm) "End-to-end encrypted" else if (ctx.members.size == 1) "Just you" else "${ctx.members.size} people", style = MaterialTheme.typography.bodySmall, maxLines = 1)
            }
        },
        // A gang's name opens its settings; a DM's opens the other person's profile.
        onTitle = { if (dm) ctx?.other?.let { openPerson(it.id) } else if (ctx != null) onSettings() },
        onBack = onBack,
        actions = { if (ctx != null && onCall != null && !waiting) VeilButton(GngIcons.Call, "Voice call", color, { onCall(false) }) },
        strip = if (tab == GroupTab.Chat) strip else ({ ToolStrip(toolName(tab, dm)) { onTab(GroupTab.Chat) } }),
        hubOpen = hub, onHub = { hub = it },
        hub = {
            if (ctx != null) Hub(
                listOfNotNull(
                    tile(GroupTab.Plans, "Plans", if (dm) "Lunch, study, trips" else "And who's bored"),
                    tile(GroupTab.Money, "Money", "Split expenses"),
                    tile(GroupTab.Map, "Map", if (dm) "Where you both are" else "Who's where"),
                    tile(GroupTab.Squad, "Free time", if (dm) "You two" else "Classes, birthdays"),
                    tile(GroupTab.Study, "Notes", "And exams"),
                    tile(GroupTab.Photos, "Photos", "Everything shared"),
                ),
            ) {
                if (onSearch != null) HubButton(GngIcons.Search, "Search") { hub = false; onSearch() }
                if (onCall != null && !waiting) HubButton(GngIcons.Videocam, "Video") { hub = false; onCall(true) }
                HubButton(if (mutedUntil != null) GngIcons.Notifications else GngIcons.NotificationsOff, if (mutedUntil != null) "Unmute" else "Mute") { if (mutedUntil != null) onMute(null) else muting = true }
                Box(Modifier.weight(1f)) {
                    Row { HubButton(GngIcons.MoreHoriz, "More") { menu = true } }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        @Composable
                        fun entry(icon: Int, label: String, then: () -> Unit) = DropdownMenuItem(text = { Text(label) }, leadingIcon = { GngIcon(icon, null) }, onClick = { menu = false; then() })
                        if (!dm) {
                            entry(GngIcons.PersonAdd, "Invite people") { inviting = true }
                            entry(GngIcons.Settings, "Gang settings", onSettings)
                        } else {
                            entry(GngIcons.VerifiedUser, "Verify encryption", onVerify)
                            if (ctx.other != null) entry(GngIcons.Block, if (blocked) "Unblock" else "Block") { if (blocked) onBlock(false) else confirmBlock = true }
                        }
                        entry(GngIcons.CalendarMonth, "My classes", onTimetable)
                        entry(if (dm) GngIcons.Delete else GngIcons.Logout, if (dm) "Delete chat" else "Leave gang") { confirmLeave = true }
                    }
                    DropdownMenu(expanded = muting, onDismissRequest = { muting = false }) {
                        listOf("Mute for 8 hours" to Duration.ofHours(8), "Mute for a week" to Duration.ofDays(7), "Mute always" to Duration.ofDays(3650)).forEach { (label, d) ->
                            DropdownMenuItem(text = { Text(label) }, leadingIcon = { GngIcon(GngIcons.NotificationsOff, null) }, onClick = { muting = false; onMute(d) })
                        }
                    }
                }
            }
        },
    ) {
        CompositionLocalProvider(LocalSnackbar provides snackbar) {
            Box(Modifier.fillMaxSize()) {
                when {
                    ctx == null && error != null ->
                        EmptyState(GngIcons.WifiOff, "Couldn't load the gang", error, Modifier.align(Alignment.Center))
                    ctx == null -> Loading()
                    else -> AnimatedContent(
                        targetState = tab,
                        transitionSpec = { fadeIn(tween(220, delayMillis = 60)) + slideInVertically(Motion.travel()) { it / 12 } togetherWith fadeOut(tween(120)) },
                        label = "tab",
                    ) { current -> content(current) }
                }
                SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 76.dp))
            }
        }
    }

    if (confirmBlock) BlockDialog(ctx?.title.orEmpty(), onDismiss = { confirmBlock = false }) { confirmBlock = false; onBlock(true) }
    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            icon = { GngIcon(GngIcons.Logout, null) },
            title = { Text(if (dm) "Delete this chat?" else "Leave ${ctx?.group?.name ?: "this gang"}?") },
            text = {
                Text(
                    if (dm) "It disappears from your list. If they want to message you again, they have to ask first."
                    else "You can rejoin later with the invite code. You won't be able to read messages from before you rejoin.",
                )
            },
            confirmButton = { TextButton(onClick = { confirmLeave = false; onLeave() }) { Text(if (dm) "Delete" else "Leave") } },
            dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text("Stay") } },
        )
    }
}
