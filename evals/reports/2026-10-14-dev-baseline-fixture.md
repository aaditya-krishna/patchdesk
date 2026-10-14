# Eval report: dev split, baseline-fixture

- Date: 2026-10-14T08:49:55.374Z
- Run ID: `f12e04d2-5ca8-4b13-babd-f137cb3f6246`
- Dataset: `evals/datasets/dev.jsonl`, 30 cases (all synthetic), sha256 `997d5cd894c9ac1b`
- Corpus: 27 documents (leakage check passed)
- Embedding model: Xenova/all-MiniLM-L6-v2 (384d)
- Triage: fixture `fixture-rules-v1`, context assembled, evidence pgvector cosine, Xenova/all-MiniLM-L6-v2 (384d)

## Retrieval (top 5, one result per source document)

| Retriever                                                  | Labeled cases | Recall@5 | Hit@5  | MRR   | No-match cases | No-match returned results | No-match mean top score | Labeled mean top score |
| ---------------------------------------------------------- | ------------- | -------- | ------ | ----- | -------------- | ------------------------- | ----------------------- | ---------------------- |
| keyword (postgres-fts english, OR-ed lexemes, ts_rank_cd)  | 24            | 100.0%   | 100.0% | 0.882 | 6              | 6/6                       | 0.533                   | 0.971                  |
| semantic (pgvector cosine, Xenova/all-MiniLM-L6-v2 (384d)) | 24            | 97.2%    | 100.0% | 0.972 | 6              | 6/6                       | 0.304                   | 0.648                  |

Scores are not comparable across retrievers (ts_rank_cd vs. cosine similarity). No-match rows show whether a retriever returns plausible-looking results when nothing relevant exists, which is what a score threshold would have to filter.

## Triage

> **Fixture adapter.** These numbers measure deterministic keyword rules, not a model. They are a floor to compare real triage against.

| Metric                                     | Value                 |
| ------------------------------------------ | --------------------- |
| Category accuracy                          | 36.7% (11/30)         |
| Failed (invalid output or error)           | 0                     |
| Clarification rate, underspecified tickets | 100.0%                |
| Clarification rate, well-specified tickets | 72.0%                 |
| Reported insufficient evidence             | 100.0%                |
| Cited any evidence                         | 0.0%                  |
| Latency p50 / p95                          | 0 ms / 1 ms           |
| Tokens (input / output)                    | n/a (no model call)   |
| Estimated cost                             | $0.0000 (upper bound) |

Per-category accuracy:

| Expected category | Accuracy | Predicted as                           |
| ----------------- | -------- | -------------------------------------- |
| bug               | 27.3%    | bug: 3, unclear: 8                     |
| duplicate         | 0.0%     | unclear: 5, bug: 1                     |
| feature_request   | 60.0%    | unclear: 1, feature_request: 3, bug: 1 |
| question          | 100.0%   | question: 4                            |
| unclear           | 25.0%    | bug: 3, unclear: 1                     |

<details><summary>Per-case triage results</summary>

| Case   | Expected        | Predicted       | Missing info items | Cited |
| ------ | --------------- | --------------- | ------------------ | ----- |
| EV-001 | bug             | bug             | 1                  | -     |
| EV-002 | bug             | unclear         | 2                  | -     |
| EV-003 | bug             | unclear         | 3                  | -     |
| EV-004 | bug             | unclear         | 2                  | -     |
| EV-005 | bug             | unclear         | 2                  | -     |
| EV-006 | bug             | unclear         | 3                  | -     |
| EV-007 | duplicate       | unclear         | 3                  | -     |
| EV-008 | duplicate       | unclear         | 4                  | -     |
| EV-009 | duplicate       | bug             | 4                  | -     |
| EV-010 | duplicate       | unclear         | 4                  | -     |
| EV-011 | feature_request | unclear         | 4                  | -     |
| EV-012 | feature_request | feature_request | 0                  | -     |
| EV-013 | feature_request | feature_request | 0                  | -     |
| EV-014 | feature_request | bug             | 4                  | -     |
| EV-015 | question        | question        | 0                  | -     |
| EV-016 | question        | question        | 0                  | -     |
| EV-017 | question        | question        | 0                  | -     |
| EV-018 | unclear         | bug             | 4                  | -     |
| EV-019 | unclear         | unclear         | 4                  | -     |
| EV-020 | unclear         | bug             | 4                  | -     |
| EV-021 | bug             | bug             | 3                  | -     |
| EV-022 | bug             | unclear         | 3                  | -     |
| EV-023 | duplicate       | unclear         | 4                  | -     |
| EV-024 | bug             | bug             | 4                  | -     |
| EV-025 | question        | question        | 0                  | -     |
| EV-026 | duplicate       | unclear         | 4                  | -     |
| EV-027 | feature_request | feature_request | 0                  | -     |
| EV-028 | bug             | unclear         | 3                  | -     |
| EV-029 | unclear         | bug             | 4                  | -     |
| EV-030 | bug             | unclear         | 4                  | -     |

</details>

## Limitations

- 30 synthetic cases written by the project author, and a synthetic 27-document corpus. Results do not predict behavior on real tickets.
- The corpus and the eval tickets were written by the same author, so they likely share vocabulary. This probably flatters keyword retrieval more than semantic retrieval.
- One run. No variance estimate; differences of a few cases are within noise.
- Relevance labels were assigned by one person and may be incomplete (a retriever can be penalized for a relevant source nobody labeled).
- Clarification is measured as "listed at least one missing-information item", not whether the items were the right ones.
- This report states measurements only; it does not establish why one configuration differs from another.
