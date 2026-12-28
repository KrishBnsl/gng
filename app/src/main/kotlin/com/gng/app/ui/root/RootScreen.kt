package com.gng.app.ui.root

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Button
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.gng.app.AppContainer
import com.gng.app.data.Profile
import com.gng.app.data.SharedContent
import com.gng.app.data.Supabase
import com.gng.app.ui.auth.AuthScreen
import com.gng.app.ui.backup.RestoreScreen
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.Loading
import com.gng.app.ui.gngViewModel
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.profile.ProfileScreen
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

sealed interface RootState {
    data object Loading : RootState
    data object SignedOut : RootState
    data object Offline : RootState
    data class NeedsProfile(val userId: String) : RootState
    /** A new phone, and the account has a backup: ask for the recovery code before anything replaces the old key. */
    data class Restore(val me: Profile) : RootState
    data class Ready(val me: Profile) : RootState
}

class RootViewModel(private val c: AppContainer) : ViewModel() {
    private val _state = MutableStateFlow<RootState>(RootState.Loading)
    val state: StateFlow<RootState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            c.auth.sessionStatus.collectLatest { status ->
                when (status) {
                    is SessionStatus.Authenticated -> {
                        val uid = status.session.user?.id ?: return@collectLatest
                        val current = _state.value
                        // Token refreshes re-emit Authenticated; don't reload if nothing changed.
                        if (current is RootState.Ready && current.me.id == uid || current is RootState.Restore && current.me.id == uid) return@collectLatest
                        loadProfile(uid)
                    }
                    is SessionStatus.NotAuthenticated -> {
                        session?.cancel()
                        _state.value = RootState.SignedOut
                        // However it ended: logging out, or a login that ran out or was taken back.
                        c.logout.clearPhone()
                    }
                    is SessionStatus.RefreshFailure ->
                        if (_state.value !is RootState.Ready && _state.value !is RootState.Restore) _state.value = RootState.Offline
                    else -> Unit // still loading the stored session
                }
            }
        }
    }

    private var session: Job? = null

    /**
     * Opens straight away with the profile saved on the phone, then refreshes it from the server.
     * Only a first launch (nothing saved) waits for the network.
     */
    private suspend fun loadProfile(uid: String) {
        val saved = c.chat.cachedProfile(uid)
        if (saved != null) {
            _state.value = RootState.Ready(saved)
            startSession(uid)
            runCatching { c.profiles.get(uid) }.getOrNull()?.let { fresh ->
                c.chat.rememberProfile(fresh)
                if (fresh != saved) _state.value = RootState.Ready(fresh)
            }
            return
        }
        _state.value = RootState.Loading
        _state.value = runCatching { c.profiles.get(uid) }.fold(
            onSuccess = {
                if (it == null) RootState.NeedsProfile(uid)
                // Not knowing isn't the same as no backup: going on would replace the account's key, and make the backup useless.
                else runCatching { c.backup.canRestore(uid) }.fold({ yes -> if (yes) RootState.Restore(it) else RootState.Ready(it) }, { RootState.Offline })
            },
            onFailure = { RootState.Offline },
        )
        (_state.value as? RootState.Ready)?.let { begin(it.me) }
    }

    private suspend fun begin(me: Profile) {
        c.chat.rememberProfile(me)
        _state.value = RootState.Ready(me)
        startSession(me.id)
    }

    /** False if the code is wrong. */
    suspend fun restore(code: String): Boolean {
        val me = (_state.value as? RootState.Restore)?.me ?: return true
        if (!c.backup.restore(code, me.id)) return false
        begin(me)
        return true
    }

    fun skipRestore() {
        val me = (_state.value as? RootState.Restore)?.me ?: return
        viewModelScope.launch { begin(me) }
    }

    /** Things that run while you're signed in: encryption key, push token, incoming calls. */
    private fun startSession(uid: String) {
        session?.cancel()
        session = viewModelScope.launch {
            launch {
                runCatching { c.e2ee.publishIdentity(uid) }
                // Let anyone who joined our chats (or got a new phone) read the history.
                runCatching { c.e2ee.shareHistory(uid) }
            }
            launch { c.settings.push.collectLatest { c.push.sync(it) } }
            launch {
                while (true) {
                    runCatching {
                        runCatching { c.calls.setActiveCalls(c.chat.activeCalls()) }
                        c.chat.callChanges().collect { call ->
                            c.calls.onCallChanged(call)
                            if (call.endedAt != null) c.calls.remoteEnded(call.id) else c.inbox.onCall(call)
                        }
                    }
                    delay(5_000)
                }
            }
        }
    }

    fun retry() {
        val uid = c.auth.userId ?: return
        viewModelScope.launch { loadProfile(uid) }
    }

    fun profileSaved(p: Profile) {
        viewModelScope.launch { c.chat.rememberProfile(p) }
        val first = _state.value !is RootState.Ready
        _state.value = RootState.Ready(p)
        if (first) startSession(p.id)
    }
}

@Composable
fun RootScreen(
    openGroup: String? = null, onOpened: () -> Unit = {}, openScreen: String? = null, onScreenOpened: () -> Unit = {},
    shared: SharedContent? = null, onSharedHandled: () -> Unit = {},
    inviteCode: String? = null, onInviteHandled: () -> Unit = {},
) {
    Surface(Modifier.fillMaxSize()) {
        if (!Supabase.isConfigured) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    GngIcons.Key, "Supabase isn't set up yet",
                    "Add SUPABASE_URL and SUPABASE_ANON_KEY to local.properties and rebuild. See docs/SETUP.md.",
                )
            }
            return@Surface
        }
        val vm = gngViewModel { RootViewModel(it) }
        val state by vm.state.collectAsStateWithLifecycle()
        when (val s = state) {
            RootState.Loading -> Loading()
            RootState.SignedOut -> AuthScreen()
            RootState.Offline -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    GngIcons.WifiOff, "Can't reach the gang", "Check your internet and try again.",
                    action = { Button(onClick = vm::retry) { Text("Retry") } },
                )
            }
            is RootState.Restore -> RestoreScreen(s.me.displayName.substringBefore(' '), vm::restore, vm::skipRestore)
            is RootState.NeedsProfile -> ProfileScreen(userId = s.userId, existing = null, onSaved = vm::profileSaved)
            is RootState.Ready -> MainNav(
                me = s.me, onProfileSaved = vm::profileSaved, openGroup = openGroup, onOpened = onOpened,
                openScreen = openScreen, onScreenOpened = onScreenOpened, shared = shared, onSharedHandled = onSharedHandled,
                inviteCode = inviteCode, onInviteHandled = onInviteHandled,
            )
        }
    }
}
