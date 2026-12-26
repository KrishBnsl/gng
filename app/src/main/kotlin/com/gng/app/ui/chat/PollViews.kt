package com.gng.app.ui.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.gng.app.data.PollInfo
import com.gng.app.ui.components.Avatar
import com.gng.app.ui.components.GngIcon
import com.gng.app.ui.components.GngSheet
import com.gng.app.ui.group.GroupContext
import com.gng.app.ui.icons.GngIcons
import com.gng.core.PollDraft
import com.gng.core.Polls

/** The votes on one poll and what tapping it does. */
data class PollUi(
    /** userId -> the options they picked. */
    val votes: Map<String, List<Int>> = emptyMap(),
    val onVote: (Int) -> Unit = {},
    val onShowVotes: () -> Unit = {},
)

/** A poll inside its bubble: tap an option to vote, tap it again to take the vote back. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PollBody(poll: PollInfo, ui: PollUi, myId: String, onLongPress: () -> Unit) {
    val content = LocalContentColor.current
    val tally = remember(poll, ui.votes) { Polls.tally(poll.options.size, ui.votes.values) }
    val mine = ui.votes[myId].orEmpty()
    // A set width: the bars need something to be a fraction of.
    Column(Modifier.width(272.dp).padding(horizontal = 14.dp, vertical = 10.dp)) {
        Text(poll.question, style = MaterialTheme.typography.titleSmall)
        Text(
            if (poll.multiple) "Pick any number" else "Pick one",
            style = MaterialTheme.typography.labelSmall, modifier = Modifier.alpha(0.75f).padding(bottom = 4.dp),
        )
        poll.options.forEachIndexed { i, option ->
            val picked = i in mine
            val count = tally.counts[i]
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                    .combinedClickable(
                        onClickLabel = if (picked) "Take back your vote" else "Vote",
                        onLongClick = onLongPress,
                        onClick = { ui.onVote(i) },
                    )
                    .padding(vertical = 6.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (picked) {
                        GngIcon(GngIcons.CheckCircleFill, "Your vote", size = 18.dp)
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(
                        option, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f),
                        fontWeight = if (i in tally.leading) FontWeight.SemiBold else null,
                    )
                    Text("$count", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 8.dp))
                }
                Spacer(Modifier.height(5.dp))
                Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(content.copy(alpha = 0.18f))) {
                    val share = if (tally.voters == 0) 0f else count.toFloat() / tally.voters
                    if (share > 0f) Box(Modifier.fillMaxWidth(share).height(6.dp).clip(CircleShape).background(content))
                }
            }
        }
        Text(
            when (tally.voters) {
                0 -> "No votes yet"
                1 -> "1 person voted · see votes"
                else -> "${tally.voters} people voted · see votes"
            },
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.padding(top = 4.dp).clip(RoundedCornerShape(8.dp))
                .combinedClickable(enabled = tally.voters > 0, onLongClick = onLongPress, onClick = ui.onShowVotes)
                .padding(vertical = 4.dp),
        )
    }
}

/** Who picked what. */
@Composable
internal fun PollVotesSheet(poll: PollInfo, votes: Map<String, List<Int>>, ctx: GroupContext, onDismiss: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    GngSheet(title = poll.question, onDismiss = onDismiss) {
        poll.options.forEachIndexed { i, option ->
            val people = votes.filterValues { i in it }.keys.sortedBy { ctx.nameOf(it).lowercase() }
            Text(
                "$option · ${people.size}", style = MaterialTheme.typography.titleSmall, color = scheme.primary,
                modifier = Modifier.padding(top = 12.dp, bottom = 4.dp),
            )
            if (people.isEmpty()) Text("No votes", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
            people.forEach { id ->
                val person = ctx.person(id)
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Avatar(person.name, person.photoUrl, size = 32.dp, colorKey = person.key)
                    Text(if (id == ctx.me.id) "You" else person.name, modifier = Modifier.padding(start = 12.dp))
                }
            }
        }
    }
}

/** Write a poll: a question and 2 to 10 options; a new empty line appears as you fill the last one. */
@Composable
fun NewPollSheet(onDismiss: () -> Unit, onCreate: (PollDraft, multiple: Boolean) -> Unit) {
    var question by remember { mutableStateOf("") }
    val options = remember { mutableStateListOf("", "") }
    var multiple by remember { mutableStateOf(false) }
    val draft = Polls.draft(question, options)
    val keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next)
    GngSheet(title = "New poll", onDismiss = onDismiss) {
        OutlinedTextField(
            question, { question = it.take(Polls.MAX_QUESTION) }, label = { Text("Question") },
            placeholder = { Text("Domino's or Mic Mac?") }, maxLines = 3, keyboardOptions = keyboard, modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(8.dp))
        options.forEachIndexed { i, text ->
            OutlinedTextField(
                text,
                {
                    options[i] = it.take(Polls.MAX_OPTION)
                    if (i == options.lastIndex && it.isNotBlank() && options.size < Polls.MAX_OPTIONS) options.add("")
                },
                label = { Text("Option ${i + 1}") }, singleLine = true, keyboardOptions = keyboard,
                modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
            )
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Allow several answers", modifier = Modifier.weight(1f))
            Switch(checked = multiple, onCheckedChange = { multiple = it })
        }
        Text(
            "Everyone in the chat can see who voted for what.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onDismiss) { Text("Cancel") }
            Spacer(Modifier.width(8.dp))
            Button(onClick = { draft?.let { onCreate(it, multiple) } }, enabled = draft != null) { Text("Send poll") }
        }
    }
}
