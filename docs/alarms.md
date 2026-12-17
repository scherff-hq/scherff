[Türkçe](tr/alarms.md)

# Alarms

An alarm is a prompt that the hub delivers later, once or on a schedule. The hub keeps the alarm in its database and does the timing, so it keeps working when the session that made it has ended, been handed over or moved to another model. Nothing runs on the machines until the alarm fires.

When an alarm fires it either writes its prompt into a session you already have, or starts a new session in a folder and sends the prompt there. Every delivered prompt starts with one line that says why the session was woken, for example `[Alarm "Morning report", scheduled 2026-12-15 09:00 Europe/Istanbul, late by 3 min, 2 earlier runs skipped]` (the late and skipped parts only appear when they are true).

You can make alarms in two ways: the `/alarm` chat command, and the `alarm` tool that a session can call. The Santral only shows and manages alarms; it has no form to create one.

|                                                             |                                                                 |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| ![Phone: alarm list](images/alarms-phone.webp)              | ![Desktop: alarm list](images/alarms-desktop.webp)              |
| ![Phone: archived alarms](images/alarms-archive-phone.webp) | ![Desktop: archived alarms](images/alarms-archive-desktop.webp) |

Alarms on the phone (left) and the desktop (right): one-shot and recurring alarms, a paused one, and the archive. The screenshots show made-up demo data.

## The `/alarm` command

Type it in a session's conversation or in the control conversation, from the web panel, the phone app or Telegram. In Telegram `/alarm@yourbot list` works too. The hub reads the command itself, so it behaves the same everywhere.

```
/alarm <when> [flags] <prompt>
/alarm list
/alarm cancel <number or id>
/alarm pause <number or id>
/alarm resume <number or id>
```

Keywords are not case sensitive. Everything after the schedule words and the flags is the prompt, and the prompt is required.

### When

| Form                        | Meaning                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `in 30m`, `in 2h`, `in 1d`  | Once, after that long.                                                                                    |
| `at 2026-12-15 09:00`       | Once, at that local time in the alarm's time zone (seconds are allowed: `09:00:30`).                      |
| `at 2026-12-15T09:00+01:00` | Once, at that exact moment; the offset or `Z` makes it independent of any zone.                           |
| `every hour`                | Every hour on the hour (`0 * * * *`).                                                                     |
| `every 15m`                 | Every 15 minutes (`*/15 * * * *`). The number of minutes must divide 60 evenly, so `every 7m` is refused. |
| `daily 09:00`               | Every day at that time (`0 9 * * *`).                                                                     |
| `weekdays 09:30`            | Monday to Friday (`30 9 * * 1-5`).                                                                        |
| `weekly mon 08:00`          | Every week on that day (`mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`) at that time (`0 8 * * 1`).      |
| `cron "0 */2 * * *"`        | A five-field cron expression: minute, hour, day of month, month, day of week. The quotes are required.    |

The reply and the `alarm` tool show the stored cron string. Only the Santral turns it back into words such as "every hour".

### Flags

Flags go between the schedule and the prompt. A value with spaces needs quotes.

| Flag               | Meaning                                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--new <folder>`   | Start a new session for every run instead of writing into this conversation. The folder is an absolute path, or the label of one of the machine's favorite folders; an unknown label is refused.                        |
| `--machine <id>`   | The machine for `--new`. In a session it defaults to the session's machine and can only be used together with `--new`. In the control conversation it is required as well, because there is no session to take it from. |
| `--title "<text>"` | The name shown in lists. Without it, the first 40 characters of the prompt (`alarms.titleChars`).                                                                                                                       |
| `--quiet`          | No push notification when it fires. Problems still notify.                                                                                                                                                              |
| `--tz <zone>`      | An IANA time zone name for this alarm. Not allowed with `in`.                                                                                                                                                           |

In a session conversation, an alarm without `--new` writes into that same conversation. In the control conversation there is no session to write into, so a create must have `--new`; without it the hub answers that you must say where the alarm should run.

### Examples

```
/alarm in 30m check the build
/alarm every hour --quiet report
/alarm daily 09:00 --title "Morning summary" --tz Europe/Berlin summarize the open pull requests
/alarm at 2026-12-15 09:00 remind me to renew the certificate
/alarm at 2026-12-15T09:00+01:00 remind me to renew the certificate
/alarm cron "0 */2 * * *" run the health check
/alarm weekly mon 08:00 --new demo --machine mac plan the week
/alarm list
/alarm cancel 2
/alarm pause 01JF
```

`/alarm list` answers with a table: number, title, repeats, next run, state. A number refers to the row of the latest list. `cancel`, `pause` and `resume` take that number, or the start of an alarm's id. If the list has changed since, or the id start matches more than one alarm, the hub refuses and asks you to list again; it never guesses.

An alarm prompt that itself starts with `/alarm` is delivered as plain text, it is not run as a command again. Because the hub reads `/alarm` itself, the command is never sent on to the provider: a `/alarm` of your own in Claude Code would be shadowed.

## The `alarm` tool

Sessions get one MCP tool named `alarm`, next to `send_file` and `handoff`. Its `action` argument picks the operation.

| Argument      | Used by                     | Meaning                                                                                                                                                                          |
| ------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`      | all                         | `create`, `list`, `cancel`, `pause` or `resume`.                                                                                                                                 |
| `when`        | `create`                    | Exactly one of `{ "in": "30m" }`, `{ "at": "2026-12-15T09:00" }` or `{ "cron": "0 * * * *" }`. `at` and `cron` may carry `"timezone"`.                                           |
| `prompt`      | `create`                    | The text delivered when it fires. It must make sense on its own, because the receiving session may not remember the one that made the alarm.                                     |
| `title`       | `create`                    | Optional label.                                                                                                                                                                  |
| `new_session` | `create`                    | Optional: `{ "cwd", "machine_id", "provider", "account_id", "name" }`; only `cwd` is required. Starts a new session for each run. `machine_id` defaults to the caller's machine. |
| `notify`      | `create`                    | Optional; a push on every fire unless it is `false`.                                                                                                                             |
| `id`          | `cancel`, `pause`, `resume` | The alarm id or a unique start of it.                                                                                                                                            |

Without `new_session` the alarm writes into the calling session's own conversation. A session may create alarms for any machine and any folder, and it takes effect at once: the owner gets a message in the control conversation saying which session set which alarm. A session sees and manages only the alarms made by its own chain (itself and the sessions it was continued from). The tool answers in plain text with the alarm id, title, cron string and next run; a refusal comes back as an error with the notice code.

### Never twice

An alarm is never created twice and never fires twice for the same time.

- **Retried create.** Every create carries a request id. If the hub answers late, the agent asks again with the same id, up to two more times, and the hub returns the alarm it already made instead of making another. If the agent still gets no answer, the tool tells the session that the alarm may already exist and to call `list` before creating it again.
- **Identical alarm.** A create with the same target (conversation, or machine and folder), the same schedule and the same prompt as a live (active or paused) alarm is refused with `alarm_duplicate` (`alarm_duplicate_paused` when the existing one is paused), which names the existing alarm. A conversation target is compared by the first session of its continued chain, prompts are compared with spaces collapsed, cron expressions and time zones by the moments they fire, and two one-shot times less than ten minutes apart count as the same. A `/alarm` resent from the phone with the same client key returns the first alarm even after a hub restart. This applies to the tool, to `/alarm` and to every other way of creating one, and it is enforced both by the hub's create lock and by a unique index in the database.
- **One delivery per run.** A run is claimed once per scheduled time, and moves to delivering only from pending or waiting, so a timer, a sweep, a reconnect and a restart cannot deliver it twice. If the hub cannot tell whether a delivery got through (a timeout, an error, or a restart in the middle), the run is marked failed, you get a push saying the delivery was not confirmed and that it is "not known whether it reached the session", and it is never sent again.

## The Santral

The Santral has an Alarms card after the sessions. It lists alarms in three groups (active, paused, finished and cancelled) with who created each, the machine, how often, the next and the last run (late, skipped, queued, missed or interrupted are marked). Each alarm can be paused, resumed, cancelled or deleted (delete only for finished and cancelled ones, after a confirmation). There is no creation form: make alarms with `/alarm` or let a session do it.

The owner also gets a Limits panel for every limit in the table below, with the default (from `hub.json`) next to each value, a reset per field and a Save button. A set of values that does not hold together (not whole positive numbers, or more per session than in total) is refused and nothing is stored.

## Time zones

- Times are stored as exact moments. A zone only matters to turn a local wall time into a moment and to evaluate a cron expression.
- The zone is `--tz` or the tool's `timezone` if given, else `alarms.timezone` in `hub.json`. There is no fallback to the machine's own zone: with neither, an `at` without offset and every cron alarm are refused with "A time zone is required for this schedule". `in` and `at` with an offset or `Z` still work.
- An `at` wall time that does not exist because the clocks jump forward that day is refused. One that happens twice when the clocks go back takes the first occurrence. The moment is stored, so a later change of zone does not move it. A time in the past is refused.
- A cron alarm with one fixed minute and hour (such as `30 2 * * *`) that falls inside the skipped hour of a spring-forward day runs once, at the first valid time after the gap. In a fall-back overlap it runs once. Interval patterns such as `0 * * * *` follow real time, so both real hours of an overlap fire.

## When an alarm is due

- **On time.** The prompt is delivered. The control conversation says so, with a push unless the alarm is quiet.
- **Late.** A run is late when it is more than `lateAfterSeconds` behind its time. A late run is still delivered, its header says by how many minutes, and it always pushes.
- **Queued.** If the target machine is offline, the run waits and the control conversation says so (always a push). When the machine comes back, the hub waits up to `reconnectTimeoutSeconds` for the target session to be live again, then delivers; if it does not return, the run fails with "not running" and a resume button. There is at most one waiting run per alarm.
- **Busy or asking.** A busy session gets the prompt in its held queue as usual. A session that is waiting for your answer to a question or permission never gets alarm text, because it would be taken as the answer: the run waits and fails after `awaitTimeoutSeconds`.
- **Missed (one-shot).** A one-shot alarm that is more than `lateAfterSeconds` late when it is found, for example because the hub was down, does not run. It is recorded as missed and you get a pushed message with the time it should have fired. The same goes for a queued one-shot whose machine returns that late.
- **Coalesced (recurring).** A recurring alarm that missed several runs, whether the hub was down or the machine offline, runs once. The prompt carries "N earlier runs skipped", and the next run is the first one after now, so there is never a burst. A newer run of a recurring alarm replaces its still waiting older run, which is marked superseded.
- **Failed.** A failed run is reported with a push and is not retried; a run whose delivery was cut off by a hub restart is reported as interrupted ("not known whether it reached the session") and is not repeated either, because a duplicate prompt is worse than a clear miss. After `pauseAfterFailures` failed runs in a row a recurring alarm is paused and you are told.
- **Conversation target.** If the session ended, the alarm follows the conversation to its live successor (rollover or continue-with). Handing a session to another machine does not break it. With no live successor the run fails and offers a resume button; nothing is resumed on its own.
- **New session target.** Each run starts a session with the stored provider, account (picked at the time if none was stored) and folder, waits for it to connect (`pluginSessionStartTimeoutSeconds` in `hub.json`), then sends the prompt. Firing an alarm never changes the account you used last.
- **Open sessions.** An active alarm that writes into a conversation keeps that session from being closed as idle. Paused and cancelled alarms do not.

## Limits

These eight numbers are the limits the Santral can edit. Defaults come from the `alarms` block of `hub.json`; an edit in the Santral is stored in the hub database and takes effect at once, without a restart.

| Limit                     | Default | Meaning                                                                                  |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `lateAfterSeconds`        | 60      | How far behind a run may be before it counts as late (or, for a one-shot, missed).       |
| `minIntervalMinutes`      | 5       | A cron alarm whose runs, looking 8 days ahead, are ever closer than this is refused.     |
| `maxActive`               | 100     | Most alarms that are active or paused, in total. Resuming counts too and can be refused. |
| `maxActivePerSession`     | 10      | Most for one session chain.                                                              |
| `pauseAfterFailures`      | 5       | Failed runs in a row before a recurring alarm is paused.                                 |
| `awaitTimeoutSeconds`     | 600     | How long a run waits for a session that is asking you something.                         |
| `reconnectTimeoutSeconds` | 120     | How long to wait for a session to be live again after its machine reconnects.            |
| `runsDays`                | 60      | Days of run history kept; `null` keeps it forever (in the Santral, "Keep forever").      |

`maxActive` may be at most 500 and `maxActivePerSession` may not be higher than `maxActive`. When a cap is reached, create is refused with the number.

## Removing a machine

`scherff-hub machine revoke <id>` cancels the alarms that start sessions on that machine and the alarms that write into a conversation that lives on it, and their waiting runs are dropped. The command runs in its own process, so it leaves a summary in the database instead: the running hub finds it at its next sweep (within `sweepSeconds`, and at start), posts one pushed message with the number of cancelled alarms and refreshes the Santral. A run of such an alarm that comes due in the running hub after that, and whose machine is no longer registered, cancels the alarm and tells you in the control conversation that the alarm was cancelled because the machine was removed.
