package com.gng.app.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.BackoffPolicy
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.gng.app.container
import com.gng.app.data.LocationRepository
import com.gng.app.data.SettingsStore
import com.gng.app.data.SharingMode
import com.gng.core.CampusZone
import com.gng.core.Geo
import com.gng.core.LatLng
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.flow.first
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Figures out where you are and tells the gang, at the precision you chose:
 * zone mode only uploads the name of the spot; live mode also uploads coordinates.
 */
class CheckIn(
    private val context: Context,
    private val settings: SettingsStore,
    private val locations: LocationRepository,
) {
    sealed interface Result {
        data class Shared(val zoneName: String?) : Result
        data object SharingOff : Result
        data object NoPermission : Result
        data object NoFix : Result
    }

    fun hasPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    suspend fun currentLatLng(): LatLng? {
        if (!hasPermission()) return null
        val loc = LocationServices.getFusedLocationProviderClient(context)
            .getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, null)
            .await() ?: return null
        return LatLng(loc.latitude, loc.longitude)
    }

    /** Whether only my DMs may see me (null: this server may not know about that). */
    private suspend fun dmOnly(mode: SharingMode): Boolean? =
        (mode == SharingMode.Off && settings.dmSpots.first().isNotEmpty()).takeIf { it || settings.dmSpotsUsed() }

    suspend fun run(): Result {
        settle()
        val state = settings.currentSharing()
        val mode = state.effective()
        if (mode != state.mode) settings.setSharing(mode) // live timer ran out
        // Invisible to the gangs, but one person (or two) may still see it.
        if (mode == SharingMode.Off && settings.dmSpots.first().isEmpty()) return Result.SharingOff
        if (!hasPermission()) return Result.NoPermission
        return share(currentLatLng() ?: return Result.NoFix)
    }

    /** Only one thing at a time is said about where I am, and [settle] always comes after what was on its way. */
    private val turn = Mutex()

    /** As I share it now: finding out where I am takes a while, and I may have changed my mind meanwhile. */
    private suspend fun share(here: LatLng): Result = turn.withLock {
        val state = settings.currentSharing()
        val mode = state.effective()
        if (!settings.sharingTold.first() || (mode == SharingMode.Off && settings.dmSpots.first().isEmpty())) return Result.SharingOff
        val zones = locations.zonesVisibleToMe().map {
            CampusZone(it.id, it.name, it.icon, LatLng(it.lat, it.lng), it.radiusM)
        }
        val zone = Geo.resolveZone(here, zones)
        if (mode == SharingMode.Live) {
            locations.upload("live", zone?.id, here.lat, here.lng, state.liveUntil, dmOnly(mode))
            lastLive = here to System.currentTimeMillis()
        } else {
            locations.upload("zone", zone?.id, null, null, null, dmOnly(mode))
        }
        lastShared = System.currentTimeMillis()
        Result.Shared(zone?.name)
    }

    @Volatile private var lastLive: Pair<LatLng, Long>? = null
    @Volatile private var lastShared = 0L

    /** Opening gng checks in too, unless that just happened. */
    suspend fun onOpen() { if (System.currentTimeMillis() - lastShared > 10 * 60_000) run() }

    /** While I'm live and gng is open: sends where I am when I've really moved, or after a while. */
    suspend fun follow() {
        if (settings.currentSharing().effective() != SharingMode.Live) return
        val here = currentLatLng() ?: return
        if (worthSending(lastLive, here, System.currentTimeMillis())) share(here)
    }

    /** Carries on when the screen it was chosen on goes away: half of "stop sharing" isn't anything. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    suspend fun setMode(mode: SharingMode, liveFor: java.time.Duration? = null): Result = scope.async { change(mode, liveFor) }.await()

    private suspend fun change(mode: SharingMode, liveFor: java.time.Duration?): Result {
        val wasLive = settings.currentSharing().mode == SharingMode.Live
        // Sharing less than before: that comes off the server first, whether or not there's a position to put in its place.
        if (mode == SharingMode.Off || (wasLive && mode == SharingMode.Zone)) settings.setSharingTold(false)
        settings.setSharing(mode, liveFor?.let { Instant.now().plus(it) })
        val off = mode == SharingMode.Off && settings.dmSpots.first().isEmpty()
        if (off) WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME) else schedule(context)
        // Kept up until the server has heard it, also when gng is closed this very moment. Nothing to do if it has by then.
        if (!settings.sharingTold.first()) SettleWorker.enqueue(context)
        return run()
    }

    /** Takes off the server what I don't share any more, if it hasn't heard yet. */
    suspend fun settle() = turn.withLock {
        if (settings.sharingTold.first()) return
        val mode = settings.currentSharing().effective()
        if (mode == SharingMode.Off && settings.dmSpots.first().isEmpty()) locations.goDark(false.takeIf { settings.dmSpotsUsed() })
        else if (mode != SharingMode.Live) locations.upload("zone", null, null, null, null, dmOnly(mode))
        settings.setSharingTold(true)
    }

    /** Your spot for the one person in this DM, whatever the gangs see. The server hears it first, so off is really off. */
    suspend fun shareInDm(dmId: String, myId: String, on: Boolean) = scope.async {
        locations.shareSpot(dmId, myId, on)
        settings.setDmSpot(dmId, on)
        change(settings.currentSharing().mode, settings.currentSharing().liveUntil?.let { java.time.Duration.between(Instant.now(), it) }?.takeIf { !it.isNegative })
        Unit
    }.await()

    companion object {
        private const val WORK_NAME = "gng-check-in"
        private const val MOVED_M = 25.0
        private const val STILL_MS = 4 * 60_000L

        internal fun worthSending(last: Pair<LatLng, Long>?, here: LatLng, now: Long): Boolean =
            last == null || now - last.second > STILL_MS || Geo.distanceMeters(last.first, here) >= MOVED_M

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<CheckInWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}

/** Tells the server I stopped sharing as soon as there's a connection, if there was none when I did. */
class SettleWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        if (c.auth.awaitUserId() == null) return Result.success() // logged out: see Farewell
        c.auth.ensureFresh()
        return runCatching { c.checkIn.settle() }.fold({ Result.success() }, { Result.retry() })
    }

    companion object {
        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<SettleWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("gng-settle", ExistingWorkPolicy.REPLACE, request)
        }
    }
}

class CheckInWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = applicationContext.container
        if (container.auth.awaitUserId() == null) return Result.success()
        container.auth.ensureFresh()
        return runCatching { container.checkIn.run() }
            .fold(onSuccess = { Result.success() }, onFailure = { Result.retry() })
    }
}
