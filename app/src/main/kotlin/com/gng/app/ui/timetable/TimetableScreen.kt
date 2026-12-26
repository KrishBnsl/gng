package com.gng.app.ui.timetable

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.gng.app.data.AttendanceSubject
import com.gng.app.data.IST
import com.gng.app.data.TodayData
import com.gng.app.data.TodayStore
import com.gng.app.data.attendanceBySubject
import com.gng.app.ui.components.Choice
import com.gng.app.ui.components.SegmentedChoice
import com.gng.app.data.NewTimetableSlot
import com.gng.app.data.Profile
import com.gng.app.data.TimetableRepository
import com.gng.app.data.TimetableSlot
import com.gng.app.ui.components.EmptyState
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.GngTimePickerDialog
import com.gng.app.ui.components.InfoChip
import com.gng.app.ui.friendly
import com.gng.app.widget.rememberAddWidget
import com.gng.app.ui.gngViewModel
import com.gng.app.ui.icons.GngIcons
import com.gng.core.hhmm
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale

class TimetableViewModel(private val repo: TimetableRepository, private val today: TodayStore, private val myId: String) : ViewModel() {
    val data = today.state

    var slots by mutableStateOf<List<TimetableSlot>>(emptyList())
        private set
    var error by mutableStateOf<String?>(null)
        private set

    init {
        refresh()
    }

    fun dismissError() { error = null }

    private fun refresh() = viewModelScope.launch {
        today.load()?.let { if (slots.isEmpty()) slots = it.slots }
        runCatching { slots = repo.forUsers(listOf(myId)) }.onFailure { error = it.friendly() }
        runCatching { today.refresh() }
    }

    fun mark(day: LocalDate, slot: TimetableSlot, status: String?) = viewModelScope.launch {
        runCatching { today.mark(day, slot, status) }.onFailure { error = it.friendly() }
    }

    fun save(subject: AttendanceSubject) = viewModelScope.launch { runCatching { today.setSubject(subject) }.onFailure { error = it.friendly() } }
    fun startOver() = viewModelScope.launch { runCatching { today.startOver() }.onFailure { error = it.friendly() } }

    fun add(slot: NewTimetableSlot) = viewModelScope.launch {
        runCatching { repo.add(slot) }.onSuccess { refresh() }.onFailure { error = it.friendly() }
    }

    fun remove(id: String) = viewModelScope.launch {
        runCatching { repo.remove(id) }.onSuccess { refresh() }.onFailure { error = it.friendly() }
    }
}

@Composable
fun TimetableScreen(me: Profile, onBack: () -> Unit) {
    val vm = gngViewModel { TimetableViewModel(it.timetable, it.today, me.id) }
    val data by vm.data.collectAsStateWithLifecycle()
    TimetableContent(
        vm.slots, vm.error, vm::dismissError, vm::add, vm::remove, onBack, data = data ?: TodayData(me.id),
        onMark = vm::mark, onSaveSubject = vm::save, onStartOver = vm::startOver, onAddWidget = rememberAddWidget(),
    )
}

private val WEEKDAYS = DayOfWeek.entries.take(6) // DTU runs Mon to Sat

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimetableContent(
    slots: List<TimetableSlot>,
    error: String?,
    onDismissError: () -> Unit,
    onAdd: (NewTimetableSlot) -> Unit,
    onRemove: (String) -> Unit,
    onBack: () -> Unit,
    initialDay: DayOfWeek = LocalDate.now(IST).dayOfWeek.let { if (it == DayOfWeek.SUNDAY) DayOfWeek.MONDAY else it },
    data: TodayData = TodayData(""),
    onMark: (LocalDate, TimetableSlot, String?) -> Unit = { _, _, _ -> },
    onSaveSubject: (AttendanceSubject) -> Unit = {},
    onStartOver: () -> Unit = {},
    /** Puts the Today widget on the home screen; null if it's there already or the phone can't. */
    onAddWidget: (() -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    var day by rememberSaveable { mutableStateOf(initialDay) }
    var adding by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    var attendance by rememberSaveable { mutableStateOf(false) }
    val todays = slots.filter { it.day == day.value }.sortedBy { it.starts }
    // This week's date for the chosen day; what hasn't happened yet can't be marked.
    val now = LocalDateTime.now(IST)
    val date = now.toLocalDate().with(day)

    LaunchedEffect(error) {
        if (error != null) {
            snackbar.showSnackbar(error)
            onDismissError()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text("My classes") },
                navigationIcon = { IconButton(onClick = onBack) { GngIcon(GngIcons.ArrowBack, "Back") } },
                actions = { onAddWidget?.let { add -> TextButton(onClick = add) { Text("Add widget") } } },
            )
        },
        floatingActionButton = {
            if (!attendance) ExtendedFloatingActionButton(
                onClick = { adding = true },
                icon = { GngIcon(GngIcons.Add, "Add class") },
                text = { Text("Add class") },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp)) {
            SegmentedChoice(
                choices = listOf(Choice(false, "Classes"), Choice(true, "Attendance")), selected = attendance,
                onSelect = { attendance = it }, checkIcon = GngIcons.Check, modifier = Modifier.padding(bottom = 12.dp),
            )
            if (attendance) {
                AttendanceList(remember(slots, data) { attendanceBySubject(slots, data.marks, data.subjects) }, onSaveSubject, onStartOver)
                return@Column
            }
            Text(
                "Your gang uses this to see when you're free and to find a lunch slot that works for everyone.",
                style = MaterialTheme.typography.bodyMedium,
                color = scheme.onSurfaceVariant,
            )
            val days = rememberScrollState()
            // Today might be off the end of the row.
            LaunchedEffect(days.maxValue) { if (day.value >= 5 && days.maxValue in 1..<Int.MAX_VALUE) days.scrollTo(days.maxValue) }
            Row(
                Modifier.horizontalScroll(days).padding(vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                WEEKDAYS.forEach { d ->
                    val count = slots.count { it.day == d.value }
                    FilterChip(
                        selected = day == d, onClick = { day = d },
                        label = { Text(d.getDisplayName(TextStyle.SHORT, Locale.ENGLISH) + if (count > 0) " · $count" else "") },
                    )
                }
            }
            if (todays.isEmpty()) {
                EmptyState(
                    GngIcons.EventBusy, "No classes on ${day.getDisplayName(TextStyle.FULL, Locale.ENGLISH)}",
                    "A free day? Tap Add class if that's wrong.",
                )
            }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(todays, key = { it.id }) { s ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = scheme.surfaceContainer),
                        shape = MaterialTheme.shapes.large,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = if (date.atTime(s.startTime).isAfter(now)) 16.dp else 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(
                                Modifier.width(72.dp),
                                horizontalAlignment = Alignment.Start,
                            ) {
                                Text(s.startTime.hhmm(), style = MaterialTheme.typography.titleSmall)
                                Text(s.endTime.hhmm(), style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
                            }
                            Column(Modifier.weight(1f)) {
                                Text(s.subject, style = MaterialTheme.typography.titleMedium)
                                s.room?.let {
                                    Spacer(Modifier.height(6.dp))
                                    InfoChip(it, icon = GngIcons.LocationOn)
                                }
                            }
                            IconButton(onClick = { onRemove(s.id) }) {
                                GngIcon(GngIcons.Delete, "Remove class", tint = scheme.onSurfaceVariant)
                            }
                        }
                        if (!date.atTime(s.startTime).isAfter(now)) MarkChips(data.statusOf(date, s), { onMark(date, s, it) }, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp))
                    }
                }
                item { Spacer(Modifier.height(96.dp)) }
            }
        }
    }

    if (adding) AddClassSheet(day, onDismiss = { adding = false }) {
        onAdd(it)
        adding = false
    }
}

@Composable
fun AddClassSheet(day: DayOfWeek, onDismiss: () -> Unit, onAdd: (NewTimetableSlot) -> Unit) {
    var subject by remember { mutableStateOf("") }
    var room by remember { mutableStateOf("") }
    var start by remember { mutableStateOf(LocalTime.of(9, 0)) }
    var end by remember { mutableStateOf(LocalTime.of(10, 0)) }
    var picking by remember { mutableStateOf<String?>(null) } // "start" | "end"

    GngSheet(title = "Add a ${day.getDisplayName(TextStyle.FULL, Locale.ENGLISH)} class", onDismiss = onDismiss) {
        OutlinedTextField(
            subject, { subject = it.take(40) }, label = { Text("Subject") }, placeholder = { Text("DSA") },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            room, { room = it.take(20) }, label = { Text("Room (optional)") }, placeholder = { Text("SPS-12") },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(onClick = { picking = "start" }, modifier = Modifier.weight(1f)) {
                GngIcon(GngIcons.Schedule, null, size = 18.dp)
                Spacer(Modifier.width(8.dp))
                Text("From ${start.hhmm()}")
            }
            OutlinedButton(onClick = { picking = "end" }, modifier = Modifier.weight(1f)) {
                GngIcon(GngIcons.Schedule, null, size = 18.dp)
                Spacer(Modifier.width(8.dp))
                Text("To ${end.hhmm()}")
            }
        }
        Spacer(Modifier.height(24.dp))
        Button(
            enabled = subject.isNotBlank() && end.isAfter(start),
            onClick = {
                onAdd(NewTimetableSlot(day.value, start.toString(), end.toString(), subject.trim(), room.trim().ifBlank { null }))
            },
            modifier = Modifier.fillMaxWidth().height(52.dp),
        ) { Text("Add class") }
    }

    when (picking) {
        "start" -> GngTimePickerDialog(start, onDismiss = { picking = null }) {
            start = it
            if (!end.isAfter(it)) end = it.plusHours(1)
            picking = null
        }
        "end" -> GngTimePickerDialog(end, onDismiss = { picking = null }) { end = it; picking = null }
    }
}
