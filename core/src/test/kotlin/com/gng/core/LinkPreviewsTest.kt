package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class LinkPreviewsTest {
    @Test fun `finds the first link and makes it https`() {
        assertEquals("https://dtu.ac.in/notice", LinkPreviews.first("see http://dtu.ac.in/notice, and https://b.com"))
        assertEquals("https://www.youtube.com/watch?v=1", LinkPreviews.first("(www.youtube.com/watch?v=1)"))
        assertNull(LinkPreviews.first("no links e.g. here"))
        assertEquals("youtube.com", LinkPreviews.host("https://www.YouTube.com/watch?v=1"))
        assertNull(LinkPreviews.host("not a link"))
    }

    @Test fun `reads open graph tags, in any order and quoting`() {
        val html = """<html><head><title>Fallback</title>
            <meta content="Tom &amp; Jerry&#39;s &#x1F600; day" property="og:title">
            <meta property='og:description' content='A  "short"
              one'/><meta property=og:image content="/img/a b.jpg"></head><body></body>"""
        assertEquals(PagePreview("Tom & Jerry's 😀 day", "A \"short\" one", "https://x.com/img/a%20b.jpg"), LinkPreviews.parse(html, "https://x.com/post/1"))
    }

    @Test fun `without them, the page's title will do`() {
        assertEquals(PagePreview("Hello", "About it", null), LinkPreviews.parse("<head><title>\n Hello </title><meta name=\"description\" content=\"About it\"></head>", "https://x.com"))
        assertNull(LinkPreviews.parse("<head></head><body><svg><title>icon</title></svg></body>", "https://x.com"))
        assertNull(LinkPreviews.parse("", "https://x.com"))
    }

    @Test fun `pictures are only ever fetched over https`() {
        assertEquals("https://cdn.x.com/a.png", LinkPreviews.parse("<title>t</title><meta property='og:image' content='http://cdn.x.com/a.png'>", "https://x.com")?.image)
    }
}
