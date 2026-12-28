package com.gng.app.ui.group

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.gng.app.AppContainer
import com.gng.app.data.Expense
import com.gng.app.data.PersonCard
import com.gng.app.data.Profile
import com.gng.app.data.IST
import com.gng.app.data.balances
import com.gng.app.data.parseInstant
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.Choice
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.components.MessageEffect
import com.gng.app.ui.components.SectionHeader
import com.gng.app.ui.components.SegmentedChoice
import com.gng.app.ui.components.TonalIcon
import com.gng.app.ui.friendly
import com.gng.app.ui.icons.GngIcons
import com.gng.core.Expenses
import com.gng.core.Transfer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.format.DateTimeFormatter

class ExpensesViewModel(private val c: AppContainer, private val groupId: String) : ViewModel() {
    var expenses by mutableStateOf<List<Expense>?>(null)
        private set
    /** People who aren't in the chat any more, but still owe or are owed. */
    var gone by mutableStateOf<Map<String, PersonCard>>(emptyMap())
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set

    init {
        viewModelScope.launch {
            while (true) {
                refresh()
                runCatching { c.expenses.changes(groupId).collect { refresh() } }
                delay(5_000)
            }
        }
    }

    fun dismissError() { error = null }

    private suspend fun refresh() {
        // Quiet: a server without expenses yet just doesn't show the card.
        runCatching { c.expenses.all(groupId) }.onSuccess { expenses = it }
        runCatching { c.expenses.pastPeople(groupId) }.onSuccess { gone = it.associateBy { p -> p.id } }
    }

    fun add(title: String, amount: Int, paidBy: String, shares: Map<String, Int>, payment: Boolean = false, onDone: () -> Unit = {}) {
        if (busy) return
        busy = true
        viewModelScope.launch {
            runCatching { c.expenses.add(groupId, title, amount, paidBy, shares, payment) }.onSuccess { onDone(); refresh() }.onFailure { error = it.friendly() }
            busy = false
        }
    }

    fun delete(e: Expense) = viewModelScope.launch {
        runCatching { c.expenses.delete(e.id) }.onSuccess { refresh() }.onFailure { error = it.friendly() }
    }
}

/** On the Plans tab: where you stand, and the way in. */
@Composable
fun ExpensesCard(expenses: List<Expense>, myId: String, onOpen: () -> Unit) {
    val mine = remember(expenses) { expenses.balances()[myId] ?: 0L }
    val scheme = MaterialTheme.colorScheme
    Card(onClick = onOpen, colors = CardDefaults.cardColors(containerColor = scheme.surfaceContainer), shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            TonalIcon(GngIcons.ReceiptLong)
            Column(Modifier.padding(horizontal = 14.dp).weight(1f)) {
                Text("Split expenses", style = MaterialTheme.typography.titleMedium)
                Text(
                    when {
                        expenses.isEmpty() -> "Lunch, cabs, trips: who owes whom"
                        mine > 0 -> "You're owed ${Expenses.rupees(mine)}"
                        mine < 0 -> "You owe ${Expenses.rupees(mine)}"
                        else -> "You're all square"
                    },
                    style = MaterialTheme.typography.bodyMedium, color = if (mine < 0) scheme.error else scheme.onSurfaceVariant,
                )
            }
            GngIcon(GngIcons.ChevronRight, null, tint = scheme.onSurfaceVariant)
        }
    }
}

private val DAY = DateTimeFormatter.ofPattern("d MMM")

@Composable
fun ExpensesScreen(chat: GroupContext, vm: ExpensesViewModel, titled: Boolean = true, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    MessageEffect(vm.error, vm::dismissError)
    // With the people who left, so they have a name here. New expenses are for who's here now.
    val ctx = remember(chat, vm.gone) { chat.copy(members = vm.gone.mapValues { (id, p) -> Profile(id, p.displayName, p.avatarUrl) } + chat.members) }
    fun left(id: String) = id !in chat.members
    val scheme = MaterialTheme.colorScheme
    val expenses = vm.expenses.orEmpty()
    val transfers = remember(expenses) { Expenses.settle(expenses.balances()) }
    var adding by remember { mutableStateOf(false) }
    var settling by remember { mutableStateOf<Transfer?>(null) }
    var deleting by remember { mutableStateOf<Expense?>(null) }
    fun name(id: String) = if (id == ctx.me.id) "You" else ctx.nameOf(id).substringBefore(' ')

    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        item {
            if (titled) Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { GngIcon(GngIcons.ArrowBack, "Back") }
                Text("Split expenses", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f).padding(start = 4.dp))
                Button(onClick = { adding = true }) { Text("Add") }
            }
            SectionHeader("Settle up", action = if (titled) null else ({ Button(onClick = { adding = true }) { Text("Add") } }))
            if (transfers.isEmpty()) {
                Text(if (expenses.isEmpty()) "Add the first one: who paid, and who it was for." else "Everyone's square.", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
            }
        }
        // Yours first.
        items(transfers.sortedBy { ctx.me.id !in listOf(it.from, it.to) }, key = { "t${it.from}${it.to}" }) { t ->
            val mine = ctx.me.id in listOf(t.from, t.to)
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                val other = ctx.person(if (t.from == ctx.me.id) t.to else t.from)
                Avatar(other.name, other.photoUrl, size = 40.dp, colorKey = other.key)
                Column(Modifier.padding(horizontal = 14.dp).weight(1f)) {
                    val amount = Expenses.rupees(t.amount.toLong())
                    Text(
                        when (ctx.me.id) {
                            t.from -> "You owe ${name(t.to)} $amount"
                            t.to -> "${name(t.from)} owes you $amount"
                            else -> "${name(t.from)} owes ${name(t.to)} $amount"
                        },
                        style = MaterialTheme.typography.bodyLarge,
                    )
                    listOf(t.from, t.to).filter(::left).takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" and ", transform = ::name) + " left", style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant) }
                }
                // Nobody else is left to say it if both of them went.
                if (mine || (left(t.from) && left(t.to))) FilledTonalButton(onClick = { settling = t }) { Text("Paid") }
            }
        }
        if (expenses.isNotEmpty()) item { SectionHeader("Everything so far") }
        items(expenses, key = { it.id }) { e ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                TonalIcon(if (e.isPayment) GngIcons.CheckCircle else GngIcons.ReceiptLong, size = 40.dp)
                Column(Modifier.padding(horizontal = 14.dp).weight(1f)) {
                    Text(if (e.isPayment) "${name(e.paidBy)} paid ${e.shares.firstOrNull()?.let { name(it.userId).let { n -> if (n == "You") "you" else n } }} back" else e.title, style = MaterialTheme.typography.titleSmall)
                    val part = e.shares.firstOrNull { it.userId == ctx.me.id }?.amount
                    Text(
                        listOfNotNull(
                            if (e.isPayment) null else "${name(e.paidBy)} paid",
                            if (e.isPayment) null else part?.let { "your part ${Expenses.rupees(it.toLong())}" } ?: "not you",
                            parseInstant(e.createdAt).atZone(IST).format(DAY),
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant,
                    )
                }
                Text(Expenses.rupees(e.amount.toLong()), style = MaterialTheme.typography.titleSmall)
                if (e.createdBy == ctx.me.id) IconButton(onClick = { deleting = e }) { GngIcon(GngIcons.Delete, "Delete ${e.title}", tint = scheme.onSurfaceVariant) }
                else Spacer(Modifier.width(48.dp))
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }

    if (adding) AddExpenseSheet(chat, vm.busy, onDismiss = { adding = false }) { title, amount, payer, shares -> vm.add(title, amount, payer, shares) { adding = false } }
    settling?.let { t ->
        val amount = Expenses.rupees(t.amount.toLong())
        AlertDialog(
            onDismissRequest = { settling = null },
            title = { Text(if (t.from == ctx.me.id) "You paid ${name(t.to)} $amount?" else if (t.to == ctx.me.id) "${name(t.from)} paid you $amount?" else "${name(t.from)} paid ${name(t.to)} $amount?") },
            text = { Text("gng doesn't move any money. This only marks it as settled, and says so in the chat.") },
            confirmButton = { TextButton(onClick = { settling = null; vm.add("Settled up", t.amount, t.from, mapOf(t.to to t.amount), payment = true) }) { Text("Mark as paid") } },
            dismissButton = { TextButton(onClick = { settling = null }) { Text("Cancel") } },
        )
    }
    deleting?.let { e ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete ${e.title}, ${Expenses.rupees(e.amount.toLong())}?") },
            text = { Text("Everyone's balances change back.") },
            confirmButton = { TextButton(onClick = { deleting = null; vm.delete(e) }) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AddExpenseSheet(ctx: GroupContext, busy: Boolean, onDismiss: () -> Unit, onAdd: (String, Int, String, Map<String, Int>) -> Unit) {
    val people = remember(ctx.members) { ctx.members.values.sortedWith(compareBy({ it.id != ctx.me.id }, { it.displayName.lowercase() })) }
    fun name(id: String) = if (id == ctx.me.id) "You" else ctx.nameOf(id).substringBefore(' ')
    var title by remember { mutableStateOf("") }
    var amountText by remember { mutableStateOf("") }
    var payer by remember { mutableStateOf(ctx.me.id) }
    var chosen by remember { mutableStateOf(people.map { it.id }.toSet()) }
    var equally by remember { mutableStateOf(true) }
    var parts by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    val amount = Expenses.parse(amountText)
    val shares: Map<String, Int>? = when {
        amount == null -> null
        equally -> people.map { it.id }.filter { it in chosen }.takeIf { it.isNotEmpty() && amount >= it.size }?.let { Expenses.split(amount, it) }
        else -> parts.filterValues { it.isNotBlank() && it != "0" }.mapValues { Expenses.parse(it.value) }
            .takeIf { m -> m.isNotEmpty() && m.values.all { it != null } }?.mapValues { it.value!! }
    }
    val left = if (equally || amount == null) 0L else amount - (shares?.values?.sumOf { it.toLong() } ?: 0L)

    GngSheet(title = "Add an expense", onDismiss = onDismiss) {
        OutlinedTextField(title, { title = it.take(80) }, label = { Text("What for?") }, placeholder = { Text("Lunch at Mic Mac") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            amountText, { amountText = it.take(12) }, label = { Text("How much?") }, prefix = { Text("₹") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), isError = amountText.isNotBlank() && amount == null, modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(16.dp))
        Text("Who paid?", style = MaterialTheme.typography.labelLarge)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            people.forEach { p -> FilterChip(payer == p.id, { payer = p.id }, { Text(name(p.id)) }) }
        }
        Spacer(Modifier.height(12.dp))
        SegmentedChoice(listOf(Choice(true, "Split equally"), Choice(false, "Set amounts")), equally, { equally = it }, checkIcon = GngIcons.Check)
        Spacer(Modifier.height(8.dp))
        if (equally) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                people.forEach { p -> FilterChip(p.id in chosen, { chosen = if (p.id in chosen) chosen - p.id else chosen + p.id }, { Text(name(p.id)) }) }
            }
            shares?.values?.maxOrNull()?.let { Text("${Expenses.rupees(it.toLong())} each", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else {
            people.forEach { p ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(name(p.id), Modifier.weight(1f))
                    OutlinedTextField(
                        parts[p.id].orEmpty(), { parts = parts + (p.id to it.take(12)) }, prefix = { Text("₹") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.width(140.dp),
                    )
                }
            }
            if (left != 0L) Text(if (left > 0) "${Expenses.rupees(left)} left to share out" else "${Expenses.rupees(left)} too much", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.height(20.dp))
        Button(
            enabled = !busy && title.isNotBlank() && amount != null && shares != null && left == 0L,
            onClick = { onAdd(title.trim(), amount!!, payer, shares!!) }, modifier = Modifier.fillMaxWidth().height(52.dp),
        ) { Text("Add") }
    }
}
