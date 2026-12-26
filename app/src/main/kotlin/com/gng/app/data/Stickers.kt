package com.gng.app.data

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import com.gng.app.crypto.hex
import com.gng.app.crypto.sha256
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.util.zip.ZipInputStream

data class StickerPack(val id: String, val name: String, val stickers: List<File>)

/** [name] first, then the others as they were, without repeats. */
internal fun recentFirst(name: String, before: List<String>, max: Int = 48): List<String> = (listOf(name) + before.filter { it != name && it.isNotBlank() }).take(max)

/** What an import did, so the panel can say something useful. */
data class ImportResult(val found: Int, val added: Int, val duplicates: Int, val unreadable: Int) {
    fun describe(): String = when {
        found == 0 -> "No stickers found there. Pick Android › media (or WhatsApp › Media › WhatsApp Stickers inside it)"
        added == 0 && duplicates > 0 -> "All $duplicates stickers are already in your library"
        else -> buildString {
            append("Added $added sticker${if (added == 1) "" else "s"}")
            if (duplicates > 0) append(" · $duplicates already there")
            // Mostly WhatsApp's own animations: vector files (a ZIP named .webp) that nothing else can show.
            if (unreadable > 0) append(" · $unreadable are animations only WhatsApp can play")
        }
    }
}

/**
 * Your personal sticker library, kept on this phone. The ones you made or saved also follow your account to
 * the browsers you link (see [StickerSync]).
 *
 * WhatsApp doesn't let other apps read its stickers directly, so there are three ways in:
 * - pick WhatsApp's own stickers folder (Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Stickers),
 *   which holds every sticker you've received or sent there. Picking a folder higher up also works
 *   (Android/media picks up WhatsApp Business too, and old phones keep it in WhatsApp/Media);
 *   stickers only ever installed from a pack, never sent or received, live in WhatsApp's private
 *   storage and can't be reached;
 * - open a `.wastickers` pack (what sticker-maker apps export), or any images;
 * - long-press a sticker someone sent in gng and save it.
 */
class StickerStore(private val context: Context, private val media: MediaRepository) {
    private val root get() = File(context.filesDir, "stickers").apply { mkdirs() }
    private val _packs = MutableStateFlow<List<StickerPack>>(emptyList())
    val packs: StateFlow<List<StickerPack>> = _packs.asStateFlow()

    /** Called when the stickers you made or saved changed, and when the panel opens: time to sync. */
    var onChanged: () -> Unit = {}

    suspend fun load() = withContext(Dispatchers.IO) { _packs.value = scan() }

    // --- what StickerSync needs -----------------------------------------------------------------

    /** The ones that sync: made here or on the web, or saved from a chat. Named after the start of their SHA-256. */
    fun synced(): List<File> = SYNCED_PACKS.flatMap { File(root, it).listFiles { f -> f.extension == "webp" }.orEmpty().toList() }

    /** Every sticker's name, in any pack. */
    fun names(): List<String> = existingNames().filter { it.endsWith(".webp") }.map { it.removeSuffix(".webp") }

    /** Names of synced stickers removed here that the server hasn't been told about. */
    @Synchronized fun removed(): Set<String> = removedFile.takeIf { it.exists() }?.readLines()?.filter { it.isNotBlank() }?.toSet().orEmpty()
    @Synchronized fun forgetRemoved(names: Collection<String>) {
        val left = removed() - names.toSet()
        if (left.isEmpty()) removedFile.delete() else removedFile.writeText(left.joinToString("\n"))
    }

    fun addSynced(name: String, bytes: ByteArray, modified: Long) {
        val dir = File(root, SAVED_PACK).apply { mkdirs() }
        File(dir, "name.txt").takeIf { !it.exists() }?.writeText("Saved")
        File(dir, "$name.webp").apply { writeBytes(bytes); setLastModified(modified) }
    }

    fun dropSynced(file: File) {
        file.delete()
        file.parentFile?.let(::removeIfEmpty)
    }

    private val removedFile get() = File(root, ".removed")

    /**
     * Imports WhatsApp's stickers from a folder you picked. Works whether you pick the
     * "WhatsApp Stickers" folder itself or a parent (WhatsApp, Media, com.whatsapp): it searches
     * subfolders, and recognises WebP files by their contents since some have no extension.
     */
    suspend fun importWhatsAppFolder(tree: Uri): ImportResult = keepGoing {
        // Keep access, so new WhatsApp stickers come in by themselves from now on (see syncWhatsApp).
        runCatching {
            context.contentResolver.takePersistableUriPermission(tree, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
            sourceFile.writeText(tree.toString())
        }
        busy.withLock { importFrom(tree) }
    }

    /**
     * Imports take minutes when there are thousands of stickers, so they outlive the panel that started them:
     * closing it, or looking at the GIFs meanwhile, doesn't stop them.
     */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val busy = Mutex()
    val importing: Boolean get() = busy.isLocked
    private suspend fun <T> keepGoing(work: suspend () -> T): T = scope.async { work() }.await()

    private val _progress = MutableStateFlow<ImportProgress?>(null)
    /** While stickers are coming in from WhatsApp. */
    val progress: StateFlow<ImportProgress?> = _progress.asStateFlow()

    /** Whether WhatsApp's folder has been picked once, so syncing needs no more taps. */
    val hasWhatsAppSource: Boolean get() = savedSource() != null

    /**
     * Brings in stickers that showed up in WhatsApp since last time. Quick when there's nothing new:
     * only files it hasn't seen before are read. Null if WhatsApp's folder was never picked, or if
     * it's already busy with it.
     */
    suspend fun syncWhatsApp(): ImportResult? {
        val tree = savedSource() ?: return null
        if (!busy.tryLock()) return null
        return keepGoing { try { runCatching { importFrom(tree) }.getOrNull() } finally { busy.unlock() } }
    }

    private val sourceFile get() = File(root, ".source")
    // Not ".seen": up to 0.7.0 that one also listed stickers an interrupted import never got to. Starting a new
    // list looks at everything once more; what's already in the library is recognised and not added twice.
    private val seenFile get() = File(root, ".seen2")

    private fun savedSource(): Uri? {
        val uri = sourceFile.takeIf { it.exists() }?.readText()?.trim()?.let(Uri::parse) ?: return null
        val granted = context.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
        return uri.takeIf { granted }
    }

    private suspend fun importFrom(tree: Uri): ImportResult {
        val seen = seenFile.takeIf { it.exists() }?.readLines()?.toMutableSet() ?: mutableSetOf()
        val candidates = mutableListOf<Found>()
        walk(tree, DocumentsContract.getTreeDocumentId(tree), "", depth = 0, candidates)
        // Picked a parent folder: only take what's inside a stickers folder, not every image WhatsApp has.
        val inStickerFolders = candidates.filter { it.path.contains("sticker", ignoreCase = true) }
        // Newest first, so if there are more than we keep, it's the old ones that are left out.
        val all = inStickerFolders.ifEmpty { candidates }
        val files = all.filter { it.key !in seen }.sortedByDescending { it.modified }.take(MAX_IMPORT)
        val known = existingNames()
        if (files.size > 50) _progress.value = ImportProgress(0, files.size)
        val counts = try {
            importEach(files, seen, { it.key }, checkpoint = { at ->
                if (_progress.value != null) _progress.value = at
                runCatching { seenFile.writeText(seen.joinToString("\n")) }
                load() // they show up as they come in
            }) { f ->
                val bytes = runCatching { context.contentResolver.openInputStream(f.uri)?.use { it.readBytes() } }.getOrNull()
                bytes?.let { save("whatsapp", "WhatsApp", it, known, f.modified) }
            }
        } finally {
            _progress.value = null
        }
        fun n(r: SaveResult) = counts[r] ?: 0
        // Found counts everything there, so a sync with nothing new reads "already in your library".
        return ImportResult(all.size, n(SaveResult.Added), n(SaveResult.Duplicate) + (all.size - files.size).coerceAtMost(all.size), n(SaveResult.Unreadable))
    }

    private class Found(val path: String, val uri: Uri, val modified: Long) {
        /** Same file, same date: already imported. */
        val key get() = "$uri@$modified"
    }

    /** Lists sticker-looking files under [docId], a few levels deep, skipping folders that can't hold stickers. */
    private fun walk(tree: Uri, docId: String, path: String, depth: Int, out: MutableList<Found>) {
        if (depth > 6 || out.size >= MAX_SCAN) return
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        val dirs = mutableListOf<Pair<String, String>>()
        context.contentResolver.query(children, columns, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                val name = c.getString(1).orEmpty()
                val mime = c.getString(2).orEmpty()
                val size = if (c.isNull(3)) 0L else c.getLong(3)
                val modified = if (c.isNull(4)) 0L else c.getLong(4)
                when {
                    mime == DocumentsContract.Document.MIME_TYPE_DIR -> if (worthSearching(name)) dirs += id to name
                    name.startsWith(".") || size > MAX_STICKER_BYTES -> Unit
                    // A few of WhatsApp's are PNGs; elsewhere a PNG is just a picture.
                    name.endsWith(".webp", true) || mime == "image/webp" || (name.endsWith(".png", true) && path.contains("sticker", true)) ->
                        out += Found(path, DocumentsContract.buildDocumentUriUsingTree(tree, id), modified)
                    '.' !in name -> {
                        // No extension: peek at the header.
                        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                        if (isWebp(uri)) out += Found(path, uri, modified)
                    }
                }
            }
        }
        // Sticker folders first, so they're never crowded out by the cap.
        dirs.sortedBy { !it.second.contains("sticker", ignoreCase = true) }
            .forEach { (id, name) -> walk(tree, id, "$path/$name", depth + 1, out) }
    }

    /**
     * Whether a folder might hold stickers. Skips WhatsApp's big media folders (thousands of photos
     * and videos) and other apps' folders, so picking Android/media or WhatsApp/Media stays quick.
     */
    private fun worthSearching(name: String): Boolean {
        if (name.startsWith(".")) return false
        if (name.contains("sticker", ignoreCase = true)) return true
        if (name.startsWith("com.") || name.startsWith("org.")) return name.startsWith("com.whatsapp")
        return SKIP_FOLDERS.none { name.contains(it, ignoreCase = true) }
    }

    private fun existingNames(): MutableSet<String> =
        root.listFiles { f -> f.isDirectory }.orEmpty().flatMap { dir -> dir.list().orEmpty().toList() }.toMutableSet()

    private fun isWebp(uri: Uri): Boolean = runCatching {
        context.contentResolver.openInputStream(uri)?.use { input ->
            val head = ByteArray(12)
            input.read(head) == 12 && isWebp(head)
        } ?: false
    }.getOrDefault(false)

    /** Imports `.wastickers` / `.zip` packs and loose images. Returns how many stickers were added. */
    suspend fun importFiles(uris: List<Uri>): ImportResult = withContext(Dispatchers.IO) {
        var found = 0
        var added = 0
        var duplicates = 0
        var unreadable = 0
        fun count(r: SaveResult?) {
            found++
            when (r) {
                SaveResult.Added -> added++
                SaveResult.Duplicate -> duplicates++
                else -> unreadable++
            }
        }
        val known = existingNames()
        uris.forEach { uri ->
            val name = uri.displayName(context).orEmpty()
            val mime = context.contentResolver.getType(uri).orEmpty()
            if (name.endsWith(".wastickers", true) || name.endsWith(".zip", true) || mime.contains("zip")) {
                importPack(uri, name.substringBeforeLast('.'), known).forEach(::count)
            } else {
                count(runCatching { save("imported", "Imported", media.read(uri).bytes, known) }.getOrNull())
            }
        }
        load()
        ImportResult(found, added, duplicates, unreadable)
    }

    /** Whether this one is among the stickers you made or saved. [name]: the start of its SHA-256. */
    fun isSaved(name: String): Boolean = SYNCED_PACKS.any { File(File(root, it), "$name.webp").exists() }

    /** Takes a sticker out of the ones you made or saved. */
    suspend fun unsave(name: String) = withContext(Dispatchers.IO) {
        SYNCED_PACKS.map { File(File(root, it), "$name.webp") }.filter { it.exists() }.forEach { delete(it) }
    }

    /** You sent this one: it goes to the front of Recent. */
    suspend fun used(file: File) = withContext(Dispatchers.IO) {
        runCatching { recentFile.writeText(recentFirst(file.nameWithoutExtension, recentNames()).joinToString("\n")) }
        load()
    }

    private val recentFile get() = File(root, ".recent")
    private fun recentNames(): List<String> = recentFile.takeIf { it.exists() }?.readLines().orEmpty()

    /** Saves a sticker that someone sent in a chat, also when it's in a pack you imported. */
    suspend fun saveReceived(file: File): Boolean = withContext(Dispatchers.IO) {
        (save(SAVED_PACK, "Saved", file.readBytes(), synced().mapTo(mutableSetOf()) { it.name }) == SaveResult.Added).also { load(); onChanged() }
    }

    /** Saves a sticker you made (already a 512px WebP) to "My stickers" and returns its file. */
    suspend fun saveMade(webp: ByteArray): File = withContext(Dispatchers.IO) {
        save(MADE_PACK, "My stickers", webp, existingNames())
        load()
        onChanged()
        File(File(root, MADE_PACK), webp.sha256().hex().take(24) + ".webp")
    }

    suspend fun delete(file: File) = withContext(Dispatchers.IO) {
        val syncs = file.parentFile?.name in SYNCED_PACKS
        if (syncs) synchronized(this@StickerStore) { removedFile.appendText(file.nameWithoutExtension + "\n") }
        file.delete()
        file.parentFile?.let(::removeIfEmpty)
        load()
        if (syncs) onChanged()
    }

    private fun removeIfEmpty(pack: File) {
        if (pack.listFiles { f -> f.extension == "webp" }.isNullOrEmpty()) pack.deleteRecursively()
    }

    private suspend fun importPack(uri: Uri, fallbackName: String, known: MutableSet<String>): List<SaveResult> {
        var title = fallbackName.ifBlank { "Pack" }
        val images = mutableListOf<Pair<String, ByteArray>>()
        context.contentResolver.openInputStream(uri)?.use { raw ->
            ZipInputStream(raw).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val entryName = entry.name.substringAfterLast('/')
                    when {
                        entry.isDirectory -> Unit
                        entryName.equals("title.txt", true) -> title = zip.readBytes().decodeToString().trim().take(30).ifBlank { title }
                        entryName.endsWith(".webp", true) || entryName.endsWith(".png", true) && !entryName.contains("tray", true) ->
                            images += entryName to zip.readBytes()
                    }
                    if (images.size >= MAX_IMPORT) break
                }
            }
        } ?: error("Couldn't open that pack")
        require(images.isNotEmpty()) { "No .webp stickers in that pack" }
        val packId = "pack_" + title.toByteArray().sha256().hex().take(8)
        return images.map { (_, bytes) -> save(packId, title, bytes, known) }
    }

    /** [known]: file names already in the library (any pack); updated as stickers are added. [modified]: keep the original date for ordering. */
    private suspend fun save(packId: String, packName: String, bytes: ByteArray, known: MutableSet<String>, modified: Long = 0): SaveResult {
        val sticker = try {
            media.prepareSticker(bytes)
        } catch (e: CancellationException) {
            throw e // stopped, which says nothing about this file
        } catch (e: Exception) {
            return SaveResult.Unreadable
        }
        val name = sticker.sha256().hex().take(24) + ".webp"
        // Already saved, in this pack or any other.
        if (!known.add(name)) return SaveResult.Duplicate
        if (packId in SYNCED_PACKS) forgetRemoved(listOf(name.removeSuffix(".webp")))
        val dir = File(root, packId).apply { mkdirs() }
        File(dir, "name.txt").takeIf { !it.exists() }?.writeText(packName)
        File(dir, name).apply {
            writeBytes(sticker)
            if (modified > 0) setLastModified(modified)
        }
        return SaveResult.Added
    }

    private fun scan(): List<StickerPack> {
        val packs = scanPacks()
        val byName = packs.asReversed().flatMap { it.stickers }.associateBy { it.nameWithoutExtension } // yours over an imported copy
        val recent = recentNames().mapNotNull { byName[it] }
        return if (recent.isEmpty()) packs else listOf(StickerPack(RECENT_PACK, "Recent", recent)) + packs
    }

    private fun scanPacks(): List<StickerPack> =
        root.listFiles { f -> f.isDirectory }.orEmpty()
            .map { dir ->
                StickerPack(
                    id = dir.name,
                    name = File(dir, "name.txt").takeIf { it.exists() }?.readText() ?: dir.name,
                    stickers = dir.listFiles { f -> f.extension == "webp" }.orEmpty().sortedByDescending { it.lastModified() },
                )
            }
            .filter { it.stickers.isNotEmpty() }
            // Your own first, then ones you saved from chats, then the rest by name.
            .sortedBy { when (it.id) { MADE_PACK -> "0"; SAVED_PACK -> "1"; else -> "2" + it.name.lowercase() } }

    companion object {
        private const val MADE_PACK = "mine"
        private const val SAVED_PACK = "saved"
        const val RECENT_PACK = "recent"
        private val SYNCED_PACKS = setOf(MADE_PACK, SAVED_PACK)
        private const val MAX_IMPORT = 6000
        private const val MAX_SCAN = 6000

        /** WhatsApp folders that never hold stickers. */
        private val SKIP_FOLDERS = listOf(
            "Images", "Video", "Audio", "Voice Notes", "Documents", "Animated Gifs", "Profile Photos",
            "Backups", "Databases", "Wallpaper", "Statuses", "Calls", "Bug Report",
        )
        private const val MAX_STICKER_BYTES = 1_500_000L

        /** "RIFF....WEBP" */
        fun isWebp(head: ByteArray): Boolean =
            head.size >= 12 && String(head, 0, 4, Charsets.US_ASCII) == "RIFF" && String(head, 8, 4, Charsets.US_ASCII) == "WEBP"

        /**
         * Where the folder picker opens: Android/media, which holds WhatsApp's and WhatsApp Business's
         * sticker folders. One "Use this folder" there covers both.
         */
        val WHATSAPP_STICKERS_URI: Uri = DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents",
            "primary:Android/media",
        )
    }
}
