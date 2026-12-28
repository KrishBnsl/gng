package com.gng.app.data

import com.gng.core.AttendanceCount
import com.gng.core.ClassSlot
import com.gng.core.Expenses
import com.gng.core.SharedCost
import com.gng.core.Today
import android.util.Log
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

// Migration 0018: attendance, shared expenses, "I'm bored", and what the Today widget shows.

object Attended {
    const val WENT = "went"
    const val MISSED = "missed"
    /** It didn't happen, so it doesn't count either way. */
    const val CANCELLED = "cancelled"
}

@Serializable
data class AttendanceMark(val day: String, val starts: String, val subject: String, val status: String)

/** A null [status] takes the mark off. */
@Serializable
data class UnsentMark(val day: String, val starts: String, val subject: String, val status: String?)

@Serializable
data class AttendanceSubject(
    val subject: String,
    @SerialName("went_before") val wentBefore: Int = 0,
    @SerialName("total_before") val totalBefore: Int = 0,
    val target: Int = 75,
)

data class SubjectAttendance(val subject: String, val count: AttendanceCount, val settings: AttendanceSubject)

private fun String.subjectKey() = trim().lowercase()

/** Per subject, however it's capitalised: what's marked here on top of what was attended before gng. */
fun attendanceBySubject(slots: List<TimetableSlot>, marks: List<AttendanceMark>, subjects: List<AttendanceSubject>): List<SubjectAttendance> {
    val names = (slots.map { it.subject } + subjects.map { it.subject } + marks.map { it.subject }).distinctBy { it.subjectKey() }
    return names.map { name ->
        val settings = subjects.firstOrNull { it.subject.subjectKey() == name.subjectKey() } ?: AttendanceSubject(name)
        val mine = marks.filter { it.subject.subjectKey() == name.subjectKey() }
        val went = mine.count { it.status == Attended.WENT }
        val missed = mine.count { it.status == Attended.MISSED }
        SubjectAttendance(name, AttendanceCount(settings.wentBefore + went, settings.totalBefore + went + missed, settings.target), settings)
    }.sortedBy { it.subject.lowercase() }
}

@Serializable
data class TodayFriend(val name: String, val slots: List<TimetableSlot>, val id: String? = null, val photoUrl: String? = null)

/** Everything the Today card and widget need, kept on the phone so they work offline. */
@Serializable
data class TodayData(
    val me: String,
    val slots: List<TimetableSlot> = emptyList(),
    val friends: List<TodayFriend> = emptyList(),
    /** Upcoming plans I haven't said no to. */
    val plans: List<Plan> = emptyList(),
    val marks: List<AttendanceMark> = emptyList(),
    val subjects: List<AttendanceSubject> = emptyList(),
    /** Marks the server hasn't got yet. */
    val unsent: List<UnsentMark> = emptyList(),
) {
    fun statusOf(day: LocalDate, slot: TimetableSlot): String? = marks.firstOrNull { it.isFor(day, slot) }?.status

    fun todays(now: LocalDateTime) = slots.filter { it.day == now.dayOfWeek.value }.sortedBy { it.starts }

    fun current(now: LocalDateTime): ClassSlot? = Today.current(slots.map { it.asSlot() }, now)

    /** The first class today that has started and isn't marked yet. */
    fun toMark(now: LocalDateTime): TimetableSlot? =
        todays(now).firstOrNull { !it.startTime.isAfter(now.toLocalTime()) && statusOf(now.toLocalDate(), it) == null }

    /** Without the plans of hidden chats. */
    fun without(hidden: Set<String>): TodayData = if (hidden.isEmpty()) this else copy(plans = plans.filterNot { it.groupId in hidden })

    fun nextPlan(now: Instant): Plan? {
        val today = now.atZone(IST).toLocalDate()
        return plans.filter { it.startsInstant.isAfter(now.minusSeconds(1800)) && it.startsInstant.atZone(IST).toLocalDate() == today }
            .minByOrNull { it.startsInstant }
    }

    fun freeNow(now: LocalDateTime) = Today.freeNow(friends.map { f -> Today.Friend(f.name, f.slots.map { it.asSlot() }) }, now)

    /** The same people, with their faces. */
    fun freeFriends(now: LocalDateTime): List<TodayFriend> = Today.free(friends, now, { it.name }) { f -> f.slots.map { it.asSlot() } }

    fun nextChange(now: LocalDateTime): LocalDateTime = Today.nextChange((slots + friends.flatMap { it.slots }).map { it.asSlot() }, now)

    fun with(day: LocalDate, slot: TimetableSlot, status: String?): TodayData {
        val others = marks.filterNot { it.isFor(day, slot) }
        return copy(marks = if (status == null) others else others + AttendanceMark(day.toString(), slot.starts, slot.subject, status))
    }

    /** [with], and waiting to be sent. Only the latest word on a class is. */
    fun marked(day: LocalDate, slot: TimetableSlot, status: String?): TodayData {
        val new = UnsentMark(day.toString(), slot.starts, slot.subject, status)
        return with(day, slot, status).copy(unsent = unsent.filterNot { it.day == new.day && it.starts == new.starts && it.subject.subjectKey() == new.subject.subjectKey() } + new)
    }

    private fun AttendanceMark.isFor(on: LocalDate, slot: TimetableSlot) =
        day == on.toString() && LocalTime.parse(starts) == slot.startTime && subject.subjectKey() == slot.subject.subjectKey()
}

fun TimetableSlot.asSlot() = ClassSlot(DayOfWeek.of(day), startTime, endTime, subject, room)

/** Your day, your attendance. One copy for the whole app: the home card, My classes and the widget all watch [state]. */
class TodayStore(private val client: SupabaseClient, private val cache: ChatCache, private val myId: () -> String?) {
    private val _state = MutableStateFlow<TodayData?>(null)
    val state: StateFlow<TodayData?> = _state.asStateFlow()
    private val fetching = Mutex()
    private val editing = Mutex()
    private val sending = Mutex()
    @Volatile private var edits = 0
    private val json = Json { ignoreUnknownKeys = true }

    /** Told when something changed, so the widget is redrawn. */
    var onChanged: () -> Unit = {}
    /** Told when there's something for [sendMarks]. */
    var onUnsent: () -> Unit = {}

    /** What's saved on the phone, if it's this account's. */
    suspend fun load(): TodayData? {
        val me = myId()
        _state.value?.let { if (it.me == me) return it else _state.value = null }
        if (me == null) return null
        val saved = cache.getRaw(KEY)?.let { runCatching { json.decodeFromString<TodayData>(it) }.getOrNull() }?.takeIf { it.me == me }
        if (saved != null) _state.compareAndSet(null, saved)
        return _state.value
    }

    /** Never holds up [mark]: fetching can take long, or stop halfway when Android pauses the app in the background. */
    suspend fun refresh() {
        val me = myId() ?: return
        if (!fetching.tryLock()) return
        try {
            val before = load() ?: TodayData(me)
            val editsBefore = edits
            val fresh = withTimeout(NETWORK_MS) { fetch(me, before) }
            editing.withLock {
                // Marked something meanwhile: what was fetched may not have it yet.
                val now = _state.value
                set(if (now == null || (edits == editsBefore && now.unsent.isEmpty())) fresh else fresh.copy(marks = now.marks, subjects = now.subjects, unsent = now.unsent))
            }
        } finally {
            fetching.unlock()
        }
    }

    private suspend fun fetch(me: String, before: TodayData): TodayData = coroutineScope {
        // Row-level security only returns mine and my gangs', so nothing needs filtering here.
        val slots = async { client.from("timetable_slots").select().decodeList<TimetableSlot>() }
        val people = async { client.from("profiles").select(Columns.list("id", "display_name", "avatar_url")).decodeList<Name>() }
        val plans = async { client.from("plans").select { filter { gte("starts_at", Instant.now().minusSeconds(3600).toString()) }; order("starts_at", Order.ASCENDING); limit(30) }.decodeList<Plan>() }
        val answers = async { client.from("plan_rsvps").select { filter { eq("user_id", me) } }.decodeList<Rsvp>() }
        // Each on its own: a server without attendance yet mustn't take the rest down.
        val marks = async { runCatching { client.from("attendance").select().decodeList<AttendanceMark>() }.getOrDefault(before.marks) }
        val subjects = async { runCatching { client.from("attendance_subjects").select().decodeList<AttendanceSubject>() }.getOrDefault(before.subjects) }
        val names = people.await().associateBy { it.id }
        val byPerson = slots.await().groupBy { it.userId }
        val no = answers.await().filter { it.answer == "out" }.map { it.planId }.toSet()
        TodayData(
            me, byPerson[me].orEmpty(),
            byPerson.filterKeys { it != me }.mapNotNull { (id, s) -> names[id]?.let { TodayFriend(it.name.substringBefore(' '), s, id, it.photoUrl) } },
            plans.await().filter { it.id !in no }, marks.await(), subjects.await(),
        )
    }

    /** Changes what's shown, right away. */
    private suspend fun edit(change: (TodayData) -> TodayData): TodayData? = editing.withLock {
        val before = load() ?: return@withLock null
        edits++
        set(change(before))
        before
    }

    /**
     * Only on the phone, so it's instant and works offline and from the widget, which gets a few seconds at most.
     * [sendMarks] tells the server. Null takes the mark off.
     */
    suspend fun mark(day: LocalDate, slot: TimetableSlot, status: String?) {
        if (edit { it.marked(day, slot, status) } != null) onUnsent()
    }

    /** Sends what's waiting, oldest first. Throws if there's no getting through; whatever is left stays waiting. */
    suspend fun sendMarks() = sending.withLock {
        load()
        while (true) {
            val next = _state.value?.unsent?.firstOrNull() ?: break
            try {
                withTimeout(NETWORK_MS) {
                    // The old one may be written differently (DSA, dsa), so it goes rather than being replaced.
                    client.from("attendance").delete { filter { eq("day", next.day); eq("starts", next.starts); ilike("subject", next.subject.trim()) } }
                    if (next.status != null) client.from("attendance").insert(AttendanceMark(next.day, next.starts, next.subject, next.status))
                }
            } catch (e: RestException) {
                // It got there and was refused: asking again won't help.
                Log.w("gng-today", "attendance refused", e)
            }
            // If it was changed again meanwhile, that newer one is still waiting.
            edit { it.copy(unsent = it.unsent - next) }
        }
    }

    suspend fun setSubject(s: AttendanceSubject) {
        client.from("attendance_subjects").upsert(buildJsonObject {
            put("subject", s.subject); put("went_before", s.wentBefore); put("total_before", s.totalBefore); put("target", s.target)
        }) { onConflict = "user_id,subject" }
        edit { d -> d.copy(subjects = d.subjects.filterNot { it.subject.subjectKey() == s.subject.subjectKey() } + s) }
    }

    /** A new semester: every mark and every earlier count goes. The classes stay. */
    suspend fun startOver() {
        val me = myId() ?: return
        client.from("attendance").delete { filter { eq("user_id", me) } }
        client.from("attendance_subjects").delete { filter { eq("user_id", me) } }
        edit { it.copy(marks = emptyList(), subjects = emptyList()) }
    }

    fun forget() { _state.value = null; onChanged() }

    private suspend fun set(data: TodayData) {
        _state.update { data }
        cache.putRaw(KEY, json.encodeToString(TodayData.serializer(), data))
        onChanged()
    }

    @Serializable
    private data class Name(val id: String, @SerialName("display_name") val name: String, @SerialName("avatar_url") val photoUrl: String? = null)

    private companion object {
        const val KEY = "today"
        const val NETWORK_MS = 20_000L
    }
}

// --- shared expenses ---------------------------------------------------------------------------------------

@Serializable
data class Expense(
    val id: String,
    @SerialName("group_id") val groupId: String,
    @SerialName("created_by") val createdBy: String,
    @SerialName("paid_by") val paidBy: String,
    val kind: String = "expense",
    val title: String,
    /** In paise. */
    val amount: Int,
    @SerialName("created_at") val createdAt: String,
    @SerialName("expense_shares") val shares: List<ExpenseShare> = emptyList(),
) {
    val isPayment get() = kind == "payment"
    fun asCost() = SharedCost(paidBy, amount, shares.associate { it.userId to it.amount })
}

@Serializable
data class ExpenseShare(@SerialName("user_id") val userId: String, val amount: Int)

class ExpensesRepository(private val client: SupabaseClient) {
    suspend fun all(groupId: String): List<Expense> =
        client.from("expenses").select(Columns.raw("*, expense_shares(user_id, amount)")) {
            filter { eq("group_id", groupId) }
            order("created_at", Order.DESCENDING)
        }.decodeList()

    /** Every chat's (the server only gives out those I'm in). */
    suspend fun everything(): List<Expense> = client.from("expenses").select(Columns.raw("*, expense_shares(user_id, amount)")).decodeList()

    suspend fun add(groupId: String, title: String, amount: Int, paidBy: String, shares: Map<String, Int>, payment: Boolean = false) {
        client.postgrest.rpc("add_expense", buildJsonObject {
            put("p_group", groupId); put("p_title", title); put("p_amount", amount); put("p_paid_by", paidBy)
            put("p_shares", buildJsonObject { shares.forEach { (who, part) -> put(who, part) } })
            put("p_kind", if (payment) "payment" else "expense")
        })
    }

    /** People in this chat's expenses who left or were removed. */
    suspend fun pastPeople(groupId: String): List<PersonCard> =
        client.postgrest.rpc("past_expense_people", buildJsonObject { put("p_group", groupId) }).decodeList()

    suspend fun delete(id: String) {
        client.from("expenses").delete { filter { eq("id", id) } }
    }

    fun changes(groupId: String): Flow<Unit> = anyChange(client, "expenses", groupId)
}

fun List<Expense>.balances(): Map<String, Long> = Expenses.balances(map { it.asCost() })

// --- "I'm bored" ---------------------------------------------------------------------------------------------

@Serializable
data class Bored(@SerialName("user_id") val userId: String, @SerialName("free_until") val freeUntil: String) {
    val until: Instant get() = parseInstant(freeUntil)
}

@Serializable
data class BoredAnswer(@SerialName("free_until") val freeUntil: String, val asked: Int)

class BoredRepository(private val client: SupabaseClient) {
    /** Who's bored right now. */
    suspend fun now(groupId: String): List<Bored> =
        client.from("bored").select { filter { eq("group_id", groupId); gt("free_until", Instant.now().toString()) } }.decodeList()

    /** Tells everyone who isn't in class. */
    suspend fun ask(groupId: String): BoredAnswer = client.postgrest.rpc("im_bored", buildJsonObject { put("gid", groupId) }).decodeAs()

    suspend fun stop(groupId: String, myId: String) {
        client.from("bored").delete { filter { eq("group_id", groupId); eq("user_id", myId) } }
    }

    fun changes(groupId: String): Flow<Unit> = anyChange(client, "bored", groupId)
}
