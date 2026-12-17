[Türkçe](tr/jobs.md)

# Job cards

A session often starts a long job (a batch, a render, a training run) and then has nothing to say until it ends. A job card makes that job visible: the Santral shows how far it is, how many items failed, what it is working on now, and whether it is still alive, without anyone asking the session.

|                                                                           |                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Phone: job cards, running, finished and failed](images/jobs-phone.webp) | ![Desktop: job cards, running, finished and failed](images/jobs-desktop.webp) |
| ![Phone: archive of finished jobs](images/jobs-archive-phone.webp)        | ![Desktop: archive of finished jobs](images/jobs-archive-desktop.webp)        |

Job cards on the phone (left) and the desktop (right): running jobs with progress and the current step, a finished job, a failed one, and the archive of finished jobs. The screenshots show made-up demo data.

## Registering a job

The session calls the `watch_job` tool once, right after it starts the job. The tool is available to every session Scherff launches.

| Argument                                       | Meaning                                                                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `name`                                         | Short label shown on the card.                                                                              |
| `log_path`                                     | Absolute path of the log the job writes. It may not exist yet.                                              |
| `pid`                                          | Process id of the job. When it exits, the job counts as finished, or as died if the total was not reached.  |
| `total`                                        | How many items the job will process. Reaching this many done lines finishes the job.                        |
| `done_pattern`, `fail_pattern`, `diff_pattern` | Regular expressions. Every matching log line counts as one item done, one failure, or one difference.       |
| `current_pattern`                              | Regular expression. Its first capture group on the last matching line is shown as the item being worked on. |
| `result_path`                                  | Absolute path of a file the job writes when it is complete. Its appearance finishes the job.                |
| `silence_minutes`                              | Report the job when its log has not grown for this long. The agent default applies when absent.             |

`stop_watching_job` with the job id stops watching; the job itself is not touched. `list_jobs` lists every job watched on the machine, including those registered by earlier sessions.

## Who watches

The agent on the machine watches the job, not the session. It reads only what the log gained since the last look, so the session can end, be handed over or be compacted and the card keeps updating. The list of watched jobs is kept in `jobs.json` in the agent home, so a restart of the agent resumes it. Ended jobs are dropped from the agent after `jobs.keepHours`.

The log must be a regular file; a directory, a pipe or any other kind of file is refused with `job_bad_path`. At most `jobs.maxRunning` jobs are watched at once on a machine; one more is refused with `job_limit`. Each line is matched on its first `jobs.maxLineChars` characters, and one poll stops scanning logs after `jobs.scanBudgetMs` in total, shared by all jobs, and carries on from the next line at the next poll, starting with a different job each time, so no line is skipped or counted twice, except a line that times out twice. The lines are matched in a separate worker, so a regular expression that backtracks badly never blocks the agent. If the worker has not answered within the rest of the poll's budget plus `jobs.scanGraceMs`, it is stopped and replaced, the job stays at the last line it finished, and the next poll matches its lines one at a time. A line that times out a second time in a row is skipped without being counted, and the agent logs it once; the job keeps a count of skipped lines in `jobs.json`.

If the log becomes shorter than what was already read (it was truncated or rotated), the agent reads it again from the start; the counts keep growing from where they were and are not reset. A progress bar that redraws one line with a carriage return counts as one line for every redraw. When the process is gone, the job is ended only after the agent has read the log to its end, and a last line without a line break counts as one more line. The agent records when the process started, so a process id that another program picked up later (after a reboot, for example) counts as gone.

A job is finished when its process is gone, its done count reaches `total`, or its result file appears. It is shown as "finished with failures" when it ended with a failure count above zero, and as "died" when the process is gone before `total` was reached and no result file exists. A running job whose log has not grown for the silence time is shown as "silent since" the time of its last write.

## What the card shows

In the Santral, the Jobs card opens a list with the running jobs first. Each job shows its name, state, progress ("8 / 23 done", or only "8 done" when there is no total), the failure and difference counts when they are above zero, the item it is working on, the machine, and the time of its last update. The item it is working on is text taken from the log (up to 200 characters, the capture group of `current_pattern`); it is sent to the hub and shown to every client of the hub, so do not match secrets with it. The hub shows the 200 most recently updated jobs. The same card is used by the web panel, the desktop app and the phone app.

## Notifications

Notices go to the control conversation as push notifications, through the same path as alarms.

- The first failure or difference is reported at once. Later ones within `jobs.burstSeconds` are folded into one notice.
- A job that finished, finished with failures or died is reported once, with its own text, and that notice replaces any pending failure notice.
- A job that goes silent is reported once for each silent spell.
- A job you stopped watching is not reported.

## Sessions use job cards by themselves

When the Memory and handoff setting "Use job cards for long work" is on (the default) and the Scherff memory rules are added, the rules file `scherff-memory-rules.md` tells every session to run work that takes more than a few minutes in the background and register it with `watch_job` ([shared-memory.md](shared-memory.md)).

## Settings

Agent `jobs` (in `agent.json`): `pollSeconds` 5, `reportSeconds` 15, `silenceMinutes` 30, `readChunkBytes` 65536, `readBudgetBytes` 8388608, `keepHours` 72, `maxLineChars` 2048, `scanBudgetMs` 1000, `maxRunning` 50. Hub `jobs` (in `hub.json`): `burstSeconds` 60, `keepDays` 30. Details are in [configuration.md](configuration.md). The hub also removes a job it has not heard about for `jobs.keepDays`, running or not.

A session whose tools reach an older agent through the bridge gets `not_implemented` after the 15 second wait for an answer that never comes; a session that reaches an older agent through the stdio server gets `not_implemented` as well, because the older agent has no `/job` route. A newer agent talking to an older hub still works, but the older hub logs "invalid message" for every job report instead of ignoring it silently, and shows no job cards. Update the hub and the agents together.
