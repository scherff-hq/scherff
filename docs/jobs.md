[Türkçe](tr/jobs.md)

# Job cards

A session often starts a long job (a batch, a render, a training run) and then has nothing to say until it ends. A job card makes that job visible: the Santral shows how far it is, how many items failed, what it is working on now, and whether it is still alive, without anyone asking the session.

There are two ways to get a card. With `start_job` Scherff starts the job, and the machine that runs it reports to the hub, so the card keeps moving and the end notice arrives even when the computer of the session is off. With `watch_job` the agent reads the log of a job that already runs.

|                                                                           |                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Phone: job cards, running, finished and failed](images/jobs-phone.webp) | ![Desktop: job cards, running, finished and failed](images/jobs-desktop.webp) |
| ![Phone: archive of finished jobs](images/jobs-archive-phone.webp)        | ![Desktop: archive of finished jobs](images/jobs-archive-desktop.webp)        |

Job cards on the phone (left) and the desktop (right): running jobs with progress and the current step, a finished job, a failed one, and the archive of finished jobs. The screenshots show made-up demo data.

## Starting a job

The session calls the `start_job` tool. Every session Scherff launches has it. The tool runs any shell command, so Codex asks you before it does; in Claude Code your own permission rules apply.

| Argument          | Meaning                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `name`            | Short label shown on the card.                                                                                |
| `command`         | Shell command or script, at most 16384 characters, run as given by the login shell of the machine.            |
| `transfer`        | `{ "from": …, "to": … }`, given instead of `command` to copy files (see [Copying files](#copying-files)).     |
| `host`            | ssh destination that logs in with a key, such as `user@machine.example.com`; the agent's machine when absent. |
| `cwd`             | Folder to run in; when absent the session folder on the agent's machine, the home folder over ssh.            |
| `total`           | How many items the job will process.                                                                          |
| `silence_minutes` | Report the job when its log has not grown for this long. The hub default applies when absent.                 |

The job counts its items by the lines it prints: a line that starts with `DONE ` is one finished item, one that starts with `FAIL ` is one failed item, and the last line that starts with `NOW ` is shown as the current step. There are no patterns to give.

### How it works

1. The agent asks the hub for a key that can report this one job and nothing else.
2. It feeds a small `sh` script to the machine, through ssh when `host` is given. The script first sends a report to the hub. If the hub does not accept it, nothing is started and the session is told why (`job_hub_unreachable`; also `job_no_curl`, `job_bad_path`, `job_ssh_failed` or `job_start_failed`).
3. The command runs detached, so the session can end and the ssh connection closes. Its output goes to `~/.scherff-jobs/<job id>/log` on that machine.
4. Every 15 seconds the script sends the totals so far to `<agent path>/job/<job id>` on the hub. A lost report loses nothing, because the next one carries the totals again.
5. When the command ends, the script sends the exit code. It repeats that report until the hub accepts it, every 15 seconds, after 10 minutes every 60 seconds, for up to 7 days.

`stop_watching_job` closes the card and the hub stops accepting reports; the job itself keeps running. `list_jobs` also lists the jobs this machine started, and needs the hub to be reachable for them.

### Copying files

With `transfer` the job is a copy with `rsync`. One side may be `host:path`, not both; `host` says which machine runs the copy. The card shows the size copied and the total, the speed and the time left. When you start an interrupted copy again, finished files are not sent again and the total counts only the files that are left; a copy over ssh uses the part of a half-copied file that already arrived, a copy within one machine starts that file over.

### What leaves the machine

The hub gets the name, the host, the path of the log, the counts, the size of the log, the exit code and the text of the last `NOW ` line (up to 200 characters); for a copy also the bytes copied and the total. It never gets the command or the log. The `NOW ` text is shown to every client of the hub, so do not print secrets in it.

### Requirements and limits

- The machine needs `sh`, `curl` and `awk`, and `setsid` or `perl`; a copy also needs `rsync`. It must be able to reach the hub. A reverse proxy that forwards only listed agent paths must forward `/agent/job/` too ([install/hub-bare.md](install/hub-bare.md)).
- No Windows (Linux under WSL works), and no ssh that asks for a password.
- A job does not resume by itself after its machine restarts, and it cannot be stopped or restarted from the panel.
- The key of a job stops working when the job ends, when you stop watching it, or after `jobs.ticketDays` (7) without a report ([security.md](security.md)).
- The folder `~/.scherff-jobs/<job id>/` and its log stay on the machine; delete them when you no longer need them.

## Watching a job that already runs

The session calls the `watch_job` tool with the log of the job. Use it for a job that somebody else started or that is already running.

| Argument                                       | Meaning                                                                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `name`                                         | Short label shown on the card.                                                                              |
| `log_path`                                     | Absolute path of the log the job writes. It may not exist yet.                                              |
| `pid`                                          | Process id of the job. When it exits, the job counts as finished, or as died if the total was not reached.  |
| `total`                                        | How many items the job will process. Reaching this many done and failed lines finishes the job.             |
| `done_pattern`, `fail_pattern`, `diff_pattern` | Regular expressions. Every matching log line counts as one item done, one failure, or one difference.       |
| `current_pattern`                              | Regular expression. Its first capture group on the last matching line is shown as the item being worked on. |
| `result_path`                                  | Absolute path of a file the job writes when it is complete. Its appearance finishes the job.                |
| `silence_minutes`                              | Report the job when its log has not grown for this long. The agent default applies when absent.             |

`stop_watching_job` with the job id stops watching; the job itself is not touched. `list_jobs` lists every job watched on the machine, including those registered by earlier sessions.

## Who watches

The agent on the machine watches the job, not the session. It reads only what the log gained since the last look, so the session can end, be handed over or be compacted and the card keeps updating. The list of watched jobs is kept in `jobs.json` in the agent home, so a restart of the agent resumes it. Ended jobs are dropped from the agent after `jobs.keepHours`.

The log must be a regular file; a directory, a pipe or any other kind of file is refused with `job_bad_path`. At most `jobs.maxRunning` jobs are watched at once on a machine; one more is refused with `job_limit`. Each line is matched on its first `jobs.maxLineChars` characters, and one poll stops scanning logs after `jobs.scanBudgetMs` in total, shared by all jobs, and carries on from the next line at the next poll, starting with a different job each time, so no line is skipped or counted twice, except a line that times out twice. The lines are matched in a separate worker, so a regular expression that backtracks badly never blocks the agent. If the worker has not answered within the rest of the poll's budget plus `jobs.scanGraceMs`, it is stopped and replaced, the job stays at the last line it finished, and the next poll matches its lines one at a time. A line that times out a second time in a row is skipped without being counted, and the agent logs it once; the job keeps a count of skipped lines in `jobs.json`.

If the log becomes shorter than what was already read (it was truncated or rotated), the agent reads it again from the start; the counts keep growing from where they were and are not reset. A progress bar that redraws one line with a carriage return counts as one line for every redraw. When the process is gone, the job is ended only after the agent has read the log to its end, and a last line without a line break counts as one more line. The agent records when the process started, so a process id that another program picked up later (after a reboot, for example) counts as gone.

A job is finished when its process is gone, its done and failed counts together reach `total`, or its result file appears. It is shown as "finished with failures" when it ended with a failure count above zero, as "ended with items missing" when its result file appeared before the done and failed counts reached `total`, and as "died" when the process is gone before that and no result file exists. A running job whose log has not grown for the silence time is shown as "silent since" the time of its last write.

## What the card shows

In the Santral, the Jobs card opens a list with the running jobs first. Each job shows its name, state, progress ("8 / 23 done", or only "8 done" when there is no total), the failure and difference counts when they are above zero, the item it is working on, the machine, and the time of its last update. A job started on another machine over ssh also shows "Runs on:" with that host, and a copy shows its sizes, speed and time left. The item it is working on is text taken from the log (up to 200 characters, the `NOW ` line, or the capture group of `current_pattern`); it is sent to the hub and shown to every client of the hub, so do not match secrets with it. The hub shows the 200 most recently updated jobs. The same card is used by the web panel, the desktop app and the phone app.

The states of a job started with `start_job`:

| State on the card        | When                                                                            |
| ------------------------ | ------------------------------------------------------------------------------- |
| running                  | Reports arrive.                                                                 |
| silent since …           | Reports arrive, but the log has not grown for the silence time.                 |
| no contact since …       | No report for `jobs.contactLostSeconds` (3 minutes). The next report clears it. |
| finished                 | Exit code 0, no failed item and, with a total, every item processed.            |
| finished with failures   | Exit code 0 with failed items.                                                  |
| ended with exit code …   | The command ended with another exit code.                                       |
| ended with items missing | Exit code 0, but fewer `DONE ` and `FAIL ` lines than `total`.                  |
| lost                     | No report for `jobs.ticketDays` (7 days). The job counts as died.               |
| stopped                  | You stopped watching it.                                                        |

The card appears with the first report, which the script sends before it starts the command. If the job cannot be started, the card is removed.

## Notifications

Notices go to the control conversation as push notifications, through the same path as alarms.

- The first failure or difference is reported at once. Later ones within `jobs.burstSeconds` are folded into one notice.
- A job that ended (finished, with failures, with another exit code, with items missing, died or lost) is reported once, with its own text, and that notice replaces any pending failure notice.
- A job that goes silent is reported once for each silent spell.
- A job that reports to the hub and stops doing so is reported once for each spell without contact. After a restart of the hub the time without contact counts from the start of the hub.
- A job you stopped watching is not reported.

## Sessions use job cards by themselves

When the Memory and handoff setting "Use job cards for long work" is on (the default) and the Scherff memory rules are added, the rules file `scherff-memory-rules.md` tells every session to start work that takes more than a few minutes with `start_job`, and to use `watch_job` only for a job that already runs or that `start_job` cannot start ([shared-memory.md](shared-memory.md)).

## Settings

Agent `jobs` (in `agent.json`): `pollSeconds` 5, `reportSeconds` 15, `silenceMinutes` 30, `readChunkBytes` 65536, `readBudgetBytes` 8388608, `keepHours` 72, `maxLineChars` 2048, `scanBudgetMs` 1000, `maxRunning` 50. Hub `jobs` (in `hub.json`): `burstSeconds` 60, `keepDays` 30, `contactLostSeconds` 180, `ticketDays` 7, `silenceMinutes` 30, `checkSeconds` 30. Details are in [configuration.md](configuration.md). The hub also removes a job it has not heard about for `jobs.keepDays`, running or not.

A session whose tools reach an older agent through the bridge gets `not_implemented` after the 15 second wait for an answer that never comes; a session that reaches an older agent through the stdio server gets `not_implemented` as well, because the older agent has no `/job` route. A newer agent talking to an older hub still works, but the older hub logs "invalid message" for every job report instead of ignoring it silently, and shows no job cards. Update the hub and the agents together.
