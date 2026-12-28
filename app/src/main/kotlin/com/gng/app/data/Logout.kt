package com.gng.app.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.gng.app.AppContainer
import com.gng.app.container
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.user.UserSession
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.concurrent.TimeUnit

/**
 * Logging out: always ends on the login screen with nothing readable left on the phone, connection or not. What the
 * server couldn't be told (stop showing my spot, no more pushes to this phone) is done by [Farewell] later.
 */
class Logout(private val c: AppContainer) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val once = Mutex()

    /** Carries on if the screen it was tapped on goes away, which it does. */
    fun start() { if (!once.isLocked) scope.launch { once.withLock { run() } } }

    private suspend fun run() = logOut(
        tellServer = {
            c.settings.clearDmSpots()
            c.checkIn.setMode(SharingMode.Off)
            c.push.unregister()
        },
        tellLater = { c.auth.session()?.let { s -> Farewell.enqueue(c, SavedFarewell(Json.encodeToString(UserSession.serializer(), s), c.push.token(), c.settings.dmSpotsUsed())) } },
        endSession = { c.auth.signOut() },
        forgetSession = { c.auth.forget() },
        clearPhone = ::clearPhone,
    )

    /** Also when the login ran out or was taken back: then nobody tapped "Log out", but it comes to the same. */
    suspend fun clearPhone() {
        runCatching { c.outbox.wipe() }
        runCatching { c.media.wipe() }
        runCatching { c.cache.wipe() }
        runCatching { c.today.forget() }
        c.blocks.forget()
    }
}

/** The order of things, apart from everything they're made of. No step can keep the next from happening. */
internal suspend fun logOut(
    tellServer: suspend () -> Unit, tellLater: suspend () -> Unit, endSession: suspend () -> Unit, forgetSession: suspend () -> Unit, clearPhone: suspend () -> Unit,
    patienceMs: Long = 6_000,
) {
    val told = withTimeoutOrNull(patienceMs) { runCatching { tellServer() }.isSuccess } == true
    // Ending the session on the server takes away what's needed to tell it the rest.
    val ended = if (told) withTimeoutOrNull(patienceMs) { runCatching { endSession() }.isSuccess } == true else { runCatching { tellLater() }; false }
    if (!ended) runCatching { forgetSession() }
    clearPhone()
}

/** [session]: the login, kept only until this is done. [push]: this phone's address for pushes. */
@Serializable
data class SavedFarewell(val session: String, val push: String? = null, val dmSpots: Boolean = false)

class Farewell(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        val saved = c.settings.farewell()?.let { runCatching { Json.decodeFromString<SavedFarewell>(it) }.getOrNull() } ?: return Result.success()
        val session = Json.decodeFromString(UserSession.serializer(), saved.session)
        val again = c.auth.awaitUserId()
        if (again != null && again == session.user?.id) {
            // Logged in again as the same person: the app itself puts the server right.
            c.settings.setFarewell(null)
            return if (runCatching { c.auth.ensureFresh(); c.checkIn.settle() }.isSuccess) Result.success() else Result.retry()
        }
        // On its own, so whoever is logged in now isn't touched.
        val client = Supabase.createDetached()
        return try {
            client.auth.importSession(client.auth.refreshSession(session.refreshToken), autoRefresh = false)
            LocationRepository(client).goDark(false.takeIf { saved.dmSpots })
            saved.push?.let { com.gng.app.notify.PushRegistry.remove(client, it) }
            runCatching { client.auth.signOut() }
            c.settings.setFarewell(null)
            Result.success()
        } catch (e: io.github.jan.supabase.exceptions.RestException) {
            if (e.statusCode >= 500) return Result.retry()
            // The login isn't valid any more, so there's nothing left to try with.
            c.settings.setFarewell(null)
            Result.success()
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Result.retry()
        } finally {
            client.close()
        }
    }

    companion object {
        suspend fun enqueue(c: AppContainer, what: SavedFarewell) {
            c.settings.setFarewell(Json.encodeToString(SavedFarewell.serializer(), what))
            val request = OneTimeWorkRequestBuilder<Farewell>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(c.appContext).enqueueUniqueWork("gng-farewell", ExistingWorkPolicy.REPLACE, request)
        }
    }
}
