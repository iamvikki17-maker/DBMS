DBMS Assignment 2: Two Business Problems, Analysed With Queries

Author: Bikash KumarCourse: Big Data Management & Analytics (DBMS) — Assignment 2 (15 Marks, Individual)Database: MongoDB (DBMS_A2) — distinct from Assignment 1 (library_db)Dataset: Brazilian E-Commerce Public Dataset by OlistPrimary Script: DBMS_assignment2.jsReport: 075057_Bikash kumar_Assignment 2_report.pdf

1. Overview

This repository contains the reproducible MongoDB pipeline, audit checks, and final report for DBMS Assignment 2. Using normalized MongoDB collections and aggregation pipelines ($match, $lookup, $dateTrunc, $group, $facet), the analysis investigates two distinct business problems across 20 complete active months (2017-01-01 to 2018-08-31 UTC):

Problem 1 — Regional Late-Delivery Performance: Which customer states should be prioritized for carrier SLA audits, secondary 3PL onboarding, or ETA buffer recalibration? (96,203 delivered orders)

Problem 2 — Category Low-Review Rate (On-Time vs. Late): Which product categories require product/listing/packaging QA audits versus delivery-speed improvements? (96,350 unique order–category pairs across 95,560 reviewed delivered orders)

All six raw collections remain untouched as an audit baseline. Both analysis pipelines reconcile directly against cleaned source collections with DIFF = 0.

2. Dataset Information

Name: Brazilian E-Commerce Public Dataset by Olist (archive.zip, 9 CSVs; 44.7 MB compressed / 126.2 MB uncompressed)

Source: Kaggle — Olist Brazilian E-Commerce

Licence: CC BY-NC-SA 4.0

Raw Date Span: 2016-09-04T21:15:19.000Z to 2018-10-17T17:30:18.000Z

Analysis Window: 2017-01-01T00:00:00Z to 2018-08-31T23:59:59Z (excludes 267 sparse 2016 ramp-up delivered orders; 2016-11 has 0)

Active Collections Imported into DBMS_A2

Raw Collection

Source File Size (B)

Raw Docs

Clean Collection

Clean Docs

Notes

orders_raw

17,654,914

99,441

orders_clean

99,441

Normalized 3,162 binData UUID docs; parsed 5 dates to UTC Date

customers_raw

9,033,957

99,441

customers_clean

99,441

Normalized 3,055 binData docs; standardized city/state casing

order_items_raw

15,438,671

112,650

order_items_clean

112,650

Normalized 4,241 binData docs; cast price, freight_value

products_raw

2,379,446

32,951

products_clean

32,951

Normalized 543 binData docs; 610 nulls kept as MISSING_CATEGORY

category_translation_raw

2,613

71

category_translation_clean

71

Trimmed/lowercased PT→EN labels; 2 untranslated kept explicitly

reviews_raw

14,451,670

99,224

reviews_dedup

98,673

Collapsed 547 multi-review orders (551 extra rows) to latest review

Excluded/Unused CSVs: olist_order_payments_dataset.csv and olist_sellers_dataset.csv (outside scope of Problems 1 & 2); olist_geolocation_dataset.csv (61.3 MB duplicate zip coordinates, unnecessary for state/category analysis).

3. Prerequisites & How to Reproduce

Prerequisites

MongoDB (v6.0+ or v7.0+ recommended for $dateTrunc)

mongosh (MongoDB Shell)

MongoDB Compass or mongoimport (Database Tools)

Step 1: Import the 6 Active CSVs into DBMS_A2

Import each CSV into its own untouched *_raw collection in database DBMS_A2:

mongoimport --db DBMS_A2 --collection orders_raw --type csv --headerline --file olist_orders_dataset.csv
mongoimport --db DBMS_A2 --collection customers_raw --type csv --headerline --file olist_customers_dataset.csv
mongoimport --db DBMS_A2 --collection order_items_raw --type csv --headerline --file olist_order_items_dataset.csv
mongoimport --db DBMS_A2 --collection products_raw --type csv --headerline --file olist_products_dataset.csv
mongoimport --db DBMS_A2 --collection category_translation_raw --type csv --headerline --file product_category_name_translation.csv
mongoimport --db DBMS_A2 --collection reviews_raw --type csv --headerline --file olist_order_reviews_dataset.csv

Step 2: Run the Reproducible Pipeline Script

Execute DBMS_assignment2.js and capture the full terminal output for verification:

mongosh --quiet "mongodb://127.0.0.1:27017/DBMS_A2" DBMS_assignment2.js > a2_output.txt

(Alternatively, inside MongoDB Compass's >_MONGOSH shell, run load("path/to/DBMS_assignment2.js").)

What DBMS_assignment2.js performs:

Part 0: Raw collection inventory and BSON field-type checks (detects mixed string / binData UUIDs).

Part A: Pre-cleaning audits (missing keys, duplicates, statuses, price/freight validity, review scores, date anomalies).

Part B: Builds indexed *_clean collections and reviews_dedup using $out, keeping all *_raw collections untouched.

Part C: Executes Problem 1 & Problem 2 aggregation pipelines and prints direct source reconciliations.

4. Key Findings & Reconciliation Summary

Problem 1: Regional Late-Delivery Performance (n >= 500 threshold)

Overall Late Rate: 6.79% (6,531 / 96,203 delivered orders; 17 ranked states cover 97.38% of volume).

Highest Late Rates: MA (17.53%, 10.50d avg delay), CE (13.83%, 15.18d avg delay), BA (12.17%), RJ (12.14%, 1,495 late orders = 22.89% of all late deliveries).

Lowest Late Rates: PR (4.06%), SP (4.50%, 1,817 late orders), MG (4.59%).

Volume Concentration: SP + RJ together account for 50.71% of all late deliveries.

Problem 2: Category Low-Review Rate (n >= 100 pairs threshold)

On-Time vs. Late Gap: Late-delivery pairs receive 1–2★ reviews 62.42% of the time (3,992 / 6,395) versus 9.53% on time (8,573 / 89,955) — a 6.55× (+52.89 pp) gap.

High On-Time Low Rates: fashion_male_clothing (20.00%, n=100) and office_furniture (18.25%, lowest avg score 3.65).

Volume Drivers: bed_bath_table, furniture_decor, computers_accessories, and watches_gifts account for 32.72% of all low reviews (4,111 pairs).

Metadata Blind Spot: MISSING_CATEGORY contains 1,380 pairs (241 low; 17.46%).

Reconciliation Verification (DIFF = 0)

Check

Pipeline Output

Direct Cleaned Source

DIFF

Status

P1: Ranked + Excluded = Delivered Orders

93,681 + 2,522 = 96,203

96,203 (orders_clean)

0

Pass

P1: Ranked + Excluded = Late Orders

6,237 + 294 = 6,531

6,531 (orders_clean)

0

Pass

P2: Ranked + Excluded = Order–Category Pairs

95,523 + 827 = 96,350

96,350 (95,560 + 790 - 0)

0

Pass

P2: Ranked + Excluded = Low-Review Pairs

12,465 + 100 = 12,565

12,565 (reviews_dedup)

0

Pass

Category Label Coverage

71 + 2 + 1 = 74

74 distinct labels

0

Pass

5. Key Limitations

Non-Causal Scope: Observational aggregations identify associations, not causal effects (unmeasured confounders include seller location, interstate distance, carrier identity, weather, and item fragility).

Exclusions: Excludes 2,963 non-delivered orders, 8 delivered orders missing delivered_ts, 267 sparse 2016 orders, and 643 unreviewed delivered orders (0.67%).

Attribution & Tails: Retaining extreme delays makes mean delay sensitive to outliers; keeping only the latest review per order_id masks earlier complaints; copying one order-level score across 772 multi-category orders creates 790 extra pairs.

6. Submission Contents

075057_Bikash kumar_Assignment 2_report.pdf — Complete 8-page report with quality checklist, methodology, full tables, reconciliations, recommendations, and limitations.

DBMS_assignment2.js — Reproducible mongosh script (Parts 0, A, B, and C).

a2_output.txt (optional) — Verbatim terminal execution log.

README.md — This documentation file.
