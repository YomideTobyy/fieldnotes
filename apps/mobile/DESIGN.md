# The app's design (Phase 11)

Who it is for: a field worker, outdoors, one hand free, often in bright sun,
sometimes with no signal, with a person waiting in front of them. So: few things
on a screen, big targets, strong contrast, short words, and never a doubt about
whether work is safe.

## Rules

1. **One primary button per screen** (filled). Other actions are outlined,
   quiet, or rows in a list.
2. **What destroys something** is red, at the bottom, apart from the rest, and
   asks first in a sheet that says what will be lost.
3. **Short text.** A screen gets one helper line at most. A longer explanation
   sits behind an "i" or a "How it works" button, in a sheet.
4. **Always three states**: loading, empty and error. Empty and error say what
   to do next, with the button for it where there is one.
5. **Offline is normal**, never shown as an error: "Saved on this phone".
6. Words: a **survey** is a form you fill in; an **interview** is a recorded
   conversation that follows a guide.

## Navigation

A tab bar at the bottom, on the four main screens:

| Tab | What it is for |
| --- | --- |
| Home | Is my work safe, and where do I go on? |
| Participants | The people of one project, and adding one |
| Sync | What is waiting, what needs fixing, what is not finished, forms |
| Account | Who I am here, preferences, password, projects, server, version |

The **menu** button at the top right of those four opens a sheet with the rarer
actions: Update forms, Join a project, About, Sign out (asks first).

Every other screen opens on top of the tabs, with a back arrow and no tab bar,
so a survey or an interview has the whole screen. While recording, going back
asks first.

## Screens

| Screen | Address | Primary action | Empty / error |
| --- | --- | --- | --- |
| Sign in | `/sign-in` | Sign in | what went wrong, and what to do |
| Create account | `/sign-up` | Create account | same |
| Forgot password | `/forgot-password` | Send me a link | how to ask a research lead |
| Home | `/` | one per project card: Participants, or Surveys without a prefix | no project: Join a project |
| Participants | `/participants` | Add participant | none yet; no prefix: how to get one |
| Sync | `/sync` | Send now (only when something waits) | "All sent" |
| Account | `/account` | none: a list | |
| Preferences, Name, Email, Password, Other devices, Projects | `/account/...` | one each | outcome under the button |
| Join a project | `/join` | Join | wrong code |
| New participant | `/projects/:id/new-participant` | Save participant | consent missing |
| Surveys of a project | `/projects/:id/surveys` | none: a list | none published: Update forms |
| Survey, before starting | `/forms/:versionId` | Start survey | not on the phone any more |
| Participant | `/participants/:id` | Continue, if an interview is open | nothing published yet |
| Survey | `/interviews/:id` | Finish survey | which answers need attention |
| Interview | `/recorded/:id` | recording bar; Finish interview at the end | recording problems, storage, battery |

## Tokens (src/ui/theme.ts)

- **Spacing**: 4, 8, 12, 16, 24, 32. Screen edge 16; between cards 12; between
  sections 24.
- **Type** (times the person's text size: 1, 1.15 or 1.3): title 24 bold,
  heading 18 bold, body 16, small 14, the recording clock 36. Nothing under 14
  except the tab names (12).
- **Tap targets**: at least 48 high and wide, 8 apart.
- **Corners**: 12 (cards, buttons, boxes), round for badges and ticks.
- **Colours**: all text at least 4.5:1 on its background (checked by a test), in
  light and dark.

| | Light | Dark | Used for |
| --- | --- | --- | --- |
| bg / surface | `#f4f6f3` / `#ffffff` | `#111513` / `#1c221f` | page / cards |
| text / muted | `#161c19` / `#4a554f` | `#eef2ef` / `#b0bbb5` | |
| accent | `#22603f` | `#7fd0a5` | the primary button, links, "done" |
| danger | `#9b1c1c` | `#ffb4ab` | destroys something, refused |
| warn | `#6b4300` | `#ffd58a` | low battery or storage, offline |
| record | `#b3261e` | `#ff8a80` | recording, and only that |

Colour never says something alone: there is always a word or an icon too.

## The interview screen

```
 <-  DW-001                       fixed
     Life history guide
 +------------------------------+
 | * Recording           12:34  |  fixed: state, clock,
 | [ Pause ]      [ Stop ]      |  two big buttons
 +------------------------------+
 ( ) 1. How did you come here?    tap the question when you ask it
     0:00                         its time in the recording
     [ Notes                  ]
     + Add a follow-up question
   |  ( ) Who helped you?         follow-ups under their question
 (v) 2. ...                       tick = done; the next one begins
 ...
 [ Finish interview ]             asks; not while recording
   Discard interview
```
