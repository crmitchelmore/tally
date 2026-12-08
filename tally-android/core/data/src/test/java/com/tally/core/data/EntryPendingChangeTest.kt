package com.tally.core.data

import com.tally.core.network.CreateEntryRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class EntryPendingChangeTest {
    private val json = Json { encodeDefaults = true }

    @Test
    fun existingQueuedCreateKeepsItsReceiptAndSetsAcrossRetries() {
        val stored = """{"entryId":"original-uuid","request":{"challengeId":"goal","date":"2026-12-08","count":3,"sets":[1,2]}}"""
        fun retry() = json.decodeFromString<EntryPendingChange.Create>(stored).let {
            it.request.toApiRequest(it.entryId)
        }

        val request = retry()
        assertEquals("original-uuid", request.externalEventId)
        assertEquals(listOf(1, 2), request.sets)
        assertEquals(request, retry())
    }

    @Test
    fun directCreatesOmitAnAbsentReceipt() {
        val direct = CreateEntryRequest(challengeId = "goal", date = "2026-12-08", count = 1)
        assertFalse("externalEventId" in json.parseToJsonElement(json.encodeToString(direct)).jsonObject)
    }
}
