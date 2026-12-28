package com.gng.app.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.auth.user.UserSession
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.decodeRecord
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.storage.storage
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import kotlin.time.Duration.Companion.hours

val IST: ZoneId = ZoneId.of("Asia/Kolkata")

@OptIn(kotlin.time.ExperimentalTime::class)
class AuthRepository(private val client: SupabaseClient) {
    val sessionStatus get() = client.auth.sessionStatus
    @Volatile private var lastUserId: String? = null

    /** Also while the login can't be renewed because you're offline: that's not the same as logged out. */
    val userId: String? get() = when (val status = client.auth.sessionStatus.value) {
        is SessionStatus.Authenticated -> status.session.user?.id.also { lastUserId = it }
        is SessionStatus.NotAuthenticated -> null.also { lastUserId = null }
        else -> lastUserId
    }

    /** Waits for the stored session to load (it is read asynchronously at startup). Never for the network. */
    suspend fun awaitUserId(): String? {
        val status = client.auth.sessionStatus.first { it !is SessionStatus.Initializing }
        return userId ?: if (status is SessionStatus.RefreshFailure) {
            runCatching { client.auth.sessionManager.loadSession()?.user?.id }.getOrNull()?.also { lastUserId = it }
        } else {
            null
        }
    }

    private val renewing = Mutex()

    /**
     * Before talking to the server from the background: renews the login if it ran out. The library does that with a
     * timer, which stands still while Android has the app paused.
     */
    suspend fun ensureFresh() = renewing.withLock {
        fun usable() = client.auth.currentSessionOrNull()?.let { it.expiresAt.epochSeconds > System.currentTimeMillis() / 1000 + 30 } == true
        if (awaitUserId() == null || usable()) return@withLock
        withTimeoutOrNull(8_000) {
            client.auth.loadFromStorage()
            client.auth.sessionStatus.first { it is SessionStatus.NotAuthenticated || usable() }
        }
        Unit
    }

    /** gng is on screen again: sets that timer right, and renews the login if it has to be. */
    suspend fun onForeground() {
        if (awaitUserId() != null) renewing.withLock { runCatching { client.auth.loadFromStorage() } }
    }

    suspend fun signUp(email: String, password: String) {
        client.auth.signUpWith(Email) {
            this.email = email
            this.password = password
        }
    }

    suspend fun signIn(email: String, password: String) {
        client.auth.signInWith(Email) {
            this.email = email
            this.password = password
        }
    }

    /** Throws if [password] isn't the one of whoever is logged in. */
    suspend fun confirm(password: String) = signIn(client.auth.currentUserOrNull()?.email ?: error("Not logged in"), password)

    suspend fun signOut() = client.auth.signOut()

    /** The login as it's kept on this phone, also when it can't be renewed right now. */
    suspend fun session(): UserSession? = client.auth.currentSessionOrNull() ?: runCatching { client.auth.sessionManager.loadSession() }.getOrNull()

    /** Logs out on this phone only, without the server. */
    suspend fun forget() = client.auth.clearSession()
}

class ProfileRepository(private val client: SupabaseClient) {
    suspend fun get(id: String): Profile? =
        client.from("profiles").select { filter { eq("id", id) } }.decodeSingleOrNull()

    suspend fun save(profile: Profile) {
        // Built by hand so cleared fields are sent as explicit nulls and actually clear the column.
        val row = buildJsonObject {
            put("id", profile.id)
            put("display_name", profile.displayName)
            put("avatar_url", profile.avatarUrl)
            put("branch", profile.branch)
            put("year", profile.year)
            put("birthday", profile.birthday)
            put("status_text", profile.statusText)
            put("college", profile.college)
            // Left out when unset, so the server keeps (or makes up) one.
            profile.username?.let { put("username", it.lowercase()) }
        }
        try {
            client.from("profiles").upsert(row)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            if (e.message?.contains("profiles_username") == true) error("That username is taken")
            throw e
        }
    }

    /** Whether nobody else has [username] (and it's a valid one). */
    suspend fun usernameAvailable(username: String): Boolean =
        client.postgrest.rpc("username_available", buildJsonObject { put("p_username", username) }).decodeAs()

    suspend fun getMany(ids: List<String>): List<Profile> =
        if (ids.isEmpty()) emptyList()
        else client.from("profiles").select { filter { isIn("id", ids) } }.decodeList()

    /** Everyone you share a gang with (row-level security hides everyone else), minus yourself. */
    suspend fun gangMates(myId: String): List<Profile> =
        client.from("profiles").select().decodeList<Profile>().filter { it.id != myId }

    /** Uploads a square JPEG and returns its public URL. Each upload gets a fresh path, so caches never go stale. */
    suspend fun uploadAvatar(userId: String, jpeg: ByteArray): String {
        val path = "$userId/${UUID.randomUUID()}.jpg"
        val bucket = client.storage.from("avatars")
        bucket.upload(path, jpeg)
        return bucket.publicUrl(path)
    }
}

class GroupRepository(private val client: SupabaseClient) {
    /** Row-level security only lets you see your own gangs, so no filter is needed. */
    suspend fun myGroups(): List<Group> =
        client.from("groups").select(Columns.raw("*, group_members(count)")).decodeList()

    suspend fun get(id: String): Group =
        client.from("groups").select(Columns.raw("*, group_members(count)")) { filter { eq("id", id) } }.decodeSingle()

    suspend fun create(name: String, icon: String): Group =
        client.postgrest.rpc("create_group", buildJsonObject {
            put("p_name", name)
            put("p_emoji", icon)
        }).decodeAs()

    suspend fun join(code: String): Group =
        client.postgrest.rpc("join_group", buildJsonObject { put("p_code", code) }).decodeAs()

    /** The gang behind an invite code, to show before joining. Null if no gang has that code. */
    suspend fun preview(code: String): GangPreview? =
        client.postgrest.rpc("gang_preview", buildJsonObject { put("p_code", code) }).decodeList<GangPreview>().firstOrNull()

    /** With full profiles, except the other side of a message request, who's just a public card. */
    suspend fun members(groupId: String): List<Member> =
        client.postgrest.rpc("group_member_profiles", buildJsonObject { put("gid", groupId) }).decodeList()

    /** Photo, name and icon. Allowed for admins, or for every member when the gang's edit permission is open. */
    suspend fun updateInfo(
        groupId: String,
        name: String? = null,
        icon: String? = null,
        photoUrl: String? = null,
        clearPhoto: Boolean = false,
    ): Group =
        client.postgrest.rpc("update_group_info", buildJsonObject {
            put("p_group", groupId)
            if (name != null) put("p_name", name)
            if (icon != null) put("p_icon", icon)
            if (photoUrl != null) put("p_photo_url", photoUrl)
            if (clearPhoto) put("p_clear_photo", true)
        }).decodeAs()

    /** Admins only: who can edit the gang, and who can send messages. */
    suspend fun updatePermissions(groupId: String, edit: String? = null, message: String? = null): Group =
        client.postgrest.rpc("update_group_permissions", buildJsonObject {
            put("p_group", groupId)
            if (edit != null) put("p_edit", edit)
            if (message != null) put("p_message", message)
        }).decodeAs()

    suspend fun setRole(groupId: String, userId: String, role: String) {
        client.postgrest.rpc("set_member_role", buildJsonObject {
            put("p_group", groupId)
            put("p_user", userId)
            put("p_role", role)
        })
    }

    /** Admins only. Takes them out of the gang's channels too. */
    suspend fun remove(groupId: String, userId: String) {
        client.postgrest.rpc("remove_member", buildJsonObject {
            put("p_group", groupId)
            put("p_user", userId)
        })
    }

    /** Whether an admin removed me from this gang. */
    suspend fun removal(groupId: String, myId: String): Removal? =
        client.from("group_removals").select { filter { eq("group_id", groupId); eq("user_id", myId) } }.decodeSingleOrNull()

    /** Fires when I'm removed from a gang. */
    fun removals(myId: String): Flow<Unit> = rowChanges(client, "group_removals", "user_id", myId)

    suspend fun askToRejoin(code: String) {
        client.postgrest.rpc("ask_to_rejoin", buildJsonObject { put("p_code", code) })
    }

    /** People who were removed and would like to come back, for admins. */
    suspend fun rejoinRequests(groupId: String): List<PersonCard> =
        client.postgrest.rpc("rejoin_requests", buildJsonObject { put("p_group", groupId) }).decodeList<RejoinRow>().map { PersonCard(it.id, it.displayName, it.username, it.avatarUrl) }

    suspend fun answerRejoin(groupId: String, userId: String, accept: Boolean) {
        client.postgrest.rpc("answer_rejoin", buildJsonObject {
            put("p_group", groupId)
            put("p_user", userId)
            put("p_accept", accept)
        })
    }

    /** Uploads a square JPEG to the group's folder and returns its public URL. */
    suspend fun uploadPhoto(groupId: String, jpeg: ByteArray): String {
        val path = "$groupId/${UUID.randomUUID()}.jpg"
        val bucket = client.storage.from("group-photos")
        bucket.upload(path, jpeg)
        return bucket.publicUrl(path)
    }

    /** Fires when this gang's row changes (photo, name, permissions). */
    fun changes(groupId: String): Flow<Unit> = rowChanges(client, "groups", "id", groupId)

    suspend fun leave(groupId: String, userId: String) {
        client.from("group_members").delete {
            filter {
                eq("group_id", groupId)
                eq("user_id", userId)
            }
        }
    }

}

@Serializable
private data class RejoinRow(
    @SerialName("user_id") val id: String,
    @SerialName("display_name") val displayName: String,
    val username: String? = null,
    @SerialName("avatar_url") val avatarUrl: String? = null,
)

/**
 * The people I've blocked: we can't message or call each other in a DM. Gangs we're both in stay as they are. The
 * server enforces it, and only tells me.
 */
class Blocks(private val client: SupabaseClient, private val myId: () -> String?) {
    private val _people = MutableStateFlow<List<PersonCard>>(emptyList())
    val people: StateFlow<List<PersonCard>> = _people

    suspend fun load() {
        val me = myId()
        val now = client.postgrest.rpc("my_blocks").decodeList<PersonCard>()
        if (me == myId()) _people.value = now
    }

    suspend fun set(person: PersonCard, blocked: Boolean) {
        client.postgrest.rpc("set_blocked", buildJsonObject {
            put("p_user", person.id)
            put("p_blocked", blocked)
        })
        _people.update { all -> all.filterNot { it.id == person.id }.let { if (blocked) listOf(person) + it else it } }
    }

    fun forget() { _people.value = emptyList() }
}

class PlansRepository(private val client: SupabaseClient) {
    suspend fun upcoming(groupId: String): List<Plan> =
        client.from("plans").select {
            filter {
                eq("group_id", groupId)
                // keep plans visible for a couple of hours after they start
                gte("starts_at", Instant.now().minusSeconds(3 * 3600).toString())
            }
            order("starts_at", Order.ASCENDING)
        }.decodeList()

    suspend fun rsvps(groupId: String): List<Rsvp> =
        client.from("plan_rsvps").select { filter { eq("group_id", groupId) } }.decodeList()

    suspend fun create(plan: NewPlan) {
        client.from("plans").insert(plan)
    }

    suspend fun delete(planId: String) {
        client.from("plans").delete { filter { eq("id", planId) } }
    }

    /** Everyone's answers stay. The database only lets whoever made it do this. */
    suspend fun update(planId: String, to: NewPlan) {
        // Built by hand so an emptied place or note is sent too.
        client.from("plans").update(buildJsonObject {
            put("title", to.title)
            put("place", to.place)
            put("starts_at", to.startsAt)
            put("note", to.note)
        }) { filter { eq("id", planId) } }
    }

    suspend fun rsvp(plan: Plan, answer: String) {
        client.from("plan_rsvps").upsert(Rsvp(plan.id, null, plan.groupId, answer)) {
            onConflict = "plan_id,user_id"
        }
    }

    suspend fun lunchToday(): List<LunchLog> =
        client.from("lunch_logs").select { filter { eq("day", LocalDate.now(IST).toString()) } }.decodeList()

    suspend fun logLunch(dish: String, place: String?, icon: String) {
        client.from("lunch_logs").upsert(NewLunchLog(LocalDate.now(IST).toString(), dish, place, icon)) {
            onConflict = "user_id,day"
        }
    }

    fun changes(groupId: String): Flow<Unit> = anyChange(client, "plans", groupId, "plan_rsvps")
}

class TimetableRepository(private val client: SupabaseClient) {
    suspend fun forUsers(userIds: List<String>): List<TimetableSlot> =
        if (userIds.isEmpty()) emptyList()
        else client.from("timetable_slots").select { filter { isIn("user_id", userIds) } }.decodeList()

    suspend fun add(slot: NewTimetableSlot) {
        client.from("timetable_slots").insert(slot)
    }

    suspend fun remove(id: String) {
        client.from("timetable_slots").delete { filter { eq("id", id) } }
    }
}

class LocationRepository(private val client: SupabaseClient) {
    suspend fun zonesVisibleToMe(): List<Zone> = client.from("zones").select().decodeList()

    suspend fun pinZone(zone: NewZone) {
        client.from("zones").insert(zone)
    }

    suspend fun presence(groupId: String): List<Presence> =
        client.postgrest.rpc("group_presence", buildJsonObject { put("gid", groupId) }).decodeList()

    /** Who shares their spot in this DM whether or not you're in a gang together. */
    suspend fun spots(dmId: String): Set<String> = client.from("dm_spots").select { filter { eq("group_id", dmId) } }.decodeList<Spot>().map { it.userId }.toSet()

    suspend fun shareSpot(dmId: String, myId: String, on: Boolean) {
        if (on) client.from("dm_spots").upsert(buildJsonObject { put("group_id", dmId) }) { onConflict = "group_id,user_id"; ignoreDuplicates = true }
        else client.from("dm_spots").delete { filter { eq("group_id", dmId); eq("user_id", myId) } }
    }

    @Serializable
    private data class Spot(@kotlinx.serialization.SerialName("user_id") val userId: String)

    /** [dmOnly]: only for the DMs you share your spot in, not your gangs. Null: this server may not know about that. */
    suspend fun upload(mode: String, zoneId: String?, lat: Double?, lng: Double?, liveUntil: Instant?, dmOnly: Boolean? = null) {
        // Built by hand so nulls are sent explicitly: dropping from live to zone must wipe lat/lng.
        val row = buildJsonObject {
            put("mode", mode)
            put("zone_id", zoneId)
            put("lat", lat)
            put("lng", lng)
            put("live_until", liveUntil?.toString())
            dmOnly?.let { put("dm_only", it) }
            put("updated_at", Instant.now().toString())
        }
        client.from("locations").upsert(row) { onConflict = "user_id" }
    }

    /** Clears any stored coordinates; group-mates see you as off the map. */
    suspend fun goDark(dmOnly: Boolean? = null) = upload("off", null, null, null, null, dmOnly)
}

class StudyRepository(private val client: SupabaseClient) {
    suspend fun exams(groupId: String): List<Exam> =
        client.from("exams").select {
            filter {
                eq("group_id", groupId)
                gte("exam_date", LocalDate.now(IST).minusDays(1).toString())
            }
            order("exam_date", Order.ASCENDING)
        }.decodeList()

    suspend fun addExam(exam: NewExam) {
        client.from("exams").insert(exam)
    }

    suspend fun deleteExam(id: String) {
        client.from("exams").delete { filter { eq("id", id) } }
    }

    suspend fun deleteMaterial(m: Material) {
        client.from("materials").delete { filter { eq("id", m.id) } }
        m.storagePath?.let { client.storage.from("materials").delete(it) }
    }

    suspend fun materials(groupId: String): List<Material> =
        client.from("materials").select {
            filter { eq("group_id", groupId) }
            order("created_at", Order.DESCENDING)
        }.decodeList()

    suspend fun votes(groupId: String): List<MaterialVote> =
        client.from("material_votes").select { filter { eq("group_id", groupId) } }.decodeList()

    suspend fun toggleVote(material: Material, userId: String, voted: Boolean) {
        if (voted) {
            client.from("material_votes").delete {
                filter {
                    eq("material_id", material.id)
                    eq("user_id", userId)
                }
            }
        } else {
            client.from("material_votes").insert(MaterialVote(material.id, null, material.groupId))
        }
    }

    suspend fun addLink(groupId: String, examId: String?, subject: String, title: String, url: String) {
        client.from("materials").insert(NewMaterial(groupId, examId, subject, title, url, null))
    }

    suspend fun uploadFile(
        groupId: String, examId: String?, subject: String, title: String,
        fileName: String, bytes: ByteArray,
    ) {
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val path = "$groupId/${UUID.randomUUID()}-$safeName"
        client.storage.from("materials").upload(path, bytes)
        client.from("materials").insert(NewMaterial(groupId, examId, subject, title, null, path))
    }

    suspend fun downloadUrl(material: Material): String =
        material.linkUrl ?: client.storage.from("materials").createSignedUrl(material.storagePath!!, 1.hours)
}

// --- realtime helpers -------------------------------------------------------

internal fun anyChange(client: SupabaseClient, table: String, groupId: String, vararg moreTables: String): Flow<Unit> = flow {
    val channel = client.channel("$table-$groupId-${UUID.randomUUID()}")
    val changes = (listOf(table) + moreTables).map { t ->
        channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            this.table = t
            filter("group_id", FilterOperator.EQ, groupId)
        }
    }
    channel.subscribe()
    try {
        emitAll(changes.merge().map { })
    } finally {
        withContext(NonCancellable) { client.realtime.removeChannel(channel) }
    }
}

private fun rowChanges(client: SupabaseClient, table: String, column: String, value: String): Flow<Unit> = flow {
    val channel = client.channel("$table-$column-$value-${UUID.randomUUID()}")
    val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
        this.table = table
        filter(column, FilterOperator.EQ, value)
    }
    channel.subscribe()
    try {
        emitAll(changes.map { })
    } finally {
        withContext(NonCancellable) { client.realtime.removeChannel(channel) }
    }
}

/** Inserts into a table, optionally only where [column] equals [value]. */
