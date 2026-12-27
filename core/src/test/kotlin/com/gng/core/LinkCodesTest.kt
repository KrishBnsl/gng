package com.gng.core

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull

class LinkCodesTest {
    @Test fun `reads back the key, whatever its length`() {
        for (size in 100..103) {
            val key = ByteArray(size) { (it * 37 + 250).toByte() }
            val code = "gng://link/" + java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(key)
            assertContentEquals(key, java.util.Base64.getDecoder().decode(LinkCodes.read(code)?.key))
            assertEquals(false, LinkCodes.read(code)?.login)
        }
    }

    @Test fun `knows a browser that still has to log in`() {
        val key = "a".repeat(100)
        assertEquals(LinkCodes.Browser(key, login = true), LinkCodes.read(" gng://login/$key "))
        assertNull(LinkCodes.read("gng://logins/$key"))
    }

    @Test fun `anything else isn't a link code`() {
        assertNull(LinkCodes.read("gng://join/K7P2QX"))
        assertNull(LinkCodes.read("gng://link/short"))
        assertNull(LinkCodes.read("https://example.com/" + "a".repeat(100)))
    }
}
