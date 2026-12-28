package com.gng.app.ui.chat

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.gng.app.AppContainer
import com.gng.app.call.CallPhase
import com.gng.app.data.ChatMessage
import com.gng.app.data.ExtraEvent
import com.gng.app.data.LiveEvent
import com.gng.app.data.MediaRef
import com.gng.app.data.OwnMessage
import com.gng.app.data.Payload
import com.gng.app.data.LinkInfo
import com.gng.app.data.OnceInfo
import com.gng.core.LinkPreviews
import com.gng.app.data.OnceState
import com.gng.app.data.PollInfo
import com.gng.app.data.onceDone
import com.gng.app.data.PollVoteRow
import com.gng.app.data.ReadState
import com.gng.app.data.SendState
import com.gng.app.data.VoiceInfo
import com.gng.app.data.parseInstant
import com.gng.app.ui.friendly
import com.gng.app.ui.people.card
import com.gng.app.ui.group.GroupContext
import com.gng.app.voice.VoiceClip
import com.gng.app.voice.VoiceRecorder
import com.gng.core.PollDraft
import com.gng.core.Polls
import com.gng.core.TextSearch
import com.gng.core.Waveform
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** What the little line under your latest message says, iMessage style. */
data class Receipt(val label: String, val failed: Boolean = false)

class ChatViewModel(private val c: AppContainer, private val ctx: GroupContext) : ViewModel() {
    private val groupId = ctx.group.id
    private val myId = ctx.me.id

    var messages by mutableStateOf<List<ChatMessage>>(emptyList())
        private set
    /** messageId -> (userId -> emoji) */
    var reactions by mutableStateOf<Map<Long, Map<String, String>>>(emptyMap())
        private set
    var receipts by mutableStateOf<Map<String, ReadState>>(emptyMap())
        private set
    var replyTo by mutableStateOf<ChatMessage?>(null)
    /** The message being edited: its text is in the composer and Send saves the change. */
    var editing by mutableStateOf<ChatMessage?>(null)
        private set
    /** What to go on editing with, when saving it failed. */
    var editText by mutableStateOf<String?>(null)
        private set
    @Volatile private var closed = false
    /** Deleted "for me" on this phone. */
    private var hidden: Set<Long> = emptySet()
    var error by mutableStateOf<String?>(null)
    fun dismissError() { error = null }
    var loaded by mutableStateOf(false)
        private set
    var reachedStart by mutableStateOf(false)
        private set
    /** A message request someone sent me: I can read it, and accept or decline. */
    var incomingRequest by mutableStateOf(ctx.group.isRequestFor(myId))
        private set
    /** A request I sent that they haven't accepted yet. */
    val outgoingRequest = ctx.group.isRequest && ctx.group.requestedBy == myId
    /** Who's typing right now (user ids), each forgotten a few seconds after their last ping. */
    var typing by mutableStateOf<List<String>>(emptyList())
        private set
    private val typingSeen = mutableMapOf<String, Long>()
    private val typingRoom = c.chat.typingRoom(groupId)
    private var lastPing = 0L
    /** What you'd typed here last time and didn't send. */
    var initialDraft by mutableStateOf<String?>(null)
        private set
    private var draftSave: Job? = null
    private var loadingOlder = false
    private val historyLock = Mutex()
    /** Poll votes: messageId -> (userId -> the options they picked). */
    var votes by mutableStateOf<Map<Long, Map<String, List<Int>>>>(emptyMap())
        private set
    private val voteLock = Mutex()
    private var votesInFlight = 0
    /** Pinned messages, newest pin first. */
    var pinned by mutableStateOf<List<ChatMessage>>(emptyList())
        private set
    private var visible = false
    /** The voice note being recorded, or finished and not sent yet. */
    var recording by mutableStateOf<RecordingUi?>(null)
        private set
    private val recorder = VoiceRecorder(c.appContext)
    private var recordedClip: VoiceClip? = null
    private var recordingLoop: Job? = null
    /** Searching this chat; null when the search bar is closed. */
    var search by mutableStateOf<ChatSearchUi?>(null)
        private set
    private var searchJob: Job? = null
    /** Where "Search older" goes on from (null: from the newest message). */
    private var searchBefore: Long? = null
    /** Reasons to catch up. One is done at a time, and any number that come up meanwhile make one more. */
    private val catchUps = Channel<Unit>(Channel.CONFLATED)
    private var caughtUpAt = 0L

    init {
        viewModelScope.launch {
            // 1. Whatever we have on the phone, immediately.
            hidden = c.chat.hiddenIds(groupId)
            merge(c.chat.cached(groupId))
            reactions = c.chat.cachedReactions(groupId)
            votes = c.chat.cachedVotes(groupId)
            if (messages.isNotEmpty()) loaded = true
            // 2. Catch up with the server, now and whenever something may have been missed.
            catchUp { if (messages.isEmpty()) error = it.friendly() }
            loaded = true
            for (again in catchUps) catchUp()
        }
        viewModelScope.launch { c.chat.own.collect { if (it.groupId == groupId) onOwn(it) } }
        viewModelScope.launch { listen() }
        viewModelScope.launch { listenExtras() }
        // A call needs the microphone and the speaker: stop recording (keeping it) and pause playback.
        viewModelScope.launch {
            c.calls.state.collect { call ->
                if (call != null && call.phase != CallPhase.Ended) {
                    finishRecording()
                    c.voicePlayer.pause()
                }
            }
        }
        viewModelScope.launch { initialDraft = c.chat.draftText(groupId) }
        viewModelScope.launch {
            runCatching {
                typingRoom.events.collect { uid ->
                    if (uid == myId) return@collect
                    typingSeen[uid] = System.currentTimeMillis()
                    typing = typingSeen.keys.toList()
                }
            }
        }
        // Forget people who stopped typing.
        viewModelScope.launch {
            while (true) {
                delay(1_500)
                val cutoff = System.currentTimeMillis() - TYPING_TIMEOUT_MS
                if (typingSeen.values.any { it < cutoff }) {
                    typingSeen.entries.removeAll { it.value < cutoff }
                    typing = typingSeen.keys.toList()
                }
            }
        }
        // If someone here can't read older messages yet (new member, new phone), share the keys.
        viewModelScope.launch { runCatching { c.e2ee.shareHistory(myId) } }
        // Have the encryption key ready before you type, so the first message goes out instantly.
        viewModelScope.launch { runCatching { c.e2ee.sendingKey(groupId, myId) } }
    }

    // --- catching up -------------------------------------------------------------------

    /** Everything that can have changed while nothing was listening. */
    private suspend fun catchUp(onFailure: (Throwable) -> Unit = {}) {
        caughtUpAt = System.currentTimeMillis()
        runCatching {
            var restarted = false
            val newer = c.chat.syncNewer(groupId, myId) { restarted = true }
            if (restarted) {
                // Too much happened to fill in: what's on screen isn't next to it any more. Scrolling up loads it again.
                messages = messages.filter { it.isPending }
                reachedStart = false
            }
            merge(newer)
            merge(c.chat.syncChanges(groupId, myId))
            receipts = c.chat.readStates(groupId).associateBy { it.userId }
            val oldest = messages.firstOrNull { it.id > 0 }?.id ?: 0
            reactions = c.chat.syncReactions(groupId, oldest, myId)
            merge(c.chat.retryLocked(groupId, myId))
        }.onFailure {
            if (it is kotlinx.coroutines.CancellationException) throw it
            onFailure(it)
        }
        markSeen()
        refreshVotes()
        refreshPins()
    }

    private var keyRetry: Job? = null

    /** Realtime, reconnecting if the socket drops. */
    private suspend fun listen() {
        while (true) {
            runCatching {
                c.chat.live(groupId).collect { event ->
                    when (event) {
                        is LiveEvent.NewMessage -> {
                            event.row.userId?.let { uid -> if (typingSeen.remove(uid) != null) typing = typingSeen.keys.toList() }
                            val m = c.chat.decrypt(event.row, myId)
                            // Maybe someone was removed: the next message mustn't use a key they have.
                            if (m.kind == "system") c.e2ee.invalidateAll()
                            merge(listOf(m))
                            // Into the cache too, so it's still there next time the chat opens.
                            c.chat.remember(m)
                            markSeen()
                        }
                        is LiveEvent.MessageChanged -> {
                            val m = c.chat.decrypt(event.row, myId)
                            merge(listOf(m))
                            c.chat.remember(m)
                        }
                        is LiveEvent.ReactionChanged -> {
                            val row = event.row
                            val emoji = c.chat.applyReaction(row, myId)
                            val who = row.userId ?: return@collect
                            val forMessage = reactions[row.messageId].orEmpty().toMutableMap()
                            if (emoji == null) forMessage.remove(who) else forMessage[who] = emoji
                            reactions = reactions + (row.messageId to forMessage)
                        }
                        is LiveEvent.Receipt -> receipts = receipts + (event.state.userId to event.state)
                        LiveEvent.Connected -> catchUps.trySend(Unit)
                        LiveEvent.KeysChanged -> {
                            // One event per member of the new epoch; react once.
                            c.e2ee.invalidate(groupId)
                            keyRetry?.cancel()
                            keyRetry = viewModelScope.launch {
                                delay(600)
                                runCatching {
                                    merge(c.chat.retryLocked(groupId, myId))
                                    // Reactions we couldn't open before may be readable now too.
                                    val oldest = messages.firstOrNull { it.id > 0 }?.id ?: 0
                                    reactions = c.chat.syncReactions(groupId, oldest, myId)
                                }
                                refreshVotes()
                            }
                        }
                    }
                }
            }
            delay(3_000) // then it connects again, and that catches up
        }
    }

    /** Pins and votes: refreshed whenever the channel (re)connects, then on every change. */
    private suspend fun listenExtras() {
        while (true) {
            refreshPins()
            runCatching {
                c.chat.liveExtras(groupId).collect { event ->
                    when (event) {
                        ExtraEvent.PinsChanged -> refreshPins()
                        is ExtraEvent.VoteChanged -> onVote(event.row)
                    }
                }
            }
            delay(5_000)
            refreshVotes()
        }
    }

    // --- polls ------------------------------------------------------------------------

    private suspend fun refreshVotes(since: Long = messages.firstOrNull { it.id > 0 }?.id ?: 0) {
        // Separate from the main sync: a server without polls yet must not hold up messages.
        runCatching { c.chat.syncVotes(groupId, since, myId) }.onSuccess { if (votesInFlight == 0) votes = it }
        clearOpened()
    }

    // --- view-once photos: opening one is a vote for option 0 --------------------------------

    fun onceState(m: ChatMessage) = com.gng.app.data.onceState(m, myId, ctx.members.keys, votes[m.id].orEmpty().keys)

    /** The photo, if I haven't opened it yet. It's marked as opened before it's shown, so there's no second look. */
    suspend fun openOnce(m: ChatMessage): ByteArray? {
        val once = m.payload.once ?: return null
        onceShowing?.let { (id, bytes) -> if (id == m.id) return bytes } // the phone was turned while it's open
        if (onceState(m) != OnceState.Ready) return null
        return runCatching {
            val bytes = c.media.bytesOnce(once.media)
            c.chat.vote(groupId, m.id, myId, listOf(0))
            showVote(m.id, myId, listOf(0))
            onceShowing = m.id to bytes
            bytes
        }.onFailure { error = it.friendly() }.getOrNull()
    }

    private var onceShowing: Pair<Long, ByteArray>? = null
    fun closeOnce() { onceShowing = null }

    private fun clearOpened() = viewModelScope.launch {
        messages.filter { it.userId == myId && !it.isPending && it.payload.once != null && onceDone(it, ctx.members.keys, votes[it.id].orEmpty().keys) }
            .forEach { runCatching { c.chat.clearOnce(it) } }
    }

    /** The camera's own file, once it's sent or not wanted. Photos from the gallery aren't ours to delete. */
    fun discardShot(uri: Uri) {
        if (uri.authority == "${c.appContext.packageName}.fileprovider") runCatching { c.appContext.contentResolver.delete(uri, null, null) }
    }

    /** One photo from the camera or gallery, after looking at it. */
    fun sendPhoto(uri: Uri, caption: String, once: Boolean) {
        val base = withReply(Payload("image"))
        c.outbox.send(groupId, listOf(uri to base), caption, once, onKept = { discardShot(uri) }) { error = it }
    }

    private suspend fun onVote(row: PollVoteRow) {
        // An echo of my own vote while I'm still tapping would undo the newer tap.
        if (row.userId == myId && votesInFlight > 0) return
        val picks = c.chat.applyVote(row, myId) ?: return
        showVote(row.messageId, row.userId, picks)
        if (messages.any { it.id == row.messageId && it.payload.once != null }) clearOpened()
    }

    private fun showVote(messageId: Long, userId: String, picks: List<Int>) {
        val forMessage = votes[messageId].orEmpty()
        votes = votes + (messageId to if (picks.isEmpty()) forMessage - userId else forMessage + (userId to picks))
    }

    fun sendPoll(draft: PollDraft, multiple: Boolean) {
        send(withReply(Payload("text", text = Polls.asText(draft), poll = PollInfo(draft.question, draft.options, multiple))))
    }

    /** Shown straight away; quick taps are sent one after another, each with the latest picks. */
    fun vote(m: ChatMessage, option: Int) {
        val poll = m.payload.poll ?: return
        if (m.isPending) return
        showVote(m.id, myId, Polls.toggle(votes[m.id]?.get(myId).orEmpty(), option, poll.multiple))
        votesInFlight++
        viewModelScope.launch {
            val result = voteLock.withLock {
                runCatching { c.chat.vote(groupId, m.id, myId, votes[m.id]?.get(myId).orEmpty()) }
            }
            votesInFlight--
            result.onFailure {
                error = it.friendly()
                // Back to the last vote the server accepted.
                if (votesInFlight == 0) showVote(m.id, myId, c.chat.cachedVotes(groupId)[m.id]?.get(myId).orEmpty())
            }
        }
    }

    // --- pinned messages ---------------------------------------------------------------

    private suspend fun refreshPins() {
        // Offline (or a server without pins yet): keep showing what we have.
        runCatching { c.chat.pins(groupId, myId) }
            .onSuccess { list -> pinned = list.filter { !it.payload.isDeleted && it.id !in hidden } }
    }

    fun setPinned(m: ChatMessage, pin: Boolean) = viewModelScope.launch {
        runCatching { c.chat.setMessagePinned(m.id, pin) }
            .onSuccess { refreshPins() }
            .onFailure { error = it.friendly() }
    }

    fun onVisible(isVisible: Boolean) {
        visible = isVisible
        c.inbox.openConversation = if (isVisible) groupId else null
        if (isVisible) {
            c.notifier.clearConversation(groupId)
            markSeen()
            // Android may have cut the connection while gng was away.
            if (caughtUpAt > 0 && System.currentTimeMillis() - caughtUpAt > 5_000) catchUps.trySend(Unit)
        } else {
            // Android mutes the microphone for apps in the background: keep what was said so far.
            finishRecording()
        }
    }

    private fun markSeen() {
        // Looking at a message request doesn't tell the sender anything until you accept it.
        if (incomingRequest) return
        val latest = messages.lastOrNull { it.id > 0 }?.id ?: return
        viewModelScope.launch {
            runCatching {
                if (visible) c.chat.markRead(groupId, latest, receipts = c.settings.readReceipts.first())
                else c.chat.markSeen(groupId, latest, null)
            }
        }
    }

    // --- search ----------------------------------------------------------------------

    fun openSearch() {
        if (search == null) search = ChatSearchUi()
    }

    fun closeSearch() {
        searchJob?.cancel()
        search = null
    }

    fun setSearchQuery(query: String) {
        if (search == null) return
        searchJob?.cancel()
        search = ChatSearchUi(query = query)
        val words = TextSearch.words(query)
        if (words.isEmpty()) return
        searchJob = viewModelScope.launch {
            delay(250) // until you pause typing
            val page = c.chat.searchSaved(groupId, words)
            searchBefore = page.nextBefore
            search = search?.copy(hits = page.hits.filter { it !in hidden }, index = 0)
        }
    }

    /** +1: the next older match, -1: the next newer one. */
    fun stepSearch(by: Int) {
        search = search?.let { it.copy(index = (it.index + by).coerceIn(0, maxOf(0, it.hits.lastIndex))) }
    }

    /** Goes further back than this phone has saved, until something turns up (or for a while). */
    fun searchOlder() {
        val start = search ?: return
        val words = TextSearch.words(start.query)
        if (start.busy || start.complete || words.isEmpty()) return
        val previous = searchJob
        searchJob = viewModelScope.launch {
            previous?.join() // the saved messages come first
            search = search?.copy(busy = true)
            try {
                for (i in 1..MAX_SEARCH_PAGES) {
                    val page = c.chat.searchOlder(groupId, searchBefore, words, myId)
                    searchBefore = page.nextBefore
                    val now = search ?: break
                    val found = page.hits.filter { it !in hidden && it !in now.hits }
                    search = now.copy(
                        hits = now.hits + found,
                        // Move on to the first new match.
                        index = if (found.isNotEmpty()) now.hits.size else now.index,
                        complete = page.nextBefore == null,
                    )
                    if (found.isNotEmpty() || page.nextBefore == null) break
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                error = e.friendly()
            }
            search = search?.copy(busy = false)
        }
    }

    // --- history -------------------------------------------------------------------

    fun loadOlder() {
        if (loadingOlder || reachedStart || !loaded) return
        loadingOlder = true
        viewModelScope.launch {
            runCatching { loadPage() }
            loadingOlder = false
        }
    }

    /** One more page of history. The lock keeps scrolling and jumping from fetching the same page twice. */
    private suspend fun loadPage() {
        historyLock.withLock {
            val first = messages.firstOrNull { it.id > 0 }?.id
            if (first != null) {
                val older = c.chat.older(groupId, first, myId)
                if (older.isEmpty()) reachedStart = true
                merge(older)
                older.firstOrNull()?.let {
                    reactions = c.chat.syncReactions(groupId, it.id, myId)
                    if (older.any { m -> m.payload.poll != null || m.payload.once != null }) refreshVotes(it.id)
                }
            }
        }
    }

    /** Where [olderPhotos] goes on from. Null once there's nothing before it. */
    private var photosBefore: Long? = null

    /** What's loaded here is only the end of the chat, so this looks at everything the phone has. */
    suspend fun photos(): List<MediaRef> {
        val all = (c.cache.photos(listOf(groupId)) + messages.filterNot { it.isPending }).filterNot { it.id in hidden }.distinctBy { it.id }.sortedBy { it.id }
        photosBefore = listOfNotNull(c.cache.oldestId(groupId), messages.firstOrNull { it.id > 0 }?.id).minOrNull()
        return all.photoRefs()
    }

    /** The next photos back in time, from the server. Which messages are photos only shows once they're decrypted, so that can take a few pages. */
    suspend fun olderPhotos(): List<MediaRef> {
        repeat(MAX_JUMP_PAGES) {
            val before = photosBefore ?: return emptyList()
            val page = runCatching { c.chat.older(groupId, before, myId) }.getOrElse { if (it is kotlinx.coroutines.CancellationException) throw it else return emptyList() }
            photosBefore = page.firstOrNull()?.id
            page.filterNot { it.id in hidden }.photoRefs().let { if (it.isNotEmpty()) return it }
        }
        return emptyList()
    }

    /** Loads history back to message [id], so the chat can jump to it. False if it can't be shown. */
    suspend fun loadUntil(id: Long): Boolean {
        repeat(MAX_JUMP_PAGES) {
            if (messages.any { it.id == id }) return true
            val first = messages.firstOrNull { it.id > 0 }?.id ?: return false
            // Already loaded past where it would be: it was removed or hidden.
            if (reachedStart || first <= id) return false
            runCatching { loadPage() }.onFailure {
                if (it is kotlinx.coroutines.CancellationException) throw it
                return false
            }
        }
        return messages.any { it.id == id }
    }

    private fun merge(incoming: List<ChatMessage>) {
        if (incoming.isEmpty()) return
        val byId = incoming.associateBy { it.id }
        val clientIds = incoming.mapNotNull { it.clientId }.toSet()
        if (pinned.any { it.id in byId }) {
            pinned = pinned.map { byId[it.id] ?: it }.filterNot { it.payload.isDeleted }
        }
        messages = sorted(
            messages.filterNot { it.id in byId || (it.isPending && it.clientId in clientIds && incoming.any { n -> n.clientId == it.clientId && !n.isPending }) } +
                incoming.filterNot { n -> n.isPending && messages.any { it.clientId == n.clientId && !it.isPending } },
        )
    }

    private fun sorted(list: List<ChatMessage>) =
        list.filter { it.id !in hidden }.distinctBy { it.id }.sortedWith(compareBy<ChatMessage>({ if (it.isPending) 1 else 0 }, { if (it.isPending) it.createdAt.toEpochMilli() else it.id }))

    /** The composer changed: tell the others you're typing (at most every few seconds), and keep the draft. */
    fun onDraftChanged(text: String) {
        findLink(text)
        val now = System.currentTimeMillis()
        if (text.isNotBlank() && now - lastPing > TYPING_PING_MS && editing == null) {
            lastPing = now
            viewModelScope.launch { typingRoom.ping(myId) }
        }
        draftSave?.cancel()
        draftSave = viewModelScope.launch {
            delay(500)
            c.chat.saveDraftText(groupId, text)
        }
    }

    // --- link previews ------------------------------------------------------------------

    /** The page behind the first link you're writing. Goes along with the message, unless you take it out. */
    var link by mutableStateOf<LinkInfo?>(null)
        private set
    private var linkJob: Job? = null
    private var linkRemoved: String? = null

    private fun findLink(text: String) {
        val url = if (editing == null) LinkPreviews.first(text) else null
        if (url == null) linkRemoved = null
        if (url != null && url == link?.url) return
        linkJob?.cancel()
        link = null
        if (url == null || url == linkRemoved) return
        linkJob = viewModelScope.launch {
            delay(600) // still typing the address
            if (c.settings.linkPreviews.first()) link = c.links.find(url)
        }
    }

    fun removeLink() {
        linkRemoved = link?.url
        link = null
    }

    // --- sending ----------------------------------------------------------------------

    fun forward(m: ChatMessage, to: List<String>) {
        // The container's scope: it carries on if you leave this chat.
        c.outbox.forward(m, to) { error = it }
    }

    /** [tagged]: people picked from the @ list; only those still named in the text are kept. */
    fun sendText(text: String, tagged: Collection<String> = emptyList()) {
        val body = text.trim().takeIf { it.isNotEmpty() } ?: return
        // @all: everyone in the gang, as long as "@all" is still in the text.
        val everyone = EVERYONE in tagged && "@$ALL_TAG" in body
        val mentions = if (everyone) {
            ctx.members.keys.filter { it != myId }.take(MAX_MENTIONS)
        } else {
            tagged.distinct().filter { id -> id != myId && ctx.members[id]?.let { "@${it.displayName}" in body } == true }
        }
        // Keep tags that were already in an edited message and are still named in it.
        val kept = editing?.payload?.mentions.orEmpty().filter { id -> ctx.members[id]?.let { "@${it.displayName}" in body } == true }
        val all = (mentions + kept).distinct().takeIf { it.isNotEmpty() }
        editing?.let { target ->
            editing = null
            editText = null
            if (body == target.payload.text) return
            val optimistic = target.copy(payload = target.payload.copy(text = body, mentions = all, edited = true))
            messages = messages.map { if (it.id == target.id) optimistic else it }
            viewModelScope.launch {
                // Goes on if I leave the chat now; if it fails then, what I wrote is waiting in the message box.
                runCatching { c.outbox.carryOn { runCatching { c.chat.edit(target, body, all, myId) }.onFailure { if (closed && c.chat.draftText(groupId).isBlank()) c.chat.saveDraftText(groupId, body) }.getOrThrow() } }
                    .onSuccess { merge(listOf(it)) }
                    .onFailure {
                        if (it is kotlinx.coroutines.CancellationException) throw it
                        messages = messages.map { m -> if (m.id == target.id) target else m }
                        error = it.friendly()
                        // Back to editing, with what I'd written.
                        if (editing == null && canEdit(target)) { editText = body; editing = target }
                    }
            }
            return
        }
        send(withReply(Payload("text", text = body, mentions = all, all = everyone.takeIf { it }, link = link?.takeIf { it.url == LinkPreviews.first(body) && body.length < 6_000 })))
    }

    // --- edit & delete ----------------------------------------------------------------

    /** Your own text messages, for 15 minutes (the server enforces this too). */
    fun canEdit(m: ChatMessage) = m.userId == myId && !m.isPending && m.payload.t == "text" && m.payload.poll == null && m.payload.gif == null && m.payload.once == null &&
        m.createdAt.isAfter(Instant.now().minusSeconds(EDIT_WINDOW_S - 15))

    /** Your own messages, for 2 days. */
    fun canDeleteForEveryone(m: ChatMessage) = m.userId == myId && !m.isPending && !m.payload.isDeleted &&
        m.isUserMessage && m.createdAt.isAfter(Instant.now().minusSeconds(DELETE_WINDOW_S - 60))

    fun startEdit(m: ChatMessage) {
        if (!canEdit(m)) return
        replyTo = null
        editText = null
        editing = m
    }

    fun cancelEdit() {
        editing = null
    }

    fun deleteForEveryone(m: ChatMessage) = viewModelScope.launch {
        runCatching { c.chat.deleteForEveryone(m) }
            .onSuccess {
                merge(listOf(it))
                reactions = reactions - m.id
            }
            .onFailure { error = it.friendly() }
    }

    fun deleteForMe(m: ChatMessage) = viewModelScope.launch {
        if (m.isPending) {
            discard(m)
            return@launch
        }
        c.chat.deleteForMe(m)
        hidden = hidden + m.id
        messages = messages.filterNot { it.id == m.id }
        pinned = pinned.filterNot { it.id == m.id }
    }

    /** Several photos at once: only the first one is the reply. */
    fun sendImages(uris: List<Uri>) = c.outbox.send(groupId, uris.take(10).mapIndexed { i, uri -> uri to if (i == 0) withReply(Payload("image")) else Payload("image") }) { error = it }

    fun sendFile(uri: Uri) = c.outbox.send(groupId, listOf(uri to withReply(Payload("file")))) { error = it }

    /** Stickers can be replies too. */
    fun sendSticker(file: File) {
        c.outbox.send(groupId, file, "image/webp", withReply(Payload("sticker")), sticker = true) { error = it }
        viewModelScope.launch { c.stickers.used(file) }
    }

    /** A GIF or sticker found on GIPHY. */
    fun sendGif(payload: Payload) = send(withReply(payload))

    // --- voice notes --------------------------------------------------------------------

    /** False if it couldn't start (a call is on, or the microphone is busy). */
    fun startRecording(): Boolean {
        if (recording != null) return false
        val call = c.calls.state.value
        if (call != null && call.phase != CallPhase.Ended) {
            error = "You can't record during a call"
            return false
        }
        c.voicePlayer.pause()
        runCatching { recorder.start() }.onFailure {
            error = it.friendly()
            return false
        }
        recording = RecordingUi()
        recordingLoop = viewModelScope.launch {
            while (true) {
                delay(100)
                val level = recorder.sample() / 32_767f
                recording = recording?.copy(elapsedMs = recorder.elapsedMs, level = kotlin.math.sqrt(level))
                if (recorder.elapsedMs >= VoiceRecorder.MAX_MS) {
                    finishRecording()
                    break
                }
            }
        }
        return true
    }

    fun lockRecording() {
        recording = recording?.copy(locked = true)
    }

    /** Stops the microphone but keeps the recording, to be sent or deleted. */
    private fun finishRecording() {
        val current = recording ?: return
        if (current.done) return
        recordingLoop?.cancel()
        val clip = recorder.stop()
        recordedClip = clip
        recording = clip?.let { current.copy(elapsedMs = it.durationMs, level = 0f, done = true) }
    }

    fun cancelRecording() {
        recordingLoop?.cancel()
        recorder.cancel()
        recordedClip?.file?.delete()
        recordedClip = null
        recording = null
    }

    fun sendRecording() {
        if (recording == null) return
        finishRecording()
        val clip = recordedClip
        recordedClip = null
        recording = null
        if (clip == null) {
            error = "Hold to record, or tap once to record hands-free"
            return
        }
        c.outbox.send(groupId, clip.file, "audio/mp4", withReply(Payload("file", voice = VoiceInfo(clip.durationMs, Waveform.encode(clip.levels))))) { error = it }
    }

    private fun withReply(p: Payload): Payload {
        val target = replyTo ?: return p
        replyTo = null
        return p.copy(replyTo = target.id, replyUser = target.userId, replyText = target.payload.preview().take(140))
    }

    // Not from this screen's own scope: what I send goes out whether or not I stay here. See [Outbox].
    private fun send(payload: Payload) = c.outbox.send(groupId, payload)

    private fun onOwn(event: OwnMessage) {
        when (event) {
            is OwnMessage.Put -> merge(listOf(event.m))
            is OwnMessage.Failed -> {
                messages = messages.map { if (it.id == event.m.id) event.m else it }
                event.why?.let { error = it }
            }
        }
    }

    fun retry(m: ChatMessage) = c.outbox.retry(m)

    fun discard(m: ChatMessage) = viewModelScope.launch {
        c.outbox.discard(m)
        messages = messages.filterNot { it.id == m.id }
    }

    // --- reactions -------------------------------------------------------------------------

    fun react(m: ChatMessage, emoji: String) {
        if (m.isPending || !m.isUserMessage) return
        val current = reactions[m.id]?.get(myId)
        val next = if (current == emoji) null else emoji
        val forMessage = reactions[m.id].orEmpty().toMutableMap()
        if (next == null) forMessage.remove(myId) else forMessage[myId] = next
        reactions = reactions + (m.id to forMessage)
        viewModelScope.launch {
            runCatching { c.chat.react(groupId, m.id, myId, next) }.onFailure {
                error = it.friendly()
                val rollback = reactions[m.id].orEmpty().toMutableMap()
                if (current == null) rollback.remove(myId) else rollback[myId] = current
                reactions = reactions + (m.id to rollback)
            }
        }
    }

    // --- message requests -----------------------------------------------------------

    fun acceptRequest() = viewModelScope.launch {
        runCatching { c.chat.respondToRequest(groupId, accept = true) }
            .onSuccess {
                incomingRequest = false
                markSeen()
            }
            .onFailure { error = it.friendly() }
    }

    fun declineRequest(onDone: () -> Unit) = viewModelScope.launch {
        runCatching { c.chat.respondToRequest(groupId, accept = false) }
            .onSuccess {
                c.cache.clearGroup(groupId)
                onDone()
            }
            .onFailure { error = it.friendly() }
    }

    /** Takes the request away as well. */
    fun blockRequest(onDone: () -> Unit) = viewModelScope.launch {
        val other = ctx.other ?: return@launch
        runCatching { c.blocks.set(other.card(), true) }
            .onSuccess {
                c.cache.clearGroup(groupId)
                onDone()
            }
            .onFailure { error = it.friendly() }
    }

    fun unblock() = viewModelScope.launch {
        ctx.other?.let { other -> runCatching { c.blocks.set(other.card(), false) }.onFailure { error = it.friendly() } }
    }

    // --- receipts ---------------------------------------------------------------------------

    private val others get() = ctx.members.keys.filter { it != myId }

    /** Status for one of my messages: Sending… / Sent / Delivered / Read 10:42 / Read by Aman, Riya. */
    fun receiptFor(m: ChatMessage): Receipt = when {
        m.state == SendState.Sending -> Receipt("Sending…")
        m.state == SendState.Failed -> Receipt("Not delivered · tap to retry", failed = true)
        else -> {
            val states = others.mapNotNull { receipts[it] }
            val readers = states.filter { it.readId >= m.id }
            val delivered = states.any { it.deliveredId >= m.id }
            when {
                ctx.isDm && readers.isNotEmpty() -> Receipt("Seen " + (readers.first().readAt?.let(::shortTime) ?: "").lowercase())
                readers.isNotEmpty() && readers.size >= others.size -> Receipt("Seen by everyone")
                readers.isNotEmpty() -> {
                    val names = readers.map { ctx.nameOf(it.userId).substringBefore(' ') }
                    Receipt("Seen by " + names.take(2).joinToString(", ") + if (names.size > 2) " +${names.size - 2}" else "")
                }
                delivered -> Receipt("Delivered")
                else -> Receipt("Sent")
            }
        }
    }

    /** Per person, exactly when they got and saw [m] (from the server's receipt log). */
    suspend fun exactReceipts(m: ChatMessage): List<Pair<String, String>> {
        val times = runCatching { c.chat.receipts(groupId, m.id) }.getOrNull() ?: return detailsFor(m)
        return times.sortedBy { it.readAt == null }.map { r ->
            r.userId to when {
                r.readAt != null -> "Seen ${longTime(r.readAt)}"
                r.deliveredAt != null -> "Delivered ${longTime(r.deliveredAt)}"
                else -> "Not delivered yet"
            }
        }
    }

    /** Per-person status for the Info sheet. */
    fun detailsFor(m: ChatMessage): List<Pair<String, String>> = others.map { uid ->
        val s = receipts[uid]
        uid to when {
            s == null -> "Not delivered yet"
            s.readId >= m.id -> "Seen" + (if (s.readId == latestMineId()) s.readAt?.let { " " + shortTime(it) } ?: "" else "")
            s.deliveredId >= m.id -> "Delivered"
            else -> "Not delivered yet"
        }
    }

    private fun latestMineId() = messages.lastOrNull { it.userId == myId && it.id > 0 }?.id

    // --- calls & media helpers ------------------------------------------------------------

    fun joinCall(callId: String, onCallScreen: () -> Unit) = viewModelScope.launch {
        val row = runCatching { c.chat.call(callId) }.getOrNull()
        when {
            row == null -> error = "Couldn't find that call"
            row.endedAt != null -> error = "That call's already over"
            else -> {
                onCallScreen()
                runCatching { c.calls.joinExisting(row, ctx.title, ctx.isDm) }.onFailure { error = it.friendly() }
            }
        }
    }

    suspend fun mediaFile(ref: MediaRef): File = c.media.file(ref)

    fun cachedMedia(ref: MediaRef): File? = c.media.cachedFile(ref)

    fun saveMedia(ref: MediaRef) = viewModelScope.launch {
        runCatching { c.media.saveToGallery(ref) }.onSuccess { error = "Saved to your gallery" }.onFailure { error = it.friendly() }
    }

    fun openFile(context: Context, ref: MediaRef) = viewModelScope.launch {
        runCatching { c.media.openIntent(ref) }
            .onSuccess { context.startActivity(Intent.createChooser(it, ref.name ?: "Open with")) }
            .onFailure { error = it.friendly() }
    }

    fun saveSticker(ref: MediaRef) = viewModelScope.launch {
        runCatching { c.stickers.saveReceived(c.media.file(ref)) }
            .onSuccess { error = if (it) "Saved to your stickers" else "Already in your stickers" }
            .onFailure { error = it.friendly() }
    }

    override fun onCleared() {
        closed = true
        // The view model's scope is gone; leave the typing channel from the app's side instead.
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch { runCatching { typingRoom.close() } }
        if (c.inbox.openConversation == groupId) c.inbox.openConversation = null
        cancelRecording()
        c.voicePlayer.stop()
    }

    companion object {
        private val TIME = DateTimeFormatter.ofPattern("h:mm a")
        private val DAY = DateTimeFormatter.ofPattern("EEE")

        private val DAY_TIME = DateTimeFormatter.ofPattern("d MMM, h:mm a")
        const val EDIT_WINDOW_S = 15 * 60L
        /** How far back a jump goes looking (60 messages a page). */
        private const val MAX_JUMP_PAGES = 60
        /** How many pages (200 messages each) one tap on "Search older" goes through at most. */
        private const val MAX_SEARCH_PAGES = 10
        private const val TYPING_PING_MS = 3_000L
        private const val TYPING_TIMEOUT_MS = 6_000L
        /** Marks "@all" among the picked tags. */
        const val EVERYONE = "*"
        /** The server accepts up to 50 tags per message. */
        private const val MAX_MENTIONS = 50
        const val DELETE_WINDOW_S = 2 * 24 * 3600L

        /** "10:42 pm" today, "Yesterday, 10:42 pm", otherwise "3 Oct, 10:42 pm". */
        fun longTime(iso: String): String {
            val t = parseInstant(iso).atZone(ZoneId.systemDefault())
            val today = Instant.now().atZone(ZoneId.systemDefault()).toLocalDate()
            return when (t.toLocalDate()) {
                today -> t.format(TIME)
                today.minusDays(1) -> "yesterday, " + t.format(TIME)
                else -> t.format(DAY_TIME)
            }.lowercase()
        }

        fun shortTime(iso: String): String {
            val t = parseInstant(iso).atZone(ZoneId.systemDefault())
            val today = Instant.now().atZone(ZoneId.systemDefault()).toLocalDate()
            return when {
                t.toLocalDate() == today -> t.format(TIME)
                ChronoUnit.DAYS.between(t.toLocalDate(), today) < 7 -> t.format(DAY)
                else -> t.toLocalDate().toString()
            }
        }
    }
}
