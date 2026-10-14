# Knowledge corpus (synthetic)

Retrieval corpus for PatchDesk: product documentation and resolved tickets for **Taskboard**, the demo task-management app in `patchdesk-demo-target`.

- Every file here is **synthetic**: written for this project, not taken from real customers.
- Each file has frontmatter with a stable `id` (`doc/<slug>` or `resolved/<RT-id>`). That id is the source ID cited as evidence.
- **Never** put eval tickets, eval labels, or answer keys here. `pnpm evals` refuses to run if it finds eval text in the corpus.

Ingest with `pnpm knowledge:ingest` (also run by `pnpm db:seed`).
