package com.gng.app.ui.chat

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.gng.app.data.MediaRef
import com.gng.app.data.MediaRepository

/** Saves to the gallery with [save], after asking for permission where Android wants that (up to Android 9). [say] gets a refusal. */
@Composable
fun rememberGallerySaver(say: (String) -> Unit, save: (MediaRef) -> Unit): (MediaRef) -> Unit {
    val context = LocalContext.current
    var waiting by remember { mutableStateOf<MediaRef?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) waiting?.let(save) else say(MediaRepository.ALLOW_STORAGE)
        waiting = null
    }
    return { ref ->
        if (MediaRepository.needsStoragePermission(context)) { waiting = ref; ask.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE) } else save(ref)
    }
}
