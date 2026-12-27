# Showcase

The podcast domain of the [Showcase](../GLOSSARY.md#packages): the language shared by its CLI, `podyard`, and the server that CLI talks to.

## Language

**Podcast service**:
The HTTP server that keeps an account's Shows and Episodes.
_Avoid_: podcast host (Host is an aclx term), backend

**Show**:
A named series that Episodes are published to; titles may repeat. The word is always the noun, never the act of displaying something.
_Avoid_: podcast, channel, series

**Listener password**:
What a listener has to give to hear a Show that is protected. The account's owner sets it, and nobody can read it back.
_Avoid_: Show password, access code

**Episode**:
One recording with a title, which exists from the moment its audio is uploaded and belongs to at most one Show.
_Avoid_: track, item

**Draft**:
An Episode that is not in a Show yet.
_Avoid_: pending, orphan

**Announcement**:
A message sent to a Show's followers.
_Avoid_: notification, broadcast
