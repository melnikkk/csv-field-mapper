# Column mapping evaluation

- Mode: `llm`
- Generated: 2026-11-28T13:49:59.911Z

| sample             | correct | incorrect | missed | spurious | precision | recall |
| ------------------ | ------- | --------- | ------ | -------- | --------- | ------ |
| alias-hits         | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| distractor-columns | 2       | 0         | 0      | 0        | 100.0%    | 100.0% |
| exact-titles       | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| missing-optional   | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| semantic-names     | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| OVERALL (micro)    | 14      | 0         | 0      | 0        | 100.0%    | 100.0% |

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

| template column | expected | proposed |
| --------------- | -------- | -------- |
| name            | Product  | Product  |
| price           | Cost     | Cost     |

### exact-titles

CSV headers equal the template titles, in a different order and casing.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| name            | NAME     | NAME     |
| price           | Price    | Price    |
| sku             | sku      | sku      |

### missing-optional

An optional template column has no counterpart in the CSV and must stay unmapped.

| template column | expected      | proposed      |
| --------------- | ------------- | ------------- |
| name            | Full Name     | Full Name     |
| email           | Contact Email | Contact Email |
| phone           | Mobile        | Mobile        |
| company         | _unmapped_    | _unmapped_    |

### semantic-names

Headers have no alias entry; only semantic understanding resolves them.

| template column | expected         | proposed         |
| --------------- | ---------------- | ---------------- |
| name            | Item Description | Item Description |
| price           | Unit Cost        | Unit Cost        |
| quantity        | Qty on hand      | Qty on hand      |
