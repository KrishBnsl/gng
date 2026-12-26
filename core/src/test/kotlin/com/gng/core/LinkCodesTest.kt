package com.gng.core

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertNull

class LinkCodesTest {
    @Test fun `reads back the key, whatever its length`() {
        for (size in 100..103) {
            val key = ByteArray(size) { (it * 37 + 250).toByte() }
            val code = "gng://link/" + java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(key)
            assertContentEquals(key, java.util.Base64.getDecoder().decode(LinkCodes.publicKey(code)))
        }
    }

    @Test fun `anything else isn't a link code`() {
        assertNull(LinkCodes.publicKey("gng://join/K7P2QX"))
        assertNull(LinkCodes.publicKey("gng://link/short"))
        assertNull(LinkCodes.publicKey("https://example.com/" + "a".repeat(100)))
    }
}
