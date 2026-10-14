---
id: doc/csv-import-export
title: CSV import and export
kind: doc
synthetic: true
---

# CSV import and export

Projects can be exported to CSV and tasks can be imported from CSV.

## Export format

Exports use RFC 4180 CSV with a header row: `id,title,status,due_date,labels,assignee,priority,notes`. Fields containing commas, double quotes, or line breaks are wrapped in double quotes, and double quotes inside a field are doubled. Labels are joined with `;`. Files are UTF-8 without a byte order mark.

## Import

Imports accept the same columns (except `id`, which is ignored). Up to 5,000 rows per file. Rows that fail validation are reported with their line number and skipped; valid rows are imported. A UTF-8 byte order mark at the start of the file is accepted.

## Large exports

Exports of more than 10,000 tasks are generated in the background and delivered by email link.
