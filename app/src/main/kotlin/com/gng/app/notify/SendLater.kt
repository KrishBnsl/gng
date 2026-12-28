package com.gng.app.notify

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.gng.app.container
import java.util.concurrent.TimeUnit

/** Sends a reply from a notification that couldn't go out, once there's a connection. If it still can't, it waits in the chat to be tried again. */
class SendLater(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        val me = c.auth.awaitUserId() ?: return Result.success()
        // Sent from the chat meanwhile, or not wanted any more.
        val draft = c.chat.cachedMessage(inputData.getLong(ID, 0)) ?: return Result.success()
        c.auth.ensureFresh()
        if (!c.outbox.deliver(draft, me)) return if (runAttemptCount < MAX_TRIES) Result.retry() else Result.success()
        c.notifier.clearConversation(draft.groupId)
        return Result.success()
    }

    companion object {
        private const val ID = "id"
        private const val MAX_TRIES = 6

        fun enqueue(context: Context, id: Long) {
            val request = OneTimeWorkRequestBuilder<SendLater>()
                .setInputData(workDataOf(ID to id))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("gng-send-$id", ExistingWorkPolicy.KEEP, request)
        }
    }
}
