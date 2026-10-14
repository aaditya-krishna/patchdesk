---
id: doc/tasks-and-statuses
title: Tasks and statuses
kind: doc
synthetic: true
---

# Tasks and statuses

Every task in Taskboard belongs to exactly one project. A task has a title (required, up to 200 characters), optional notes, a status, an optional due date, zero or more labels, an optional assignee, and a priority (low, normal, high).

## Statuses

Tasks move between three statuses: `todo`, `doing`, and `done`. Any member with the editor or owner role can change a task's status. Marking a task `done` records `completedAt` and, for recurring tasks, schedules the next occurrence (see Recurring tasks).

Reopening a done task sets it back to `todo` and clears `completedAt`. Reopening does not delete the next occurrence of a recurring task.

## Task identity

Each task has a stable numeric `id` that never changes and is never reused. All API operations and UI actions refer to tasks by `id`. List positions are only for display and change whenever sorting or filtering changes.

## Deleting tasks

Deleted tasks move to the project trash for 30 days and can be restored by an owner.
