package com.gng.app.location

import androidx.work.Configuration
import androidx.work.WorkManager
import com.gng.app.data.LocationRepository
import com.gng.app.data.SettingsStore
import com.gng.app.data.SharingMode
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.util.Collections
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@RunWith(RobolectricTestRunner::class)
class GhostTest {
    @Test fun `choosing Ghost and leaving the screen at once still takes me off the map`() = runBlocking {
        val context = RuntimeEnvironment.getApplication()
        if (!WorkManager.isInitialized()) WorkManager.initialize(context, Configuration.Builder().build())
        val told = Collections.synchronizedList(mutableListOf<String>())
        val asked = CompletableDeferred<Unit>()
        val answer = CompletableDeferred<Unit>()
        val client = createSupabaseClient("https://test.invalid", "key") {
            httpEngine = MockEngine { r ->
                asked.complete(Unit)
                answer.await()
                told += (r.body as TextContent).text
                respond("[]", headers = headersOf("Content-Type", "application/json"))
            }
            install(Postgrest)
        }
        val settings = SettingsStore(context)
        settings.setSharing(SharingMode.Zone, null)
        settings.setSharingTold(true)
        val screen = launch { CheckIn(context, settings, LocationRepository(client)).setMode(SharingMode.Off) }
        asked.await()
        screen.cancelAndJoin()
        answer.complete(Unit)
        withTimeout(10_000) { while (!settings.sharingTold.first()) delay(20) }
        assertEquals(SharingMode.Off, settings.currentSharing().mode)
        assertTrue(told.single().contains("\"mode\":\"off\""), told.toString())
    }
}
