---
id: doc/due-dates-and-timezones
title: Due dates and timezones
kind: doc
synthetic: true
---

# Due dates and timezones

A due date is a calendar date with no time of day, stored as `YYYY-MM-DD`. It means "due by the end of that day" for whoever is looking at it.

## Display

Due dates are displayed as the same calendar date for every viewer, in every timezone. A task due on 2026-03-10 shows "Mar 10" in Tokyo, London, and Los Angeles.

## Timezone setting

Each user has a timezone setting (IANA name such as `America/Chicago`). The timezone is used to decide what "today" and "overdue" mean for that user and when reminders are sent. It must never shift the displayed due date.

## Due times

Due times are not supported. Tasks that need a time should put it in the notes. A feature request for due times is tracked on the roadmap.

## API format

The API accepts and returns due dates as `YYYY-MM-DD` strings. Clients must not convert them to timestamps.
