---
id: doc/api-pagination
title: API pagination and limits
kind: doc
synthetic: true
---

# API pagination and limits

List endpoints such as `GET /api/projects/{id}/tasks` are paginated with `page` (1-based, default 1) and `pageSize` (default 50, maximum 200).

## Response shape

Responses include `items`, `page`, `pageSize`, and `total`. The number of pages is `ceil(total / pageSize)`. Every item appears on exactly one page; requesting every page in order returns all `total` items exactly once.

## Ordering

Results are ordered by the requested sort field and then by task `id` as a tiebreaker, so pagination is stable even when many tasks share the same sort value.

## Rate limits

The API allows 600 requests per minute per token. Exceeding the limit returns HTTP 429 with a `Retry-After` header.
