package com.gng.app.crypto

import com.gng.core.RecoveryCodes
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class KeyBackupTest {
    @Test fun `only the right code, for the right account, opens a backup`() {
        val code = RecoveryCodes.make()
        val sealed = KeyBackup.seal(code, "the key", "me")
        assertEquals("the key", KeyBackup.unseal(code, sealed, "me"))
        assertEquals("the key", KeyBackup.unseal(code.lowercase().replace("-", " "), sealed, "me"))
        assertNull(KeyBackup.unseal(RecoveryCodes.make(), sealed, "me"))
        assertNull(KeyBackup.unseal(code, sealed, "someone else"))
        assertNull(KeyBackup.unseal(code, "bm90IGEgYmFja3Vw", "me"))
    }
}
