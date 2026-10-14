# Eval report: dev split, claude-attempt

- Date: 2026-10-14T08:49:31.926Z
- Run ID: `c20236d6-ab60-4ed3-944e-994af9825f08`
- Dataset: `evals/datasets/dev.jsonl`, 30 cases (all synthetic), sha256 `997d5cd894c9ac1b`
- Corpus: 27 documents (leakage check passed)
- Embedding model: Xenova/all-MiniLM-L6-v2 (384d)
- Triage: claude `claude-opus-5-5`, context assembled, evidence pgvector cosine, Xenova/all-MiniLM-L6-v2 (384d)

## Retrieval (top 5, one result per source document)

| Retriever                                                 | Labeled cases | Recall@5 | Hit@5  | MRR   | No-match cases | No-match returned results | No-match mean top score | Labeled mean top score |
| --------------------------------------------------------- | ------------- | -------- | ------ | ----- | -------------- | ------------------------- | ----------------------- | ---------------------- |
| keyword (postgres-fts english, OR-ed lexemes, ts_rank_cd) | 24            | 100.0%   | 100.0% | 0.882 | 6              | 6/6                       | 0.533                   | 0.971                  |

Scores are not comparable across retrievers (ts_rank_cd vs. cosine similarity). No-match rows show whether a retriever returns plausible-looking results when nothing relevant exists, which is what a score threshold would have to filter.

## Triage

**not_run**: Could not resolve authentication method. Expected one of apiKey, authToken, credentials, config, or profile to be set. Or for one of the "X-Api-Key" or "Authorization" headers to be explicitly omitted

## Limitations

- 30 synthetic cases written by the project author, and a synthetic 27-document corpus. Results do not predict behavior on real tickets.
- One run. No variance estimate; differences of a few cases are within noise.
- Relevance labels were assigned by one person and may be incomplete (a retriever can be penalized for a relevant source nobody labeled).
- Clarification is measured as "listed at least one missing-information item", not whether the items were the right ones.
- This report states measurements only; it does not establish why one configuration differs from another.
