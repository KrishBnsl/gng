package com.gng.app.ui.tide

import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gng.app.data.CodeCheck
import com.gng.app.data.CodeLock
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.ChatColor
import com.gng.app.ui.theme.LocalTide
import com.gng.app.ui.theme.NameFont
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** "Hide Riya?": what happens, how to get back in, and whether it may still make a sound. */
@Composable
fun HidePanel(name: String, color: ChatColor, needsCode: Boolean, onHide: (quiet: Boolean) -> Unit) {
    val tide = LocalTide.current
    var quiet by remember { mutableStateOf(true) }
    PanelTitle("Hide $name?")
    Column(Modifier.padding(horizontal = 6.dp)) {
        Text("It disappears from your chats, search, sharing and notifications. To see it, hold the gng logo, then use your fingerprint or code.", style = MaterialTheme.typography.bodyLarge)
        Text("They won't know, and messages still arrive.", style = MaterialTheme.typography.bodyLarge, color = tide.dockMuted, modifier = Modifier.padding(top = 10.dp))
    }
    Spacer(Modifier.height(16.dp))
    Surface(onClick = { quiet = !quiet }, color = tide.dockTile, contentColor = tide.dockInk, shape = RoundedCornerShape(24.dp), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 18.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("No notifications or calls", style = MaterialTheme.typography.titleSmall)
                Text("Off: just \u201cNew message\u201d, no name", style = MaterialTheme.typography.bodySmall, color = tide.dockMuted)
            }
            Switch(quiet, null, colors = SwitchDefaults.colors(checkedTrackColor = color.color, checkedThumbColor = color.ink, checkedBorderColor = Color.Transparent))
        }
    }
    Spacer(Modifier.height(10.dp))
    Surface(onClick = { onHide(quiet) }, color = color.color, contentColor = color.ink, shape = CircleShape, modifier = Modifier.fillMaxWidth()) {
        Box(Modifier.height(60.dp), contentAlignment = Alignment.Center) { Text(if (needsCode) "Choose a code" else "Hide chat", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold) }
    }
}

/** The same whether or not anything is hidden. */
@Composable
fun UnlockPanel(onTry: suspend (String) -> CodeCheck, onRecognised: () -> Unit, onPassword: suspend (String) -> Boolean) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var code by remember { mutableStateOf("") }
    var say by remember { mutableStateOf("Fingerprint, face or your code") }
    var wrong by remember { mutableIntStateOf(0) }
    var waiting by remember { mutableLongStateOf(0L) }
    var checking by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf(false) }
    LaunchedEffect(waiting) {
        while (waiting > 0) { say = "Too many tries. Wait ${if (waiting > 90) "${(waiting + 59) / 60} min" else "$waiting s"}."; delay(1_000); waiting-- }
    }
    val recognise = remember(context) { recogniser(context, onRecognised) }
    LaunchedEffect(Unit) { delay(350); recognise?.invoke() }

    CodePad(
        "Hidden chats", say, code, wrong, enabled = !checking && waiting <= 0,
        onCode = { next ->
            code = next
            if (next.length == CodeLock.LENGTH) {
                checking = true
                scope.launch {
                    when (val r = onTry(next)) {
                        CodeCheck.Right -> Unit
                        CodeCheck.Wrong -> { say = "Wrong code. Try again."; wrong++ }
                        is CodeCheck.Wait -> { wrong++; waiting = r.seconds }
                    }
                    code = ""
                    checking = false
                }
            }
        },
        onRecognise = recognise,
    )
    TextButton(onClick = { password = true }, modifier = Modifier.fillMaxWidth().padding(top = 2.dp)) { Text("Forgot the code?", color = LocalTide.current.dockMuted) }

    if (password) {
        var typed by remember { mutableStateOf("") }
        var bad by remember { mutableStateOf(false) }
        var busy by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { password = false },
            title = { Text("Your gng password") },
            text = {
                Column {
                    Text("The one you log in with. You can pick a new code after.")
                    OutlinedTextField(
                        typed, { typed = it; bad = false }, label = { Text("Password") }, singleLine = true, isError = bad,
                        supportingText = if (bad) ({ Text("That's not it, or there's no internet.") }) else null,
                        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                }
            },
            confirmButton = { TextButton(enabled = typed.isNotEmpty() && !busy, onClick = { busy = true; scope.launch { if (onPassword(typed)) password = false else bad = true; busy = false } }) { Text("Open") } },
            dismissButton = { TextButton(onClick = { password = false }) { Text("Cancel") } },
        )
    }
}

/** Pick a code, twice. */
@Composable
fun NewCodePanel(onDone: (String) -> Unit) {
    var first by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var wrong by remember { mutableIntStateOf(0) }
    var say by remember { mutableStateOf("For when your fingerprint won't do. Don't use your phone's PIN.") }
    val scope = rememberCoroutineScope()
    CodePad(if (first == null) "Choose a code" else "Once more", say, code, wrong, enabled = code.length < CodeLock.LENGTH, onCode = { next ->
        code = next
        if (next.length == CodeLock.LENGTH) scope.launch {
            delay(160)
            when (first) {
                null -> { first = next; say = "Enter the same code again" }
                next -> onDone(next)
                else -> { first = null; wrong++; say = "Those weren't the same. Start again." }
            }
            code = ""
        }
    })
}

@Composable
private fun CodePad(title: String, say: String, code: String, wrong: Int, enabled: Boolean, onCode: (String) -> Unit, onRecognise: (() -> Unit)? = null) {
    val tide = LocalTide.current
    val shake = remember { Animatable(0f) }
    LaunchedEffect(wrong) { if (wrong > 0) shake.animateTo(0f, spring(0.25f, 900f), initialVelocity = 2600f) }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.headlineMedium)
        Text(say, style = MaterialTheme.typography.bodyMedium, color = tide.dockMuted, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 6.dp, start = 12.dp, end = 12.dp).semantics { liveRegion = LiveRegionMode.Polite })
        Row(
            Modifier.padding(vertical = 18.dp).graphicsLayer { translationX = shake.value }.semantics { contentDescription = "${code.length} of ${CodeLock.LENGTH} entered" },
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            repeat(CodeLock.LENGTH) { i -> Box(Modifier.size(14.dp).border(2.dp, tide.dockInk, CircleShape).background(if (i < code.length) tide.dockInk else Color.Transparent, CircleShape)) }
        }
        fun type(d: String) { if (enabled && code.length < CodeLock.LENGTH) onCode(code + d) }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("123", "456", "789").forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { row.forEach { d -> PadKey(Modifier.weight(1f), { type("$d") }) { Digit("$d") } } }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (onRecognise != null) PadKey(Modifier.weight(1f), onRecognise, tide.camera, tide.cameraInk) { GngIcon(GngIcons.Fingerprint, "Use fingerprint or face", size = 30.dp) } else Spacer(Modifier.weight(1f))
                PadKey(Modifier.weight(1f), { type("0") }) { Digit("0") }
                PadKey(Modifier.weight(1f), { if (enabled) onCode(code.dropLast(1)) }, Color.Transparent) { GngIcon(GngIcons.Backspace, "Delete") }
            }
        }
    }
}

@Composable
private fun Digit(d: String) = Text(d, fontFamily = NameFont, fontWeight = FontWeight.ExtraBold, fontSize = 25.sp)

@Composable
private fun PadKey(modifier: Modifier, onClick: () -> Unit, color: Color = LocalTide.current.dockTile, ink: Color = LocalTide.current.dockInk, content: @Composable () -> Unit) {
    Surface(onClick = onClick, color = color, contentColor = ink, shape = CircleShape, modifier = modifier) { Box(Modifier.height(58.dp), contentAlignment = Alignment.Center) { content() } }
}

/** Asks for a fingerprint or face, if this phone has one set up. */
private fun recogniser(context: android.content.Context, onRecognised: () -> Unit): (() -> Unit)? {
    if (Build.VERSION.SDK_INT < 29) return null
    val manager = context.getSystemService(android.hardware.biometrics.BiometricManager::class.java) ?: return null
    @Suppress("DEPRECATION")
    val able = if (Build.VERSION.SDK_INT >= 30) manager.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK) else manager.canAuthenticate()
    if (able != android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS) return null
    return {
        runCatching {
            BiometricPrompt.Builder(context).setTitle("gng")
                .apply { if (Build.VERSION.SDK_INT >= 30) setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK) }
                .setNegativeButton("Use the code", context.mainExecutor) { _, _ -> }
                .setConfirmationRequired(false)
                .build()
                .authenticate(CancellationSignal(), context.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) = onRecognised()
                })
        }
    }
}
