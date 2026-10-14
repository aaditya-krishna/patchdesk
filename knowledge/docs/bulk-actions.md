---
id: doc/bulk-actions
title: Bulk actions
kind: doc
synthetic: true
---

# Bulk actions

Select several tasks with the checkbox on each row, or shift-click to select a range, then choose an action from the bulk action bar: complete, reopen, assign, add label, move to project, or delete.

## Selection rules

The selection is a set of task ids. Changing the filter or sort order keeps selected tasks selected even if they are no longer visible; the bulk action bar shows how many selected tasks are hidden by the current filter.

## Limits

A single bulk action can affect at most 500 tasks. Larger selections are rejected with a message asking the user to narrow the selection.

## Undo

Bulk complete, reopen, assign, and add label can be undone for 10 seconds from the toast that appears after the action. Bulk delete moves tasks to the trash.
