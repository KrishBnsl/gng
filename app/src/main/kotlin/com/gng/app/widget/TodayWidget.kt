package com.gng.app.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.lifecycleScope
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.ColorFilter
import androidx.glance.LocalContext
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.material3.ColorProviders
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.gng.app.MainActivity
import com.gng.app.R
import com.gng.app.container
import com.gng.app.data.Attended
import com.gng.app.data.IST
import com.gng.app.data.ThemeMode
import com.gng.app.data.TimetableSlot
import com.gng.app.data.TodayData
import com.gng.app.ui.theme.Accent
import com.gng.app.ui.theme.accentScheme
import com.gng.core.Today
import com.gng.core.hhmm
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/** Your next class, what's planned and who's free, on the home screen, with one tap to mark a class. */
class TodayWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val c = context.container
        c.auth.awaitUserId()
        c.today.load()
        c.hidden.load()
        clock.value = Instant.now()
        val accent = Accent.from(c.settings.accent.first())
        val mode = c.settings.theme.first()
        val colors = ColorProviders(
            light = accentScheme(accent, dark = mode == ThemeMode.Dark),
            dark = accentScheme(accent, dark = mode != ThemeMode.Light),
        )
        provideContent {
            val data by c.today.state.collectAsState()
            val now by clock.collectAsState()
            val hidden by c.hidden.state.collectAsState()
            GlanceTheme(colors) { Content(data?.without(hidden?.ids.orEmpty()), now) }
        }
    }

    companion object {
        /** Moves on whenever the widget is redrawn: a running widget session doesn't notice time passing. */
        val clock = MutableStateFlow(Instant.now())
    }
}

private val DATE = DateTimeFormatter.ofPattern("EEE d MMM")

@Composable
private fun Content(data: TodayData?, instant: Instant) {
    val context = LocalContext.current
    val now = LocalDateTime.ofInstant(instant, IST)
    fun open(screen: String?) = actionStartActivity(
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            // Its own action, or Android treats every one of these as the same tap.
            .setAction("widget:$screen").apply { screen?.let { putExtra(MainActivity.EXTRA_OPEN_SCREEN, it) } },
    )
    Column(
        GlanceModifier.fillMaxSize().appWidgetBackground().background(GlanceTheme.colors.surface).cornerRadius(24.dp)
            .padding(16.dp).clickable(open("timetable")),
    ) {
        Text(now.format(DATE), style = TextStyle(color = GlanceTheme.colors.primary, fontSize = 13.sp, fontWeight = FontWeight.Medium))
        Spacer(GlanceModifier.height(6.dp))
        when {
            data == null -> Line("Open gng to see your day", big = true)
            data.slots.isEmpty() -> {
                Line("Add your classes", big = true)
                Line("Then your next one shows here, with who's free.")
            }
            else -> {
                val current = data.current(now)
                if (current != null) {
                    Line(current.subject, big = true)
                    Line(listOfNotNull(Today.whenLabel(current, now), current.room).joinToString(" · "))
                } else {
                    Line(if (data.todays(now).isEmpty()) "No classes today" else "Done with classes", big = true)
                }
                data.toMark(now)?.let { MarkRow(it, now.toLocalDate()) }
            }
        }
        if (data != null) {
            data.nextPlan(instant)?.let { plan ->
                IconLine(R.drawable.ic_event, plan.title + " · " + plan.startsInstant.atZone(IST).toLocalTime().hhmm(), GlanceModifier.clickable(open("group/${plan.groupId}")))
            }
            data.freeNow(now).takeIf { it.isNotEmpty() }?.let { IconLine(R.drawable.ic_groups, "Free now: " + Today.names(it)) }
        }
    }
}

@Composable
private fun Line(text: String, big: Boolean = false) = Text(
    text, maxLines = if (big) 1 else 2,
    style = TextStyle(
        color = if (big) GlanceTheme.colors.onSurface else GlanceTheme.colors.onSurfaceVariant,
        fontSize = if (big) 19.sp else 14.sp, fontWeight = if (big) FontWeight.Bold else FontWeight.Normal,
    ),
)

@Composable
private fun IconLine(icon: Int, text: String, modifier: GlanceModifier = GlanceModifier) = Row(
    modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically,
) {
    Image(ImageProvider(icon), null, GlanceModifier.size(18.dp), colorFilter = ColorFilter.tint(GlanceTheme.colors.onSurfaceVariant))
    Spacer(GlanceModifier.width(8.dp))
    Text(text, maxLines = 1, style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 14.sp))
}

/** "DSA, 9am:  Went  Missed". */
@Composable
private fun MarkRow(slot: TimetableSlot, day: LocalDate) = Row(
    GlanceModifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically,
) {
    Text(
        "${slot.subject}, ${slot.startTime.hhmm()}", GlanceModifier.defaultWeight(), maxLines = 1,
        style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 14.sp),
    )
    MarkButton("Went", slot, day, Attended.WENT, GlanceTheme.colors.primary, GlanceTheme.colors.onPrimary)
    Spacer(GlanceModifier.width(8.dp))
    MarkButton("Missed", slot, day, Attended.MISSED, GlanceTheme.colors.secondaryContainer, GlanceTheme.colors.onSecondaryContainer)
}

@Composable
private fun MarkButton(label: String, slot: TimetableSlot, day: LocalDate, status: String, background: ColorProvider, content: ColorProvider) = Box(
    GlanceModifier.height(40.dp).background(background).cornerRadius(20.dp).padding(horizontal = 14.dp)
        .semantics { contentDescription = "$label ${slot.subject}" }
        .clickable(actionRunCallback<MarkClass>(actionParametersOf(MarkClass.SLOT to slot.id, MarkClass.DAY to day.toString(), MarkClass.STATUS to status))),
    contentAlignment = Alignment.Center,
) {
    Text(label, style = TextStyle(color = content, fontSize = 14.sp, fontWeight = FontWeight.Medium))
}

class MarkClass : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val c = context.container
        c.auth.awaitUserId() ?: return
        val slot = c.today.load()?.slots?.firstOrNull { it.id == parameters[SLOT] } ?: return
        // Nothing here may wait for the network: Android gives this ten seconds.
        c.today.mark(LocalDate.parse(parameters[DAY]), slot, parameters[STATUS])
        TodayWidget.clock.value = Instant.now()
        TodayWidget().update(context, glanceId)
    }

    companion object {
        val SLOT = ActionParameters.Key<String>("slot")
        val DAY = ActionParameters.Key<String>("day")
        val STATUS = ActionParameters.Key<String>("status")
    }
}

class TodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget = TodayWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        TodayWidgetUpdate.now(context)
    }

    /** Android's own half-hourly nudge: gets the updates going again if they were ever stopped. */
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        TodayWidgetUpdate.now(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        TodayWidgetUpdate.stop(context)
    }
}

/** Sends attendance marks once there's a connection. */
class SendMarks(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        if (c.auth.awaitUserId() == null) return Result.success()
        c.auth.ensureFresh()
        return runCatching { c.today.sendMarks() }.fold({ Result.success() }, { if (runAttemptCount < 8) Result.retry() else Result.failure() })
    }

    companion object {
        fun soon(context: Context) {
            val work = OneTimeWorkRequestBuilder<SendMarks>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS).build()
            WorkManager.getInstance(context).enqueueUniqueWork("send-marks", ExistingWorkPolicy.APPEND_OR_REPLACE, work)
        }
    }
}

/** Asks Android to put the widget on the home screen. Null if there's one already, or the launcher can't. */
@Composable
fun rememberAddWidget(): (() -> Unit)? {
    val context = androidx.compose.ui.platform.LocalContext.current
    var offer by remember { mutableStateOf(false) }
    // Also when coming back from adding one.
    LifecycleResumeEffect(Unit) {
        val job = lifecycleScope.launch {
            offer = AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported &&
                GlanceAppWidgetManager(context).getGlanceIds(TodayWidget::class.java).isEmpty()
        }
        onPauseOrDispose { job.cancel() }
    }
    val scope = rememberCoroutineScope()
    return if (offer) ({ scope.launch { GlanceAppWidgetManager(context).requestPinGlanceAppWidget(TodayWidgetReceiver::class.java) }; Unit }) else null
}

/** Redraws the widget when a class starts or ends, and fetches what's new now and then. Does nothing without a widget. */
class TodayWidgetUpdate(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val context = applicationContext
        if (GlanceAppWidgetManager(context).getGlanceIds(TodayWidget::class.java).isEmpty()) return Result.success()
        val c = context.container
        if (c.auth.awaitUserId() != null) runCatching { c.auth.ensureFresh(); c.today.refresh() }
        TodayWidget.clock.value = Instant.now()
        TodayWidget().updateAll(context)

        val now = LocalDateTime.now(IST)
        val change = c.today.state.value?.nextChange(now) ?: now.plusHours(3)
        // A few seconds late rather than early, so the class really has started.
        val wait = Duration.between(now, change).plusSeconds(5).coerceIn(Duration.ofMinutes(1), Duration.ofHours(1))
        schedule(context, wait, fromPlanned = NEXT in tags)
        return Result.success()
    }

    companion object {
        private const val NEXT = "today-widget-next"
        private const val NOW = "today-widget-now"

        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

        /** Something changed in the app: show it, without fetching anything. */
        fun redraw(context: Context) {
            scope.launch {
                TodayWidget.clock.value = Instant.now()
                runCatching { TodayWidget().updateAll(context) }
            }
        }

        fun now(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.KEEP, OneTimeWorkRequestBuilder<TodayWidgetUpdate>().build())
        }

        private fun schedule(context: Context, after: Duration, fromPlanned: Boolean) {
            val next = OneTimeWorkRequestBuilder<TodayWidgetUpdate>().addTag(NEXT).setInitialDelay(after.toMillis(), TimeUnit.MILLISECONDS).build()
            // The planned one can't replace itself while it's running, so it lines up the one after it. There's never more than one waiting.
            WorkManager.getInstance(context).enqueueUniqueWork(NEXT, if (fromPlanned) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.REPLACE, next)
        }

        fun stop(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(NEXT)
        }
    }
}
