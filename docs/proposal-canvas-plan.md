# Proposal canvas for The Shattering

The first release should let us finish one round of game development without copying feedback through chat. An agent posts a change, the player tries it, and the next version appears beside the one that prompted it. Storyboards keep handling asset production.

## What opens when you click Proposals

Use one shared canvas per project. Open on the last area you visited, with a shortcut to the next item waiting for you. On first visit, frame the open work. Group related posts by what you're working on, such as Pierce, the prison floor or the choir. A group can start with one clip and no question.

Keep the existing dark theme. Give the canvas the whole tab. Replace the permanent list of decisions with a collapsible navigator showing active groups, items ready to test and searchable history. Keep completed work in place until archived.

### Example at desktop width

```text
  Proposals    4 to review    1 ready to test       Find…    Fit    + Post

  Pierce   /   How does the hit feel?

  ┌───────────────────────┐   ┌───────────────────────────────┐
  │  Previous clip        │   │  Latest clip             ▶    │
  │  Four alternating hits│   │  Three front recoils          │
  └───────────────────────┘   └───────────────────────────────┘
  “Side hits feel awkward.”   Same damage and spin duration.
                              [ Test ] [ Accept ] [ Reject ] [ Comment ]

  Prison floor   /   View from the cell
  [ Current view ]     [ A · Collars ]     [ B · Cages ]       Compare
```

Default placement puts alternatives side by side and revisions next to their source. Arrange new posts automatically in free space. Let either person drag, resize and regroup them. New work must leave the player's camera, playback, typing and manual layout alone. Show a small notice that jumps to the new post on demand.

## How a decision works

- **Post** a screenshot, a clip, several matched views, a model or just a thought. A caption is optional. Hide asset lists and technical details behind the card. Clicking opens a large preview. Compare matching camera angles with the existing before/after slider or side by side.
- **Comment** on an exact version, optionally pinning a location on a still or a moment in a clip. Send feedback without making a choice. Select several cards to ask for a combination. For the choir, “combine B and D” should produce a new card linked to both sources while leaving both unapproved.
- **Test** requests a playable version. When the agent has staged it, show where to start and one thing to try. The player runs it in Unreal and returns to that card. A screenshot alone never counts as a playable test.
- **Accept** records the exact version the player wants. **Reject** dismisses only that version and retains its feedback. An optional “try again” request keeps the group active. Allow independent changes to be accepted together. When alternatives are mutually exclusive, make that visible and confirm a switch.
- **Apply** is a separate step. The agent reports what actually changed and attaches a fresh capture or check. The card only says Applied after that report. A newer revision starts unreviewed. Reopening an applied decision preserves the record of what is in the game.

## Build order

### 1. Prove the layout against existing proposals

Render the new view from the existing proposal feed in a temporary workspace. Use the prison floor to check large images, Pierce for motion and the choir for four alternatives. Reuse the pan and zoom rules in `web/camera.js` without carrying storyboard gates into Proposals. Keep the current viewer available during development.

At 1280 × 720, two prison-floor views and their actions must fit together without scrolling past asset lists. Opening a proposal link must frame the requested group on first load. The current page sometimes selects the first open proposal before resolving the link.

### 2. Make one complete review round work

Store groups, versioned cards, comments, decisions and positions in the private Hoard workspace. Keep media in its existing draft store. Give each revision a stable ID and optional parent IDs. Save the camera per browser. Use small edits and revision checks so simultaneous posts and decisions cannot silently overwrite each other.

Support posting from the page and from `proposals.py`, the command agents already use. Add commands to append a revision and read pending feedback. Preserve the existing new, show and applied commands for simple proposals. Give complex decisions an explicit result so an older client cannot mistake a combination request for a winner.

Ship this slice once an agent can post a Pierce clip, receive a comment, post a corrected clip and read the player's choice after a restart. Include stills, animated WebP and video here. Let the player test manually in the game from the first round.

### 3. Connect the shared workflow

Extend `agent_bridge.py` so paired agents can find active groups, post, reply and read changes since their last visit. Return a link to the exact card. Retrying a post should produce one copy. Keep player decisions under player control. Use the existing refresh signal to update changed cards in place. Load thumbnails first and pause offscreen clips.

Add image pins, timed comments and interactive GLB model inspection using the existing storyboard viewers where practical. Update the agent guide with how to pick up pending work without starting another thread. Test in two tabs with an agent posting during an unsent comment.

### 4. Pilot reversible in-game tests

Start with one movable prop in a disposable copy of a Mount room. Hoard's current Unreal integration can preview and restore actor transforms. Verify that path before adding a Test shortcut for it. Check the level and the actor's current state before staging. Refuse to overwrite intervening edits. Verify restoration after rejection, cancellation and reconnection.

Combat timing, material changes and new actors need their own staging and recovery steps. Keep those tests agent-assisted until each can be restored reliably. For Pierce, use a temporary duel setup against one Husk, hold damage and spin duration fixed, and compare recoil direction at full speed.

## Rollout and checks

1. Use a copy of the workspace. Map each old proposal to a group, keep the original files intact and preserve names, links, images, notes, decisions and applied status. Link related groups manually when the history is ambiguous.
2. Verify all 38 existing entries against the snapshot, including the four open ones. Preserve the choir's original B selection and its B + D note. Never infer a new approval from prose. Repeat the import and check for duplicates.
3. Stress the review loop with a stale decision, a duplicate agent retry, two files with the same name, a failed upload and a refresh during playback. Verify old links, restart persistence and workspace backup and restore.
4. Try one real visual comparison and one combat revision before switching the default. Success means the player can find the change, test it, give feedback and see the result without repeating any decision in chat.
