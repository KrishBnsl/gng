package com.gng.app.ui.camera

import android.net.Uri
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil3.compose.AsyncImage
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.icons.GngIcons
import com.gng.app.ui.theme.LocalChatColor
import com.gng.app.ui.tide.Motion
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.hypot

private val Glass = Color.Black.copy(alpha = 0.45f)

/** A circle of [part] of the screen, growing from [from]. */
private class Opening(private val part: Float, private val from: Offset) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        if (part >= 1f) return Outline.Rectangle(Rect(Offset.Zero, size))
        val r = hypot(maxOf(from.x, size.width - from.x), maxOf(from.y, size.height - from.y)) * part.coerceAtLeast(0.001f)
        return Outline.Generic(Path().apply { addOval(Rect(from, r)) })
    }
}

/**
 * gng's camera. It opens as a circle out of the button you tapped. Take one, look at it, say something, send it.
 * [to]: who it's for, or null to choose after.
 */
@Composable
fun GngCamera(to: String?, fromDock: Boolean, onDismiss: () -> Unit, onSend: (Uri, caption: String, once: Boolean) -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnBackPress = false)) {
        val view = LocalView.current
        DisposableEffect(view) {
            (view.parent as? DialogWindowProvider)?.window?.apply { setDimAmount(0f); setWindowAnimations(0); clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND) }
            onDispose { }
        }
        val scope = rememberCoroutineScope()
        val open = remember { Animatable(0f) }
        LaunchedEffect(Unit) { open.animateTo(1f, tween(420, easing = androidx.compose.animation.core.CubicBezierEasing(0.3f, 0.8f, 0.2f, 1f))) }
        fun shut(then: () -> Unit) { scope.launch { open.animateTo(0f, tween(260)); then() } }
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                clip = true
                val y = size.height - 62.dp.toPx() - 24.dp.toPx()
                shape = Opening(open.value, Offset(if (fromDock) size.width / 2 else size.width - 93.dp.toPx(), y))
            }.background(Color.Black),
        ) { CameraBody(to, onClose = { shut(onDismiss) }, onSend) }
    }
}

@Composable
private fun CameraBody(to: String?, onClose: () -> Unit, onSend: (Uri, String, Boolean) -> Unit) {
    val context = LocalContext.current
    var taken by rememberSaveable { mutableStateOf<String?>(null) }
    var caption by rememberSaveable { mutableStateOf("") }
    var once by rememberSaveable { mutableStateOf(false) }
    fun forget() { taken?.let { runCatching { context.contentResolver.delete(Uri.parse(it), null, null) } }; taken = null }
    BackHandler { if (taken != null) forget() else onClose() }
    // Whatever wasn't sent (or was, from home) goes after a day.
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) { File(context.cacheDir, "shared").listFiles { f -> f.name.startsWith("camera-") && System.currentTimeMillis() - f.lastModified() > 86_400_000 }?.forEach { it.delete() } }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
        val shot = taken
        AnimatedContent(shot, transitionSpec = { fadeIn(tween(160)) togetherWith fadeOut(tween(160)) }, label = "camera", modifier = Modifier.weight(1f)) { photo ->
            if (photo == null) Finder(onClose) { taken = it.toString() }
            else Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).padding(horizontal = 10.dp).fillMaxWidth().clip(RoundedCornerShape(34.dp)).background(Color(0xFF161413))) {
                    AsyncImage(Uri.parse(photo), "Your photo", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
                    Row(Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        GlassButton(GngIcons.Close, "Close the camera", { forget(); onClose() })
                        Surface(
                            onClick = { once = !once }, color = if (once) Color.White else Glass, contentColor = if (once) Color.Black else Color.White, shape = CircleShape,
                            modifier = Modifier.semantics { selected = once },
                        ) {
                            Row(Modifier.height(48.dp).padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                                GngIcon(if (once) GngIcons.Check else GngIcons.Timer, null, size = 19.dp)
                                Text("View once", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 8.dp))
                            }
                        }
                    }
                    BasicTextField(
                        caption, { caption = it.take(1000) }, maxLines = 3, cursorBrush = SolidColor(Color.White),
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = Color.White), keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(14.dp),
                        decorationBox = { field ->
                            Box(Modifier.fillMaxWidth().background(Glass, RoundedCornerShape(26.dp)).padding(horizontal = 20.dp, vertical = 16.dp)) {
                                if (caption.isEmpty()) Text("Add a caption", style = MaterialTheme.typography.bodyLarge, color = Color.White.copy(alpha = 0.8f))
                                field()
                            }
                        },
                    )
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Surface(onClick = ::forget, color = Color(0xFF2B2826), contentColor = Color.White, shape = CircleShape) {
                        Box(Modifier.height(60.dp).padding(horizontal = 26.dp), contentAlignment = Alignment.Center) { Text("Retake", style = MaterialTheme.typography.titleMedium) }
                    }
                    val color = LocalChatColor.current
                    Surface(
                        onClick = { onSend(Uri.parse(photo), caption.trim(), once) }, color = if (to == null) Color.White else color.color, contentColor = if (to == null) Color.Black else color.ink,
                        shape = CircleShape, modifier = Modifier.weight(1f),
                    ) {
                        Row(Modifier.height(60.dp).padding(horizontal = 20.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                            Text(to ?: "Send to", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            Spacer(Modifier.width(10.dp))
                            GngIcon(if (to == null) GngIcons.ArrowForward else GngIcons.Send, if (to == null) null else "Send", size = 22.dp)
                        }
                    }
                }
            }
        }
    }
}

/** What the camera sees, and the shutter. */
@Composable
private fun Finder(onClose: () -> Unit, onTaken: (Uri) -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    var front by rememberSaveable { mutableStateOf(false) }
    var flash by rememberSaveable { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val controller = remember { LifecycleCameraController(context).apply { setEnabledUseCases(CameraController.IMAGE_CAPTURE); imageCaptureMode = ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY } }
    DisposableEffect(controller, lifecycle) {
        runCatching { controller.bindToLifecycle(lifecycle) }.onFailure { problem = "The camera isn't available right now" }
        val ready = controller.initializationFuture
        ready.addListener({ if (runCatching { ready.get(); controller.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) || controller.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) }.getOrDefault(false).not()) problem = "The camera isn't available right now" }, ContextCompat.getMainExecutor(context))
        // Off as soon as this is gone: nobody should wonder about the green dot.
        onDispose { controller.unbind() }
    }
    LaunchedEffect(front) { runCatching { controller.cameraSelector = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA }.onFailure { front = false } }
    LaunchedEffect(flash) { controller.imageCaptureFlashMode = if (flash) ImageCapture.FLASH_MODE_ON else ImageCapture.FLASH_MODE_OFF }

    fun take() {
        if (busy) return
        busy = true
        val file = File(File(context.cacheDir, "shared").apply { mkdirs() }, "camera-${System.currentTimeMillis()}.jpg")
        val options = ImageCapture.OutputFileOptions.Builder(file).setMetadata(ImageCapture.Metadata().apply { isReversedHorizontal = false }).build()
        runCatching {
            controller.takePicture(options, ContextCompat.getMainExecutor(context), object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(out: ImageCapture.OutputFileResults) { busy = false; onTaken(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)) }
                override fun onError(e: ImageCaptureException) { busy = false; file.delete(); problem = "That photo didn't work. Try again." }
            })
        }.onFailure { busy = false; problem = "The camera isn't ready yet" }
    }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).padding(horizontal = 10.dp).fillMaxWidth().clip(RoundedCornerShape(34.dp)).background(Color(0xFF161413))) {
            AndroidView(
                factory = { PreviewView(it).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FILL_CENTER; this.controller = controller } },
                modifier = Modifier.fillMaxSize(),
            )
            GlassButton(GngIcons.Close, "Close the camera", onClose, Modifier.padding(14.dp))
            problem?.let { Text(it, color = Color.White, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center, modifier = Modifier.align(Alignment.Center).padding(32.dp).background(Glass, RoundedCornerShape(20.dp)).padding(16.dp)) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 34.dp, vertical = 20.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            GlassButton(if (flash) GngIcons.FlashOn else GngIcons.FlashOff, if (flash) "Flash is on" else "Flash is off", { flash = !flash }, lit = flash)
            val press = remember { MutableInteractionSource() }
            val down by press.collectIsPressedAsState()
            val squeeze by animateFloatAsState(if (down || busy) 0.84f else 1f, Motion.snap(), label = "shutter")
            Box(
                Modifier.size(84.dp).border(4.dp, Color.White, CircleShape).clickable(press, null, onClick = ::take).semantics { contentDescription = "Take photo" }.padding(9.dp)
                    .graphicsLayer { scaleX = squeeze; scaleY = squeeze }.background(Color.White, CircleShape),
            )
            val turn by animateFloatAsState(if (front) 180f else 0f, Motion.travel(), label = "flip")
            GlassButton(GngIcons.Cameraswitch, "Other camera", { front = !front }, turned = turn)
        }
    }
}

@Composable
private fun GlassButton(icon: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, lit: Boolean = false, turned: Float = 0f) {
    Surface(onClick = onClick, color = if (lit) Color.White else Glass.compositeOverDark(), contentColor = if (lit) Color.Black else Color.White, shape = CircleShape, modifier = modifier.size(50.dp)) {
        Box(contentAlignment = Alignment.Center) { GngIcon(icon, label, modifier = Modifier.graphicsLayer { rotationY = turned }) }
    }
}

/** Glass over the picture; a dark grey where there's only black behind it. */
private fun Color.compositeOverDark() = Color(0xFF2B2826).copy(alpha = 0.8f)
