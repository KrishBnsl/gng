package com.gng.app

import android.content.Context
import com.gng.app.call.CallManager
import com.gng.app.crypto.E2ee
import com.gng.app.crypto.KeyBackup
import com.gng.app.data.AuthRepository
import com.gng.app.data.Blocks
import com.gng.app.data.BoredRepository
import com.gng.app.data.ChatCache
import com.gng.app.data.ExpensesRepository
import com.gng.app.data.TodayStore
import com.gng.app.widget.SendMarks
import com.gng.app.widget.TodayWidgetUpdate
import com.gng.app.data.ChatRepository
import com.gng.app.data.Giphy
import com.gng.app.data.GroupRepository
import com.gng.app.data.HiddenChats
import com.gng.app.data.LinkPreviewer
import com.gng.app.data.LocationRepository
import com.gng.app.data.Logout
import com.gng.app.data.Outbox
import com.gng.app.data.MediaRepository
import com.gng.app.data.PlansRepository
import com.gng.app.data.ProfileRepository
import com.gng.app.data.SettingsStore
import com.gng.app.data.StickerStore
import com.gng.app.data.StickerSync
import com.gng.app.data.StudyRepository
import com.gng.app.data.Supabase
import com.gng.app.data.TimetableRepository
import com.gng.app.location.CheckIn
import com.gng.app.notify.Inbox
import com.gng.app.notify.Notifier
import com.gng.app.notify.PushRegistry
import com.gng.app.update.UpdateManager
import com.gng.app.voice.VoicePlayer

/** Hand-rolled dependency container; small enough that a DI framework would be overkill. */
class AppContainer(context: Context) {
    val appContext: Context = context.applicationContext
    val settings = SettingsStore(context)
    private val client by lazy { Supabase.create() }

    /** True while any gng screen is visible. */
    @Volatile var foreground = false

    val auth by lazy { AuthRepository(client) }
    val profiles by lazy { ProfileRepository(client) }
    val groups by lazy { GroupRepository(client) }
    val blocks by lazy { Blocks(client) { auth.userId } }
    val cache by lazy { ChatCache(context) }
    val e2ee by lazy { E2ee(context, client, cache) { auth.userId } }
    val backup by lazy { KeyBackup(client, e2ee) }
    val logout by lazy { Logout(this) }
    val chat by lazy { ChatRepository(client, cache, e2ee) }
    val hidden: HiddenChats by lazy {
        HiddenChats(settings, client, gangOf = { chat.gangAndChannel(it).first }) { auth.userId }.also { it.onChanged = { TodayWidgetUpdate.redraw(appContext) } }
    }
    val media by lazy { MediaRepository(context, client, cache) }
    val stickers: StickerStore by lazy { StickerStore(context, media).also { it.onChanged = { stickerSync.soon() } } }
    private val stickerSync: StickerSync by lazy { StickerSync(client, e2ee, stickers) { auth.userId } }
    val links by lazy { LinkPreviewer() }
    val outbox by lazy { Outbox(appContext, chat, media) { auth.userId } }
    val giphy by lazy { Giphy(BuildConfig.GIPHY_KEY) }
    val plans by lazy { PlansRepository(client) }
    val timetable by lazy { TimetableRepository(client) }
    val today by lazy { TodayStore(client, cache) { auth.userId }.also { it.onChanged = { TodayWidgetUpdate.redraw(appContext) }; it.onUnsent = { SendMarks.soon(appContext) } } }
    val expenses by lazy { ExpensesRepository(client) }
    val bored by lazy { BoredRepository(client) }
    val locations by lazy { LocationRepository(client) }
    val study by lazy { StudyRepository(client) }
    val checkIn by lazy { CheckIn(context, settings, locations) }
    val notifier by lazy { Notifier(context) }
    val push by lazy { PushRegistry(context, client) }
    val inbox by lazy { Inbox(this) }
    val calls by lazy { CallManager(context, client, { auth.userId }, notifier) }
    val voicePlayer by lazy { VoicePlayer(context) }
    val updates by lazy { UpdateManager(context.applicationContext, settings) }
}
