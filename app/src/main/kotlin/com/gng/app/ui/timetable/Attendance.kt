package com.gng.app.ui.timetable

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.gng.app.data.Attended
import com.gng.app.data.AttendanceSubject
import com.gng.app.data.SubjectAttendance
import com.gng.app.data.TodayData
import com.gng.app.data.TimetableSlot
import com.gng.app.data.IST
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.icons.GngIcons
import com.gng.core.AttendanceCount
import com.gng.core.Today
import com.gng.core.hhmm
import java.time.Instant
import java.time.LocalDateTime

/** Went, Missed or Off for one class. Tapping the picked one takes it back. */
@Composable
fun MarkChips(status: String?, onMark: (String?) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(Attended.WENT to "Went", Attended.MISSED to "Missed", Attended.CANCELLED to "Cancelled").forEach { (value, label) ->
            FilterChip(selected = status == value, onClick = { onMark(if (status == value) null else value) }, label = { Text(label) })
        }
    }
}

/** Every subject: the percentage, and how many you can still skip. */
@Composable
fun AttendanceList(subjects: List<SubjectAttendance>, onSave: (AttendanceSubject) -> Unit, onStartOver: () -> Unit, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    var editing by remember { mutableStateOf<SubjectAttendance?>(null) }
    var confirming by remember { mutableStateOf(false) }
    if (subjects.isEmpty()) {
        EmptyState(GngIcons.School, "No subjects yet", "Add your classes first. Then mark each one Went or Missed, and gng does the maths.", modifier)
        return
    }
    LazyColumn(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Text("Only you can see this. Tap a subject to add what you'd attended before.", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
        }
        items(subjects, key = { it.subject.lowercase() }) { s ->
            val low = s.count.total > 0 && !s.count.onTrack
            Card(
                onClick = { editing = s }, shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = if (low) scheme.errorContainer else scheme.surfaceContainer, contentColor = if (low) scheme.onErrorContainer else scheme.onSurface),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(s.subject, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        Text(s.count.percent?.let { "$it%" } ?: "–", style = MaterialTheme.typography.titleLarge)
                    }
                    LinearProgressIndicator(
                        progress = { (s.count.percent ?: 0) / 100f }, color = if (low) scheme.error else scheme.primary,
                        trackColor = if (low) scheme.onErrorContainer.copy(alpha = 0.15f) else scheme.surfaceContainerHighest,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    )
                    Row {
                        Text(s.count.advice, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                        if (s.count.total > 0) Text("${s.count.went} of ${s.count.total}", style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
        item {
            TextButton(onClick = { confirming = true }) { Text("Start a new semester") }
            Spacer(Modifier.height(96.dp))
        }
    }
    editing?.let { s -> SubjectSheet(s, onDismiss = { editing = null }) { editing = null; onSave(it) } }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Start a new semester?") },
            text = { Text("All your attendance goes back to zero, and it can't be undone. Your classes stay.") },
            confirmButton = { TextButton(onClick = { confirming = false; onStartOver() }) { Text("Clear attendance") } },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun SubjectSheet(s: SubjectAttendance, onDismiss: () -> Unit, onSave: (AttendanceSubject) -> Unit) {
    var went by remember { mutableStateOf(s.settings.wentBefore.takeIf { s.settings.totalBefore > 0 }?.toString().orEmpty()) }
    var total by remember { mutableStateOf(s.settings.totalBefore.takeIf { it > 0 }?.toString().orEmpty()) }
    var target by remember { mutableIntStateOf(s.settings.target) }
    val w = went.toIntOrNull() ?: 0
    val t = total.toIntOrNull() ?: 0
    val valid = w <= t && t <= 500
    GngSheet(title = s.subject, onDismiss = onDismiss) {
        Text("Before you started marking here", style = MaterialTheme.typography.labelLarge)
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val numbers = KeyboardOptions(keyboardType = KeyboardType.Number)
            OutlinedTextField(went, { went = it.filter(Char::isDigit).take(3) }, label = { Text("Attended") }, singleLine = true, keyboardOptions = numbers, isError = !valid, modifier = Modifier.weight(1f))
            OutlinedTextField(total, { total = it.filter(Char::isDigit).take(3) }, label = { Text("Out of") }, singleLine = true, keyboardOptions = numbers, isError = !valid, modifier = Modifier.weight(1f))
        }
        if (!valid) Text("You can't have attended more classes than there were.", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.height(20.dp))
        Text("You need $target%", style = MaterialTheme.typography.labelLarge)
        Slider(target.toFloat(), { target = (it / 5).toInt() * 5 }, valueRange = 50f..100f, steps = 9)
        if (valid) {
            val marked = s.count.went - s.settings.wentBefore
            val counted = s.count.total - s.settings.totalBefore
            Text(AttendanceCount(w + marked, t + counted, target).advice, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.height(20.dp))
        Button(enabled = valid, onClick = { onSave(AttendanceSubject(s.settings.subject, w, t, target)) }, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Save") }
    }
}

/** On top of the chat list on days with classes: what's next, and one tap to say you went. */
@Composable
fun TodayCard(data: TodayData, instant: Instant, onOpen: () -> Unit, onMark: (TimetableSlot, String) -> Unit, modifier: Modifier = Modifier) {
    val now = LocalDateTime.ofInstant(instant, IST)
    val current = data.current(now)
    val unmarked = data.toMark(now)
    if (current == null && unmarked == null) return
    val scheme = MaterialTheme.colorScheme
    Card(
        onClick = onOpen, shape = MaterialTheme.shapes.large, modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = scheme.surfaceContainer),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            if (current != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    GngIcon(GngIcons.School, null, tint = scheme.primary)
                    Column(Modifier.padding(start = 14.dp).weight(1f)) {
                        Text(listOfNotNull(current.subject, current.room).joinToString(" · "), style = MaterialTheme.typography.titleSmall)
                        Text(Today.whenLabel(current, now), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                    }
                }
            }
            if (unmarked != null) {
                Row(Modifier.padding(top = if (current != null) 8.dp else 0.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Went to ${unmarked.subject} at ${unmarked.startTime.hhmm()}?", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                    Button(onClick = { onMark(unmarked, Attended.WENT) }) { Text("Yes") }
                    FilledTonalButton(onClick = { onMark(unmarked, Attended.MISSED) }) { Text("No") }
                }
            }
        }
    }
}
