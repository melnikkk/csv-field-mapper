# Column mapping evaluation

- Mode: `offline` (LLM not called; alias dictionary and title matching only)
- Generated: 2026-11-28T13:49:07.094Z

| sample             | correct | incorrect | missed | spurious | precision | recall |
| ------------------ | ------- | --------- | ------ | -------- | --------- | ------ |
| alias-hits         | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| distractor-columns | 1       | 0         | 1      | 0        | 100.0%    | 50.0%  |
| exact-titles       | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| missing-optional   | 1       | 0         | 2      | 0        | 100.0%    | 33.3%  |
| semantic-names     | 0       | 0         | 3      | 0        | 100.0%    | 0.0%   |
| OVERALL (micro)    | 8       | 0         | 6      | 0        | 100.0%    | 57.1%  |

## Per-sample detail

### alias-hits

Every header is covered by the alias dictionary.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| First Name      | fname    | fname    |
| Last Name       | surname  | surname  |
| Email           | e-mail   | e-mail   |

### distractor-columns

One alias hit, one semantic match, and unrelated columns that must stay unmapped.

| template column | expected | proposed   |
| --------------- | -------- | ---------- |
| name            | Product  | Product    |
| price           | Cost     | _unmapped_ |

### exact-titles

CSV headers equal the template titles, in a different order and casing.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| name            | NAME     | NAME     |
| price           | Price    | Price    |
| sku             | sku      | sku      |

### missing-optional

An optional template column has no counterpart in the CSV and must stay unmapped.

| template column | expected      | proposed   |
| --------------- | ------------- | ---------- |
| name            | Full Name     | Full Name  |
| email           | Contact Email | _unmapped_ |
| phone           | Mobile        | _unmapped_ |
| company         | _unmapped_    | _unmapped_ |

### semantic-names

Headers have no alias entry; only semantic understanding resolves them.

| template column | expected         | proposed   |
| --------------- | ---------------- | ---------- |
| name            | Item Description | _unmapped_ |
| price           | Unit Cost        | _unmapped_ |
| quantity        | Qty on hand      | _unmapped_ |
