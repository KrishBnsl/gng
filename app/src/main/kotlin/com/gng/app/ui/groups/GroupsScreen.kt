package com.gng.app.ui.groups

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.gng.app.AppContainer
import com.gng.app.call.CallActivity
import com.gng.app.call.CallPhase
import com.gng.app.call.CallUi
import com.gng.app.container
import com.gng.app.data.Attended
import com.gng.app.data.Conversation
import com.gng.app.data.Group
import com.gng.app.data.IST
import com.gng.app.data.balances
import com.gng.app.ui.group.GroupTab
import com.gng.app.ui.group.HubLines
import com.gng.core.hhmm
import androidx.compose.foundation.verticalScroll
import com.gng.app.ui.camera.GngCamera
import com.gng.app.data.CodeCheck
import com.gng.app.ui.theme.Accent
import com.gng.app.ui.theme.LocalIsDark
import com.gng.app.ui.theme.TideHidden
import com.gng.app.ui.theme.accentScheme
import com.gng.app.ui.tide.HidePanel
import com.gng.app.ui.tide.NewCodePanel
import com.gng.app.ui.tide.UnlockPanel
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import com.gng.app.data.Profile
import com.gng.app.data.TodayData
import com.gng.app.data.homeChats
import com.gng.app.data.asSlot
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.AvatarInfo
import com.gng.app.ui.components.Choice
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.IconPicker
import com.gng.app.ui.components.Loading
import com.gng.app.ui.components.SegmentedChoice
import com.gng.app.ui.dm.NewMessageSheet
import com.gng.app.ui.friendly
import com.gng.app.ui.gngViewModel
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.icons.GroupIcons
import com.gng.app.ui.invite.scanInvite
import com.gng.app.ui.theme.ChatColor
import com.gng.app.ui.theme.LocalChatColor
import com.gng.app.ui.theme.LocalTide
import com.gng.app.ui.theme.NameFont
import com.gng.app.ui.theme.assignColors
import com.gng.app.ui.theme.chatColor
import com.gng.app.ui.tide.CARD_TUCK
import com.gng.app.ui.tide.CardBody
import com.gng.app.ui.tide.CardKind
import com.gng.app.ui.tide.ChatCard
import com.gng.app.ui.tide.DOCK_HEIGHT
import com.gng.app.ui.tide.Dock
import com.gng.app.ui.tide.DockPanel
import com.gng.app.ui.tide.OpenChat
import com.gng.app.ui.tide.PanelGrid
import com.gng.app.ui.tide.PanelTile
import com.gng.app.ui.tide.PanelTitle
import com.gng.app.ui.tide.Stage
import com.gng.app.ui.tide.StageState
import com.gng.app.ui.tide.kindOf
import com.gng.app.ui.tide.rememberStage
import com.gng.app.ui.update.UpdateActions
import com.gng.app.ui.update.UpdateCard
import com.gng.app.ui.update.actions
import com.gng.app.update.UpdateState
import com.gng.core.InviteCodes
import com.gng.core.Today
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** One line of the home list: a gang or a DM, with what to show for it. */
data class ConversationRow(
    val conversation: Conversation,
    val title: String,
    val preview: String,
    /** The other person, for DMs. */
    val other: Profile? = null,
    /** The gang and its channels, each with its own counts; [conversation] adds them up. */
    val parts: List<Conversation> = listOf(conversation),
    /** Everything unread is in something you muted. */
    val quiet: Boolean = conversation.isMuted,
    /** The channel the last message is in ("#lunch"), if it isn't the gang's main chat. */
    val channel: String? = null,
    /** The gang, DM or channel to open: wherever the talking is. */
    val openId: String = conversation.id,
)

@OptIn(kotlinx.coroutines.FlowPreview::class)
class GroupsViewModel(private val c: AppContainer, private val me: Profile) : ViewModel() {
    var rows by mutableStateOf<List<ConversationRow>?>(null)
        private set
    var people by mutableStateOf<List<Profile>>(emptyList())
        private set
    var refreshing by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set

    private val profileCache = mutableMapOf<String, Profile>()
    private val markedDelivered = mutableMapOf<String, Long>()
    /** Chats pinned to the top (kept on this phone). */
    var pinned by mutableStateOf<Set<String>>(emptySet())
        private set
    /** The server has answered at least once, so an empty list really means "no chats". */
    var loaded by mutableStateOf(false)
        private set
    private var latest: List<Conversation> = emptyList()
    /** Each gang's and DM's place in the palette. */
    var colors by mutableStateOf<Map<String, Int>>(emptyMap())
        private set

    init {
        viewModelScope.launch {
            pinned = c.chat.pinned()
            // What's on the phone first, without touching the network, so the list is there instantly.
            c.chat.cachedConversations()?.let { cached ->
                latest = cached
                rows = build(cached)
                if (cached.isNotEmpty()) loaded = true
            }
            refresh()
        }
        // Keep the list live: a new message anywhere refreshes order, previews and badges.
        viewModelScope.launch {
            while (true) {
                runCatching { c.chat.anyMessage().debounce(400).collect { refresh() } }
                delay(5_000)
            }
        }
        // Removed from a gang: no message tells us, as we can't read that chat any more.
        viewModelScope.launch {
            while (true) {
                runCatching { c.groups.removals(me.id).collect { refresh() } }
                delay(5_000)
            }
        }
    }

    fun dismissError() { error = null }
    fun showError(message: String) { error = message }

    fun refresh() = viewModelScope.launch {
        refreshing = rows == null
        runCatching { c.chat.conversations() }
            .onSuccess { list ->
                latest = list
                rows = build(list)
                loaded = true
                error = null
                // These are on the phone now, so senders can see "Delivered".
                list.forEach { conv ->
                    val last = conv.lastMessageId ?: return@forEach
                    if (conv.unreadCount > 0 && !conv.isRequestFor(me.id) && (markedDelivered[conv.id] ?: 0) < last) {
                        markedDelivered[conv.id] = last
                        launch { runCatching { c.chat.markSeen(conv.id, last, null) } }
                    }
                }
                fetchMissingPeople(list)
            }
            // Offline: keep showing what we have. Only a first-ever start with nothing saved shows the error.
            .onFailure { error = it.friendly() }
        refreshing = false
    }

    /** Builds rows from what's on the phone only (never waits on the network). */
    private suspend fun build(list: List<Conversation>): List<ConversationRow> = list.homeChats().also { chats -> colors = c.chat.chatColors(chats.map { it.summary.id }) }.map { chat ->
        val conv = chat.summary
        val members = c.chat.cachedMembers(conv.id).orEmpty().associate { it.userId to it.profiles }
        val other = conv.otherUserId?.takeIf { conv.isDm }?.let { id ->
            members[id] ?: profileCache[id] ?: c.chat.cachedProfile(id)?.also { profileCache[id] = it }
        }
        ConversationRow(conv, if (conv.isDm) other?.displayName ?: "Direct message" else conv.name,
            preview(conv, members), other, chat.parts, chat.quiet, chat.newest.channelTitle.takeIf { chat.newest.isChannel }, chat.newest.id)
    }

    /** DM partners we've never seen: look them up once, save them, and redraw. */
    private fun fetchMissingPeople(list: List<Conversation>) = viewModelScope.launch {
        val missing = list.filter { it.isDm }.mapNotNull { conv -> conv.otherUserId?.let { conv to it } }
            .filter { (_, id) -> profileCache[id] == null && c.chat.cachedProfile(id) == null }
        if (missing.isEmpty()) return@launch
        missing.forEach { (conv, id) ->
            val p = runCatching { c.profiles.get(id) }.getOrNull()
                // Message requests: their full profile is private until accepted, but the card comes with the members.
                ?: runCatching { c.groups.members(conv.id) }.getOrNull()?.firstOrNull { it.userId == id }?.profiles
            p?.let { profileCache[id] = it; c.chat.rememberProfile(it) }
        }
        rows = build(latest)
    }

    fun refreshToday() = viewModelScope.launch {
        c.today.load()
        runCatching { c.today.sendMarks(); c.today.refresh() }
    }

    fun markClass(slot: com.gng.app.data.TimetableSlot, status: String) = viewModelScope.launch {
        runCatching { c.today.mark(java.time.LocalDate.now(com.gng.app.data.IST), slot, status) }.onFailure { error = it.friendly() }
    }

    fun togglePin(row: ConversationRow) = viewModelScope.launch {
        val id = row.conversation.id
        c.chat.setPinned(id, id !in pinned)
        pinned = c.chat.pinned()
    }

    fun toggleMute(row: ConversationRow) = viewModelScope.launch {
        val until = if (row.conversation.isMuted) null else java.time.Instant.now().plus(java.time.Duration.ofDays(3650))
        runCatching { c.chat.mute(row.conversation.id, me.id, until) }.onSuccess { refresh() }.onFailure { error = it.friendly() }
    }

    fun markRead(row: ConversationRow) = viewModelScope.launch {
        // Straight away; the server catches up.
        rows = rows?.map { if (it.conversation.id == row.conversation.id) it.copy(conversation = it.conversation.copy(unreadCount = 0, unreadMentions = 0)) else it }
        val receipts = c.settings.readReceipts.first()
        row.parts.filter { it.unreadCount > 0 }.forEach { part ->
            val last = part.lastMessageId ?: return@forEach
            runCatching { c.chat.markRead(part.id, last, receipts) }.onFailure { error = it.friendly() }
            c.notifier.clearConversation(part.id)
        }
        refresh()
    }

    fun joinCall(row: ConversationRow, onCallScreen: () -> Unit) = viewModelScope.launch {
        val call = row.parts.firstNotNullOfOrNull { c.calls.activeCalls.value[it.id] } ?: return@launch
        onCallScreen()
        runCatching { c.calls.joinExisting(call, row.title, isDm = row.parts.any { it.id == call.groupId && it.isDm }) }.onFailure { error = it.friendly() }
    }

    private suspend fun preview(conv: Conversation, members: Map<String, Profile>): String {
        val id = conv.lastMessageId ?: return if (conv.isDm) "Say hi" else "No messages yet"
        val who = when (conv.lastMessageUserId) {
            null -> ""
            me.id -> "You: "
            else -> if (conv.isDm) "" else members[conv.lastMessageUserId]?.displayName?.substringBefore(' ')?.let { "$it: " } ?: ""
        }
        if (conv.lastMessageKind != "text") return conv.lastMessageBody.orEmpty()
        // Message text is encrypted on the server; show it only if this phone has already decrypted it.
        val cached = c.cache.get(id)?.payload?.takeIf { it.t != "locked" }
        return who + (cached?.preview() ?: conv.lastMessageBody ?: "New message")
    }

    /** What I'm owed (or owe, below zero) in each gang and DM, in paise. */
    var balances by mutableStateOf<Map<String, Long>>(emptyMap())
        private set
    fun loadBalances() = viewModelScope.launch {
        runCatching { c.expenses.everything().groupBy { it.groupId }.mapValues { (_, e) -> e.balances()[me.id] ?: 0L } }.onSuccess { balances = it }
    }

    /** Tells whoever is free in that gang. */
    fun imBored(gangId: String) = viewModelScope.launch {
        error = runCatching { c.bored.ask(gangId) }.fold({ r -> if (r.asked == 0) "Everyone's in class right now. They'll see it later." else "Told ${r.asked} ${if (r.asked == 1) "person who's" else "people who are"} free." }, { it.friendly() })
    }

    fun loadPeople() = viewModelScope.launch {
        runCatching { c.chat.people(me.id) }.onSuccess { people = it }.onFailure { error = it.friendly() }
    }

    fun openDm(userId: String, onDone: (Group) -> Unit) = act(onDone) { c.chat.openDm(userId) }

    suspend fun search(query: String) = c.chat.searchPeople(query)

    fun create(name: String, icon: String, onDone: (Group) -> Unit) = act(onDone) { c.groups.create(name, icon) }

    fun join(code: String, onDone: (Group) -> Unit) = act(onDone) { c.groups.join(code) }

    private fun act(onDone: (Group) -> Unit, block: suspend () -> Group) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            runCatching { block() }
                .onSuccess { refresh(); onDone(it) }
                .onFailure { error = it.friendly() }
            busy = false
        }
    }
}

@Composable
fun GroupsScreen(
    me: Profile, stage: StageState, onSettings: () -> Unit, onJoinCode: (String) -> Unit = {}, onTimetable: () -> Unit = {},
    /** A photo from the camera, to send to someone. */
    onPhoto: (android.net.Uri, caption: String, once: Boolean) -> Unit = { _, _, _ -> },
    chat: @Composable (OpenChat) -> Unit,
) {
    val context = LocalContext.current
    val c = context.container
    val scope = rememberCoroutineScope()
    val vm = gngViewModel { GroupsViewModel(it, me) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.refresh(); vm.refreshToday(); scope.launch { runCatching { c.blocks.load() } } }
    // Whatever you just read isn't unread any more.
    LaunchedEffect(stage.current) { if (stage.current == null) vm.refresh() }
    val today by c.today.state.collectAsStateWithLifecycle()
    val now by produceState(java.time.Instant.now()) { while (true) { delay(20_000); value = java.time.Instant.now() } }
    var sheet by remember { mutableStateOf<GangSheetMode?>(null) }
    var picker by remember { mutableStateOf(false) }
    val updates = c.updates
    val updateState by updates.state.collectAsStateWithLifecycle()
    val activeCalls by c.calls.activeCalls.collectAsStateWithLifecycle()
    val ongoing by c.calls.state.collectAsStateWithLifecycle()

    // Joining a call from the list needs the mic first.
    var joining by remember { mutableStateOf<ConversationRow?>(null) }
    fun openCall(id: String) = context.startActivity(CallActivity.intent(context, id, CallActivity.ACTION_SHOW))
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        val row = joining
        if (ok && row != null) vm.joinCall(row) { openCall(row.parts.firstNotNullOfOrNull { activeCalls[it.id] }?.id.orEmpty()) }
        else if (!ok) vm.showError("Calls need the microphone")
    }

    // The camera on the dock: take it first, then say who it's for.
    var camera by rememberSaveable { mutableStateOf(false) }
    fun openCamera() { camera = true }
    if (camera) GngCamera(to = null, fromDock = true, onDismiss = { camera = false }, onSend = { uri, caption, once -> camera = false; onPhoto(uri, caption, once) })
    val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) openCamera() else vm.showError("Allow the camera for gng to take photos") }

    val blocked by c.blocks.people.collectAsStateWithLifecycle()
    // Hidden chats are only here once they're unlocked, and then nothing else is.
    val hidden by c.hidden.state.collectAsStateWithLifecycle()
    val inside by c.hidden.unlocked.collectAsStateWithLifecycle()
    LaunchedEffect(me.id) { c.hidden.load(); c.hidden.sync() }
    fun belongs(id: String?) = hidden?.let { (id in it.ids) == inside } == true
    LaunchedEffect(hidden, inside) { if (hidden != null && stage.current != null && !belongs(stage.cardId)) stage.drop() }

    val all = vm.rows?.takeIf { hidden != null }?.filter { belongs(it.conversation.id) }
    GroupsContent(
        me = me,
        rows = all?.filterNot { it.conversation.isRequestFor(me.id) },
        refreshing = vm.refreshing, error = vm.error, onDismissError = vm::dismissError,
        onRefresh = { vm.refresh() }, onOpen = { stage.open(it.openId, card = it.conversation.id) }, onSettings = onSettings,
        onNewMessage = { vm.loadPeople(); picker = true },
        onStart = { sheet = GangSheetMode.Start }, onJoin = { sheet = GangSheetMode.Join },
        updateState = updateState, updateActions = updates.actions(),
        requests = all.orEmpty().filter { it.conversation.isRequestFor(me.id) },
        loaded = vm.loaded,
        today = today?.takeIf { it.me == me.id }?.without(hidden?.ids.orEmpty())?.let { t -> t.copy(friends = t.friends.filterNot { f -> blocked.any { it.id == f.id } }) }, now = now, onTimetable = onTimetable, onMarkClass = vm::markClass,
        balances = vm.balances, onToday = { vm.loadBalances() }, onBored = { vm.imBored(it) },
        onFriend = { id -> vm.openDm(id) { stage.open(it.id) } },
        onTool = { row, tool -> stage.open(row.conversation.id, tool = tool.name) },
        pinned = vm.pinned,
        activeCalls = activeCalls.keys,
        ongoing = ongoing?.takeIf { it.phase != CallPhase.Ended && it.phase != CallPhase.Ringing }?.let { call ->
            val at = vm.rows?.firstOrNull { r -> r.parts.any { it.id == call.groupId } }?.conversation?.id
            if (inside || at == null || at !in hidden?.ids.orEmpty()) call else call.copy(title = "gng")
        },
        onReturnToCall = { ongoing?.let { openCall(it.callId) } },
        onJoinCall = { row ->
            joining = row
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                vm.joinCall(row) { openCall(row.parts.firstNotNullOfOrNull { activeCalls[it.id] }?.id.orEmpty()) }
            } else {
                askMic.launch(Manifest.permission.RECORD_AUDIO)
            }
        },
        onPin = vm::togglePin, onMute = vm::toggleMute, onMarkRead = vm::markRead,
        onScan = {
            scope.launch {
                runCatching { scanInvite(context) }
                    .onSuccess { code -> code?.let(onJoinCode) }
                    .onFailure { vm.showError(it.message ?: "Couldn't scan that") }
            }
        },
        onCamera = {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openCamera()
            else askCamera.launch(Manifest.permission.CAMERA)
        },
        colors = vm.colors, stage = stage, chat = { open -> if (belongs(open.card)) chat(open) },
        hiding = Hiding(
            inside = inside, hasCode = hidden?.hasCode == true,
            onHide = { row, quiet -> scope.launch { c.hidden.hide(row.conversation.id, quiet); c.notifier.forget(row.parts.map { it.id }) } },
            onShow = { row -> scope.launch { c.hidden.show(row.conversation.id) } },
            onCode = { code -> scope.launch { c.hidden.setCode(code) } },
            onTry = { c.hidden.tryCode(it) },
            onRecognised = { scope.launch { c.hidden.openWithoutCode() } },
            onPassword = { typed -> runCatching { c.auth.confirm(typed) }.isSuccess.also { if (it) c.hidden.openWithoutCode() } },
            onLock = c.hidden::close,
        ),
    )

    fun openMade(g: Group) { stage.open(g.id) }
    sheet?.let { mode ->
        NewGangSheet(
            initial = mode, busy = vm.busy, error = vm.error,
            onDismiss = { sheet = null; vm.dismissError() },
            onCreate = { name, icon -> vm.create(name, icon) { sheet = null; openMade(it) } },
            // Typed or scanned, show the gang first and join from there.
            onJoin = { code -> sheet = null; onJoinCode(code) },
            onScan = {
                scope.launch {
                    runCatching { scanInvite(context) }
                        .onSuccess { code -> if (code != null) { sheet = null; onJoinCode(code) } }
                        .onFailure { vm.showError(it.message ?: "Couldn't scan that") }
                }
            },
        )
    }
    if (picker) {
        NewMessageSheet(
            vm.people, onDismiss = { picker = false },
            onPick = { userId -> vm.openDm(userId) { picker = false; openMade(it) } },
            search = vm::search,
        )
    }
}

enum class GangSheetMode { Start, Join }

/** Hiding chats, and getting back to them. Defaults do nothing, for previews. */
data class Hiding(
    val inside: Boolean = false,
    val hasCode: Boolean = false,
    val onHide: (ConversationRow, quiet: Boolean) -> Unit = { _, _ -> },
    val onShow: (ConversationRow) -> Unit = {},
    val onCode: (String) -> Unit = {},
    val onTry: suspend (String) -> CodeCheck = { CodeCheck.Wrong },
    val onRecognised: () -> Unit = {},
    val onPassword: suspend (String) -> Boolean = { false },
    val onLock: () -> Unit = {},
)

/** Which chats a search looks through. */
private enum class ChatFilter(val label: String) { All("All"), Unread("Unread"), Gangs("Gangs"), Dms("DMs") }

/** Home: your chats as cards on top of each other, the dock, and whichever chat is open. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GroupsContent(
    me: Profile,
    rows: List<ConversationRow>?,
    refreshing: Boolean,
    error: String?,
    onDismissError: () -> Unit,
    onRefresh: () -> Unit,
    onOpen: (ConversationRow) -> Unit,
    onSettings: () -> Unit,
    onNewMessage: () -> Unit,
    onStart: () -> Unit,
    onJoin: () -> Unit,
    updateState: UpdateState = UpdateState.Idle,
    updateActions: UpdateActions = UpdateActions(),
    /** DMs from people you don't share a gang with, waiting for you to accept. */
    requests: List<ConversationRow> = emptyList(),
    loaded: Boolean = true,
    /** Your classes, plans and who's free. */
    today: TodayData? = null,
    now: java.time.Instant = java.time.Instant.now(),
    onTimetable: () -> Unit = {},
    onMarkClass: (com.gng.app.data.TimetableSlot, String) -> Unit = { _, _ -> },
    balances: Map<String, Long> = emptyMap(),
    /** The Today panel was opened. */
    onToday: () -> Unit = {},
    onBored: (gangId: String) -> Unit = {},
    /** Message someone who's free. */
    onFriend: (userId: String) -> Unit = {},
    onTool: (ConversationRow, GroupTab) -> Unit = { _, _ -> },
    pinned: Set<String> = emptySet(),
    /** Conversations with a call going on right now. */
    activeCalls: Set<String> = emptySet(),
    /** The call you're in, if any. */
    ongoing: CallUi? = null,
    onReturnToCall: () -> Unit = {},
    onJoinCall: (ConversationRow) -> Unit = {},
    onPin: (ConversationRow) -> Unit = {},
    onMute: (ConversationRow) -> Unit = {},
    onMarkRead: (ConversationRow) -> Unit = {},
    onScan: () -> Unit = {},
    onCamera: () -> Unit = {},
    colors: Map<String, Int> = remember(rows) { assignColors(emptyMap(), rows.orEmpty().map { it.conversation.id }) },
    stage: StageState = rememberStage(),
    startPanel: DockPanel = DockPanel.Buttons,
    hiding: Hiding = Hiding(),
    chat: @Composable (OpenChat) -> Unit = {},
) {
    val snackbar = remember { SnackbarHostState() }
    var showRequests by rememberSaveable { mutableStateOf(false) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(ChatFilter.All) }
    var panel by rememberSaveable { mutableStateOf(startPanel) }
    var held by rememberSaveable { mutableStateOf<String?>(if (startPanel == DockPanel.Card) rows?.firstOrNull()?.conversation?.id else null) }
    LaunchedEffect(error) {
        if (error != null && rows != null) {
            snackbar.showSnackbar(error)
            onDismissError()
        }
    }
    fun stopSearching() { searching = false; query = ""; filter = ChatFilter.All }
    BackHandler(enabled = searching && stage.current == null) { stopSearching() }

    val shown = remember(rows, query, filter, pinned) {
        rows.orEmpty()
            .filter { r -> query.isBlank() || r.title.contains(query.trim(), ignoreCase = true) }
            .filter { r ->
                when (filter) {
                    ChatFilter.All -> true
                    ChatFilter.Unread -> r.conversation.unreadCount > 0
                    ChatFilter.Gangs -> !r.conversation.isDm
                    ChatFilter.Dms -> r.conversation.isDm
                }
            }
            .sortedByDescending { it.conversation.id in pinned } // stable: keeps recency order within each part
    }
    fun colorOf(id: String?): ChatColor = chatColor(id?.let { colors[it] ?: it.hashCode() })
    val scope = rememberCoroutineScope()
    val inside = hiding.inside
    // What was chosen on "Hide this chat?", while a code is being picked for the first time.
    var quietly by rememberSaveable { mutableStateOf<Boolean?>(null) }
    fun hide(row: ConversationRow, quiet: Boolean) {
        hiding.onHide(row, quiet)
        panel = DockPanel.Buttons
        scope.launch { snackbar.showSnackbar("Hidden. Hold gng to find it.") }
    }
    // Going in or out closes whatever was open.
    LaunchedEffect(inside) { if (panel != startPanel) panel = DockPanel.Buttons; stopSearching() }
    BackHandler(enabled = inside && stage.current == null) { hiding.onLock() }

    CompositionLocalProvider(LocalTide provides if (inside) TideHidden else LocalTide.current, LocalIsDark provides (inside || LocalIsDark.current), LocalContentColor provides if (inside) TideHidden.ink else LocalContentColor.current) {
    MaterialTheme(if (inside) remember { accentScheme(Accent.Default, true, TideHidden) } else MaterialTheme.colorScheme) {
    Stage(
        stage, colorOf = ::colorOf,
        ghost = { id ->
            val i = shown.indexOfFirst { it.conversation.id == id }
            shown.getOrNull(i)?.let { row ->
                val color = colorOf(id)
                CompositionLocalProvider(LocalContentColor provides if (row.conversation.isDm) LocalTide.current.ink else color.ink) {
                    CardBody(row, kindOf(row, i), color, id in pinned, inCall = false, onJoinCall = {}, named = false)
                }
            }
        },
        chat = { open -> CompositionLocalProvider(LocalChatColor provides colorOf(stage.cardId)) { chat(open) } },
        dock = {
            val free = remember(today, now) { today?.freeFriends(java.time.LocalDateTime.ofInstant(now, IST)).orEmpty().map { AvatarInfo(it.id ?: it.name, it.name, it.photoUrl) } }
            val row = rows?.firstOrNull { it.conversation.id == held }
            Dock(
                panel = if (panel == DockPanel.Card && row == null) DockPanel.Buttons else panel, onPanel = { panel = it }, free = free, onYou = onSettings, stage = stage, onLock = if (inside) hiding.onLock else null,
            ) { shown ->
                when (shown) {
                    DockPanel.Today -> {
                        LaunchedEffect(Unit) { onToday() }
                        TodayPanel(today, now, onTimetable = { panel = DockPanel.Buttons; onTimetable() }, onMarkClass, mine = rows.orEmpty().sumOf { balances[it.conversation.id] ?: 0L }, onPanel = { panel = it }) { groupId ->
                            rows?.firstOrNull { it.conversation.id == groupId }?.let { panel = DockPanel.Buttons; onTool(it, GroupTab.Plans) }
                        }
                    }
                    DockPanel.Free -> FreePanel(today, now, onFriend = { panel = DockPanel.Buttons; onFriend(it) }) { panel = DockPanel.Bored }
                    DockPanel.Owed -> PickPanel("Money", null, rows.orEmpty().sortedByDescending { kotlin.math.abs(balances[it.conversation.id] ?: 0L) }, ::colorOf, note = { HubLines.money(balances[it.conversation.id] ?: 0L, null).title }) { panel = DockPanel.Buttons; onTool(it, GroupTab.Money) }
                    DockPanel.Maps -> PickPanel("Whose map?", null, rows.orEmpty().filterNot { it.conversation.isDm }, ::colorOf) { panel = DockPanel.Buttons; onTool(it, GroupTab.Map) }
                    DockPanel.Bored -> PickPanel("Who should know?", "Tells everyone there who isn't in class.", rows.orEmpty().filterNot { it.conversation.isDm }, ::colorOf) { panel = DockPanel.Buttons; onBored(it.conversation.id) }
                    DockPanel.Card -> row?.let {
                        CardPanel(it, it.conversation.id in pinned, inside, { panel = DockPanel.Buttons }, onPin, onMute, onMarkRead, onHide = { panel = DockPanel.Hide }, onShow = hiding.onShow)
                    }
                    DockPanel.Hide -> row?.let { r ->
                        HidePanel(r.title, colorOf(r.conversation.id), needsCode = !hiding.hasCode) { quiet -> if (hiding.hasCode) hide(r, quiet) else { quietly = quiet; panel = DockPanel.Code } }
                    }
                    DockPanel.Code -> NewCodePanel { code ->
                        hiding.onCode(code)
                        val quiet = quietly
                        quietly = null
                        if (row != null && quiet != null) hide(row, quiet) else { panel = DockPanel.Buttons; scope.launch { snackbar.showSnackbar("New code saved") } }
                    }
                    DockPanel.Unlock -> UnlockPanel(hiding.onTry, hiding.onRecognised, hiding.onPassword)
                    else -> {
                    fun pick(then: () -> Unit) = { panel = DockPanel.Buttons; then() }
                    PanelTitle("New")
                    PanelGrid(
                        listOf(
                            { m -> PanelTile(GngIcons.ChatBubble, "Message", pick(onNewMessage), m) },
                            { m -> PanelTile(GngIcons.GroupAdd, "Gang", pick(onStart), m) },
                            { m -> PanelTile(GngIcons.Key, "Join by code", pick(onJoin), m) },
                            { m -> PanelTile(GngIcons.QrCodeScanner, "Scan a code", pick(onScan), m) },
                            { m -> PanelTile(GngIcons.PhotoCamera, "Camera", pick(onCamera), m) },
                        ),
                    )
                    }
                }
            }
        },
        home = {
            Box(Modifier.fillMaxSize().then(if (inside) Modifier.background(TideHidden.bg) else Modifier)) {
                PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
                    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + DOCK_HEIGHT + 28.dp
                    LazyColumn(
                        Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 10.dp, end = 10.dp, bottom = bottom),
                        verticalArrangement = Arrangement.spacedBy(-CARD_TUCK),
                    ) {
                        // Things that aren't cards make up for the tuck themselves.
                        item(key = "top") {
                            Box(Modifier.padding(bottom = CARD_TUCK)) {
                                if (searching) SearchTop(query, { query = it }, filter, { filter = it }, ::stopSearching)
                                else HomeTop(
                                    today, now, inside, onSearch = { searching = true }, hasChats = !rows.isNullOrEmpty(),
                                    onNew = { quietly = null; panel = if (inside) DockPanel.Code else DockPanel.New },
                                    onHold = { if (inside) hiding.onLock() else panel = DockPanel.Unlock },
                                )
                            }
                        }
                        if (ongoing != null || updateState != UpdateState.Idle) {
                            item(key = "notes") {
                                Column(Modifier.padding(bottom = CARD_TUCK)) {
                                    ongoing?.let { Box(Modifier.padding(bottom = 10.dp).clip(RoundedCornerShape(26.dp))) { OngoingCallBar(it, onReturnToCall) } }
                                    UpdateCard(updateState, updateActions, Modifier.padding(bottom = 10.dp))
                                }
                            }
                        }
                        when {
                            rows == null || (!loaded && rows.isEmpty() && error == null) -> item(key = "wait") { Box(Modifier.fillMaxWidth().height(320.dp)) { Loading() } }
                            rows.isEmpty() && requests.isEmpty() && error != null -> item(key = "offline") {
                                EmptyState(GngIcons.WifiOff, "Can't reach the gang", "Check your internet and try again.", Modifier.padding(top = 60.dp), action = { Button(onClick = onRefresh) { Text("Retry") } })
                            }
                            rows.isEmpty() && inside -> item(key = "bare") {
                                Text("Nothing hidden. Hold any chat, then tap Hide chat.", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 16.dp, vertical = 40.dp))
                            }
                            rows.isEmpty() && requests.isEmpty() -> item(key = "empty") {
                                EmptyState(
                                    GngIcons.Groups, "No chats yet",
                                    "Start a gang and share its QR code, scan a friend's, or message anyone by their @username.", Modifier.padding(top = 60.dp),
                                    action = {
                                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                            Button(onClick = onStart) { Text("Start a gang") }
                                            OutlinedButton(onClick = onJoin) { Text("Join one") }
                                        }
                                    },
                                )
                            }
                            else -> {
                                if (requests.isNotEmpty() && !searching) {
                                    item(key = "requests") { RequestsHeader(requests.size, showRequests, last = shown.isEmpty() && !showRequests) { showRequests = !showRequests } }
                                    if (showRequests) itemsIndexed(requests, key = { _, it -> "r" + it.conversation.id }) { i, row ->
                                        ChatCard(row, CardKind.Person, colorOf(row.conversation.id), pinned = false, inCall = false, last = shown.isEmpty() && i == requests.lastIndex, stage = stage, onClick = { onOpen(row) }, onHold = {}, onJoinCall = {})
                                    }
                                }
                                if (shown.isEmpty()) item(key = "none") {
                                    Text(
                                        if (query.isNotBlank()) "No chats match \"$query\"" else "Nothing here", color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.fillMaxWidth().padding(32.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                                    )
                                }
                                itemsIndexed(shown, key = { _, it -> it.conversation.id }) { i, row ->
                                    ChatCard(
                                        row, kindOf(row, i), colorOf(row.conversation.id), pinned = row.conversation.id in pinned, inCall = row.parts.any { it.id in activeCalls },
                                        last = i == shown.lastIndex, stage = stage, onClick = { onOpen(row) },
                                        onHold = { held = row.conversation.id; panel = DockPanel.Card }, onJoinCall = { onJoinCall(row) }, modifier = Modifier.animateItem(),
                                    )
                                }
                            }
                        }
                    }
                }
                SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = DOCK_HEIGHT + 20.dp))
            }
        },
    )
    }
    }
}

/** "gng", and your next class. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeTop(today: TodayData?, now: java.time.Instant, inside: Boolean, onSearch: () -> Unit, onNew: () -> Unit, onHold: () -> Unit, hasChats: Boolean) {
    val haptics = LocalHapticFeedback.current
    val tide = LocalTide.current
    Column(Modifier.statusBarsPadding().padding(start = 14.dp, end = 8.dp, top = 14.dp, bottom = 20.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // Holding it is the way in, and nothing says so.
            Text(
                if (inside) "Hidden" else "gng", fontFamily = NameFont, fontWeight = FontWeight.ExtraBold, fontSize = 48.sp, lineHeight = 52.sp, letterSpacing = (-0.04).em,
                modifier = Modifier.combinedClickable(remember { MutableInteractionSource() }, null, onClick = {}, onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); onHold() }),
            )
            Spacer(Modifier.weight(1f))
            if (hasChats) RoundButton(GngIcons.Search, "Search", onSearch)
            Spacer(Modifier.width(8.dp))
            RoundButton(if (inside) GngIcons.Key else GngIcons.Add, if (inside) "Change the code" else "New chat", onNew)
        }
        if (inside) Text("Locks again when you leave gng", style = MaterialTheme.typography.titleMedium, color = tide.muted, modifier = Modifier.padding(top = 10.dp))
        if (inside) return@Column
        val at = java.time.LocalDateTime.ofInstant(now, IST)
        val next = today?.current(at)
        if (next != null) Text(
            listOf(next.subject, Today.whenLabel(next, at).replaceFirstChar(Char::lowercase)).joinToString(" "),
            style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 12.dp, end = 6.dp),
        )
    }
}

@Composable
private fun RoundButton(icon: Int, label: String, onClick: () -> Unit) {
    val tide = LocalTide.current
    Surface(onClick = onClick, color = tide.person, contentColor = tide.ink, shape = CircleShape, modifier = Modifier.size(48.dp)) {
        Box(contentAlignment = Alignment.Center) { GngIcon(icon, label) }
    }
}

@Composable
private fun SearchTop(query: String, onQuery: (String) -> Unit, filter: ChatFilter, onFilter: (ChatFilter) -> Unit, onClose: () -> Unit) {
    val tide = LocalTide.current
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Column(Modifier.statusBarsPadding().padding(top = 14.dp, bottom = 16.dp)) {
        Surface(color = tide.person, contentColor = tide.ink, shape = CircleShape) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose, modifier = Modifier.padding(start = 6.dp)) { GngIcon(GngIcons.ArrowBack, "Close search") }
                TextField(
                    query, onQuery, placeholder = { Text("Search chats") }, singleLine = true,
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                    ),
                    modifier = Modifier.weight(1f).focusRequester(focus),
                )
                if (query.isNotEmpty()) IconButton(onClick = { onQuery("") }, modifier = Modifier.padding(end = 6.dp)) { GngIcon(GngIcons.Close, "Clear") }
            }
        }
        Row(Modifier.padding(top = 10.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChatFilter.entries.forEach { f ->
                val on = f == filter
                Surface(onClick = { onFilter(f) }, color = if (on) tide.ink else tide.person, contentColor = if (on) tide.bg else tide.ink, shape = CircleShape) {
                    Text(f.label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 18.dp, vertical = 13.dp))
                }
            }
        }
    }
}

/** The dock grown into who's free right now, and a way to tell them you are too. */
@Composable
private fun FreePanel(today: TodayData?, now: java.time.Instant, onFriend: (String) -> Unit, onBored: () -> Unit) {
    val tide = LocalTide.current
    val at = java.time.LocalDateTime.ofInstant(now, IST)
    val free = today?.freeFriends(at).orEmpty()
    // The last one's class can start while you're looking.
    PanelTitle(when (free.size) { 0 -> "Nobody's free now"; 1 -> "1 friend is free"; else -> "${free.size} friends are free" }, "Going by the classes they've added.")
    Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
        free.forEach { f ->
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).clickable(enabled = f.id != null, onClickLabel = "Message ${f.name}") { f.id?.let(onFriend) }.heightIn(min = 60.dp).padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar(f.name, f.photoUrl, size = 44.dp, colorKey = f.id ?: f.name)
                Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                    Text(f.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(Today.nextStart(f.slots.map { it.asSlot() }, at)?.let { "Until ${it.hhmm()}" } ?: "No more classes today", style = MaterialTheme.typography.bodySmall, color = tide.dockMuted)
                }
                if (f.id != null) GngIcon(GngIcons.ChatBubble, null, size = 20.dp, tint = tide.dockMuted, modifier = Modifier.padding(end = 8.dp))
            }
        }
    }
    Surface(onClick = onBored, color = tide.dockInk, contentColor = tide.dock, shape = CircleShape, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(Modifier.heightIn(min = 60.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.SentimentSatisfied, null, size = 22.dp)
            Text("I'm bored", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 10.dp))
        }
    }
}

/** The dock grown into your day: the class you're in or going to, and plans. */
@Composable
private fun TodayPanel(
    today: TodayData?, now: java.time.Instant, onTimetable: () -> Unit, onMark: (com.gng.app.data.TimetableSlot, String) -> Unit,
    mine: Long, onPanel: (DockPanel) -> Unit, onPlan: (groupId: String) -> Unit,
) {
    val tide = LocalTide.current
    val at = java.time.LocalDateTime.ofInstant(now, IST)
    val current = today?.current(at)
    val unmarked = today?.toMark(at)
    PanelTitle("Today")
    if (current != null) {
        Surface(onClick = onTimetable, color = LocalChatColor.current.color, contentColor = LocalChatColor.current.ink, shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
                Text(current.subject, style = MaterialTheme.typography.headlineSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOfNotNull(Today.whenLabel(current, at), current.room).joinToString(", "), style = MaterialTheme.typography.bodyLarge)
            }
        }
        Spacer(Modifier.height(8.dp))
    }
    if (unmarked != null) {
        Surface(color = tide.dockTile, contentColor = tide.dockInk, shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
            Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Went to ${unmarked.subject}?", style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                listOf("Yes" to Attended.WENT, "No" to Attended.MISSED).forEach { (label, mark) ->
                    Surface(onClick = { onMark(unmarked, mark) }, color = if (label == "Yes") tide.dockInk else Color.Transparent, contentColor = if (label == "Yes") tide.dock else tide.dockInk, shape = CircleShape) {
                        Box(Modifier.height(50.dp).widthIn(min = 64.dp), contentAlignment = Alignment.Center) { Text(label, style = MaterialTheme.typography.labelLarge) }
                    }
                }
            }
        }
        Spacer(Modifier.height(8.dp))
    }
    val plan = today?.nextPlan(now)
    PanelGrid(
        listOfNotNull(
            { m -> PanelTile(GngIcons.CalendarMonth, "Classes", onTimetable, m, note = today?.todays(at)?.size?.let { if (it == 0) "None today" else "$it today" }) },
            { m -> PanelTile(GngIcons.CheckCircle, "Attendance", onTimetable, m, note = "Skips left") },
            { m -> PanelTile(GngIcons.ReceiptLong, "Money", { onPanel(DockPanel.Owed) }, m, note = HubLines.money(mine, null).title) },
            { m -> PanelTile(GngIcons.Map, "Map", { onPanel(DockPanel.Maps) }, m, note = "Who's where") },
            plan?.let { p -> { m -> PanelTile(GngIcons.Event, p.title, { onPlan(p.groupId) }, m, note = p.startsInstant.atZone(IST).toLocalTime().hhmm() + (p.place?.let { " at $it" } ?: "")) } },
        ),
    )
}

/** The dock grown into a short list of chats to pick from. */
@Composable
private fun PickPanel(title: String, about: String?, rows: List<ConversationRow>, colorOf: (String?) -> ChatColor, note: (ConversationRow) -> String? = { null }, onPick: (ConversationRow) -> Unit) {
    PanelTitle(title, about)
    if (rows.isEmpty()) Text("No gangs yet. Start one with the + on top.", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(start = 6.dp, bottom = 14.dp))
    Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.forEach { row ->
            val color = colorOf(row.conversation.id)
            Surface(onClick = { onPick(row) }, color = color.color, contentColor = color.ink, shape = RoundedCornerShape(24.dp), modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.heightIn(min = 60.dp).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(row.title, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    note(row)?.let { Text(it, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 12.dp)) }
                }
            }
        }
    }
}

/** The dock grown into what you can do with the card you're holding. */
@Composable
private fun CardPanel(row: ConversationRow, pinned: Boolean, hidden: Boolean, onDone: () -> Unit, onPin: (ConversationRow) -> Unit, onMute: (ConversationRow) -> Unit, onMarkRead: (ConversationRow) -> Unit, onHide: () -> Unit, onShow: (ConversationRow) -> Unit) {
    fun pick(then: (ConversationRow) -> Unit) = { onDone(); then(row) }
    PanelTitle(row.title)
    PanelGrid(
        listOfNotNull(
            { m -> PanelTile(if (pinned) GngIcons.PushPinFill else GngIcons.PushPin, if (pinned) "Unpin" else "Pin to top", pick(onPin), m) },
            { m -> PanelTile(if (row.conversation.isMuted) GngIcons.Notifications else GngIcons.NotificationsOff, if (row.conversation.isMuted) "Unmute" else "Mute", pick(onMute), m) },
            if (row.conversation.unreadCount > 0) ({ m -> PanelTile(GngIcons.DoneAll, "Mark read", pick(onMarkRead), m) }) else null,
            if (hidden) ({ m -> PanelTile(GngIcons.Visibility, "Stop hiding", pick(onShow), m) }) else ({ m -> PanelTile(GngIcons.VisibilityOff, "Hide chat", onHide, m) }),
        ),
    )
}

@Composable
private fun RequestsHeader(count: Int, open: Boolean, last: Boolean, onClick: () -> Unit) {
    val tide = LocalTide.current
    Surface(onClick = onClick, color = tide.person, contentColor = tide.ink, shape = RoundedCornerShape(36.dp), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 18.dp, end = 20.dp, top = 14.dp, bottom = 14.dp + if (last) 0.dp else CARD_TUCK), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(46.dp).clip(CircleShape).background(tide.well), contentAlignment = Alignment.Center) { GngIcon(GngIcons.Mail, null) }
            Column(Modifier.padding(horizontal = 14.dp).weight(1f)) {
                Text("Message requests", style = MaterialTheme.typography.titleMedium)
                Text("$count ${if (count == 1) "person wants" else "people want"} to message you", style = MaterialTheme.typography.bodyMedium, color = tide.muted)
            }
            GngIcon(if (open) GngIcons.ExpandMore else GngIcons.ChevronRight, null, tint = tide.muted)
        }
    }
}

/** "On a call with Hostel H4 · 03:12 · tap to return", across the top of the home list. */
@Composable
fun OngoingCallBar(call: CallUi, onClick: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(call.connectedAt) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1000)
        }
    }
    val secs = call.connectedAt?.let { ((now - it) / 1000).coerceAtLeast(0) }
    Surface(onClick = onClick, color = CALL_GREEN, contentColor = Color.White, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(if (call.video) GngIcons.Videocam else GngIcons.Call, null, tint = Color.White, size = 20.dp)
            Spacer(Modifier.width(12.dp))
            Text(
                "On a call · ${call.title}" + (secs?.let { " · %d:%02d".format(it / 60, it % 60) } ?: ""),
                style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            Text("Return", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        }
    }
}

val CALL_GREEN = Color(0xFF1FA855)

@Composable
fun NewGangSheet(
    initial: GangSheetMode,
    busy: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onCreate: (name: String, icon: String) -> Unit,
    onJoin: (code: String) -> Unit,
    onScan: () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    var mode by remember { mutableStateOf(initial) }
    var name by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf(GroupIcons.default.key) }
    var code by remember { mutableStateOf("") }
    val normalized = InviteCodes.normalize(code)

    GngSheet(title = if (mode == GangSheetMode.Start) "Start a gang" else "Join a gang", onDismiss = onDismiss) {
        SegmentedChoice(
            choices = listOf(
                Choice(GangSheetMode.Start, "Start new", GngIcons.Add),
                Choice(GangSheetMode.Join, "Join", GngIcons.QrCodeScanner),
            ),
            selected = mode, onSelect = { mode = it }, checkIcon = GngIcons.Check,
        )
        Spacer(Modifier.height(20.dp))
        if (mode == GangSheetMode.Start) {
            IconPicker(GroupIcons, icon) { icon = it }
            Spacer(Modifier.height(16.dp))
            OutlinedTextField(
                name, { name = it.take(40) }, label = { Text("Name") }, placeholder = { Text("Hostel H4 Maggi Club") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                modifier = Modifier.fillMaxWidth(),
            )
        } else {
            // Scanning a friend's QR code is the quick way in; typing the code still works.
            FilledTonalButton(onClick = onScan, modifier = Modifier.fillMaxWidth().height(52.dp)) {
                GngIcon(GngIcons.QrCodeScanner, null, size = 20.dp)
                Spacer(Modifier.width(10.dp))
                Text("Scan QR code")
            }
            Text(
                "or type the code", style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            OutlinedTextField(
                code, { code = it.take(12) }, label = { Text("6-character code") },
                leadingIcon = { GngIcon(GngIcons.Key, null) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (error != null) {
            Text(error, color = scheme.error, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 12.dp))
        }
        Spacer(Modifier.height(24.dp))
        Button(
            enabled = !busy && if (mode == GangSheetMode.Start) name.isNotBlank() else normalized != null,
            onClick = { if (mode == GangSheetMode.Start) onCreate(name.trim(), icon) else normalized?.let(onJoin) },
            modifier = Modifier.fillMaxWidth().height(52.dp),
        ) { Text(if (mode == GangSheetMode.Start) "Create gang" else "Join gang") }
    }
}
