package com.gng.app.data

import android.content.Context
import android.net.Uri
import com.gng.app.crypto.Aead
import com.gng.app.crypto.ChatKeys
import com.gng.app.crypto.EpochKey
import com.gng.app.crypto.b64
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.serializer.KotlinXSerializer
import io.github.jan.supabase.storage.Storage
import io.github.jan.supabase.storage.resumable.MemoryResumableCache
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandleScope
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.client.request.HttpResponseData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Before
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.Collections
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Sending and catching up, with the real message database and a server that does what each test says. */
@RunWith(RobolectricTestRunner::class)
class SendingTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val key = ByteArray(32) { 7 }
    private val keys = object : ChatKeys {
        override suspend fun keyFor(groupId: String, epoch: Int, myId: String) = key
        override suspend fun sendingKey(groupId: String, myId: String) = EpochKey(1, key)
    }
    private lateinit var cache: ChatCache
    private lateinit var chat: ChatRepository
    private lateinit var outbox: Outbox

    private val asked = Collections.synchronizedList(mutableListOf<HttpRequestData>())
    private var answer: suspend MockRequestHandleScope.(HttpRequestData) -> HttpResponseData = { json("[]") }
    private fun MockRequestHandleScope.json(body: String, status: HttpStatusCode = HttpStatusCode.OK) = respond(body, status, headersOf("Content-Type", "application/json"))

    private fun client() = createSupabaseClient("https://test.invalid", "key") {
        defaultSerializer = KotlinXSerializer(Json { ignoreUnknownKeys = true; explicitNulls = false })
        httpEngine = MockEngine { asked += it; answer(it) }
        install(Postgrest)
        // Its usual one needs a start-up step that only happens on a phone.
        install(Storage) { resumable { cache = MemoryResumableCache() } }
    }

    @Before fun start() {
        context.deleteDatabase("gng_cache.db")
        val client = client()
        cache = ChatCache(context)
        chat = ChatRepository(client, cache, keys)
        outbox = Outbox(context, chat, MediaRepository(context, client, cache)) { ME }
    }

    private fun row(id: Long, clientId: String? = null, extra: String = "") =
        """{"id":$id,"group_id":"$G","user_id":"$ME","kind":"system","body":"m$id","created_at":"2026-12-27T10:00:00Z"${clientId?.let { ""","client_id":"$it"""" }.orEmpty()}$extra}"""

    private fun HttpRequestData.sent() = Json.parseToJsonElement((body as TextContent).text).let { if (it is kotlinx.serialization.json.JsonArray) it[0] else it }.jsonObject
    private fun inserts() = asked.filter { it.method == HttpMethod.Post && it.url.encodedPath.endsWith("/messages") }
    private suspend fun only() = cache.latest(G).single()
    private suspend fun until(what: suspend () -> Boolean) = withTimeout(10_000) { while (!what()) delay(20) }

    @Test fun `a message that fails stays, and is sent under the same id when it's tried again`() = runBlocking {
        answer = { throw IOException("Unable to resolve host") }
        outbox.send(G, Payload("text", text = "hello"))
        until { cache.latest(G).singleOrNull()?.state == SendState.Failed }
        val failed = only()
        answer = { r -> json("[${row(41, r.sent().getValue("client_id").jsonPrimitive.content)}]", HttpStatusCode.Created) }
        outbox.retry(failed)
        until { only().state == SendState.Sent }
        assertEquals(41, only().id)
        assertEquals("hello", only().payload.text)
        assertEquals(setOf(failed.clientId), inserts().map { it.sent().getValue("client_id").jsonPrimitive.content }.toSet())
    }

    @Test fun `one that did arrive isn't sent twice`() = runBlocking {
        val draft = chat.draft(G, ME, Payload("text", text = "hello"))
        answer = { r ->
            if (r.method == HttpMethod.Post) json("""{"code":"23505","message":"duplicate key value violates unique constraint"}""", HttpStatusCode.Conflict)
            else json("[${row(42, draft.clientId)}]")
        }
        assertTrue(outbox.deliver(draft, ME))
        assertEquals(42 to SendState.Sent, only().let { it.id.toInt() to it.state })
    }

    @Test fun `stopped halfway, it can be tried again`() = runBlocking {
        val reached = CompletableDeferred<Unit>()
        answer = { reached.complete(Unit); awaitCancellation() }
        val draft = chat.draft(G, ME, Payload("text", text = "hello"))
        val job = launch { outbox.deliver(draft, ME) }
        reached.await()
        assertEquals(SendState.Sending, only().state)
        job.cancel(); job.join()
        assertEquals(SendState.Failed, only().state)
    }

    @Test fun `what was going out when gng was closed can be tried again`() = runBlocking {
        val old = chat.draft(G, ME, Payload("text", text = "hello"))
        cache.put(listOf(old.copy(createdAt = Instant.now().minusSeconds(60))))
        // gng starts again.
        val now = ChatRepository(client(), cache, keys)
        assertEquals(SendState.Failed, now.cached(G).single().state)
        // Only then: not what it's sending itself.
        now.draft(G, ME, Payload("text", text = "new"))
        assertEquals(listOf(SendState.Failed, SendState.Sending), now.cached(G).map { it.state })
    }

    @Test fun `a file is in the chat before it's uploaded, and survives a failed upload`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        answer = { gate.await(); throw IOException("Unable to resolve host") }
        val pdf = File(context.cacheDir, "notes.pdf").apply { writeBytes(ByteArray(5000) { it.toByte() }) }
        outbox.send(G, listOf(Uri.fromFile(pdf) to Payload("file", replyTo = 5))) { error(it) }
        until { cache.latest(G).isNotEmpty() }
        val kept = File(only().payload.outgoing!!.path)
        delay(200)
        assertEquals(SendState.Sending, only().state)
        assertEquals(5000, kept.length())
        gate.complete(Unit)
        until { only().state == SendState.Failed }
        assertTrue(kept.exists())
        pdf.delete() // the other app's own file is of no use any more
        answer = { r -> if ("/storage/" in r.url.encodedPath) json("""{"Key":"k","Id":"i"}""") else json("[${row(43, r.sent()["client_id"]?.jsonPrimitive?.content)}]", HttpStatusCode.Created) }
        outbox.retry(only())
        until { only().state == SendState.Sent }
        assertFalse(kept.exists(), "the copy isn't needed any more")
        with(only().payload) { assertNull(outgoing); assertEquals(5000, media!!.size); assertEquals(5, replyTo) }
        // Where the file is on my phone is nobody else's business.
        val cipher = inserts().last().sent().getValue("ciphertext").jsonPrimitive.content
        val plain = Aead.open(key, java.util.Base64.getDecoder().decode(cipher), "gng-msg-v1|$G|1|$ME|${only().clientId}").decodeToString()
        assertFalse("outgoing" in plain, plain)
    }

    @Test fun `discarding one takes its file along`() = runBlocking {
        answer = { throw IOException("Unable to resolve host") }
        val pdf = File(context.cacheDir, "a.pdf").apply { writeBytes(ByteArray(10)) }
        outbox.send(G, listOf(Uri.fromFile(pdf) to Payload("file"))) { error(it) }
        until { cache.latest(G).singleOrNull()?.state == SendState.Failed }
        val m = only()
        outbox.discard(m)
        assertTrue(cache.latest(G).isEmpty())
        assertFalse(File(m.payload.outgoing!!.path).exists())
    }

    @Test fun `far behind, the saved history starts over but unsent messages stay`() = runBlocking {
        cache.putRaw("synced:$G", "10")
        cache.put((1L..10).map { ChatMessage(it, "c$it", G, "you", "system", Instant.now(), Payload("event", text = "old")) })
        val unsent = chat.draft(G, ME, Payload("text", text = "not sent yet"))
        cache.setState(unsent.id, SendState.Failed)
        answer = { r ->
            val desc = "desc" in r.url.parameters["order"].orEmpty()
            json(if (desc) (941L downTo 882).joinToString(",", "[", "]") { row(it) } else (11L..510).joinToString(",", "[", "]") { row(it) })
        }
        var restarted = false
        chat.syncNewer(G, ME) { restarted = true }
        assertTrue(restarted)
        val left = cache.latest(G)
        assertEquals((882L..941).toList(), left.filter { it.id > 0 }.map { it.id })
        assertEquals("not sent yet" to SendState.Failed, left.single { it.isPending }.let { it.payload.text to it.state })
    }

    @Test fun `changes are looked for by the server's time, whatever this phone's clock says`() = runBlocking {
        cache.put(listOf(ChatMessage(7, "c7", G, "you", "system", Instant.now(), Payload("event", text = "old"))))
        fun since() = asked.last().url.parameters["or"].orEmpty()
        chat.syncChanges(G, ME)
        assertTrue("1970-01-01" in since(), since()) // the first time: everything that was ever changed here
        // A server that's an hour behind this phone (or a phone that's an hour ahead).
        val changed = Instant.now().minusSeconds(3600)
        answer = { json("[${row(7, "c7", ""","deleted_at":"$changed"""")}]") }
        assertEquals("deleted", chat.syncChanges(G, ME).single().payload.t)
        answer = { json("[]") }
        chat.syncChanges(G, ME)
        assertTrue("${changed.minusSeconds(120)}" in since(), since())
        chat.syncChanges(G, ME)
        assertTrue("${changed.minusSeconds(120)}" in since(), "nothing new doesn't move it")
    }

    private companion object { const val G = "group"; const val ME = "me" }
}
