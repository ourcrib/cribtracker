---
title: Roadmap
description: What is planned for CribTracker, and what is deliberately not.
---

## Where this is going

*CribTracker* leans on both senses of "crib": the cradle you rock a baby in, and
the place you call home. The infant tracker is where it starts, not where it
stops. A baby grows up, and the list of things needing care gets longer rather
than shorter, so alongside the baby tracker CribTracker now covers **home
maintenance and care**.

The same ideas, pointed at a whole home instead of one small person: recurring
tasks with history, reminders for what is due, shared between the people who
live with them, and exportable so the records stay yours. The filter that needs
changing, the water heater that needs flushing, the smoke alarms that need
testing, the warranty that expires in March.

It is built in the open and in the same codebase as the infant tracker. If that
direction is wrong for your household, [open an issue](https://github.com/ourcrib/cribtracker/issues)
— the ordering responds to what people actually want tracked.

## Planned

- **Home modules, continued.** The HOME registry, meters, schedules,
  maintenance log, and best-effort OCR on manuals and documents are in;
  service providers (a small family address book) and per-category schedule
  templates are next.
- **Server-side EXIF stripping.** Uploads are now capped at 25 MiB per file,
  but original EXIF (including GPS) is preserved as uploaded. Stripping it on
  upload takes one more item off the
  [security checklist](../reference/security/#what-is-not).
- **Unit tests in CI.** `npm test` runs both workspaces locally, and every
  pull request's preview already runs the Playwright suite; wiring the unit
  tests into a workflow of their own is straightforward and overdue.
- **Static build of the web client.** The web tier already ships as a compiled
  Node server. A static export would go further: the UI could be served from a
  CDN while the API stays self-hosted.

## Deliberately not planned

Worth being explicit, because "no" is easier to respect when it is written
down.

| Not doing | Why |
| --- | --- |
| **Telemetry or analytics** | Not even opt-in. A baby tracker that reports home is a surveillance tool. |
| **Third-party accounts or social login** | More external dependencies, and more ways for a child's data to reach a server that is not yours. [My CribTracker](../my-cribtracker/) asks for an email and a password and nothing else. |
| **HIPAA compliance as a marketing claim** | CribTracker is a record-keeping and charting tool, not a medical device. It does not diagnose. Use [WHO and CDC curves](../reference/architecture/#growth-tracking) to have a conversation with a paediatrician, not instead of one. |

## Shipped

The current feature set is listed in [Features →](../features/), and recent
releases are in [What's new →](../whats-new/), assembled from the project's
[GitHub releases](https://github.com/ourcrib/cribtracker/releases) at build time.

## Have a say

The roadmap reflects one person's evenings. If something here is wrong for your
household, [open an issue](https://github.com/ourcrib/cribtracker/issues) — the
ordering responds to what people actually hit, and a concrete use case moves
further than enthusiasm.
