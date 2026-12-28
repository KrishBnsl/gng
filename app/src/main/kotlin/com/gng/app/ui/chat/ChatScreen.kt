package com.gng.app.ui.chat

import com.gng.app.ui.people.BlockDialog
import com.gng.app.ui.theme.LocalTide
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import com.gng.app.ui.camera.GngCamera
import com.gng.app.ui.theme.LocalIsDark
import com.gng.app.ui.theme.LocalChatColor
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.layout.heightIn
import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.rememberNestedScrollInteropConnection
import androidx.compose.ui.viewinterop.AndroidView
import androidx.emoji2.emojipicker.EmojiPickerView
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.activity.compose.BackHandler
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil3.compose.AsyncImage
import com.gng.app.call.CallActivity
import com.gng.app.container
import com.gng.app.data.ChatMessage
import com.gng.app.data.Giphy
import com.gng.app.data.IST
import com.gng.app.data.LinkInfo
import com.gng.app.data.MediaRef
import com.gng.app.data.canForward
import com.gng.app.data.OnceState
import com.gng.app.data.Payload
import com.gng.app.data.Profile
import com.gng.app.data.SendState
import com.gng.app.data.StickerPack
import com.gng.app.data.StickerStore
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.MessageEffect
import com.gng.app.ui.gngViewModel
import com.gng.app.ui.group.GroupContext
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.stickers.StickerMakerDialog
import com.gng.core.PollDraft
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** Everything the chat shows, so [ChatContent] can be previewed without a view model. */
data class ChatUiState(
    val messages: List<ChatMessage> = emptyList(),
    /** messageId -> (userId -> emoji) */
    val reactions: Map<Long, Map<String, String>> = emptyMap(),
    val loaded: Boolean = true,
    val reachedStart: Boolean = false,
    val replyTo: ChatMessage? = null,
    /** Someone you don't share a gang with wants to message you. */
    val incomingRequest: Boolean = false,
    /** You messaged someone outside your gangs and they haven't accepted yet. */
    val outgoingRequest: Boolean = false,
    /** Your message being edited in the composer. */
    val editing: ChatMessage? = null,
    /** User ids of people typing right now. */
    val typing: List<String> = emptyList(),
    /** A DM with someone I've blocked. */
    val blocked: Boolean = false,
    /** What you'd typed here last time and didn't send (null while loading). */
    val initialDraft: String? = null,
    /** Pinned messages, newest pin first. */
    val pinned: List<ChatMessage> = emptyList(),
    /** Poll votes: messageId -> (userId -> the options they picked). */
    val votes: Map<Long, Map<String, List<Int>>> = emptyMap(),
    /** The voice note being recorded, if any. */
    val recording: RecordingUi? = null,
    /** The search in this chat, while its bar is open. */
    val search: ChatSearchUi? = null,
    /** The page behind a link being written. */
    val link: LinkInfo? = null,
)

/** What the chat can do. Defaults do nothing, for previews. */
data class ChatActions(
    /** Text, plus the user ids picked from the @ list. */
    val onSend: (String, List<String>) -> Unit = { _, _ -> },
    val onReply: (ChatMessage?) -> Unit = {},
    val onReact: (ChatMessage, String) -> Unit = { _, _ -> },
    val onRetry: (ChatMessage) -> Unit = {},
    val onDiscard: (ChatMessage) -> Unit = {},
    val onLoadOlder: () -> Unit = {},
    val onPhotos: () -> Unit = {},
    val onCamera: () -> Unit = {},
    val onOncePhoto: () -> Unit = {},
    val onceState: (ChatMessage) -> OnceState = { OnceState.Opened },
    /** The photo in a view-once message, the one time it can be opened. */
    val openOnce: suspend (ChatMessage) -> ByteArray? = { null },
    val onOnceClosed: () -> Unit = {},
    val onFile: () -> Unit = {},
    val onSticker: (File) -> Unit = {},
    val onGif: (Payload) -> Unit = {},
    val onOpenFile: (MediaRef) -> Unit = {},
    val onSaveMedia: (MediaRef) -> Unit = {},
    val onSaveSticker: (MediaRef) -> Unit = {},
    val onForward: (ChatMessage, List<String>) -> Unit = { _, _ -> },
    val onRemoveLink: () -> Unit = {},
    val onJoinCall: (String) -> Unit = {},
    val onOpenEvent: (ChatMessage) -> Unit = {},
    val onNotice: (String) -> Unit = {},
    val receiptFor: (ChatMessage) -> Receipt = { Receipt("Sent") },
    val detailsFor: (ChatMessage) -> List<Pair<String, String>> = { emptyList() },
    val onAcceptRequest: () -> Unit = {},
    val onDeclineRequest: () -> Unit = {},
    val onBlockRequest: () -> Unit = {},
    val onUnblock: () -> Unit = {},
    val canEdit: (ChatMessage) -> Boolean = { false },
    val onEdit: (ChatMessage) -> Unit = {},
    val onCancelEdit: () -> Unit = {},
    val canDeleteForEveryone: (ChatMessage) -> Boolean = { false },
    val onDeleteForEveryone: (ChatMessage) -> Unit = {},
    val onDeleteForMe: (ChatMessage) -> Unit = {},
    val onDraftChanged: (String) -> Unit = {},
    /** Exact delivered/seen times per person, for the Info sheet. */
    val loadReceipts: suspend (ChatMessage) -> List<Pair<String, String>> = { emptyList() },
    /** Pin (true) or unpin a message for everyone in the chat. */
    val onPin: (ChatMessage, Boolean) -> Unit = { _, _ -> },
    /** Loads history back to a message id; false if it isn't there any more. */
    val loadUntil: suspend (Long) -> Boolean = { false },
    val onPoll: (PollDraft, Boolean) -> Unit = { _, _ -> },
    /** Tapped an option (its index) of a poll. */
    val onVote: (ChatMessage, Int) -> Unit = { _, _ -> },
    val voice: VoiceActions = VoiceActions(),
    val search: SearchActions = SearchActions(),
)

@Composable
fun ChatScreen(
    ctx: GroupContext,
    onOpenEvent: (ChatMessage) -> Unit,
    onClosed: () -> Unit = {},
    /** Whether the search bar is open; the menu that opens it is outside the chat. */
    searching: Boolean = false,
    onSearchClosed: () -> Unit = {},
) {
    val c = LocalContext.current.container
    val vm = gngViewModel(key = "chat-${ctx.group.id}") { ChatViewModel(it, ctx) }
    val context = LocalContext.current
    val incomingRequest = ctx.group.isRequestFor(ctx.me.id)
    MessageEffect(vm.error, vm::dismissError)
    val stepOut = c.hidden::stepOut
    // Accepted here, by them, or on another device.
    LaunchedEffect(incomingRequest) { vm.updateIncomingRequest(incomingRequest) }
    LaunchedEffect(searching) { if (searching) vm.openSearch() else vm.closeSearch() }

    // Read receipts follow whether you can actually see the chat.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, vm) {
        val observer = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_RESUME -> vm.onVisible(true)
                Lifecycle.Event.ON_PAUSE -> vm.onVisible(false)
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) vm.onVisible(true)
        onDispose {
            lifecycle.removeObserver(observer)
            vm.onVisible(false)
        }
    }

    val pickImages = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris ->
        if (uris.isNotEmpty()) vm.sendImages(uris)
    }
    // The camera's photo (or one picked to be seen once) is looked at before it's sent.
    var review by rememberSaveable { mutableStateOf<String?>(null) }
    var reviewOnce by rememberSaveable { mutableStateOf(false) }
    var camera by rememberSaveable { mutableStateOf(false) }
    fun openCamera() { camera = true }
    // Android asks this of apps that use the camera themselves, as gng does for calls.
    val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) openCamera() else vm.error = "Allow the camera for gng to take photos" }
    if (camera) {
        GngCamera(
            to = if (ctx.group.isChannel) ctx.group.channelTitle else ctx.title, fromDock = false, onDismiss = { camera = false },
            onSend = { uri, caption, once -> camera = false; vm.sendPhoto(uri, caption, once) },
        )
    }
    val pickOnce = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> if (uri != null) { reviewOnce = true; review = uri.toString() } }
    review?.let { photo ->
        val uri = android.net.Uri.parse(photo)
        PhotoReview(uri, startOnce = reviewOnce, onDismiss = { review = null; vm.discardShot(uri) }) { caption, once -> review = null; vm.sendPhoto(uri, caption, once) }
    }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let(vm::sendFile) }

    val saveMedia = rememberGallerySaver(say = { vm.error = it }) { vm.saveMedia(it) }

    // "Tap to join" on a call: needs the mic, then opens the call screen.
    var callToJoin by remember { mutableStateOf<String?>(null) }
    fun openCallScreen() = context.startActivity(CallActivity.intent(context, callToJoin ?: "", CallActivity.ACTION_SHOW))
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        val id = callToJoin
        if (ok && id != null) vm.joinCall(id, ::openCallScreen) else if (!ok) vm.error = "Calls need the microphone"
    }

    val askVoice = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        vm.error = if (ok) "Hold the mic to record, or tap it to record hands-free" else "Voice messages need the microphone"
    }

    val media = remember(vm) {
        object : MediaAccess {
            override fun cached(ref: MediaRef) = vm.cachedMedia(ref)
            override suspend fun load(ref: MediaRef) = vm.mediaFile(ref)
            override val voice = c.voicePlayer
        }
    }

    val blocked by c.blocks.people.collectAsStateWithLifecycle()
    ChatContent(
        ctx = ctx,
        state = ChatUiState(
            vm.messages, vm.reactions, vm.loaded, vm.reachedStart, vm.replyTo,
            incomingRequest = vm.incomingRequest, outgoingRequest = ctx.group.isRequest && ctx.group.requestedBy == ctx.me.id,
            editing = vm.editing,
            typing = vm.typing,
            blocked = ctx.other?.let { o -> blocked.any { it.id == o.id } } == true,
            initialDraft = vm.initialDraft,
            pinned = vm.pinned,
            votes = vm.votes,
            recording = vm.recording,
            search = vm.search,
            link = vm.link,
        ),
        media = media,
        stickers = c.stickers,
        giphy = c.giphy,
        actions = ChatActions(
            onSend = vm::sendText,
            onReply = { vm.replyTo = it },
            onReact = vm::react,
            onRetry = { vm.retry(it) },
            onDiscard = { vm.discard(it) },
            onLoadOlder = vm::loadOlder,
            onPhotos = { stepOut(); pickImages.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
            onCamera = {
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openCamera()
                else askCamera.launch(Manifest.permission.CAMERA)
            },
            onOncePhoto = { stepOut(); pickOnce.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            onceState = vm::onceState,
            openOnce = vm::openOnce,
            onOnceClosed = vm::closeOnce,
            onFile = { stepOut(); pickFile.launch(arrayOf("*/*")) },
            onSticker = vm::sendSticker,
            onGif = { vm.sendGif(it) },
            onOpenFile = { stepOut(); vm.openFile(context, it) },
            onSaveMedia = saveMedia,
            onSaveSticker = { vm.saveSticker(it) },
            onForward = vm::forward,
            onRemoveLink = vm::removeLink,
            onJoinCall = { callId ->
                callToJoin = callId
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    vm.joinCall(callId, ::openCallScreen)
                } else {
                    askMic.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
            onOpenEvent = onOpenEvent,
            onNotice = { vm.error = it },
            receiptFor = vm::receiptFor,
            detailsFor = vm::detailsFor,
            onAcceptRequest = vm::acceptRequest,
            onDeclineRequest = { vm.declineRequest(onClosed) },
            onBlockRequest = { vm.blockRequest(onClosed) },
            onUnblock = vm::unblock,
            canEdit = vm::canEdit,
            onEdit = vm::startEdit,
            onCancelEdit = vm::cancelEdit,
            canDeleteForEveryone = vm::canDeleteForEveryone,
            onDeleteForEveryone = { vm.deleteForEveryone(it) },
            onDeleteForMe = { vm.deleteForMe(it) },
            loadReceipts = vm::exactReceipts,
            onDraftChanged = vm::onDraftChanged,
            onPin = { m, pin -> vm.setPinned(m, pin) },
            loadUntil = vm::loadUntil,
            onPoll = vm::sendPoll,
            onVote = vm::vote,
            voice = VoiceActions(
                onStart = {
                    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        vm.startRecording()
                    } else {
                        askVoice.launch(Manifest.permission.RECORD_AUDIO)
                        false
                    }
                },
                onLock = vm::lockRecording,
                onCancel = vm::cancelRecording,
                onSend = vm::sendRecording,
            ),
            search = SearchActions(
                onQuery = vm::setSearchQuery, onStep = vm::stepSearch, onOlder = vm::searchOlder, onClose = onSearchClosed,
            ),
        ),
    )
}

private sealed interface ChatRow {
    val key: Any

    data class Day(val label: String, val epochDay: Long) : ChatRow { override val key: Any = "d$epochDay" }
    data class Msg(val m: ChatMessage, val run: RunPosition, val showReceipt: Boolean) : ChatRow {
        // Optimistic and confirmed copies share a client id, so the row doesn't jump when it's sent.
        override val key: Any get() = m.clientId ?: m.id
    }
}

private val DAY = DateTimeFormatter.ofPattern("EEE, d MMM")

/** Groups messages into runs (same person, within 3 minutes) and adds day separators. */
private fun buildRows(messages: List<ChatMessage>, myId: String, today: LocalDate): List<ChatRow> {
    val lastMine = messages.lastOrNull { it.userId == myId && it.isUserMessage && !it.isPending }?.id
    val out = ArrayList<ChatRow>(messages.size + 8)
    var lastDay: LocalDate? = null
    messages.forEachIndexed { i, m ->
        val day = m.createdAt.atZone(IST).toLocalDate()
        if (day != lastDay) {
            out += ChatRow.Day(
                when (day) {
                    today -> "Today"
                    today.minusDays(1) -> "Yesterday"
                    else -> day.format(DAY)
                },
                day.toEpochDay(),
            )
            lastDay = day
        }
        fun joins(a: ChatMessage?, b: ChatMessage?) = a != null && b != null && a.isUserMessage && b.isUserMessage &&
            a.userId == b.userId && kotlin.math.abs(a.createdAt.epochSecond - b.createdAt.epochSecond) < 180 &&
            a.createdAt.atZone(IST).toLocalDate() == b.createdAt.atZone(IST).toLocalDate()
        out += ChatRow.Msg(
            m,
            RunPosition(first = !joins(messages.getOrNull(i - 1), m), last = !joins(m, messages.getOrNull(i + 1))),
            showReceipt = m.id == lastMine,
        )
    }
    return out
}

@Composable
fun ChatContent(
    ctx: GroupContext,
    state: ChatUiState,
    media: MediaAccess,
    stickers: StickerStore?,
    actions: ChatActions,
    today: LocalDate = LocalDate.now(IST),
    giphy: Giphy = Giphy(""),
) {
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    var draft by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
    // People picked from the @ list while writing this message.
    val tagged = remember { mutableStateListOf<String>() }
    var actionsFor by remember { mutableStateOf<ChatMessage?>(null) }
    var infoFor by remember { mutableStateOf<ChatMessage?>(null) }
    var reactionsFor by remember { mutableStateOf<ChatMessage?>(null) }
    val composerFocus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var viewing by remember { mutableStateOf<MediaRef?>(null) }
    var sticker by remember { mutableStateOf<MediaRef?>(null) }
    var playing by remember { mutableStateOf<MediaRef?>(null) }
    var forwarding by remember { mutableStateOf<ChatMessage?>(null) }
    var opening by rememberSaveable { mutableStateOf<Long?>(null) }
    var highlighted by remember { mutableStateOf<Long?>(null) }
    var stickersOpen by rememberSaveable { mutableStateOf(false) }
    // The message you tapped: the message box is its emoji for a moment.
    var reacting by remember { mutableStateOf<Long?>(null) }
    var reactAny by remember { mutableStateOf<ChatMessage?>(null) }
    BackHandler(enabled = reacting != null) { reacting = null }
    LaunchedEffect(listState) { snapshotFlow { listState.isScrollInProgress }.collect { if (it) reacting = null } }

    val rows = remember(state.messages, today) { buildRows(state.messages, ctx.me.id, today) }
    val reversed = remember(rows) { rows.asReversed() }

    // Stick to the bottom when something new arrives and you're already there (or you sent it).
    // Otherwise count it on the "jump to latest" button.
    val newest = state.messages.lastOrNull()
    var unseen by remember { mutableIntStateOf(0) }
    LaunchedEffect(newest?.clientId ?: newest?.id) {
        if (newest == null) return@LaunchedEffect
        if (listState.firstVisibleItemIndex <= 2 || newest.userId == ctx.me.id) listState.animateScrollToItem(0)
        else if (newest.isUserMessage) unseen++
    }
    LaunchedEffect(listState) {
        snapshotFlow { listState.firstVisibleItemIndex }.collect { if (it <= 2) unseen = 0 }
    }
    // Replying: put the cursor in the box, like WhatsApp.
    LaunchedEffect(state.replyTo?.clientId ?: state.replyTo?.id) {
        if (state.replyTo != null && ctx.canSendMessages && !stickersOpen) {
            runCatching { composerFocus.requestFocus() }
            keyboard?.show()
        }
    }
    BackHandler(enabled = stickersOpen) { stickersOpen = false }
    // Editing: the message's text goes into the box, cursor at the end.
    LaunchedEffect(state.editing?.id) {
        val target = state.editing ?: return@LaunchedEffect
        val text = target.payload.text.orEmpty()
        draft = TextFieldValue(text, TextRange(text.length))
        stickersOpen = false
        runCatching { composerFocus.requestFocus() }
        keyboard?.show()
    }
    var deleting by remember { mutableStateOf<ChatMessage?>(null) }
    var writingPoll by rememberSaveable { mutableStateOf(false) }
    var votesFor by remember { mutableStateOf<ChatMessage?>(null) }
    // Pick up where you left off: last time's unsent text comes back into the box.
    var draftRestored by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.initialDraft) {
        val saved = state.initialDraft ?: return@LaunchedEffect
        if (!draftRestored && draft.text.isEmpty() && saved.isNotEmpty() && state.editing == null) {
            draft = TextFieldValue(saved, TextRange(saved.length))
        }
        draftRestored = true
    }
    // Infinite scroll upwards.
    val nearTop by remember {
        derivedStateOf { (listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= listState.layoutInfo.totalItemsCount - 8 }
    }
    LaunchedEffect(nearTop, rows.size) { if (nearTop) actions.onLoadOlder() }
    val scrolledUp by remember { derivedStateOf { listState.firstVisibleItemIndex > 4 } }

    // Jumping to a message (a quote, a pin): loads older history first if it isn't on screen yet.
    val latestRows by rememberUpdatedState(reversed)
    var jump by remember { mutableStateOf<Job?>(null) }
    var jumping by remember { mutableStateOf(false) }
    fun jumpTo(id: Long) {
        jump?.cancel()
        highlighted = null
        jump = scope.launch {
            fun indexOf() = latestRows.indexOfFirst { it is ChatRow.Msg && it.m.id == id }
            if (indexOf() < 0) {
                jumping = true
                val found = try {
                    actions.loadUntil(id)
                } finally {
                    jumping = false
                }
                // The rows are rebuilt on the next frame after the messages arrive.
                if (found) withTimeoutOrNull(2_000) { snapshotFlow { indexOf() }.first { it >= 0 } }
                if (indexOf() < 0) {
                    actions.onNotice("Couldn't find that message")
                    return@launch
                }
                delay(50) // let the list measure the new rows before scrolling to one
            }
            listState.animateScrollToItem(indexOf())
            highlighted = id
            delay(1500)
            highlighted = null
        }
    }
    BackHandler(enabled = state.search != null) { actions.search.onClose() }
    // Go to the match the arrows are on.
    LaunchedEffect(state.search?.current) { state.search?.current?.let { jumpTo(it) } }
    val canPin = ctx.canSendMessages && !state.incomingRequest

    Column(Modifier.fillMaxSize().imePadding()) {
        if (state.search != null) ChatSearchBar(state.search, actions.search)
        else PinnedBar(state.pinned, ctx, canUnpin = canPin, onJump = ::jumpTo, onUnpin = { actions.onPin(it, false) })
        if (jumping) LinearProgressIndicator(Modifier.fillMaxWidth())
        Box(Modifier.weight(1f)) {
            if (state.loaded && state.messages.isEmpty()) {
                EmptyState(
                    if (ctx.isDm) GngIcons.ChatBubble else GngIcons.Forum,
                    if (ctx.isDm) "Say hi to ${ctx.title.substringBefore(' ')}" else "It's quiet in here",
                    "Messages here are end-to-end encrypted. Only the people in this chat can read them.",
                    Modifier.align(Alignment.Center),
                )
            }
            LazyColumn(
                state = listState,
                reverseLayout = true,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                items(reversed, key = { it.key }, contentType = { if (it is ChatRow.Day) 0 else 1 }) { row ->
                    when (row) {
                        is ChatRow.Day -> DaySeparator(row.label)
                        is ChatRow.Msg -> {
                            val m = row.m
                            if (!m.isUserMessage) {
                                EventRow(m, ctx, actions.onOpenEvent, actions.onJoinCall)
                            } else {
                                val mine = m.userId == ctx.me.id
                                MessageBubble(
                                    m = m, ctx = ctx, mine = mine, run = row.run,
                                    reactions = state.reactions[m.id].orEmpty(),
                                    highlighted = highlighted == m.id,
                                    receipt = if (mine && (row.showReceipt || m.state != SendState.Sent)) actions.receiptFor(m) else null,
                                    media = media,
                                    onReply = { actions.onReply(m) },
                                    onLongPress = { actionsFor = m },
                                    onDoubleTap = { actions.onReact(m, "❤️") },
                                    onQuoteTap = ::jumpTo,
                                    onOpenImage = { viewing = it },
                                    onOpenSticker = { sticker = it },
                                    onOpenVideo = { playing = it },
                                    onOpenFile = actions.onOpenFile,
                                    onRetry = { actions.onRetry(m) },
                                    onShowReactions = { reactionsFor = m },
                                    once = m.payload.once?.let { actions.onceState(m) },
                                    onOpenOnce = { opening = m.id },
                                    onTap = { focusManager.clearFocus(); keyboard?.hide(); stickersOpen = false; reacting = if (reacting == m.id) null else m.id },
                                    faded = reacting != null && reacting != m.id,
                                    poll = m.payload.poll?.let {
                                        PollUi(state.votes[m.id].orEmpty(), onVote = { i -> actions.onVote(m, i) }, onShowVotes = { votesFor = m })
                                    },
                                )
                            }
                        }
                    }
                }
                if (state.reachedStart && state.messages.isNotEmpty()) {
                    item(key = "start") { EncryptedNotice() }
                }
            }
            androidx.compose.animation.AnimatedVisibility(scrolledUp, Modifier.align(Alignment.BottomEnd).padding(12.dp)) {
                BadgedBox(badge = { if (unseen > 0) Badge { Text(if (unseen > 99) "99+" else "$unseen") } }) {
                    SmallFloatingActionButton(onClick = { scope.launch { listState.animateScrollToItem(0) } }) {
                        GngIcon(GngIcons.ExpandMore, if (unseen > 0) "$unseen new messages" else "Latest")
                    }
                }
            }
        }

        if (state.typing.isNotEmpty() && !state.blocked) TypingLine(state.typing.map { ctx.nameOf(it).substringBefore(' ') }, ctx.isDm)
        state.link?.takeIf { ctx.canSendMessages && state.editing == null }?.let { LinkDraft(it, actions.onRemoveLink) }
        state.replyTo?.let { target -> ReplyBanner(target, ctx, onClose = { actions.onReply(null) }) }
        state.editing?.let { target ->
            EditBanner(target, onClose = {
                actions.onCancelEdit()
                draft = TextFieldValue("")
            })
        }
        if (state.outgoingRequest) RequestNote("Message request sent. ${ctx.title.substringBefore(' ')} sees your messages and can accept.")
        if (state.incomingRequest) {
            RequestBar(ctx, actions.onAcceptRequest, actions.onDeclineRequest, actions.onBlockRequest)
        } else if (state.blocked) {
            BlockedBar(ctx.title.substringBefore(' '), actions.onUnblock)
        } else if (ctx.canSendMessages) {
            // "@ar" right before the cursor: suggest people to tag (gangs only).
            val query = if (ctx.isDm) null else mentionQuery(draft)
            // Everyone who matches (the list scrolls), plus @all at the top.
            val suggestions = remember(query, ctx.members) {
                query?.let { q ->
                    ctx.members.values.filter {
                        it.id != ctx.me.id && (it.displayName.contains(q.text, ignoreCase = true) ||
                            it.username?.startsWith(q.text, ignoreCase = true) == true)
                    }.sortedWith(compareBy({ !it.displayName.startsWith(q.text, ignoreCase = true) }, { it.displayName.lowercase() }))
                }.orEmpty()
            }
            val offerAll = query != null && ctx.members.size > 2 &&
                (ALL_TAG.startsWith(query.text, ignoreCase = true) || "everyone".startsWith(query.text, ignoreCase = true))
            if (query != null && (suggestions.isNotEmpty() || offerAll)) {
                MentionSuggestions(suggestions, offerAll = offerAll, memberCount = ctx.members.size - 1) { person ->
                    val name = person?.displayName ?: ALL_TAG
                    val insert = "@$name "
                    val text = draft.text.replaceRange(query.start, draft.selection.start, insert)
                    draft = TextFieldValue(text, TextRange(query.start + insert.length))
                    tagged += person?.id ?: ChatViewModel.EVERYONE
                }
            }
            val target = reacting?.let { id -> state.messages.firstOrNull { it.id == id } }
            androidx.compose.animation.AnimatedContent(
                target != null, label = "strip",
                transitionSpec = { (fadeIn(androidx.compose.animation.core.tween(160, 40)) + androidx.compose.animation.scaleIn(com.gng.app.ui.tide.Motion.snap(), initialScale = 0.94f)) togetherWith fadeOut(androidx.compose.animation.core.tween(90)) },
            ) { strip ->
            if (strip) ReactionStrip(
                mine = target?.let { state.reactions[it.id]?.get(ctx.me.id) },
                onReact = { e -> target?.let { actions.onReact(it, e) }; reacting = null }, onAny = { reactAny = target; reacting = null },
                onMore = { actionsFor = target; reacting = null }, onClose = { reacting = null },
            ) else Composer(
                draft = draft,
                onDraft = {
                    if (it.text.length <= 4000) {
                        if (it.text != draft.text) actions.onDraftChanged(it.text)
                        draft = it
                    }
                },
                placeholder = if (ctx.isDm) "Message ${ctx.title.substringBefore(' ')}" else if (ctx.group.isChannel) "Message ${ctx.title}" else "Message the gang",
                stickersOpen = stickersOpen,
                editing = state.editing != null,
                focusRequester = composerFocus,
                onToggleStickers = {
                    // Stickers and the keyboard take the same space: show one or the other.
                    if (!stickersOpen) {
                        keyboard?.hide()
                        focusManager.clearFocus()
                    }
                    stickersOpen = !stickersOpen
                },
                onFocused = { stickersOpen = false },
                onPhotos = actions.onPhotos,
                onCamera = actions.onCamera,
                onOncePhoto = actions.onOncePhoto,
                onFile = actions.onFile,
                onPoll = { writingPoll = true },
                recording = state.recording,
                voice = actions.voice,
                onSend = {
                    actions.onSend(draft.text, tagged.toList())
                    draft = TextFieldValue("")
                    actions.onDraftChanged("")
                    tagged.clear()
                },
            )
            }
            if (stickers != null) {
                AnimatedVisibility(stickersOpen) {
                    StickersAndGifs(
                        giphy, onSend = { actions.onGif(it); stickersOpen = false },
                        onEmoji = { e ->
                            val at = draft.selection
                            val text = draft.text.replaceRange(at.min, at.max, e)
                            if (text.length <= 4000) { draft = TextFieldValue(text, TextRange(at.min + e.length)); actions.onDraftChanged(text) }
                        },
                    ) {
                        StickerPanel(stickers, onSend = { actions.onSticker(it); stickersOpen = false })
                    }
                }
            }
        } else {
            ReadOnlyBar(
                if (ctx.group.announcements) "Only admins can post announcements"
                else if (ctx.group.isChannel) "Only admins can post in this channel" else "Only admins can send messages in this gang",
            )
        }
    }

    reactAny?.let { m -> EmojiPickerSheet(onDismiss = { reactAny = null }) { reactAny = null; actions.onReact(m, it) } }
    actionsFor?.let { m ->
        MessageActionsSheet(
            m = m, ctx = ctx, myReaction = state.reactions[m.id]?.get(ctx.me.id),
            onDismiss = { actionsFor = null },
            onReact = { actions.onReact(m, it); actionsFor = null },
            onReply = { actions.onReply(m); actionsFor = null },
            onForward = { forwarding = m; actionsFor = null },
            onInfo = { infoFor = m; actionsFor = null },
            reactionCount = state.reactions[m.id].orEmpty().size,
            onShowReactions = { reactionsFor = m; actionsFor = null },
            onSaveMedia = { m.payload.media?.let(actions.onSaveMedia); actionsFor = null },
            onSaveSticker = { m.payload.media?.let(actions.onSaveSticker); actionsFor = null },
            onRetry = { actions.onRetry(m); actionsFor = null },
            onDiscard = { actions.onDiscard(m); actionsFor = null },
            canEdit = actions.canEdit(m),
            onEdit = { actions.onEdit(m); actionsFor = null },
            onDelete = { deleting = m; actionsFor = null },
            pinned = if (canPin) state.pinned.any { it.id == m.id } else null,
            onPin = { actions.onPin(m, it); actionsFor = null },
        )
    }
    forwarding?.let { m -> ForwardSheet(m.payload.preview().take(120), onDismiss = { forwarding = null }) { to -> forwarding = null; actions.onForward(m, to) } }
    playing?.let { ref -> VideoPlayer(ref, media, onSave = { actions.onSaveMedia(ref) }, onFailed = actions.onNotice, onDismiss = { playing = null }) }
    deleting?.let { m ->
        DeleteDialog(
            forEveryone = actions.canDeleteForEveryone(m),
            onDismiss = { deleting = null },
            onDeleteForEveryone = { actions.onDeleteForEveryone(m); deleting = null },
            onDeleteForMe = { actions.onDeleteForMe(m); deleting = null },
        )
    }
    reactionsFor?.let { m ->
        val forMessage = state.reactions[m.id].orEmpty()
        if (forMessage.isEmpty()) {
            // Everyone took theirs back.
            LaunchedEffect(m.id) { reactionsFor = null }
        } else {
            ReactionsSheet(
                ctx, forMessage,
                onRemoveMine = { forMessage[ctx.me.id]?.let { actions.onReact(m, it) } },
                onDismiss = { reactionsFor = null },
            )
        }
    }
    if (writingPoll) {
        NewPollSheet(onDismiss = { writingPoll = false }) { draft, multiple ->
            writingPoll = false
            actions.onPoll(draft, multiple)
        }
    }
    votesFor?.let { m ->
        m.payload.poll?.let { PollVotesSheet(it, state.votes[m.id].orEmpty(), ctx, onDismiss = { votesFor = null }) }
    }
    infoFor?.let { m ->
        // Rough statuses straight away, exact times once the server answers.
        val details by produceState(actions.detailsFor(m), m.id) { value = actions.loadReceipts(m).ifEmpty { value } }
        InfoSheet(m, ctx, actions.receiptFor(m), details, state.reactions[m.id].orEmpty(), onDismiss = { infoFor = null })
    }
    opening?.let { id -> state.messages.firstOrNull { it.id == id } }?.let { m -> OnceViewer(m, actions.openOnce, onDismiss = { opening = null; actions.onOnceClosed() }) }
    sticker?.let { ref ->
        val name = ref.sha256.take(24)
        StickerSheet(
            load = { media.load(ref) }, saved = stickers?.isSaved(name) == true, onDismiss = { sticker = null },
            onSave = { actions.onSaveSticker(ref); sticker = null },
            onUnsave = { scope.launch { stickers?.unsave(name) }; sticker = null },
            onSend = null,
        )
    }
    viewing?.let { ref -> ImageViewer(ref, media, onSave = { actions.onSaveMedia(ref) }, onDismiss = { viewing = null }) }
}

@Composable
private fun EncryptedNotice() {
    Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        GngIcon(GngIcons.Encrypted, null, size = 16.dp, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(6.dp))
        Text("Start of the chat · end-to-end encrypted", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ReplyBanner(target: ChatMessage, ctx: GroupContext, onClose: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(color = scheme.surfaceContainer) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.Reply, null, tint = scheme.primary)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(
                    "Replying to " + if (target.userId == ctx.me.id) "yourself" else ctx.nameOf(target.userId),
                    style = MaterialTheme.typography.labelMedium, color = scheme.primary,
                )
                Text(target.payload.preview(), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            }
            IconButton(onClick = onClose) { GngIcon(GngIcons.Close, "Cancel reply") }
        }
    }
}

@Composable
private fun RequestNote(text: String) {
    Text(
        text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp),
    )
}

/** Instead of the input on a message request: who it's from, and accept or decline. */
@Composable
private fun RequestBar(ctx: GroupContext, onAccept: () -> Unit, onDecline: () -> Unit, onBlock: () -> Unit) {
    var blocking by remember { mutableStateOf(false) }
    if (blocking) BlockDialog(ctx.title, onDismiss = { blocking = false }) { blocking = false; onBlock() }
    val scheme = MaterialTheme.colorScheme
    val other = ctx.other
    Surface(color = scheme.surfaceContainerHigh, shape = RoundedCornerShape(28.dp), modifier = Modifier.fillMaxWidth().padding(12.dp)) {
        Column(Modifier.padding(18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("${ctx.title} wants to message you", style = MaterialTheme.typography.titleSmall)
            val line = listOfNotNull(other?.handle, other?.college).joinToString(" · ")
            if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
            Text(
                "You don't share a gang. They won't know you've seen this unless you accept.",
                style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp, bottom = 12.dp),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = onDecline, modifier = Modifier.weight(1f)) { Text("Decline") }
                Button(onClick = onAccept, modifier = Modifier.weight(1f)) { Text("Accept") }
            }
            TextButton(onClick = { blocking = true }, modifier = Modifier.padding(top = 4.dp)) { Text("Block", color = scheme.error) }
        }
    }
}

/** Instead of the input in a DM with someone I've blocked. */
@Composable
private fun BlockedBar(name: String, onUnblock: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(color = scheme.surfaceContainerHigh, shape = RoundedCornerShape(28.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
        Row(Modifier.padding(start = 18.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.Block, null, tint = scheme.onSurfaceVariant, size = 20.dp)
            Text("You blocked $name", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, modifier = Modifier.weight(1f).padding(horizontal = 12.dp))
            TextButton(onClick = onUnblock) { Text("Unblock") }
        }
    }
}

/** "Aman is typing…" with three bouncing dots. */
@Composable
private fun TypingLine(names: List<String>, dm: Boolean) {
    val scheme = MaterialTheme.colorScheme
    val dots = androidx.compose.animation.core.rememberInfiniteTransition(label = "typing")
    val phase by dots.animateFloat(
        0f, 3f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(900)), label = "dots",
    )
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(3) { i ->
            Box(
                Modifier.padding(end = 3.dp).size(6.dp).graphicsLayer {
                    translationY = if (phase.toInt() == i) -4f else 0f
                }.clip(CircleShape).background(scheme.primary),
            )
        }
        Spacer(Modifier.width(6.dp))
        Text(
            when {
                dm -> "typing…"
                names.size == 1 -> "${names[0]} is typing…"
                names.size == 2 -> "${names[0]} and ${names[1]} are typing…"
                else -> "${names.size} people are typing…"
            },
            style = MaterialTheme.typography.labelMedium, color = scheme.primary,
        )
    }
}

@Composable
private fun EditBanner(target: ChatMessage, onClose: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(color = scheme.surfaceContainer) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.Edit, null, tint = scheme.primary)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text("Editing message", style = MaterialTheme.typography.labelMedium, color = scheme.primary)
                Text(target.payload.text.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            }
            IconButton(onClick = onClose) { GngIcon(GngIcons.Close, "Cancel edit") }
        }
    }
}

/** WhatsApp's choice: gone for everyone (your messages, for 2 days), or just hidden on this phone. */
@Composable
private fun DeleteDialog(forEveryone: Boolean, onDismiss: () -> Unit, onDeleteForEveryone: () -> Unit, onDeleteForMe: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { GngIcon(GngIcons.Delete, null) },
        title = { Text("Delete message?") },
        text = {
            Text(
                if (forEveryone) "Delete for everyone removes it from everyone's phones and leaves a note that it was deleted."
                else "It'll be removed from this phone only.",
            )
        },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                if (forEveryone) TextButton(onClick = onDeleteForEveryone) { Text("Delete for everyone") }
                TextButton(onClick = onDeleteForMe) { Text("Delete for me") }
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}

/** Shown instead of the input when an admin has limited who can message. */
@Composable
private fun ReadOnlyBar(text: String) {
    val scheme = MaterialTheme.colorScheme
    Surface(
        color = scheme.surfaceContainerHigh,
        shape = RoundedCornerShape(28.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Row(Modifier.padding(horizontal = 18.dp, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            GngIcon(GngIcons.Lock, null, tint = scheme.onSurfaceVariant, size = 20.dp)
            Spacer(Modifier.width(12.dp))
            Text(text, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
        }
    }
}

/** The message box, while you're reacting to a message. Swipe for more; everything else you can do is behind the dots. */
@Composable
private fun ReactionStrip(mine: String?, onReact: (String) -> Unit, onAny: () -> Unit, onMore: () -> Unit, onClose: () -> Unit) {
    val tide = LocalTide.current
    val quick = listOfNotNull(mine?.takeIf { it !in QUICK_REACTIONS }) + QUICK_REACTIONS
    Surface(shape = RoundedCornerShape(30.dp), color = tide.well, contentColor = tide.ink, modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 14.dp)) {
        Row(Modifier.height(60.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            LazyRow(Modifier.weight(1f).clip(CircleShape)) {
                items(quick) { e ->
                    Box(Modifier.size(48.dp).clip(CircleShape).background(if (e == mine) LocalChatColor.current.color else Color.Transparent).clickable { onReact(e) }, contentAlignment = Alignment.Center) { Text(e, fontSize = 26.sp) }
                }
            }
            IconButton(onClick = onAny, modifier = Modifier.width(42.dp)) { GngIcon(GngIcons.AddReaction, "Any emoji") }
            IconButton(onClick = onMore, modifier = Modifier.width(42.dp)) { GngIcon(GngIcons.MoreHoriz, "Reply, forward and more") }
            IconButton(onClick = onClose, modifier = Modifier.width(42.dp)) { GngIcon(GngIcons.Close, "Back to writing") }
        }
    }
}

@Composable
private fun Composer(
    draft: TextFieldValue,
    onDraft: (TextFieldValue) -> Unit,
    placeholder: String,
    stickersOpen: Boolean,
    onToggleStickers: () -> Unit,
    onPhotos: () -> Unit,
    onCamera: () -> Unit,
    onOncePhoto: () -> Unit,
    onFile: () -> Unit,
    onPoll: () -> Unit,
    onSend: () -> Unit,
    focusRequester: FocusRequester = remember { FocusRequester() },
    onFocused: () -> Unit = {},
    editing: Boolean = false,
    recording: RecordingUi? = null,
    voice: VoiceActions = VoiceActions(),
) {
    val scheme = MaterialTheme.colorScheme
    val tide = LocalTide.current
    val chat = LocalChatColor.current
    var attach by remember { mutableStateOf(false) }
    // One pill with everything in it: it's what the dock turned into.
    Surface(shape = RoundedCornerShape(30.dp), color = tide.well, contentColor = tide.ink, modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 14.dp)) {
        Row(Modifier.heightIn(min = 60.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.Bottom) {
            if (recording != null) RecordingStrip(recording, onDiscard = voice.onCancel, modifier = Modifier.weight(1f).padding(vertical = 2.dp))
            else {
                IconButton(onClick = onToggleStickers, modifier = Modifier.padding(vertical = 6.dp)) {
                    GngIcon(GngIcons.Mood, if (stickersOpen) "Hide emoji and stickers" else "Emoji, stickers and GIFs", tint = if (stickersOpen) scheme.primary else tide.ink)
                }
                BasicTextField(
                    value = draft, onValueChange = onDraft, maxLines = 5,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = tide.ink, fontSize = 17.sp),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(scheme.primary),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Sentences),
                    modifier = Modifier.weight(1f).align(Alignment.CenterVertically).padding(vertical = 17.dp).focusRequester(focusRequester)
                        .onFocusChanged { if (it.isFocused) onFocused() },
                    decorationBox = { field ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (draft.text.isEmpty()) Text(placeholder, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp), color = tide.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            field()
                        }
                    },
                )
                Box {
                    IconButton(onClick = { attach = true }, modifier = Modifier.padding(vertical = 6.dp).width(42.dp)) { GngIcon(GngIcons.AttachFile, "Attach") }
                    DropdownMenu(attach, onDismissRequest = { attach = false }) {
                        @Composable
                        fun entry(icon: Int, label: String, then: () -> Unit) = DropdownMenuItem(text = { Text(label) }, leadingIcon = { GngIcon(icon, null) }, onClick = { attach = false; then() })
                        entry(GngIcons.PhotoLibrary, "Photos and videos", onPhotos)
                        entry(GngIcons.Timer, "View-once photo", onOncePhoto)
                        entry(GngIcons.AttachFile, "File", onFile)
                        entry(GngIcons.BarChart, "Poll", onPoll)
                    }
                }
                // Out of the way once you're writing.
                AnimatedVisibility(draft.text.isBlank() && !editing) {
                    IconButton(onClick = onCamera, modifier = Modifier.padding(vertical = 6.dp).width(42.dp)) { GngIcon(GngIcons.PhotoCamera, "Camera") }
                }
            }
            Box(Modifier.padding(start = 4.dp, end = 4.dp, bottom = 8.dp).size(44.dp), contentAlignment = Alignment.Center) {
                val colors = IconButtonDefaults.filledIconButtonColors(containerColor = chat.color, contentColor = chat.ink)
                when {
                    recording != null && (recording.locked || recording.done) ->
                        FilledIconButton(onClick = voice.onSend, colors = colors, modifier = Modifier.size(44.dp)) { GngIcon(GngIcons.Send, "Send voice message") }
                    // Also while it's being held: the button has to stay put for the gesture to go on.
                    recording != null || (draft.text.isBlank() && !editing) -> MicButton(voice)
                    else -> FilledIconButton(onClick = onSend, enabled = draft.text.isNotBlank(), colors = colors, modifier = Modifier.size(44.dp)) {
                        if (editing) GngIcon(GngIcons.Check, "Save edit") else GngIcon(GngIcons.Send, "Send")
                    }
                }
            }
        }
    }
}

/** The "@query" being typed right before the cursor, if any. */
private data class MentionQuery(val start: Int, val text: String)

private fun mentionQuery(value: TextFieldValue): MentionQuery? {
    val cursor = value.selection.start
    if (!value.selection.collapsed || cursor <= 0) return null
    val before = value.text.substring(0, cursor)
    val at = before.lastIndexOf('@')
    if (at < 0 || (at > 0 && !before[at - 1].isWhitespace())) return null
    val q = before.substring(at + 1)
    // Names have spaces ("Aarav Mehta"), so allow one, but not a new line or a long sentence.
    if (q.length > 30 || '\n' in q || q.count { it == ' ' } > 1) return null
    return MentionQuery(at, q)
}

/** People to tag (null = @all). Scrolls when there are many. */
@Composable
private fun MentionSuggestions(people: List<Profile>, offerAll: Boolean, memberCount: Int, onPick: (Profile?) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(
        color = scheme.surfaceContainerHigh,
        shape = RoundedCornerShape(20.dp),
        shadowElevation = 4.dp,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp),
    ) {
        LazyColumn(Modifier.heightIn(max = 260.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
            if (offerAll) {
                item(key = "all") {
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(null) }.padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(32.dp).clip(CircleShape).background(scheme.primary), contentAlignment = Alignment.Center) {
                            GngIcon(GngIcons.Groups, null, size = 18.dp, tint = scheme.onPrimary)
                        }
                        Column(Modifier.padding(start = 12.dp)) {
                            Text("@$ALL_TAG", style = MaterialTheme.typography.bodyLarge)
                            Text("Notify all $memberCount people", style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
                        }
                    }
                }
            }
            items(people, key = { it.id }) { p ->
                Row(
                    Modifier.fillMaxWidth().clickable { onPick(p) }.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Avatar(p.displayName, p.avatarUrl, size = 32.dp, colorKey = p.id)
                    Column(Modifier.padding(start = 12.dp)) {
                        Text(p.displayName, style = MaterialTheme.typography.bodyLarge)
                        p.handle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant) }
                    }
                }
            }
        }
    }
}

/** What @all looks like in a message. */
const val ALL_TAG = "all"

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun StickerPanel(store: StickerStore, onSend: (File) -> Unit) {
    val packs by store.packs.collectAsState()
    val stepOut = LocalContext.current.container.hidden::stepOut
    val progress by store.progress.collectAsState()
    val scope = rememberCoroutineScope()
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<File?>(null) }
    var linked by remember { mutableStateOf(store.hasWhatsAppSource) }
    LaunchedEffect(Unit) {
        store.load()
        store.onChanged() // anything new from the web app
        // WhatsApp's folder was picked before: pull in anything new, no taps needed.
        store.syncWhatsApp()?.let { if (it.added > 0) message = it.describe() }
    }

    val importFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        tree ?: return@rememberLauncherForActivityResult
        message = "Looking for stickers…"
        scope.launch {
            message = runCatching { store.importWhatsAppFolder(tree) }
                .onSuccess { if (it.added > 0) selected = "whatsapp" }
                .fold({ it.describe() }, { it.message ?: "Couldn't read that folder" })
            linked = store.hasWhatsAppSource
        }
    }
    // Make your own: pick a photo, then cut out / frame / caption it.
    var making by remember { mutableStateOf<android.net.Uri?>(null) }
    val pickForSticker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> making = uri }
    val importFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        message = "Importing…"
        scope.launch { message = runCatching { store.importFiles(uris) }.fold({ it.describe() }, { it.message ?: "Couldn't import that" }) }
    }

    Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.fillMaxWidth().height(300.dp)) {
            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(packs, key = { it.id }) { pack: StickerPack ->
                    FilterChip(selected = (selected ?: packs.firstOrNull()?.id) == pack.id, onClick = { selected = pack.id }, label = { Text(pack.name) })
                }
                item {
                    FilterChip(
                        selected = false,
                        onClick = {
                            if (linked) {
                                message = "Checking WhatsApp for new stickers…"
                                scope.launch { message = store.syncWhatsApp()?.describe() ?: if (store.importing) "Still bringing them in…" else "Couldn't read WhatsApp's folder" }
                            } else {
                                message = "Tap \"Use this folder\" on the next screen to bring in all your WhatsApp stickers"
                                stepOut(); importFolder.launch(StickerStore.WHATSAPP_STICKERS_URI)
                            }
                        },
                        label = { Text(if (linked) "Sync WhatsApp" else "From WhatsApp") },
                        leadingIcon = { GngIcon(if (linked) GngIcons.Sync else GngIcons.Add, null, size = 18.dp) },
                    )
                }
                item {
                    FilterChip(
                        selected = false,
                        onClick = { stepOut(); pickForSticker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                        label = { Text("Make sticker") }, leadingIcon = { GngIcon(GngIcons.AutoAwesome, null, size = 18.dp) },
                    )
                }
                item {
                    FilterChip(
                        selected = false, onClick = { stepOut(); importFiles.launch(arrayOf("application/zip", "application/octet-stream", "image/*")) },
                        label = { Text("Pack or images") }, leadingIcon = { GngIcon(GngIcons.UploadFile, null, size = 18.dp) },
                    )
                }
            }
            (progress?.let { "Bringing in WhatsApp stickers: ${it.done} of ${it.total}. You can keep chatting." } ?: message)?.let { Text(it, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp)) }
            val pack = packs.firstOrNull { it.id == selected } ?: packs.firstOrNull()
            if (pack == null) {
                Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("No stickers yet", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Tap \"From WhatsApp\", then \"Use this folder\": all your WhatsApp (and WhatsApp Business) stickers come in, " +
                            "and new ones keep coming automatically. Or make your own, import a .wastickers pack, or long-press " +
                            "any sticker in a chat to save it.",
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else {
                LazyVerticalGrid(GridCells.Adaptive(76.dp), contentPadding = PaddingValues(8.dp)) {
                    items(pack.stickers, key = { it.absolutePath }) { file ->
                        AsyncImage(
                            model = file, contentDescription = "Sticker", contentScale = ContentScale.Fit,
                            modifier = Modifier.size(76.dp).padding(4.dp).clip(RoundedCornerShape(8.dp))
                                .combinedClickable(onClick = { onSend(file) }, onLongClick = { open = file }),
                        )
                    }
                }
            }
        }
    }
    making?.let { uri ->
        StickerMakerDialog(uri, onDismiss = { making = null }) { webp, send ->
            making = null
            scope.launch {
                runCatching { store.saveMade(webp) }
                    .onSuccess { file ->
                        selected = "mine"
                        message = "Saved to My stickers"
                        if (send) onSend(file)
                    }
                    .onFailure { message = it.message ?: "Couldn't save that sticker" }
            }
        }
    }
    open?.let { file ->
        val name = file.nameWithoutExtension
        val saved = store.isSaved(name)
        StickerSheet(
            load = { file }, saved = saved, onDismiss = { open = null },
            onSave = { scope.launch { if (store.saveReceived(file)) message = "Saved to your stickers" }; open = null },
            onUnsave = { scope.launch { store.unsave(name) }; open = null },
            onSend = { open = null; onSend(it) },
            onDelete = if (saved) null else ({ scope.launch { store.delete(file) }; open = null }),
        )
    }
}

@Composable
private fun MessageActionsSheet(
    m: ChatMessage,
    ctx: GroupContext,
    myReaction: String?,
    onDismiss: () -> Unit,
    onReact: (String) -> Unit,
    onReply: () -> Unit,
    onInfo: () -> Unit,
    reactionCount: Int = 0,
    onShowReactions: () -> Unit = {},
    onForward: () -> Unit = {},
    onSaveMedia: () -> Unit,
    onSaveSticker: () -> Unit,
    onRetry: () -> Unit,
    onDiscard: () -> Unit,
    canEdit: Boolean = false,
    onEdit: () -> Unit = {},
    onDelete: () -> Unit = {},
    /** Whether it's pinned now, or null if you can't pin here. */
    pinned: Boolean? = null,
    onPin: (Boolean) -> Unit = {},
) {
    val clipboard = LocalClipboardManager.current
    val deleted = m.payload.isDeleted
    val scheme = MaterialTheme.colorScheme
    var pickAny by remember { mutableStateOf(false) }
    GngSheet(title = m.payload.preview().take(60).ifBlank { "Message" }, onDismiss = onDismiss) {
        if (!m.isPending && !deleted) {
            // Tapbacks, one per person: whatever you reacted with, the usual ones (swipe for more), and + for any emoji.
            val quick = listOfNotNull(myReaction?.takeIf { it !in QUICK_REACTIONS }) + QUICK_REACTIONS
            Surface(shape = CircleShape, color = scheme.surfaceContainerHigh, modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    LazyRow(Modifier.weight(1f).clip(CircleShape)) {
                        items(quick) { e ->
                            Box(
                                Modifier.size(50.dp).clip(CircleShape).background(if (e == myReaction) scheme.secondaryContainer else Color.Transparent).clickable { onReact(e) },
                                contentAlignment = Alignment.Center,
                            ) { Text(e, fontSize = 25.sp) }
                        }
                    }
                    Box(Modifier.size(50.dp).clip(CircleShape).clickable { pickAny = true }, contentAlignment = Alignment.Center) { GngIcon(GngIcons.AddReaction, "Any emoji", tint = scheme.onSurfaceVariant) }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        if (m.state == SendState.Failed) {
            SheetAction(GngIcons.Refresh, "Try again", onRetry)
            SheetAction(GngIcons.Delete, "Delete", onDiscard)
        }
        if (!m.isPending && !deleted) SheetAction(GngIcons.Reply, "Reply", onReply)
        if (m.canForward) SheetAction(GngIcons.Forward, "Forward", onForward)
        if (canEdit) SheetAction(GngIcons.Edit, "Edit", onEdit)
        if (pinned != null && !m.isPending && !deleted) {
            SheetAction(if (pinned) GngIcons.PushPinFill else GngIcons.PushPin, if (pinned) "Unpin" else "Pin") { onPin(!pinned) }
        }
        if (reactionCount > 0 && !deleted) SheetAction(GngIcons.AddReaction, "Reactions ($reactionCount)", onShowReactions)
        m.payload.text?.takeIf { it.isNotBlank() && !deleted && m.payload.once == null }?.let { text ->
            SheetAction(GngIcons.ContentCopy, "Copy") { clipboard.setText(AnnotatedString(text)); onDismiss() }
        }
        if (m.payload.t == "image" || m.payload.video != null) SheetAction(GngIcons.Download, "Save to gallery", onSaveMedia)
        if (m.payload.t == "sticker" && m.userId != ctx.me.id) SheetAction(GngIcons.Star, "Save sticker", onSaveSticker)
        if (m.userId == ctx.me.id && !m.isPending && !deleted) SheetAction(GngIcons.Info, "Info", onInfo)
        if (m.state != SendState.Failed) SheetAction(GngIcons.Delete, "Delete", onDelete)
    }
    if (pickAny) EmojiPickerSheet(onDismiss = { pickAny = false }) { pickAny = false; onReact(it) }
}

/** The tapbacks one tap away; anything else is under +. */
private val QUICK_REACTIONS = listOf("❤️", "😂", "👍", "😭", "🔥", "🙏", "😮", "💀", "👀", "🎉", "💯", "😢", "👎", "🤡", "🫡", "😡")

/** Every emoji, with categories, recents and skin tones (AndroidX's picker). */
@Composable
internal fun EmojiGrid(modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    val pick by rememberUpdatedState(onPick)
    val dark = LocalIsDark.current
    AndroidView(
        factory = { base ->
            // It goes by the phone's theme; this makes it gng's.
            val context = android.view.ContextThemeWrapper(base, if (dark) android.R.style.Theme_DeviceDefault_NoActionBar else android.R.style.Theme_DeviceDefault_Light_NoActionBar).apply {
                applyOverrideConfiguration(android.content.res.Configuration().apply { uiMode = if (dark) android.content.res.Configuration.UI_MODE_NIGHT_YES else android.content.res.Configuration.UI_MODE_NIGHT_NO })
            }
            EmojiPickerView(context).apply {
                emojiGridColumns = 8
                setOnEmojiPickedListener { pick(it.emoji) }
            }
        },
        modifier = modifier,
    )
}

/** Not a bottom sheet: those take the finger for themselves, and the emoji couldn't be scrolled. */
@Composable
private fun EmojiPickerSheet(onDismiss: () -> Unit, onPick: (String) -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClickLabel = "Close", onClick = onDismiss), contentAlignment = Alignment.BottomCenter) {
            Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(34.dp), modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                EmojiGrid(Modifier.fillMaxWidth().height(420.dp).padding(8.dp), onPick)
            }
        }
    }
}

@Composable
private fun SheetAction(icon: Int, label: String, onClick: () -> Unit) {
    ListItem(
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clickable(onClick = onClick),
        leadingContent = { GngIcon(icon, null) },
        headlineContent = { Text(label) },
    )
}

/** Who reacted with what, WhatsApp style: a tab per emoji, and tap your own to take it back. */
@Composable
private fun ReactionsSheet(
    ctx: GroupContext,
    reactions: Map<String, String>,
    onRemoveMine: () -> Unit,
    onDismiss: () -> Unit,
) {
    val byEmoji = remember(reactions) {
        reactions.entries.groupBy({ it.value }, { it.key }).entries.sortedByDescending { it.value.size }
    }
    var filter by remember { mutableStateOf<String?>(null) }
    val shown = reactions.entries
        .filter { filter == null || it.value == filter }
        // You first, then everyone else by name.
        .sortedWith(compareBy({ it.key != ctx.me.id }, { ctx.nameOf(it.key).lowercase() }))
    GngSheet(title = "Reactions", onDismiss = onDismiss) {
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 8.dp)) {
            item {
                FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("All ${reactions.size}") })
            }
            items(byEmoji, key = { it.key }) { (emoji, people) ->
                FilterChip(
                    selected = filter == emoji,
                    onClick = { filter = if (filter == emoji) null else emoji },
                    label = { Text("$emoji ${people.size}") },
                )
            }
        }
        shown.forEach { (uid, emoji) ->
            val person = ctx.person(uid)
            val mine = uid == ctx.me.id
            ListItem(
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = if (mine) Modifier.clickable { onRemoveMine(); onDismiss() } else Modifier,
                leadingContent = { Avatar(person.name, person.photoUrl, size = 40.dp, colorKey = person.key) },
                headlineContent = { Text(if (mine) "You" else person.name) },
                supportingContent = if (mine) ({ Text("Tap to remove") }) else null,
                trailingContent = { Text(emoji, fontSize = 22.sp) },
            )
        }
    }
}

@Composable
private fun InfoSheet(
    m: ChatMessage,
    ctx: GroupContext,
    receipt: Receipt,
    details: List<Pair<String, String>>,
    reactions: Map<String, String>,
    onDismiss: () -> Unit,
) {
    GngSheet(title = "Message info", onDismiss = onDismiss) {
        Text(receipt.label, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
        Spacer(Modifier.height(8.dp))
        HorizontalDivider()
        details.forEach { (uid, status) ->
            val person = ctx.person(uid)
            ListItem(
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                leadingContent = { Avatar(person.name, person.photoUrl, size = 40.dp, colorKey = person.key) },
                headlineContent = { Text(person.name) },
                supportingContent = { Text(status) },
                trailingContent = { reactions[uid]?.let { Text(it, fontSize = 20.sp) } },
            )
        }
    }
}

@Composable
internal fun ImageViewer(ref: MediaRef, media: MediaAccess, onSave: () -> Unit, onDismiss: () -> Unit) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offsetX by remember { mutableFloatStateOf(0f) }
    var offsetY by remember { mutableFloatStateOf(0f) }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            EncryptedImage(
                ref, media,
                Modifier.fillMaxSize()
                    .pointerInput(Unit) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            scale = (scale * zoom).coerceIn(1f, 5f)
                            offsetX = if (scale > 1f) offsetX + pan.x else 0f
                            offsetY = if (scale > 1f) offsetY + pan.y else 0f
                        }
                    }
                    .graphicsLayer(scaleX = scale, scaleY = scale, translationX = offsetX, translationY = offsetY),
                ContentScale.Fit,
            )
            Row(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(12.dp)) {
                FilledTonalButton(onClick = onSave) {
                    GngIcon(GngIcons.Download, null, size = 18.dp)
                    Spacer(Modifier.width(6.dp))
                    Text("Save")
                }
                Spacer(Modifier.width(8.dp))
                IconButton(onClick = onDismiss) { GngIcon(GngIcons.Close, "Close", tint = Color.White) }
            }
        }
    }
}
