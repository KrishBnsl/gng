package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RecoveryCodesTest {
    @Test fun `codes read back however they're typed`() {
        val code = RecoveryCodes.make()
        assertTrue(Regex("[0-9A-Z]{5}(-[0-9A-Z]{5}){4}").matches(code), code)
        assertEquals(code.replace("-", ""), RecoveryCodes.normalize(code))
        assertEquals("0123456789ABCDEFGHJK11000", RecoveryCodes.normalize(" 01234 56789 abcde fghjk iLOo0 "))
        assertEquals(1000, List(1000) { RecoveryCodes.make() }.toSet().size)
    }

    @Test fun `anything else isn't one`() {
        listOf("", "12345", "U".repeat(25), "0".repeat(26), "०".repeat(25)).forEach { assertNull(RecoveryCodes.normalize(it), it) }
    }
}
