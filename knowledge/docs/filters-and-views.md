---
id: doc/filters-and-views
title: Filters and saved views
kind: doc
synthetic: true
---

# Filters and saved views

The board can be filtered by label, assignee, status, priority, and due window. Filters combine with AND: a task must match every active filter to be shown.

## Label filters

Labels are matched by name. Label names are displayed exactly as typed when the label was created. A filter on a label shows every task that carries that label.

## Due windows

The due window filter supports `overdue` (due date before today in the viewer's timezone), `today`, `this week` (Monday to Sunday), and `no due date`.

## Saved views

A saved view stores a set of filters and a sort order under a name. Saved views are personal unless shared with the project. Opening a saved view applies its filters to the current board.

## Acting on filtered lists

Actions taken from a filtered or sorted list (complete, assign, move, delete) apply to the tasks the user selected, identified by task id, regardless of the current filter or sort order.
