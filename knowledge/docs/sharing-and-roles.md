---
id: doc/sharing-and-roles
title: Sharing and project roles
kind: doc
synthetic: true
---

# Sharing and project roles

Projects are shared by inviting members by email. Each member has one role.

## Roles

- **Owner:** everything, including inviting and removing members, changing roles, and restoring deleted tasks.
- **Editor:** create, edit, complete, and delete tasks; manage labels.
- **Viewer:** read-only access to tasks, comments, and saved views shared with the project.

Role checks apply to the web app and the API equally. A viewer receives HTTP 403 for any write request.

## Removing members

Removing a member unassigns their open tasks. Removed members no longer appear in assignee pickers or filters.
