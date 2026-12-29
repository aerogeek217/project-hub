# Turns for heavy jobs

Some jobs are too heavy to run side by side, such as a full test run or a build. `hub-turn` lets them run one after another. Put it in front of a command. It waits until it is that command's turn, runs it, and lets the next one go when it ends.

It is optional. Nothing in Hub needs it, it works with Hub closed, and only jobs started with it wait for each other (B120, [ADR 0065](adr/0065-optional-runner.md)).

## Use it

It comes with Hub. **Agents → How agents work → Running work with agents** has the command to copy, at the end of the page. In a checkout, after `pnpm build`, it is `node` (version 24) and the full path to `dist/turn.cjs`. Below, `hub-turn` stands for that command.

```sh
hub-turn -- pnpm test
hub-turn --label "tests for PH-38" --wait 30 -- pnpm test
```

Everything after `--` is the command. Its output and its exit code are its own.

| Option | What it does |
|---|---|
| `--name <turn>` | Which turn to wait for. Jobs with different names don't wait for each other. Without it the name is `heavy` |
| `--wait <minutes>` | Give up after this long. `0` means don't wait at all. Without it there is no limit |
| `--label <text>` | What others see while this job runs or waits, up to 60 characters. Don't put anything private in it |

Jobs go in the order they came. While a job waits, it says once who has the turn, and then once every five minutes. Ctrl-C stops the wait.

A job may start another job with `hub-turn`. If they use the same turn, the second runs at once, because the first has the turn already.

**On Windows** a command such as `pnpm` is a script, which has to be started like this: `hub-turn -- cmd /c pnpm test`. A name alone is looked up in your PATH, and never in the folder you're in, also by what the job starts itself. To start a program from that folder, write its path, such as `hub-turn -- .\tool.exe`.

## See who has the turn

```sh
hub-turn --show
```

```
Turn "heavy"
  Has it: tests for PH-38, since 2026-12-22 14:02 (3 minutes), process 4121
  Waiting 1: node, since 2026-12-22 14:04 (1 minute), process 4188
```

A job without a label shows only the name of its program, never the rest of the command. Add `--name` to see one turn, and `--json` for a form that programs can read.

## Exit codes

| Code | Meaning |
|---|---|
| The job's own | The job ran |
| 128 and the signal's number | A signal ended the job or the wait. Ctrl-C gives 130 |
| 2 | The options were wrong |
| 74 | The file with the turns can't be used. The job was not started |
| 75 | The wait was over. The job was not started |
| 127 | The command couldn't be started |

A job can use these numbers too. `hub-turn` explains its own in a line that starts with `hub-turn:`.

## When something crashes

- **The job crashes or is killed.** The next one starts, usually within half a second.
- **`hub-turn` is killed and its job goes on.** The job keeps the turn until it ends. On Windows the job ends together with `hub-turn`.
- **Both are gone, or the computer restarted.** The next job that wants the turn sees that and takes it. There is nothing to clean up.
- **The file is damaged.** `hub-turn` says so and starts nothing. When no job is running or waiting, delete the file and try again.

## What it keeps

One small file, `.project-hub/turns.sqlite` in your home folder, which only you can read. It holds the jobs that run or wait now: the turn's name, the label, the program's name, process numbers and times. It holds no command, and nothing is sent anywhere. To keep it in another folder, set `PROJECT_HUB_TURNS` to that folder's full path, the same for every job.

## Limits

- **A job that hangs keeps the turn.** Nothing is stopped for you. `--show` gives its process number.
- **It follows the program it started.** If that program leaves others running behind it, the turn is free all the same.
- **A very short gap.** Between starting the job and writing down its process number, there is usually less than a hundredth of a second. If `hub-turn` is killed right then, its job runs on without the turn.
- **Two turns at once can lock up.** If one job has `a` and wants `b` while another has `b` and wants `a`, both wait forever. Ask for them in the same order everywhere, or use `--wait`.
- **One user on one computer.** Jobs in a container, or on another computer with the same home folder, can't see each other's processes. Don't share the file with them.
- **An agent in a sandbox** has to be allowed to write in that folder. Otherwise it gets code 74. For Claude Code that is `sandbox.filesystem.allowWrite` with `~/.project-hub`, and for Codex `writable_roots` with the full path. [CLIENTS.md](../CLIENTS.md) shows both for another folder. This is from their documentation, and hasn't been tried.
- **Don't delete the file while jobs run or wait.** New jobs would start a new line beside the old one.
- **When it can't tell whether an old job is still there,** it waits. In rare cases that is longer than needed.
