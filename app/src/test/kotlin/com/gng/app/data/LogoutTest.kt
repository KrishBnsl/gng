package com.gng.app.data

import com.gng.app.call.endsWithoutMe
import com.gng.app.crypto.IdentityKeys
import com.gng.app.location.CheckIn
import com.gng.app.ui.group.planMoved
import com.gng.core.LatLng
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LogoutTest {
    private fun steps(tell: suspend () -> Unit = {}, later: suspend () -> Unit = {}, end: suspend () -> Unit = {}, forget: suspend () -> Unit = {}): List<String> = runBlocking {
        val done = mutableListOf<String>()
        suspend fun step(name: String, run: suspend () -> Unit) { done += name; run() }
        logOut({ step("tell", tell) }, { step("later", later) }, { step("end", end) }, { step("forget", forget) }, { done += "clear" }, patienceMs = 100)
        done
    }

    @Test fun `online, the server hears it and the session ends there`() = assertEquals(listOf("tell", "end", "clear"), steps())

    @Test fun `offline, the login still goes and the rest is told later`() =
        // Not "end": that would take away what's needed to tell the server later.
        assertEquals(listOf("tell", "later", "forget", "clear"), steps(tell = { throw IOException("offline") }))

    @Test fun `a server that never answers doesn't keep anyone logged in`() {
        assertEquals(listOf("tell", "later", "forget", "clear"), steps(tell = { awaitCancellation() }))
        assertEquals(listOf("tell", "end", "forget", "clear"), steps(end = { awaitCancellation() }))
        assertEquals(listOf("tell", "end", "forget", "clear"), steps(end = { throw IOException("offline") }))
    }

    @Test fun `nothing that goes wrong leaves chats behind`() =
        assertEquals("clear", steps(tell = { error("a") }, later = { error("b") }, forget = { error("c") }).last())
}

class CallEndTest {
    @Test fun `a phone that lost everyone doesn't end the call for them`() {
        assertFalse(endsWithoutMe(isDm = false, peers = emptyList(), present = listOf("b", "c")))
        assertFalse(endsWithoutMe(isDm = false, peers = listOf("b"), present = emptyList()))
    }
    @Test fun `the last one out ends it, and either of two does`() {
        assertTrue(endsWithoutMe(isDm = false, peers = emptyList(), present = emptyList()))
        assertTrue(endsWithoutMe(isDm = true, peers = listOf("b"), present = listOf("b")))
    }
}

class LiveSpotTest {
    private val here = LatLng(28.7500, 77.1170)
    @Test fun `only sent after really moving, or after a while`() {
        assertTrue(CheckIn.worthSending(null, here, 0))
        assertFalse(CheckIn.worthSending(here to 0, LatLng(28.7501, 77.1170), 30_000), "11 m")
        assertTrue(CheckIn.worthSending(here to 0, LatLng(28.7504, 77.1170), 30_000), "44 m")
        assertTrue(CheckIn.worthSending(here to 0, here, 5 * 60_000))
    }
}

class PlanMovedTest {
    private val old = Plan("p", "g", "u", "lunch", "Lunch", "Mic Mac", "2026-12-28T07:30:00+00:00", null)
    private fun to(at: String = "2026-12-28T07:30:00Z", place: String? = "Mic Mac", title: String = "Lunch") = NewPlan("g", "lunch", title, place, at, null)
    @Test fun `the chat hears about another time or place, and nothing else`() {
        assertNull(planMoved(old, to(title = "Big lunch")))
        assertEquals("📅 Changed plan: Lunch, Mon 28 Dec, 2:30 PM at Mic Mac", planMoved(old, to(at = "2026-12-28T09:00:00Z")))
        assertEquals("📅 Changed plan: Lunch, Mon 28 Dec, 1:00 PM", planMoved(old, to(place = null)))
    }
}

class FilesTest {
    @Test fun `a name someone chose can't put a file anywhere else`() {
        assertEquals("notes.pdf", MediaRepository.plainName("notes.pdf"))
        assertEquals("gng_cache.db", MediaRepository.plainName("../../databases/gng_cache.db"))
        assertEquals("evil", MediaRepository.plainName("..\\evil"))
        assertEquals("file", MediaRepository.plainName(".."))
        assertEquals("file", MediaRepository.plainName("a/"))
    }

    @Test fun `the files used longest ago go first`() {
        val dir = Files.createTempDirectory("media").toFile()
        listOf("old", "middle", "new").forEachIndexed { i, n -> File(dir, n).apply { writeBytes(ByteArray(40)); setLastModified(1_000_000L * (i + 1)) } }
        MediaRepository.trimOldest(dir, 100)
        assertEquals(setOf("middle", "new"), dir.list()!!.toSet())
        dir.deleteRecursively()
    }
}

/** Up to 0.9.0 there was one key per phone. Losing it would mean losing every old message. */
@RunWith(RobolectricTestRunner::class)
class AccountKeyTest {
    @Test fun `the phone's key goes to whoever is logged in, and nobody else`() {
        val prefs = RuntimeEnvironment.getApplication().getSharedPreferences("keys", 0)
        prefs.edit().putString("identity_keyset", "stored").commit()
        IdentityKeys.adopt(prefs, "aman")
        assertEquals(mapOf("identity_keyset_aman" to "stored"), prefs.all)
        IdentityKeys.adopt(prefs, "aman")
        IdentityKeys.adopt(prefs, "riya")
        assertEquals(mapOf("identity_keyset_aman" to "stored"), prefs.all, "a second person gets a key of their own")
    }
}
