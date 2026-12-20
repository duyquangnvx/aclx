# What can establish that an unfinished Run's owner has ended?

**Process identity and Operation ownership need separate evidence.** Several Runs can share a process. The process may outlive any one of them. Conversely, the end of a process tells us nothing about a remote effect. These conclusions follow from documentation and kernel source, without local platform experiments.

## What an observer can establish

On [Node 24.16.0](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#processkillpid-signal) and [26.1.0](https://nodejs.org/download/release/v26.1.0/docs/api/process.html#processkillpid-signal), `process.kill(pid, 0)` tests existence. [PID reuse](https://nodejs.org/download/release/v24.16.0/docs/api/child_process.html#subprocesskillsignal) makes success ambiguous. A stalled process can still exist and [timers can run late](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args).

- **`dead`** follows from a verified reboot of the same machine, confirmed termination, or a different immutable birth value for the same PID in a comparable view. For a positive PID, [Linux](https://man7.org/linux/man-pages/man2/kill.2.html) and [macOS](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/kill.2.html) `ESRCH` suffices only when the original process would be visible.
- **`alive`** requires identifying the original process and observing it has yet to exit. A retained process handle can do this. Reopening by PID after the observer restarts loses that continuity.
- **`unknown`** covers denied access, incomparable views, missed heartbeats and matches on timestamps without a uniqueness guarantee. A failed lookup alone cannot distinguish absence from invisibility.

### Platform evidence

**Linux.** Compare the kernel's [boot ID](https://www.freedesktop.org/software/systemd/man/latest/sd_id128_get_boot.html) and [`/proc/<pid>/stat`](https://man7.org/linux/man-pages/man5/proc_pid_stat.5.html) field 22, measured in ticks since boot. Field 3 distinguishes a zombie from a stopped task. Check [PID namespace and procfs mount visibility](https://man7.org/linux/man-pages/man7/pid_namespaces.7.html), [time namespace](https://man7.org/linux/man-pages/man7/time_namespaces.7.html) and [`hidepid`](https://man7.org/linux/man-pages/man5/proc.5.html) before comparing. A [pidfd](https://man7.org/linux/man-pages/man2/pidfd_open.2.html) obtained for the original process signals exit even before reaping.

**macOS.** Apple's XNU implementation exposes [process status and start time in seconds and microseconds](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/bsd/kern/proc_info.c#L688-L704) through [`PROC_PIDTBSDINFO`](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/bsd/kern/proc_info.c#L2239-L2251) and registers [`kern.bootsessionuuid`](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/bsd/kern/kern_sysctl.c#L2921-L2923). These are native implementation details. Neither Node floor promises access to them through `process.kill`.

**Windows.** [OpenProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-openprocess) can deny access. [GetProcessTimes](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocesstimes) returns the creation time with query rights. On the [original handle](https://learn.microsoft.com/en-us/windows/win32/procthread/process-handles-and-identifiers) with `SYNCHRONIZE`, [WaitForSingleObject(handle, 0)](https://learn.microsoft.com/en-us/windows/win32/api/synchapi/nf-synchapi-waitforsingleobject) returns `WAIT_TIMEOUT` while alive and `WAIT_OBJECT_0` [on termination](https://learn.microsoft.com/en-us/windows/win32/procthread/terminating-a-process).

## What a separate lock would prove

[Linux flock](https://man7.org/linux/man-pages/man2/flock.2.html) can survive through a duplicated descriptor. [Windows file locks](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex) can take time to clear after exit. [SQLite locks](https://www.sqlite.org/atomiccommit.html) normally disappear on exit or reboot. A dedicated SQLite file per Run would let a separate connection test [`BEGIN IMMEDIATE`](https://sqlite.org/lang_transaction.html) without holding the history writer across commits. The default busy timeout is zero on [Node 24](https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html) and [26](https://nodejs.org/download/release/v26.1.0/docs/api/sqlite.html).

- [`SQLITE_BUSY`](https://sqlite.org/rescode.html#busy) indicates contention. Another inspector could hold the lock.
- Success establishes availability at that instant. [Closing the connection or rolling back](https://sqlite.org/lang_transaction.html) can release the lock while the process lives. A missing or replaced file, [broken locking or an unrelated POSIX close](https://sqlite.org/howtocorrupt.html) invalidates the inference.

To infer release, the Run would have to acquire the lock before publishing ownership, hold it continuously on the same file until it can no longer act, and never resume after losing it. Recovery would still need to recheck the owning Run ID atomically when claiming the Operation. Even then, release alone leaves process Liveness `unknown` and cannot authorize a retry under a rule requiring `dead`.
