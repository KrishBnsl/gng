package com.gng.app.ui.backup

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.gng.app.container
import com.gng.app.crypto.BackupState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.TonalIcon
import com.gng.app.ui.friendly
import com.gng.app.ui.icons.GngIcons
import com.gng.core.RecoveryCodes
import kotlinx.coroutines.launch

/** From Settings: make a recovery code, make a new one, or turn the backup off. */
@Composable
fun BackupSheet(userId: String, state: BackupState, onChanged: (BackupState) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val backup = context.container.backup
    val scope = rememberCoroutineScope()
    var code by rememberSaveable { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    fun run(block: suspend () -> Unit) {
        busy = true; error = null
        scope.launch { runCatching { block() }.onFailure { error = it.friendly() }; busy = false }
    }

    GngSheet(title = "Chat backup", onDismiss = onDismiss) {
        val made = code
        if (made != null) {
            Text("This is your recovery code. Keep it somewhere that isn't this phone: a password manager, or on paper.", style = MaterialTheme.typography.bodyLarge)
            Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp)) {
                SelectionContainer {
                    // Three groups, then two, so it's easy to copy onto paper.
                    Text(
                        made.split("-").chunked(3).joinToString("\n") { it.joinToString(" - ") }, fontFamily = FontFamily.Monospace,
                        style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center, modifier = Modifier.padding(20.dp),
                    )
                }
            }
            Text("It's shown only once, and nobody can look it up for you. Anyone who has it and your password can read your chats.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(20.dp))
            OutlinedButton(onClick = { copy(context, made) }, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Copy the code") }
            Spacer(Modifier.height(8.dp))
            Button(onClick = onDismiss, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("I've saved it") }
            return@GngSheet
        }
        Text(
            when (state) {
                BackupState.Off -> "Lost or changed your phone? With a recovery code, your chats and stickers open on the new one straight away. Without it, you wait until a friend's phone shares the chats with you again, and your synced stickers are gone."
                BackupState.On -> "Your backup is on. On a new phone, log in and type your recovery code. If you've lost the code, make a new one; the old one stops working."
                BackupState.Outdated -> "Your recovery code is for a phone you used before, so it won't bring back your chats. Make a new one for this phone."
            },
            style = MaterialTheme.typography.bodyLarge,
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 12.dp)) }
        Spacer(Modifier.height(20.dp))
        Button(enabled = !busy, onClick = { run { code = backup.create(userId); onChanged(BackupState.On) } }, modifier = Modifier.fillMaxWidth().height(52.dp)) {
            Text(if (state == BackupState.Off) "Make a recovery code" else "Make a new code")
        }
        if (state != BackupState.Off) {
            Spacer(Modifier.height(8.dp))
            TextButton(enabled = !busy, onClick = { sure = true }, modifier = Modifier.fillMaxWidth()) { Text("Turn off backup") }
        }
    }
    if (sure) {
        AlertDialog(
            onDismissRequest = { sure = false }, title = { Text("Turn off backup?") }, text = { Text("Your recovery code stops working.") },
            confirmButton = { TextButton(onClick = { sure = false; run { backup.remove(userId); onChanged(BackupState.Off); onDismiss() } }) { Text("Turn off") } },
            dismissButton = { TextButton(onClick = { sure = false }) { Text("Cancel") } },
        )
    }
}

private fun copy(context: Context, code: String) {
    val clip = ClipData.newPlainText("gng recovery code", code)
    // Android 13 and up shows what was copied; not this.
    if (Build.VERSION.SDK_INT >= 33) clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}

/** First login on a new phone, when the account has a backup. */
@Composable
fun RestoreScreen(name: String, onRestore: suspend (String) -> Boolean, onSkip: () -> Unit) {
    val scope = rememberCoroutineScope()
    var code by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        TonalIcon(GngIcons.Key, size = 64.dp)
        Text("Welcome back, $name", style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 20.dp))
        Text(
            "Type your recovery code to open your chats and stickers on this phone.",
            style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp, bottom = 24.dp),
        )
        OutlinedTextField(
            code, { code = it.take(40); error = null }, label = { Text("Recovery code") }, isError = error != null, supportingText = error?.let { { Text(it) } },
            leadingIcon = { GngIcon(GngIcons.Key, null) }, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(16.dp))
        Button(
            enabled = !busy && code.isNotBlank(), modifier = Modifier.fillMaxWidth().height(52.dp),
            onClick = {
                if (RecoveryCodes.normalize(code) == null) { error = "A code has ${RecoveryCodes.LENGTH} letters and numbers"; return@Button }
                busy = true
                scope.launch {
                    runCatching { onRestore(code) }.onSuccess { if (!it) error = "That's not the right code" }.onFailure { error = it.friendly() }
                    busy = false
                }
            },
        ) { Text("Restore my chats") }
        TextButton(enabled = !busy, onClick = { sure = true }, modifier = Modifier.padding(top = 8.dp)) { Text("I don't have the code") }
    }
    if (sure) {
        AlertDialog(
            onDismissRequest = { sure = false }, title = { Text("Continue without the code?") },
            text = { Text("Your chats come back once a friend in each of them opens gng. Your synced stickers can't be opened any more, browsers you linked have to be linked again, and this recovery code stops working.") },
            confirmButton = { TextButton(onClick = { sure = false; onSkip() }) { Text("Continue") } },
            dismissButton = { TextButton(onClick = { sure = false }) { Text("Back") } },
        )
    }
}
