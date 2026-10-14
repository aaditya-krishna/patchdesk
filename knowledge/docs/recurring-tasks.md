---
id: doc/recurring-tasks
title: Recurring tasks
kind: doc
synthetic: true
---

# Recurring tasks

A task can repeat daily, weekly (on a chosen weekday), or monthly (on a chosen day of the month). Recurrence is anchored on the task's due date.

## Next occurrence

When a recurring task is marked done, Taskboard creates the next occurrence as a new task with the same title, notes, labels, assignee, and priority, and a due date one interval after the completed task's due date.

## Month-end rule

For monthly recurrence anchored on the 29th, 30th, or 31st, the next occurrence falls on the anchor day if the next month has it, otherwise on the last day of the next month. For example, a task anchored on January 31 recurs on February 28 (or 29 in leap years), then March 31.

## Weekly rule

Weekly recurrence always lands on the chosen weekday. Daylight saving changes must not move the date.

## Stopping recurrence

Editing a task and choosing "does not repeat" stops future occurrences. Existing future occurrences are not deleted.
