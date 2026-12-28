package com.gng.app.data

import com.gng.app.BuildConfig
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.AuthConfig
import io.github.jan.supabase.auth.MemorySessionManager
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.functions.Functions
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.realtime.Realtime
import io.github.jan.supabase.serializer.KotlinXSerializer
import io.github.jan.supabase.storage.Storage
import kotlinx.serialization.json.Json

object Supabase {
    val isConfigured: Boolean get() = BuildConfig.SUPABASE_URL.isNotBlank() && BuildConfig.SUPABASE_ANON_KEY.isNotBlank()

    fun create(): SupabaseClient = client {
        // Otherwise it forgets who's logged in whenever gng leaves the screen, until it's opened again, and everything
        // that runs in between (notifications, replying from one, the widget) waits forever. AuthRepository does the rest.
        enableLifecycleCallbacks = false
    }

    /** For a login that isn't the phone's own: it's kept in memory only, and nothing of the usual one is read or changed. */
    fun createDetached(): SupabaseClient = client {
        enableLifecycleCallbacks = false
        sessionManager = MemorySessionManager()
        autoLoadFromStorage = false
        autoSaveToStorage = false
        alwaysAutoRefresh = false
    }

    private fun client(auth: AuthConfig.() -> Unit): SupabaseClient = createSupabaseClient(
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabaseKey = BuildConfig.SUPABASE_ANON_KEY,
    ) {
        // explicitNulls = false omits nulls on insert so column defaults (auth.uid(), now()) apply.
        defaultSerializer = KotlinXSerializer(Json {
            ignoreUnknownKeys = true
            explicitNulls = false
        })
        install(Auth, auth)
        install(Postgrest)
        install(Realtime)
        install(Storage)
        install(Functions)
    }
}
