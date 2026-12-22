# Column mapping evaluation

- Mode: `llm`
- Generated: 2026-12-22T18:16:07.778Z

| sample             | correct | incorrect | missed | spurious | precision | recall |
| ------------------ | ------- | --------- | ------ | -------- | --------- | ------ |
| alias-hits         | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| competing-columns  | 4       | 0         | 0      | 0        | 100.0%    | 100.0% |
| distractor-columns | 2       | 0         | 0      | 0        | 100.0%    | 100.0% |
| erp-abbreviations  | 6       | 0         | 0      | 0        | 100.0%    | 100.0% |
| exact-titles       | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| german-headers     | 5       | 0         | 0      | 0        | 100.0%    | 100.0% |
| lookalike-traps    | 2       | 0         | 0      | 0        | 100.0%    | 100.0% |
| missing-optional   | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| noisy-headers      | 5       | 0         | 0      | 0        | 100.0%    | 100.0% |
| semantic-names     | 3       | 0         | 0      | 0        | 100.0%    | 100.0% |
| spanish-contacts   | 6       | 0         | 0      | 0        | 100.0%    | 100.0% |
| wide-shop-export   | 6       | 0         | 0      | 0        | 100.0%    | 100.0% |
| OVERALL (micro)    | 48      | 0         | 0      | 0        | 100.0%    | 100.0% |

## Per-sample detail

### alias-hits

Every header is covered by the alias dictionary.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| First Name      | fname    | fname    |
| Last Name       | surname  | surname  |
| Email           | e-mail   | e-mail   |

### competing-columns

Several near-duplicate price and date columns, of which only one fits each template column.

| template column | expected     | proposed     |
| --------------- | ------------ | ------------ |
| order_id        | Order No     | Order No     |
| order_date      | Created Date | Created Date |
| shipped_date    | Ship Date    | Ship Date    |
| price           | List Price   | List Price   |

### distractor-columns

One alias hit, one semantic match, and unrelated columns that must stay unmapped.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| name            | Product  | Product  |
| price           | Cost     | Cost     |

### erp-abbreviations

ERP export with terse abbreviated headers.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| sku             | ITM_NO   | ITM_NO   |
| name            | ITM_DESC | ITM_DESC |
| unit            | UOM_CD   | UOM_CD   |
| quantity        | QTY_OH   | QTY_OH   |
| cost            | STD_CST  | STD_CST  |
| currency        | CUR_CD   | CUR_CD   |

### exact-titles

CSV headers equal the template titles, in a different order and casing.

| template column | expected | proposed |
| --------------- | -------- | -------- |
| name            | NAME     | NAME     |
| price           | Price    | Price    |
| sku             | sku      | sku      |

### german-headers

German product list mapped to an English template, with both purchase and selling price.

| template column | expected      | proposed      |
| --------------- | ------------- | ------------- |
| sku             | Artikelnummer | Artikelnummer |
| name            | Bezeichnung   | Bezeichnung   |
| price           | Verkaufspreis | Verkaufspreis |
| quantity        | Lagerbestand  | Lagerbestand  |
| supplier        | Lieferant     | Lieferant     |

### lookalike-traps

Headers that look like template columns but hold different data, so those columns must stay unmapped.

| template column  | expected      | proposed      |
| ---------------- | ------------- | ------------- |
| name             | Customer Name | Customer Name |
| total            | Order Total   | Order Total   |
| email            | _unmapped_    | _unmapped_    |
| phone            | _unmapped_    | _unmapped_    |
| company          | _unmapped_    | _unmapped_    |
| discount_percent | _unmapped_    | _unmapped_    |

### missing-optional

An optional template column has no counterpart in the CSV and must stay unmapped.

| template column | expected      | proposed      |
| --------------- | ------------- | ------------- |
| name            | Full Name     | Full Name     |
| email           | Contact Email | Contact Email |
| phone           | Mobile        | Mobile        |
| company         | _unmapped_    | _unmapped_    |

### noisy-headers

Headers with a mojibake BOM, emoji, stray punctuation, odd casing and irregular spacing.

| template column | expected            | proposed            |
| --------------- | ------------------- | ------------------- |
| sku             | ï»¿SKU #            | ï»¿SKU #            |
| name            | 📦 PRODUCT\_\_NAME  | 📦 PRODUCT\_\_NAME  |
| price           | 💲 Price (USD) \*   | 💲 Price (USD) \*   |
| quantity        | qty. IN--stock      | qty. IN--stock      |
| supplier_email  | ✉️ Supplier E-Mail: | ✉️ Supplier E-Mail: |

### semantic-names

Headers have no alias entry; only semantic understanding resolves them.

| template column | expected         | proposed         |
| --------------- | ---------------- | ---------------- |
| name            | Item Description | Item Description |
| price           | Unit Cost        | Unit Cost        |
| quantity        | Qty on hand      | Qty on hand      |

### spanish-contacts

CRM contacts export in Spanish: a different domain, with competing phone and date columns.

| template column | expected           | proposed           |
| --------------- | ------------------ | ------------------ |
| first_name      | Nombre             | Nombre             |
| last_name       | Apellidos          | Apellidos          |
| email           | Correo electrónico | Correo electrónico |
| phone           | Teléfono móvil     | Teléfono móvil     |
| country         | País               | País               |
| signup_date     | Fecha de alta      | Fecha de alta      |

### wide-shop-export

Wide shop platform export where a few of 27 columns are relevant and several resemble them.

| template column | expected              | proposed              |
| --------------- | --------------------- | --------------------- |
| sku             | Variant SKU           | Variant SKU           |
| name            | Title                 | Title                 |
| price           | Variant Price         | Variant Price         |
| cost            | Cost per item         | Cost per item         |
| quantity        | Variant Inventory Qty | Variant Inventory Qty |
| barcode         | Variant Barcode       | Variant Barcode       |
