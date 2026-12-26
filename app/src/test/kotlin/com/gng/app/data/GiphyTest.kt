package com.gng.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class GiphyTest {
    private val giphy = Giphy("k")

    @Test fun `asks for what's popular, or for a search`() {
        assertEquals("https://api.giphy.com/v1/gifs/trending?api_key=k&limit=24&offset=0&rating=pg-13", giphy.address(false, "  ", 0))
        assertEquals("https://api.giphy.com/v1/stickers/search?api_key=k&limit=24&offset=24&rating=pg-13&q=chai+%26+%E0%A4%9A%E0%A4%BE%E0%A4%AF", giphy.address(true, " chai & चाय ", 24))
        assertTrue(giphy.available)
        assertFalse(Giphy("").available)
    }

    private fun gif(small: String, full: String) = """{"type":"gif","url":"https://giphy.com/gifs/1","title":"Chai","images":{"fixed_width":$small,"downsized":$full,"original":{}}}"""

    @Test fun `results become the same message the web app sends`() {
        val small = """{"url":"https://media1.giphy.com/s.gif","webp":"https://media1.giphy.com/s.webp","width":"200","height":"150"}"""
        val full = """{"url":"https://media1.giphy.com/d.gif?cid=1","width":"480","height":"360","size":"1"}"""
        val r = giphy.parse("""{"data":[${gif(small, full)}],"pagination":{},"meta":{}}""", stickers = false).single()
        assertEquals("https://media1.giphy.com/s.webp", r.preview)
        assertEquals(Payload("text", text = "https://giphy.com/gifs/1", gif = GifInfo("https://media1.giphy.com/d.gif?cid=1", 480, 360)), r.payload)
        assertEquals(true, giphy.parse("""{"data":[${gif(small, "{}")}]}""", stickers = true).single().payload.gif?.sticker, "and falls back to the small one")
    }

    @Test fun `anything that isn't GIPHY's own file is left out`() {
        val evil = """{"url":"https://evil.co/x.gif","width":"1","height":"1"}"""
        val good = """{"url":"https://media1.giphy.com/s.gif","width":"1","height":"1"}"""
        assertEquals(emptyList(), giphy.parse("""{"data":[${gif(evil, good)},${gif(good, evil)},${gif("null", "null")}]}""", stickers = false))
        assertEquals(emptyList(), giphy.parse("""{"data":[]}""", stickers = false))
    }
}
