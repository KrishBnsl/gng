package com.gng.app.call

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.util.Log
import android.os.Build
import com.gng.app.BuildConfig
import com.gng.app.data.CallRow
import com.gng.app.notify.Notifier
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.broadcast
import io.github.jan.supabase.realtime.broadcastFlow
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.decodeRecord
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.realtime.decodeJoinsAs
import io.github.jan.supabase.realtime.decodeLeavesAs
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

private const val TAG = "gng-call"

enum class CallPhase { Ringing, Calling, Connecting, Active, Ended }

/** Where the call's sound goes. */
enum class AudioRoute(val label: String) { Earpiece("Phone"), Speaker("Speaker"), Bluetooth("Bluetooth"), Headset("Headset") }

data class Participant(
    val userId: String,
    val video: VideoTrack? = null,
    val micOn: Boolean = true,
    val camOn: Boolean = false,
    val connected: Boolean = false,
    /** Was connected, lost the connection, and we're trying to get it back. */
    val reconnecting: Boolean = false,
)

data class CallUi(
    val callId: String,
    val groupId: String,
    val title: String,
    val video: Boolean,
    val phase: CallPhase,
    val incomingFrom: String? = null,
    val participants: List<Participant> = emptyList(),
    val localVideo: VideoTrack? = null,
    val micOn: Boolean = true,
    val camOn: Boolean = true,
    val speakerOn: Boolean = false,
    /** Current audio output, and what else is available (Bluetooth, wired headset…). */
    val route: AudioRoute = AudioRoute.Earpiece,
    val routes: List<AudioRoute> = listOf(AudioRoute.Earpiece, AudioRoute.Speaker),
    val connectedAt: Long? = null,
    val endedReason: String? = null,
    /** Just the two of you: it's over as soon as one of you leaves. */
    val isDm: Boolean = false,
)

/**
 * Who's in a call, as far as this phone knows. [peers]: people it has a connection with. [present]: people who said they're
 * in it and haven't left. A phone that lost its own connection has no peers either, but the others are still talking.
 */
internal fun endsWithoutMe(isDm: Boolean, peers: Collection<String>, present: Collection<String>): Boolean = isDm || (peers.isEmpty() && present.isEmpty())

@Serializable
private data class Signal(
    val from: String,
    val to: String,
    val type: String, // hello | here | offer | answer | ice | bye
    val sdp: String? = null,
    val candidate: String? = null,
    val mid: String? = null,
    val index: Int? = null,
)

@Serializable
private data class PresenceState(
    @SerialName("user_id") val userId: String,
    val mic: Boolean = true,
    val cam: Boolean = false,
)

/**
 * Voice and video calls for DMs and gangs.
 *
 * Every pair of people in a call gets its own WebRTC connection (a mesh, fine up to ~6 people).
 * Audio and video are encrypted end to end by WebRTC (DTLS-SRTP). Supabase only carries the
 * handshake, over a private Realtime channel that only members of the conversation can join.
 */
class CallManager(
    private val context: Context,
    private val client: SupabaseClient,
    private val myId: () -> String?,
    private val notifier: Notifier,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val _state = MutableStateFlow<CallUi?>(null)
    val state: StateFlow<CallUi?> = _state.asStateFlow()
    private val sounds = CallSounds(context)

    /** Calls going on in my conversations, by conversation id, so the home list can offer "Join". */
    private val _active = MutableStateFlow<Map<String, CallRow>>(emptyMap())
    val activeCalls: StateFlow<Map<String, CallRow>> = _active.asStateFlow()

    fun setActiveCalls(calls: List<CallRow>) {
        _active.value = calls.filter { it.endedAt == null }.associateBy { it.groupId }
    }

    /** A call started or ended somewhere (from realtime or a push). */
    fun onCallChanged(call: CallRow) {
        _active.update { if (call.endedAt == null) it + (call.groupId to call) else it - call.groupId }
    }

    init {
        scope.launch { _state.collect { sounds.update(it) } }
    }

    val eglBase: EglBase by lazy { EglBase.create() }
    private val factory: PeerConnectionFactory by lazy {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions())
        val audioModule = JavaAudioDeviceModule.builder(context)
            // The phone's own echo cancelling and noise suppression, where it has them (most do, and they beat software).
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .setUseLowLatency(true)
            .createAudioDeviceModule()
        PeerConnectionFactory.builder()
            // No H.264 High profile: some phones' hardware decoders can't play it, which shows up
            // as video working in only one direction. VP8 is preferred anyway (see preferVp8).
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, false))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .setAudioDeviceModule(audioModule)
            .createPeerConnectionFactory()
    }

    private val peers = mutableMapOf<String, PeerConnection>()
    private val meeting = mutableSetOf<String>()
    private val iceRestarts = mutableMapOf<String, Int>()
    private val pendingIce = mutableMapOf<String, MutableList<IceCandidate>>()
    private val peerLock = Mutex()
    private var channel: RealtimeChannel? = null
    private var jobs = mutableListOf<Job>()
    /** Goes up with every call that's started, joined or left, so that whatever was waiting for the last one can tell. */
    private var attempt = 0
    private var setup: Job? = null
    /** Leaving a call, while that's going on: the next one waits for it before it takes the microphone and camera. */
    private var closing: Job? = null
    private val present = mutableSetOf<String>()
    private var audioTrack: AudioTrack? = null
    private var videoTrack: VideoTrack? = null
    private var videoSource: VideoSource? = null
    private var capturer: CameraVideoCapturer? = null
    private var textureHelper: SurfaceTextureHelper? = null
    private var ringing: CallRow? = null
    private var ringingIsDm = false
    private val seenCalls = mutableSetOf<String>()
    /** Calls this phone actually talked in (not just rang), so their end isn't "missed". */
    private val joinedCalls = mutableSetOf<String>()

    fun wasInCall(callId: String) = callId in joinedCalls

    /** First connection in this call: tell the server it was answered (so it isn't "Missed"). */
    private fun markAnswered() {
        val id = _state.value?.callId?.takeIf { it.isNotEmpty() } ?: return
        if (!joinedCalls.add(id)) return
        scope.launch { runCatching { client.postgrest.rpc("mark_call_answered", buildJsonObject { put("p_call", id) }) } }
    }
    private val audio by lazy { context.getSystemService(AudioManager::class.java) }

    // --- starting, ringing, answering --------------------------------------------------

    /** Starts a call in [groupId] (or joins the one already going there). */
    suspend fun start(groupId: String, title: String, video: Boolean, isDm: Boolean) {
        if (busy) return
        val mine = ++attempt
        // Show "Calling…" straight away; the call row comes back from the server a moment later.
        _state.value = CallUi("", groupId, title, video, CallPhase.Calling, camOn = video, speakerOn = video, isDm = isDm)
        val call = try {
            client.postgrest.rpc("start_call", buildJsonObject {
                put("gid", groupId)
                put("p_video", video)
            }).decodeAs<CallRow>()
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Log.w(TAG, "start_call failed", e)
            if (attempt == mine) dismiss("Couldn't start the call")
            return
        }
        if (attempt != mine) {
            // Hung up while the server was still answering. If this is the call that made, nobody should be rung for it.
            if (isNew(call)) runCatching { endCallOnServer(call.id) }
            return
        }
        join(call, title, outgoing = call.startedBy == myId(), isDm = isDm)
    }

    /** In a call, or about to be. The moment in which "Call ended" still shows doesn't count. */
    private val busy get() = _state.value.let { it != null && it.phase != CallPhase.Ended }

    /** Whether I just started this, rather than walked in on one that was going on. */
    private fun isNew(call: CallRow) = call.startedBy == myId() && call.answeredAt == null

    /** Joins an existing call, e.g. from the "started a call" message in a gang chat. */
    suspend fun joinExisting(call: CallRow, title: String, isDm: Boolean) {
        if (busy || call.endedAt != null) return
        attempt++
        join(call, title, outgoing = false, isDm = isDm)
    }

    /** Shows an incoming call. Returns false if we're already busy with it (or another call). */
    fun ring(call: CallRow, title: String, caller: String, isDm: Boolean): Boolean {
        // Push and realtime both report new calls; also never re-ring one you've declined.
        if (busy || !seenCalls.add(call.id)) return false
        attempt++
        ringing = call
        ringingIsDm = isDm
        _state.value = CallUi(call.id, call.groupId, title, call.video, CallPhase.Ringing, incomingFrom = caller, camOn = call.video, isDm = isDm)
        prewarm()
        scope.launch {
            delay(Notifier.RING_TIMEOUT_MS)
            if (_state.value?.phase == CallPhase.Ringing && _state.value?.callId == call.id) dismiss("Missed call")
        }
        return true
    }

    /** Picks up. [withVideo] false answers a video call with your camera off (you still see theirs). */
    suspend fun accept(withVideo: Boolean = true) {
        val call = ringing ?: return
        val title = _state.value?.title ?: ""
        notifier.cancelCall(call.id)
        ringing = null
        // Replaces the ringing state without passing through null.
        join(if (withVideo) call else call.copy(video = false), title, outgoing = false, isDm = ringingIsDm)
    }

    suspend fun decline(callId: String) {
        notifier.cancelCall(callId)
        val wasDm = ringing?.id == callId && ringingIsDm
        ringing = null
        if (_state.value?.callId == callId && _state.value?.phase == CallPhase.Ringing) _state.value = null
        // In a DM, declining ends the call so the caller isn't left hanging.
        if (wasDm) runCatching { endCallOnServer(callId) }
    }

    /** The server says the call is over (everyone left, or the caller gave up). */
    fun remoteEnded(callId: String) {
        _active.update { calls -> calls.filterValues { it.id != callId } }
        notifier.cancelCall(callId)
        if (ringing?.id == callId) {
            ringing = null
            dismiss("Missed call")
        } else if (_state.value?.callId == callId) {
            scope.launch { leave(endForEveryone = false, reason = "Call ended") }
        }
    }

    /** Loads WebRTC in the background while the phone rings, so answering connects faster. */
    private fun prewarm() {
        scope.launch(Dispatchers.Default) { runCatching { factory } }
    }

    // --- in-call controls ---------------------------------------------------------------

    fun toggleMic() {
        val on = !(_state.value?.micOn ?: true)
        audioTrack?.setEnabled(on)
        _state.update { it?.copy(micOn = on) }
        scope.launch { trackPresence() }
    }

    /** Turns your camera on or off. Works in voice calls too (the call becomes a video call). */
    fun toggleCamera() {
        val s = _state.value ?: return
        val track = videoTrack
        if (track == null || !s.camOn) {
            scope.launch { enableCamera() }
            return
        }
        track.setEnabled(false)
        runCatching { capturer?.stopCapture() }
        _state.update { it?.copy(camOn = false) }
        scope.launch { trackPresence() }
    }

    /**
     * Starts the camera and sends it to everyone in the call. Also used when the camera permission
     * is granted after the call already started (e.g. answering from the notification).
     */
    suspend fun enableCamera() {
        val s = _state.value ?: return
        if (s.phase == CallPhase.Ended || s.phase == CallPhase.Ringing) return
        val track = videoTrack ?: withContext(Dispatchers.Default) { createVideoTrack() } ?: return
        track.setEnabled(true)
        if (capturer != null) runCatching { capturer?.startCapture(CAPTURE_W, CAPTURE_H, CAPTURE_FPS) }
        val pcs = peerLock.withLock { peers.values.toList() }
        pcs.forEach { pc -> attachLocal(pc) }
        val wasVoice = !s.video
        _state.update { it?.copy(video = true, camOn = true, localVideo = track) }
        if (wasVoice && !(_state.value?.speakerOn ?: false)) toggleSpeaker()
        trackPresence()
    }

    fun flipCamera() {
        capturer?.switchCamera(null)
    }

    @Suppress("DEPRECATION")
    fun toggleSpeaker() {
        val on = !(_state.value?.speakerOn ?: false)
        setSpeaker(on)
        refreshRoutes()
    }

    /** Sends the call's sound to [route] (speaker, earpiece, Bluetooth or a wired headset). */
    fun setRoute(route: AudioRoute) {
        if (Build.VERSION.SDK_INT >= 31) {
            val device = audio.availableCommunicationDevices.firstOrNull { routeOf(it.type) == route }
            if (device != null) audio.setCommunicationDevice(device)
        } else {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = route == AudioRoute.Speaker
        }
        refreshRoutes()
    }

    /** Re-reads which outputs exist and which is in use (call after any change, or when a headset connects). */
    fun refreshRoutes() {
        val (current, available) = if (Build.VERSION.SDK_INT >= 31) {
            val devices = audio.availableCommunicationDevices.mapNotNull { routeOf(it.type) }.distinct()
            (audio.communicationDevice?.type?.let(::routeOf) ?: AudioRoute.Earpiece) to devices
        } else {
            @Suppress("DEPRECATION")
            (if (audio.isSpeakerphoneOn) AudioRoute.Speaker else AudioRoute.Earpiece) to listOf(AudioRoute.Earpiece, AudioRoute.Speaker)
        }
        _state.update { it?.copy(route = current, routes = available.ifEmpty { listOf(AudioRoute.Earpiece, AudioRoute.Speaker) }, speakerOn = current == AudioRoute.Speaker) }
    }

    private fun routeOf(type: Int): AudioRoute? = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> AudioRoute.Earpiece
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> AudioRoute.Speaker
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> AudioRoute.Bluetooth
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> AudioRoute.Headset
        else -> null
    }

    suspend fun hangUp() = withContext(Dispatchers.Main.immediate) { leave(endForEveryone = null, reason = null) }

    // --- the actual call ------------------------------------------------------------------

    private suspend fun join(call: CallRow, title: String, outgoing: Boolean, isDm: Boolean) {
        val mine = attempt
        seenCalls += call.id
        onCallChanged(call)
        _state.value = CallUi(
            call.id, call.groupId, title, call.video,
            phase = if (outgoing) CallPhase.Calling else CallPhase.Connecting,
            camOn = call.video, speakerOn = call.video, isDm = isDm,
        )
        // A job of its own: it carries on if the screen that started it goes away, and leaving stops it wherever it is.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                closing?.join()
                connect(call, outgoing)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                Log.w(TAG, "couldn't connect", e)
                scope.launch { if (attempt == mine) leave(endForEveryone = false, reason = "Couldn't connect") }
            }
        }
        setup = job
        job.join()
    }

    private suspend fun connect(call: CallRow, outgoing: Boolean) {
        val me = myId() ?: return
        startAudio(speaker = call.video)
        refreshRoutes()
        withContext(Dispatchers.Default) { createLocalTracks(call.video) } // and stops here if I've left
        _state.update { it?.copy(localVideo = videoTrack, camOn = videoTrack != null) }
        CallService.start(context)

        val ch = client.channel("call:${call.id}") {
            isPrivate = true
            presence { key = me }
            broadcast { receiveOwnBroadcasts = false }
        }
        channel = ch
        val signals = ch.broadcastFlow<Signal>(event = "signal")
        val presence = ch.presenceChangeFlow()
        val callRow = ch.postgresChangeFlow<PostgresAction.Update>(schema = "public") {
            table = "calls"
            filter("id", FilterOperator.EQ, call.id)
        }
        ch.subscribe(blockUntilSubscribed = true)

        jobs += scope.launch {
            presence.collect { action ->
                val joined = action.decodeJoinsAs<PresenceState>().filter { it.userId != me }
                present += joined.map { it.userId }
                joined.forEach { p ->
                    upsertParticipant(p.userId) { it.copy(micOn = p.mic, camOn = p.cam) }
                    meet(p.userId)
                }
                // Updating your status (mute, camera) shows up as a leave plus a join for the same person.
                // Only a leave without a matching join means they actually left.
                val stillHere = joined.map { it.userId }.toSet()
                action.decodeLeavesAs<PresenceState>()
                    .filter { it.userId != me && it.userId !in stillHere }
                    .forEach { present -= it.userId; closePeer(it.userId) }
            }
        }
        jobs += scope.launch {
            signals.collect { s ->
                when {
                    // Someone just joined and is announcing themselves to everyone.
                    s.type == "hello" && s.from != me -> {
                        present += s.from
                        upsertParticipant(s.from) { it }
                        meet(s.from)
                        // If it's their job to make the offer, tell them we're here so they don't wait for presence.
                        if (me > s.from) runCatching { send(Signal(me, s.from, "here")) }
                    }
                    s.to == me -> runCatching { if (s.type != "bye") present += s.from; onSignal(s) }.onFailure { Log.w(TAG, "signal ${s.type} from ${s.from} failed", it) }
                }
            }
        }
        jobs += scope.launch {
            callRow.collect { change ->
                if (change.decodeRecord<CallRow>().endedAt != null) leave(endForEveryone = false, reason = "Call ended")
            }
        }
        trackPresence()
        // Don't wait for presence to notice us: tell whoever is already here. Broadcasts aren't
        // guaranteed, so keep saying hello until someone answers.
        jobs += scope.launch {
            repeat(15) {
                if (_state.value?.participants?.any { it.connected } == true) return@launch
                runCatching { send(Signal(me, "*", "hello")) }
                delay(3_000)
            }
        }

        if (outgoing) {
            // Nobody picked up.
            jobs += scope.launch {
                delay(Notifier.RING_TIMEOUT_MS)
                if (_state.value?.participants?.none { it.connected } != false) leave(endForEveryone = null, reason = "No answer")
            }
        }
    }

    private suspend fun trackPresence() {
        val me = myId() ?: return
        val s = _state.value ?: return
        runCatching {
            channel?.track(buildJsonObject {
                put("user_id", me)
                put("mic", s.micOn)
                put("cam", s.camOn && videoTrack != null)
            })
        }
    }

    /** Starts connecting to [userId] if we aren't already. The smaller id makes the offer, so two people never both do. */
    private suspend fun meet(userId: String) {
        val me = myId() ?: return
        if (me > userId) return // they'll make the offer
        val claimed = peerLock.withLock { (userId !in peers && userId !in meeting).also { if (it) meeting += userId } }
        if (claimed) {
            try {
                offer(userId)
            } finally {
                peerLock.withLock { meeting -= userId }
            }
        }
    }

    private suspend fun offer(userId: String, iceRestart: Boolean = false) {
        val pc = peer(userId)
        if (pc.transceivers.isEmpty()) {
            // One audio and one video slot, both ways, from the start. The camera can then be
            // switched on at any point without renegotiating.
            val init = { RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, listOf(STREAM)) }
            pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO, init())
            pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, init())
        }
        attachLocal(pc)
        val sdp = pc.createOfferAsync(iceRestart)
        pc.setLocalAsync(sdp)
        tuneSenders(pc)
        send(Signal(myId()!!, userId, "offer", sdp = sdp.description))
        Log.d(TAG, "offer -> $userId${if (iceRestart) " (ICE restart)" else ""}")
        // Signals can get lost: offer again until they answer.
        jobs += scope.launch {
            repeat(3) {
                delay(4_000)
                val current = peerLock.withLock { peers[userId] } ?: return@launch
                if (current !== pc || pc.signalingState() != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) return@launch
                val local = pc.localDescription ?: return@launch
                Log.d(TAG, "no answer from $userId yet, offering again")
                runCatching { send(Signal(myId()!!, userId, "offer", sdp = local.description)) }
            }
        }
    }

    /** Puts our mic and camera on [pc]'s audio and video slots, sending both ways. */
    private fun attachLocal(pc: PeerConnection) {
        pc.transceivers.forEach { t ->
            if (t.isStopped) return@forEach
            when (t.mediaType) {
                MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO -> audioTrack?.let { if (t.sender.track() !== it) t.sender.setTrack(it, false) }
                MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO -> {
                    videoTrack?.let { if (t.sender.track() !== it) t.sender.setTrack(it, false) }
                    preferVp8(t)
                }
                else -> Unit
            }
            if (t.direction != RtpTransceiver.RtpTransceiverDirection.SEND_RECV) t.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV)
            t.sender.setStreams(listOf(STREAM))
        }
        tuneSenders(pc)
    }

    /** VP8 first: every phone can decode it, unlike some hardware H.264 streams. */
    private fun preferVp8(t: RtpTransceiver) {
        runCatching {
            val codecs = factory.getRtpReceiverCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs
            t.setCodecPreferences(codecs.sortedBy { c ->
                when (c.name.uppercase()) {
                    "VP8" -> 0
                    "VP9" -> 1
                    "H264" -> 2
                    "RTX", "RED", "ULPFEC", "FLEXFEC-03" -> 9
                    else -> 5
                }
            })
        }
    }

    /** Good video without choking the network: a bitrate cap that suits the call size, and keep the frame rate smooth. */
    private fun tuneSenders(pc: PeerConnection) {
        val people = (_state.value?.participants?.size ?: 1).coerceAtLeast(1)
        val maxVideo = when {
            people <= 1 -> 1_800_000
            people <= 3 -> 900_000
            else -> 500_000
        }
        pc.senders.forEach { sender ->
            val track = sender.track() ?: return@forEach
            runCatching {
                val params = sender.parameters
                if (params.encodings.isEmpty()) return@runCatching
                if (track.kind() == MediaStreamTrack.VIDEO_TRACK_KIND) {
                    params.degradationPreference = RtpParameters.DegradationPreference.BALANCED
                    params.encodings.forEach {
                        it.maxBitrateBps = maxVideo
                        it.maxFramerate = CAPTURE_FPS
                    }
                } else {
                    // Voice first: when the network struggles, audio gets the bandwidth.
                    params.encodings.forEach {
                        it.maxBitrateBps = 64_000
                        it.bitratePriority = 4.0
                        it.networkPriority = 3
                    }
                }
                sender.setParameters(params)
            }
        }
    }

    private suspend fun onSignal(s: Signal) {
        when (s.type) {
            "offer" -> {
                val pc = peer(s.from)
                // The same offer again (our answer got lost): just answer again.
                val local = pc.localDescription
                if (pc.remoteDescription?.description == s.sdp && local != null && pc.signalingState() == PeerConnection.SignalingState.STABLE) {
                    send(Signal(myId()!!, s.from, "answer", sdp = local.description))
                    return
                }
                pc.setRemoteAsync(SessionDescription(SessionDescription.Type.OFFER, s.sdp))
                attachLocal(pc)
                flushIce(s.from, pc)
                val answer = pc.createAnswerAsync()
                pc.setLocalAsync(answer)
                tuneSenders(pc)
                send(Signal(myId()!!, s.from, "answer", sdp = answer.description))
            }
            "answer" -> {
                val pc = peerLock.withLock { peers[s.from] } ?: return
                // A late duplicate of an answer we already applied.
                if (pc.signalingState() != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) return
                pc.setRemoteAsync(SessionDescription(SessionDescription.Type.ANSWER, s.sdp))
                flushIce(s.from, pc)
                tuneSenders(pc)
            }
            "ice" -> {
                val candidate = IceCandidate(s.mid, s.index ?: 0, s.candidate)
                val pc = peerLock.withLock { peers[s.from] }
                if (pc?.remoteDescription != null) pc.addIceCandidate(candidate)
                else peerLock.withLock { pendingIce.getOrPut(s.from) { mutableListOf() }.add(candidate) }
            }
            "here" -> {
                upsertParticipant(s.from) { it }
                meet(s.from)
            }
            "bye" -> { present -= s.from; closePeer(s.from) }
        }
    }

    private suspend fun flushIce(userId: String, pc: PeerConnection) {
        val queued = peerLock.withLock { pendingIce.remove(userId) }.orEmpty()
        queued.forEach { pc.addIceCandidate(it) }
    }

    private suspend fun peer(userId: String): PeerConnection = peerLock.withLock {
        peers[userId] ?: createPeer(userId).also { peers[userId] = it }
    }

    private fun createPeer(userId: String): PeerConnection {
        val config = PeerConnection.RTCConfiguration(iceServers()).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
            tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
            keyType = PeerConnection.KeyType.ECDSA
            iceCandidatePoolSize = 2
        }
        val pc = factory.createPeerConnection(config, object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate) {
                scope.launch {
                    send(Signal(myId()!!, userId, "ice", candidate = candidate.sdp, mid = candidate.sdpMid, index = candidate.sdpMLineIndex))
                }
            }

            override fun onTrack(transceiver: RtpTransceiver) {
                val track = transceiver.receiver.track()
                if (track is VideoTrack) scope.launch { upsertParticipant(userId) { it.copy(video = track) } }
            }

            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
                scope.launch {
                    when (newState) {
                        PeerConnection.PeerConnectionState.CONNECTED -> {
                            markAnswered()
                            upsertParticipant(userId) { it.copy(connected = true, reconnecting = false) }
                            _state.update { it?.copy(phase = CallPhase.Active, connectedAt = it.connectedAt ?: System.currentTimeMillis()) }
                            peerLock.withLock { iceRestarts.remove(userId) }
                            peerLock.withLock { peers[userId] }?.let(::tuneSenders)
                        }
                        // Networks change (Wi-Fi to data, a lift, a tunnel). Don't wait the ~30 seconds it
                        // takes to be declared failed: if it hasn't come back in a few seconds, find new routes.
                        PeerConnection.PeerConnectionState.DISCONNECTED -> {
                            upsertParticipant(userId) { if (it.connected) it.copy(reconnecting = true) else it }
                            delay(3_000)
                            if (peerLock.withLock { peers[userId] }?.connectionState() == PeerConnection.PeerConnectionState.DISCONNECTED) {
                                recover(userId)
                            }
                        }
                        PeerConnection.PeerConnectionState.FAILED -> {
                            upsertParticipant(userId) { if (it.connected) it.copy(reconnecting = true) else it }
                            recover(userId)
                        }
                        else -> Unit
                    }
                }
            }

            override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                Log.d(TAG, "ice $userId: $state")
            }
            override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
            override fun onAddStream(stream: MediaStream) = Unit
            override fun onRemoveStream(stream: MediaStream) = Unit
            override fun onDataChannel(channel: org.webrtc.DataChannel) = Unit
            override fun onRenegotiationNeeded() = Unit
            override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit
        }) ?: error("Couldn't set up the call")
        return pc
    }

    /** Tries to get a dropped connection back: the offering side restarts ICE (a few times), the other side waits for it. */
    private suspend fun recover(userId: String) {
        val me = myId() ?: return
        val attempt = peerLock.withLock { (iceRestarts[userId] ?: 0).also { iceRestarts[userId] = it + 1 } }
        when {
            attempt >= MAX_ICE_RESTARTS -> closePeer(userId, failed = true)
            me < userId -> {
                Log.w(TAG, "connection to $userId lost, restarting ICE (attempt ${attempt + 1})")
                runCatching { offer(userId, iceRestart = true) }
            }
            else -> {
                Log.w(TAG, "connection to $userId lost, waiting for their ICE restart")
                delay(12_000)
                if (peerLock.withLock { peers[userId] }?.connectionState() != PeerConnection.PeerConnectionState.CONNECTED) {
                    closePeer(userId, failed = true)
                }
            }
        }
    }

    private suspend fun closePeer(userId: String, failed: Boolean = false) {
        val pc = peerLock.withLock {
            pendingIce.remove(userId)
            peers.remove(userId)
        }
        pc?.dispose()
        _state.update { s -> s?.copy(participants = s.participants.filterNot { it.userId == userId }) }
        val s = _state.value ?: return
        // Nobody left, as far as this phone can tell. Maybe it's this phone that lost everyone, so [leave] looks before
        // ending it for the others.
        when {
            s.phase == CallPhase.Active && s.participants.isEmpty() -> leave(endForEveryone = null, reason = if (failed) "Connection lost" else "Call ended")
            // Never managed to connect at all.
            failed && s.phase != CallPhase.Active && s.participants.isEmpty() ->
                leave(endForEveryone = null, reason = if (hasTurn) "Couldn't connect" else "Couldn't connect. This network may block calls")
        }
    }

    private val hasTurn get() = BuildConfig.TURN_URLS.isNotBlank()

    private fun upsertParticipant(userId: String, change: (Participant) -> Participant) {
        _state.update { s ->
            s ?: return@update null
            val existing = s.participants.firstOrNull { it.userId == userId } ?: Participant(userId, camOn = s.video)
            s.copy(participants = s.participants.filterNot { it.userId == userId } + change(existing))
        }
    }

    /**
     * Leaves the call. [endForEveryone]: true ends it on the server, false never does,
     * null ends it only if nobody else is still in it, or it's a DM ([endsWithoutMe]).
     */
    private suspend fun leave(endForEveryone: Boolean?, reason: String?) {
        val s = _state.value ?: return
        if (s.phase == CallPhase.Ended) return
        val ended = s.copy(phase = CallPhase.Ended, endedReason = reason)
        _state.value = ended
        attempt++
        val me = myId()
        val done = Job()
        closing = done
        val connecting = setup
        withContext(NonCancellable) {
            try {
                connecting?.cancelAndJoin()
                val others = peerLock.withLock { peers.keys.toList() }
                // Also to those I lost: the server may still reach them.
                if (me != null) (others + present).distinct().forEach { runCatching { send(Signal(me, it, "bye")) } }
                val shouldEnd = endForEveryone ?: endsWithoutMe(s.isDm, others, present)
                // No id yet: [start] is still waiting for it, and ends the call itself.
                if (shouldEnd && s.callId.isNotEmpty()) scope.launch { runCatching { endCallOnServer(s.callId) } }
                jobs.forEach { it.cancel() }
                jobs.clear()
                channel?.let { runCatching { client.realtime.removeChannel(it) } }
                channel = null
                peerLock.withLock {
                    peers.values.forEach { it.dispose() }
                    peers.clear()
                    pendingIce.clear()
                    meeting.clear()
                    iceRestarts.clear()
                }
                present.clear()
                releaseLocalTracks()
                stopAudio()
                CallService.stop(context)
            } finally {
                done.complete()
            }
        }
        clearSoon(ended)
    }

    private fun dismiss(reason: String) {
        val s = _state.value ?: return
        notifier.cancelCall(s.callId)
        val ended = s.copy(phase = CallPhase.Ended, endedReason = reason)
        _state.value = ended
        attempt++
        clearSoon(ended)
    }

    /** Lets "Call ended" show for a moment, unless there's a new call by then. */
    private fun clearSoon(ended: CallUi) {
        scope.launch {
            delay(1200)
            _state.update { if (it?.phase == CallPhase.Ended && it.callId == ended.callId) null else it }
        }
    }

    private suspend fun endCallOnServer(callId: String) {
        client.postgrest.rpc("end_call", buildJsonObject { put("p_call", callId) })
    }

    private suspend fun send(signal: Signal) {
        channel?.broadcast(event = "signal", message = signal)
    }

    // --- media ----------------------------------------------------------------------------

    private fun createLocalTracks(video: Boolean) {
        val constraints = MediaConstraints().apply {
            listOf("googEchoCancellation", "googAutoGainControl", "googNoiseSuppression", "googHighpassFilter")
                .forEach { mandatory.add(MediaConstraints.KeyValuePair(it, "true")) }
        }
        val audioSource = factory.createAudioSource(constraints)
        audioTrack = factory.createAudioTrack("mic", audioSource).apply { setEnabled(true) }
        if (video) createVideoTrack()
    }

    /** The front camera as a track, or null without the camera permission. */
    private fun createVideoTrack(): VideoTrack? {
        videoTrack?.let { return it }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return null
        val enumerator = Camera2Enumerator(context)
        val name = enumerator.deviceNames.firstOrNull { enumerator.isFrontFacing(it) } ?: enumerator.deviceNames.firstOrNull() ?: return null
        val cam = enumerator.createCapturer(name, null) ?: return null
        val helper = SurfaceTextureHelper.create("camera", eglBase.eglBaseContext)
        val source = factory.createVideoSource(false)
        cam.initialize(helper, context, source.capturerObserver)
        cam.startCapture(CAPTURE_W, CAPTURE_H, CAPTURE_FPS)
        capturer = cam
        textureHelper = helper
        videoSource = source
        return factory.createVideoTrack("cam", source).apply { setEnabled(true) }.also { videoTrack = it }
    }

    private fun releaseLocalTracks() {
        runCatching { capturer?.stopCapture() }
        capturer?.dispose()
        capturer = null
        videoTrack?.dispose()
        videoTrack = null
        videoSource?.dispose()
        videoSource = null
        textureHelper?.dispose()
        textureHelper = null
        audioTrack?.dispose()
        audioTrack = null
    }

    private fun startAudio(speaker: Boolean) {
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        setSpeaker(speaker)
    }

    /** Speaker on, or off: then a Bluetooth or wired headset if one is connected, else the earpiece. */
    @Suppress("DEPRECATION")
    private fun setSpeaker(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 31) {
            val devices = audio.availableCommunicationDevices
            val target = if (on) {
                devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            } else {
                devices.firstOrNull { it.type in HEADSETS } ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            }
            if (target != null) audio.setCommunicationDevice(target) else audio.clearCommunicationDevice()
        } else {
            audio.isSpeakerphoneOn = on
        }
    }

    @Suppress("DEPRECATION")
    private fun stopAudio() {
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice() else audio.isSpeakerphoneOn = false
        audio.mode = AudioManager.MODE_NORMAL
    }

    private fun iceServers(): List<PeerConnection.IceServer> = buildList {
        add(PeerConnection.IceServer.builder(listOf("stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302")).createIceServer())
        val turn = BuildConfig.TURN_URLS.split(',').map { it.trim() }.filter { it.isNotEmpty() }
        if (turn.isNotEmpty()) {
            add(
                PeerConnection.IceServer.builder(turn)
                    .setUsername(BuildConfig.TURN_USERNAME)
                    .setPassword(BuildConfig.TURN_CREDENTIAL)
                    .createIceServer(),
            )
        }
    }
}

private const val STREAM = "gng"
private const val CAPTURE_W = 1280
private const val CAPTURE_H = 720
private const val CAPTURE_FPS = 30
private const val MAX_ICE_RESTARTS = 3
private val HEADSETS = setOf(
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
)

// --- SDP callbacks as suspend functions ---------------------------------------------------

private suspend fun PeerConnection.createOfferAsync(iceRestart: Boolean = false): SessionDescription = suspendCoroutine { cont ->
    val constraints = MediaConstraints().apply {
        if (iceRestart) mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
    }
    createOffer(sdpObserver(onCreate = { cont.resume(it) }, onFail = { cont.resumeWithException(IllegalStateException(it)) }), constraints)
}

private suspend fun PeerConnection.createAnswerAsync(): SessionDescription = suspendCoroutine { cont ->
    createAnswer(sdpObserver(onCreate = { cont.resume(it) }, onFail = { cont.resumeWithException(IllegalStateException(it)) }), MediaConstraints())
}

private suspend fun PeerConnection.setLocalAsync(sdp: SessionDescription): Unit = suspendCoroutine { cont ->
    setLocalDescription(sdpObserver(onSet = { cont.resume(Unit) }, onFail = { cont.resumeWithException(IllegalStateException(it)) }), sdp)
}

private suspend fun PeerConnection.setRemoteAsync(sdp: SessionDescription): Unit = suspendCoroutine { cont ->
    setRemoteDescription(sdpObserver(onSet = { cont.resume(Unit) }, onFail = { cont.resumeWithException(IllegalStateException(it)) }), sdp)
}

private fun sdpObserver(
    onCreate: (SessionDescription) -> Unit = {},
    onSet: () -> Unit = {},
    onFail: (String) -> Unit,
) = object : SdpObserver {
    override fun onCreateSuccess(sdp: SessionDescription) = onCreate(sdp)
    override fun onSetSuccess() = onSet()
    override fun onCreateFailure(error: String?) = onFail(error ?: "createFailure")
    override fun onSetFailure(error: String?) = onFail(error ?: "setFailure")
}
