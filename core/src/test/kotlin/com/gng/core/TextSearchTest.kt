package com.gng.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class TextSearchTest {
    private fun found(query: String, text: String) = TextSearch.matches(TextSearch.words(query), text)

    @Test fun `ignores case, accents and word order`() {
        assertTrue(found("MAC mic", "Mic Mac at 1?"))
        assertTrue(found("cafe", "Nescafé after class"))
    }

    @Test fun `every word has to be there`() {
        assertFalse(found("mic mac dinner", "Mic Mac at 1?"))
    }

    @Test fun `finds part of a word`() {
        assertTrue(found("assign", "did you finish the assignment"))
    }

    @Test fun `keeps Hindi vowel signs apart`() {
        assertTrue(found("खाना", "आज खाना कहाँ है"))
        assertFalse(found("खाना", "खुनी"))
    }

    @Test fun `an empty search finds nothing`() {
        assertEquals(emptyList(), TextSearch.words("   "))
        assertFalse(found("  ", "anything"))
    }
}
