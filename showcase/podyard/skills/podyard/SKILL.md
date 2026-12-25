---
name: podyard
description: Publish podcast Episodes and manage Shows with the `podyard` CLI. Use when a task names a podcast Show or Episode, such as a recording to publish, a publish that stopped halfway, an Episode to find, change, download or delete, or an Announcement to a Show's followers.
---

# podyard

{{context}}

The folder in `data.docs` holds `publishing.md`, which explains how an Episode gets from a recording into a Show.

- **One recording:** `podyard episode publish` uploads it, sets its cover and adds it to a Show. While the audio is still processing, the result holds `next`, the command that tells you when it is ready.
- **Several recordings:** `podyard episode import` creates a Draft for each, an Episode that is in no Show yet. `podyard episode update` then adds each to its Show, which publishes it.
- **An `episode publish` or `episode import` that failed or was cut off:** read `publishing.md` before you run it again. It shows how to find what was created and finish it, and running it again without looking can create the same Episode twice.
