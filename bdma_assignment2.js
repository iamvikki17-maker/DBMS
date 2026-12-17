/**
 * BDMA Assignment 2 — Complete Reproducible mongosh Script
 * Title:    Two Business Problems, Analysed With Queries
 * Dataset:  Brazilian E-Commerce Public Dataset by Olist
 * Source:   https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce
 * Licence:  Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)
 *           https://creativecommons.org/licenses/by-nc-sa/4.0/
 * Distinct: Assignment 1 used library_db; Assignment 2 uses DBMS_A2 (Olist).
 * Database: DBMS_A2
 *
 * ---------------------------------------------------------------------------
 * PREREQUISITE — Import the 6 active CSVs into separate *_raw collections
 * (Leave *_raw collections untouched forever as your audit baseline.)
 * ---------------------------------------------------------------------------
 * Run these commands from the folder containing the unzipped CSV files:
 *
 *   mongoimport --db DBMS_A2 --collection orders_raw --type csv --headerline --file olist_orders_dataset.csv
 *   mongoimport --db DBMS_A2 --collection customers_raw --type csv --headerline --file olist_customers_dataset.csv
 *   mongoimport --db DBMS_A2 --collection order_items_raw --type csv --headerline --file olist_order_items_dataset.csv
 *   mongoimport --db DBMS_A2 --collection products_raw --type csv --headerline --file olist_products_dataset.csv
 *   mongoimport --db DBMS_A2 --collection category_translation_raw --type csv --headerline --file product_category_name_translation.csv
 *   mongoimport --db DBMS_A2 --collection reviews_raw --type csv --headerline --file olist_order_reviews_dataset.csv
 *
 * (Unused files documented in report: olist_order_payments_dataset.csv,
 *  olist_sellers_dataset.csv; excluded: olist_geolocation_dataset.csv.)
 *
 * ---------------------------------------------------------------------------
 * HOW TO RUN & SAVE COMPLETE OUTPUT LOG
 * ---------------------------------------------------------------------------
 * Option 1 — Terminal / Command Prompt (local MongoDB; recommended):
 *   mongosh --quiet "mongodb://127.0.0.1:27017/DBMS_A2" bdma_assignment2.js > a2_output.txt
 *
 * Option 2 — Terminal / Command Prompt (MongoDB Atlas):
 *   mongosh --quiet "YOUR_ATLAS_CONNECTION_STRING/DBMS_A2" bdma_assignment2.js > a2_output.txt
 *
 * Option 3 — Inside MongoDB Compass >_MONGOSH shell:
 *   load("C:/path/to/bdma_assignment2.js")    // Use forward slashes on Windows
 */

(() => {
  const a2 = db.getSiblingDB("DBMS_A2");

  // Guard: stop safely if raw collections are not imported yet
  if (a2.orders_raw.countDocuments({}) === 0) {
    print("ERROR: DBMS_A2.orders_raw is empty. Import the 6 raw CSVs before running this script.");
    return;
  }

  // Analysis window [START, END) in UTC and minimum-count ranking thresholds
  const START = ISODate("2017-01-01T00:00:00Z");
  const END   = ISODate("2018-09-01T00:00:00Z");
  const MIN_STATE_ORDERS = 500;
  const MIN_CAT_REVIEWS  = 100;

  // =========================================================================
  // HELPERS
  // =========================================================================
  const cleanStr = (f) => ({
    $cond: [
      { $eq: [{ $type: f }, "string"] },
      {
        $let: {
          vars: { t: { $trim: { input: f } } },
          in: { $cond: [{ $eq: ["$$t", ""] }, null, "$$t"] }
        }
      },
      {
        $cond: [
          { $in: [{ $type: f }, ["missing", "null"]] },
          null,
          { $toString: f }
        ]
      }
    ]
  });

  const cleanLower = (f) => ({
    $let: {
      vars: { s: cleanStr(f) },
      in: { $cond: [{ $eq: ["$$s", null] }, null, { $toLower: "$$s" }] }
    }
  });

  const cleanUpper = (f) => ({
    $let: {
      vars: { s: cleanStr(f) },
      in: { $cond: [{ $eq: ["$$s", null] }, null, { $toUpper: "$$s" }] }
    }
  });

  // Preserve binData temporarily so $trim does not error; JS step below converts UUID -> hex32
  const keepBinOrCleanId = (f) => ({
    $cond: [{ $eq: [{ $type: f }, "binData"] }, f, cleanLower(f)]
  });

  const toCleanDate = (f) => ({
    $cond: [
      { $eq: [{ $type: f }, "date"] },
      f,
      {
        $cond: [
          { $and: [{ $eq: [{ $type: f }, "string"] }, { $ne: [f, ""] }] },
          {
            $dateFromString: {
              dateString: { $trim: { input: f } },
              format: "%Y-%m-%d %H:%M:%S",
              timezone: "UTC",
              onError: null,
              onNull: null
            }
          },
          null
        ]
      }
    ]
  });

  const dayTrunc = (f) => ({ $dateTrunc: { date: f, unit: "day", timezone: "UTC" } });

  const dupCount = (col, field) =>
    a2.getCollection(col).aggregate([
      { $group: { _id: `$${field}`, c: { $sum: 1 } } },
      { $match: { c: { $gt: 1 } } },
      { $group: { _id: null, dup_keys: { $sum: 1 }, extra_rows: { $sum: { $subtract: ["$c", 1] } } } }
    ], { allowDiskUse: true }).toArray();

  const orphanCount = (fromCol, localF, toCol, foreignF) =>
    a2.getCollection(fromCol).aggregate([
      { $lookup: { from: toCol, localField: localF, foreignField: foreignF, as: "m" } },
      { $match: { m: { $size: 0 } } },
      { $count: "orphans" }
    ], { allowDiskUse: true }).toArray();

  const binToHex32 = (v) => {
    if (v === null || v === undefined) return null;
    if (typeof v === "string") return v.trim().toLowerCase();
    if (typeof v.toHexString === "function") {
      return v.toHexString().replace(/-/g, "").toLowerCase();
    }
    const m = String(v).match(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i);
    if (m) return m[0].replace(/-/g, "").toLowerCase();
    if (v.buffer) {
      return Buffer.from(v.buffer, v.byteOffset || 0, v.position || v.length || v.byteLength)
        .toString("hex")
        .toLowerCase();
    }
    throw new Error("Unexpected ID type: " + String(v));
  };

  const fixBinIdFields = (colName, fields) => {
    const col = a2.getCollection(colName);
    const orConds = fields.map((f) => ({ [f]: { $type: "binData" } }));
    const ops = [];
    let updatedDocs = 0;
    col.find({ $or: orConds }).forEach((doc) => {
      const setObj = {};
      fields.forEach((f) => {
        if (doc[f] !== null && doc[f] !== undefined && typeof doc[f] !== "string") {
          setObj[f] = binToHex32(doc[f]);
        }
      });
      if (Object.keys(setObj).length > 0) {
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: setObj } } });
        updatedDocs++;
      }
    });
    for (let i = 0; i < ops.length; i += 1000) {
      col.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
    }
    const remaining = col.countDocuments({ $or: orConds });
    print(`  ${colName}: normalized ${updatedDocs} docs | remaining binData: ${remaining}`);
  };

  // =========================================================================
  // PART 0: RAW COLLECTION INVENTORY, HEADERS (BOM CHECK) & BSON TYPES
  // =========================================================================
  const rawCollections = [
    "orders_raw",
    "customers_raw",
    "order_items_raw",
    "products_raw",
    "category_translation_raw",
    "reviews_raw"
  ];
  const typeFields = [
    "order_id", "customer_id", "customer_unique_id", "product_id", "seller_id",
    "review_id", "review_score", "price", "order_purchase_timestamp", "review_creation_date"
  ];

  print("=================================================================");
  print("PART 0: RAW INVENTORY, HEADERS & BSON FIELD TYPES");
  print("=================================================================");
  print("Current DB:", a2.getName());
  print("Collections:", JSON.stringify(a2.getCollectionNames().sort()));

  rawCollections.forEach((name) => {
    const col = a2.getCollection(name);
    const cnt = col.countDocuments({});
    const sample = col.findOne() || {};
    const keys = Object.keys(sample)
      .filter((k) => k !== "_id")
      .map((k) => k.replace(/^\uFEFF/, "[BOM]"));
    print(`\n=== ${name} | count: ${cnt} ===`);
    print("  fields:", keys.join(", "));
    typeFields
      .filter((f) => keys.includes(f) || keys.includes(`[BOM]${f}`))
      .forEach((f) => {
        const types = col
          .aggregate([{ $group: { _id: { $type: `$${f}` }, n: { $sum: 1 } } }])
          .toArray()
          .map((d) => `${d._id}:${d.n}`)
          .join(", ");
        print(`  ${f} -> ${types}`);
      });
  });

  // =========================================================================
  // PART A: PRE-CLEANING DATA QUALITY AUDIT
  // =========================================================================
  print("\n=================================================================");
  print("PART A: PRE-CLEANING DATA QUALITY AUDIT");
  print("=================================================================");

  print("\n=== A1. ORDER STATUS COUNTS (orders_raw) ===");
  printjson(a2.orders_raw.aggregate([
    { $group: { _id: "$order_status", n: { $sum: 1 } } },
    { $sort: { n: -1 } }
  ]).toArray());

  print("\n=== A2. MISSING / BLANK PRIMARY & FOREIGN IDs (RAW) ===");
  [
    ["orders_raw", "order_id"],
    ["orders_raw", "customer_id"],
    ["customers_raw", "customer_id"],
    ["order_items_raw", "order_id"],
    ["order_items_raw", "product_id"],
    ["products_raw", "product_id"],
    ["reviews_raw", "order_id"],
    ["reviews_raw", "review_id"]
  ].forEach(([c, f]) => {
    const n = a2.getCollection(c).countDocuments({
      $or: [{ [f]: { $exists: false } }, { [f]: null }, { [f]: "" }]
    });
    print(`  ${c}.${f} missing/null/blank: ${n}`);
  });

  print("\n=== A3. DUPLICATE KEY CHECKS (RAW) ===");
  [
    ["orders_raw", "order_id"],
    ["customers_raw", "customer_id"],
    ["products_raw", "product_id"],
    ["category_translation_raw", "product_category_name"],
    ["category_translation_raw", "product_category_name_english"],
    ["reviews_raw", "order_id"],
    ["reviews_raw", "review_id"]
  ].forEach(([c, f]) => {
    print(`  ${c}.${f}: ${JSON.stringify(dupCount(c, f))}`);
  });

  print("\n=== A4. DELIVERED ORDERS TIMESTAMP AUDIT (RAW) ===");
  printjson(a2.orders_raw.aggregate([
    { $match: { order_status: "delivered" } },
    {
      $project: {
        purchase_ts: toCleanDate("$order_purchase_timestamp"),
        delivered_ts: toCleanDate("$order_delivered_customer_date"),
        estimated_ts: toCleanDate("$order_estimated_delivery_date")
      }
    },
    {
      $group: {
        _id: null,
        delivered_total: { $sum: 1 },
        null_purchase_ts: { $sum: { $cond: [{ $eq: ["$purchase_ts", null] }, 1, 0] } },
        null_delivered_ts: { $sum: { $cond: [{ $eq: ["$delivered_ts", null] }, 1, 0] } },
        null_estimated_ts: { $sum: { $cond: [{ $eq: ["$estimated_ts", null] }, 1, 0] } },
        delivered_before_purchase: {
          $sum: {
            $cond: [
              { $and: [{ $ne: ["$delivered_ts", null] }, { $ne: ["$purchase_ts", null] }, { $lt: ["$delivered_ts", "$purchase_ts"] }] },
              1, 0
            ]
          }
        }
      }
    }
  ]).toArray());

  print("\n=== A5. ORDER ITEMS PRICE / FREIGHT AUDIT (RAW) ===");
  printjson(a2.order_items_raw.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        price_non_num: { $sum: { $cond: [{ $not: [{ $isNumber: "$price" }] }, 1, 0] } },
        price_lte_0: { $sum: { $cond: [{ $and: [{ $isNumber: "$price" }, { $lte: ["$price", 0] }] }, 1, 0] } },
        freight_non_num: { $sum: { $cond: [{ $not: [{ $isNumber: "$freight_value" }] }, 1, 0] } },
        freight_lt_0: { $sum: { $cond: [{ $and: [{ $isNumber: "$freight_value" }, { $lt: ["$freight_value", 0] }] }, 1, 0] } }
      }
    }
  ]).toArray());

  print("\n=== A6. PRODUCTS MISSING CATEGORY (RAW) ===");
  print("  products_raw missing/blank category:",
    a2.products_raw.countDocuments({
      $or: [{ product_category_name: { $exists: false } }, { product_category_name: null }, { product_category_name: "" }]
    }));

  print("\n=== A7. REVIEW SCORE DISTRIBUTION (RAW) ===");
  printjson(a2.reviews_raw.aggregate([
    { $group: { _id: "$review_score", n: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray());

  // =========================================================================
  // PART B: BUILD CLEAN COLLECTIONS, NORMALIZE binData UUIDs, DEDUP REVIEWS
  // =========================================================================
  print("\n=================================================================");
  print("PART B: CLEANING, ID NORMALIZATION, DEDUP & POST-CLEAN CHECKS");
  print("=================================================================");

  a2.orders_raw.aggregate([
    {
      $project: {
        _id: 0,
        order_id: keepBinOrCleanId("$order_id"),
        customer_id: keepBinOrCleanId("$customer_id"),
        order_status_clean: cleanLower("$order_status"),
        purchase_ts: toCleanDate("$order_purchase_timestamp"),
        approved_ts: toCleanDate("$order_approved_at"),
        carrier_ts: toCleanDate("$order_delivered_carrier_date"),
        delivered_ts: toCleanDate("$order_delivered_customer_date"),
        estimated_ts: toCleanDate("$order_estimated_delivery_date")
      }
    },
    { $out: "orders_clean" }
  ], { allowDiskUse: true });

  a2.customers_raw.aggregate([
    {
      $project: {
        _id: 0,
        customer_id: keepBinOrCleanId("$customer_id"),
        customer_unique_id: keepBinOrCleanId("$customer_unique_id"),
        customer_city_clean: cleanLower("$customer_city"),
        customer_state_clean: cleanUpper("$customer_state")
      }
    },
    { $out: "customers_clean" }
  ], { allowDiskUse: true });

  a2.order_items_raw.aggregate([
    {
      $project: {
        _id: 0,
        order_id: keepBinOrCleanId("$order_id"),
        order_item_id: { $convert: { input: "$order_item_id", to: "int", onError: null, onNull: null } },
        product_id: keepBinOrCleanId("$product_id"),
        seller_id: keepBinOrCleanId("$seller_id"),
        price_clean: { $convert: { input: "$price", to: "double", onError: null, onNull: null } },
        freight_clean: { $convert: { input: "$freight_value", to: "double", onError: null, onNull: null } }
      }
    },
    { $out: "order_items_clean" }
  ], { allowDiskUse: true });

  a2.products_raw.aggregate([
    {
      $project: {
        _id: 0,
        product_id: keepBinOrCleanId("$product_id"),
        product_category_name_clean: cleanLower("$product_category_name")
      }
    },
    { $out: "products_clean" }
  ], { allowDiskUse: true });

  a2.category_translation_raw.aggregate([
    {
      $project: {
        _id: 0,
        pt_name_clean: cleanLower("$product_category_name"),
        en_name_clean: cleanLower("$product_category_name_english")
      }
    },
    { $match: { pt_name_clean: { $ne: null } } },
    { $out: "category_translation_clean" }
  ]);

  a2.reviews_raw.aggregate([
    {
      $project: {
        _id: 0,
        order_id: keepBinOrCleanId("$order_id"),
        review_id: keepBinOrCleanId("$review_id"),
        review_score_clean: { $convert: { input: "$review_score", to: "int", onError: null, onNull: null } },
        review_creation_ts: toCleanDate("$review_creation_date"),
        review_answer_ts: toCleanDate("$review_answer_timestamp")
      }
    },
    { $out: "reviews_clean" }
  ], { allowDiskUse: true });

  print("\n=== B1. NORMALIZING binData (UUID) IDs TO LOWERCASE HEX32 STRINGS ===");
  fixBinIdFields("orders_clean", ["order_id", "customer_id"]);
  fixBinIdFields("customers_clean", ["customer_id", "customer_unique_id"]);
  fixBinIdFields("order_items_clean", ["order_id", "product_id", "seller_id"]);
  fixBinIdFields("products_clean", ["product_id"]);
  fixBinIdFields("reviews_clean", ["order_id", "review_id"]);

  // Deduplicate reviews_clean -> reviews_dedup (1 latest review per order_id)
  a2.reviews_clean.aggregate([
    { $match: { order_id: { $ne: null }, review_score_clean: { $gte: 1, $lte: 5 } } },
    { $sort: { order_id: 1, review_answer_ts: -1, review_creation_ts: -1, review_id: -1 } },
    { $group: { _id: "$order_id", doc: { $first: "$$ROOT" } } },
    { $replaceRoot: { newRoot: "$doc" } },
    { $project: { _id: 0 } },
    { $out: "reviews_dedup" }
  ], { allowDiskUse: true });

  // Create indexes AFTER $out (since $out replaces collections and drops old indexes)
  a2.orders_clean.createIndex({ order_id: 1 });
  a2.orders_clean.createIndex({ customer_id: 1 });
  a2.customers_clean.createIndex({ customer_id: 1 });
  a2.order_items_clean.createIndex({ order_id: 1 });
  a2.order_items_clean.createIndex({ product_id: 1 });
  a2.products_clean.createIndex({ product_id: 1 });
  a2.category_translation_clean.createIndex({ pt_name_clean: 1 });
  a2.reviews_dedup.createIndex({ order_id: 1 });

  print("\n=== B2. SAMPLE NORMALIZED UUID ORDER CHECK ===");
  printjson(a2.orders_clean.findOne({ order_id: "e481f51cbdc54678b7cc49136f2d6af7" }));

  print("\n=== B3. RAW vs CLEAN COUNTS ===");
  [
    ["orders_raw", "orders_clean"],
    ["customers_raw", "customers_clean"],
    ["order_items_raw", "order_items_clean"],
    ["products_raw", "products_clean"],
    ["category_translation_raw", "category_translation_clean"],
    ["reviews_raw", "reviews_clean"],
    ["reviews_clean", "reviews_dedup"]
  ].forEach(([r, c]) => {
    const rc = a2.getCollection(r).countDocuments({});
    const cc = a2.getCollection(c).countDocuments({});
    print(`  ${r}: ${rc} -> ${c}: ${cc} (dropped/merged: ${rc - cc})`);
  });

  print("\n=== B4. POST-CLEANING DUPLICATE KEY CHECKS ===");
  [
    ["orders_clean", "order_id"],
    ["customers_clean", "customer_id"],
    ["products_clean", "product_id"],
    ["reviews_dedup", "order_id"]
  ].forEach(([c, f]) => {
    print(`  ${c}.${f}: ${JSON.stringify(dupCount(c, f))}`);
  });

  print("\n=== B5. ORPHAN KEY CHECKS (PROVES HEX32 JOIN INTEGRITY) ===");
  print("  orders_clean -> customers_clean:", JSON.stringify(orphanCount("orders_clean", "customer_id", "customers_clean", "customer_id")));
  print("  order_items_clean -> orders_clean:", JSON.stringify(orphanCount("order_items_clean", "order_id", "orders_clean", "order_id")));
  print("  order_items_clean -> products_clean:", JSON.stringify(orphanCount("order_items_clean", "product_id", "products_clean", "product_id")));
  print("  reviews_dedup -> orders_clean:", JSON.stringify(orphanCount("reviews_dedup", "order_id", "orders_clean", "order_id")));

  print("\n=== B6. PORTUGUESE CATEGORIES MISSING ENGLISH TRANSLATION ===");
  printjson(a2.products_clean.aggregate([
    { $match: { product_category_name_clean: { $ne: null } } },
    { $lookup: { from: "category_translation_clean", localField: "product_category_name_clean", foreignField: "pt_name_clean", as: "t" } },
    { $match: { t: { $size: 0 } } },
    { $group: { _id: "$product_category_name_clean", products: { $sum: 1 } } },
    { $sort: { products: -1 } }
  ]).toArray());

  print("\n=== B7. FULL DATE SPAN & MONTHLY DELIVERED ORDERS vs. [START, END) ===");
  printjson(a2.orders_clean.aggregate([
    { $match: { purchase_ts: { $ne: null } } },
    { $group: { _id: null, min_purchase: { $min: "$purchase_ts" }, max_purchase: { $max: "$purchase_ts" } } }
  ]).toArray());

  let inWin = 0, outWin = 0;
  a2.orders_clean.aggregate([
    { $match: { order_status_clean: "delivered", purchase_ts: { $ne: null }, delivered_ts: { $ne: null }, estimated_ts: { $ne: null } } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m", date: "$purchase_ts", timezone: "UTC" } },
        n: { $sum: 1 },
        in_window: {
          $sum: {
            $cond: [{ $and: [{ $gte: ["$purchase_ts", START] }, { $lt: ["$purchase_ts", END] }] }, 1, 0]
          }
        }
      }
    },
    { $sort: { _id: 1 } }
  ]).forEach((m) => {
    inWin += m.in_window;
    outWin += (m.n - m.in_window);
    const tag = m.in_window === m.n ? "IN" : (m.in_window === 0 ? "EXCLUDED" : "PARTIAL");
    print(`  ${m._id}: ${m.n} (${tag})`);
  });
  print(`  Total IN window: ${inWin} | Total EXCLUDED: ${outWin}`);

  // =========================================================================
  // PART C: BUSINESS PROBLEM PIPELINES & DIRECT RECONCILIATIONS
  // =========================================================================
  print("\n=================================================================");
  print("PART C: ANALYSIS PIPELINES & SOURCE RECONCILIATIONS");
  print("=================================================================");

  const binLeft =
    a2.orders_clean.countDocuments({ $or: [{ order_id: { $type: "binData" } }, { customer_id: { $type: "binData" } }] }) +
    a2.customers_clean.countDocuments({ customer_id: { $type: "binData" } }) +
    a2.order_items_clean.countDocuments({ $or: [{ order_id: { $type: "binData" } }, { product_id: { $type: "binData" } }] }) +
    a2.products_clean.countDocuments({ product_id: { $type: "binData" } }) +
    a2.reviews_dedup.countDocuments({ order_id: { $type: "binData" } });
  print(`Pre-flight remaining binData IDs: ${binLeft}`);

  // --- PROBLEM 1: Late-Delivery Rate & Mean Delay Days by Customer State ---
  const p1 = a2.orders_clean.aggregate([
    {
      $match: {
        order_status_clean: "delivered",
        purchase_ts: { $gte: START, $lt: END },
        delivered_ts: { $ne: null },
        estimated_ts: { $ne: null }
      }
    },
    { $lookup: { from: "customers_clean", localField: "customer_id", foreignField: "customer_id", as: "cust" } },
    { $unwind: { path: "$cust", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        state: { $ifNull: ["$cust.customer_state_clean", "UNKNOWN"] },
        delay_days: {
          $divide: [{ $subtract: [dayTrunc("$delivered_ts"), dayTrunc("$estimated_ts")] }, 86400000]
        }
      }
    },
    { $addFields: { is_late: { $cond: [{ $gt: ["$delay_days", 0] }, 1, 0] } } },
    {
      $group: {
        _id: "$state",
        delivered_orders: { $sum: 1 },
        late_orders: { $sum: "$is_late" },
        delay_days_sum_late: { $sum: { $cond: [{ $eq: ["$is_late", 1] }, "$delay_days", 0] } }
      }
    },
    {
      $facet: {
        ranked_states: [
          { $match: { delivered_orders: { $gte: MIN_STATE_ORDERS } } },
          {
            $project: {
              _id: 0,
              state: "$_id",
              delivered_orders: 1,
              late_orders: 1,
              late_rate_pct: { $round: [{ $multiply: [{ $divide: ["$late_orders", "$delivered_orders"] }, 100] }, 2] },
              avg_delay_late_days: {
                $cond: [
                  { $gt: ["$late_orders", 0] },
                  { $round: [{ $divide: ["$delay_days_sum_late", "$late_orders"] }, 2] },
                  0
                ]
              }
            }
          },
          { $sort: { late_rate_pct: -1, delivered_orders: -1 } }
        ],
        excluded_states_list: [
          { $match: { delivered_orders: { $lt: MIN_STATE_ORDERS } } },
          {
            $project: {
              _id: 0,
              state: "$_id",
              delivered_orders: 1,
              late_orders: 1,
              late_rate_pct: { $round: [{ $multiply: [{ $divide: ["$late_orders", "$delivered_orders"] }, 100] }, 2] }
            }
          },
          { $sort: { delivered_orders: -1 } }
        ],
        ranked_summary: [
          { $match: { delivered_orders: { $gte: MIN_STATE_ORDERS } } },
          { $group: { _id: null, states: { $sum: 1 }, orders: { $sum: "$delivered_orders" }, late: { $sum: "$late_orders" } } }
        ],
        excluded_summary: [
          { $match: { delivered_orders: { $lt: MIN_STATE_ORDERS } } },
          { $group: { _id: null, states: { $sum: 1 }, orders: { $sum: "$delivered_orders" }, late: { $sum: "$late_orders" } } }
        ],
        pipeline_total: [
          { $group: { _id: null, orders: { $sum: "$delivered_orders" }, late: { $sum: "$late_orders" } } }
        ]
      }
    }
  ], { allowDiskUse: true }).toArray()[0];

  const p1Direct = a2.orders_clean.aggregate([
    {
      $match: {
        order_status_clean: "delivered",
        purchase_ts: { $gte: START, $lt: END },
        delivered_ts: { $ne: null },
        estimated_ts: { $ne: null }
      }
    },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        late: { $sum: { $cond: [{ $gt: [dayTrunc("$delivered_ts"), dayTrunc("$estimated_ts")] }, 1, 0] } }
      }
    }
  ], { allowDiskUse: true }).toArray()[0] || { orders: 0, late: 0 };

  print(`\n=== C1. PROBLEM 1: RANKED STATES (delivered >= ${MIN_STATE_ORDERS}) ===`);
  print("state | delivered | late | late_rate% | avg_delay_days_late_only");
  p1.ranked_states.forEach((r) =>
    print(`  ${r.state} | ${r.delivered_orders} | ${r.late_orders} | ${r.late_rate_pct}% | ${r.avg_delay_late_days}`)
  );

  print(`\n--- Excluded States (delivered < ${MIN_STATE_ORDERS}) ---`);
  p1.excluded_states_list.forEach((r) =>
    print(`  ${r.state} | ${r.delivered_orders} | ${r.late_orders} | ${r.late_rate_pct}%`)
  );

  const p1R = p1.ranked_summary[0] || { states: 0, orders: 0, late: 0 };
  const p1E = p1.excluded_summary[0] || { states: 0, orders: 0, late: 0 };
  const p1T = p1.pipeline_total[0] || { orders: 0, late: 0 };
  print("\n--- P1 Reconciliation ---");
  print(`  Ranked (${p1R.states} states): orders=${p1R.orders}, late=${p1R.late}`);
  print(`  Excluded (${p1E.states} states): orders=${p1E.orders}, late=${p1E.late}`);
  print(`  Pipeline total: orders=${p1T.orders}, late=${p1T.late} | Overall late rate: ${p1T.orders ? ((p1T.late / p1T.orders) * 100).toFixed(2) : 0}%`);
  print(`  Direct orders_clean: orders=${p1Direct.orders}, late=${p1Direct.late}`);
  print(`  DIFF (pipeline - direct): orders=${p1T.orders - p1Direct.orders}, late=${p1T.late - p1Direct.late}`);
  print(`  DIFF ((ranked+excluded) - pipeline): orders=${(p1R.orders + p1E.orders) - p1T.orders}, late=${(p1R.late + p1E.late) - p1T.late}`);

  // --- PROBLEM 2: Low-Review Rate (1-2 Stars) by Category (On-Time vs Late) ---
  const p2 = a2.order_items_clean.aggregate([
    { $lookup: { from: "products_clean", localField: "product_id", foreignField: "product_id", as: "prod" } },
    { $unwind: { path: "$prod", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: "category_translation_clean", localField: "prod.product_category_name_clean", foreignField: "pt_name_clean", as: "tr" } },
    { $unwind: { path: "$tr", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        order_id: 1,
        category: {
          $ifNull: [
            "$tr.en_name_clean",
            {
              $cond: [
                { $ne: [{ $ifNull: ["$prod.product_category_name_clean", null] }, null] },
                { $concat: ["untranslated:", "$prod.product_category_name_clean"] },
                "MISSING_CATEGORY"
              ]
            }
          ]
        }
      }
    },
    { $group: { _id: { order_id: "$order_id", category: "$category" } } },
    { $lookup: { from: "orders_clean", localField: "_id.order_id", foreignField: "order_id", as: "ord" } },
    { $unwind: "$ord" },
    {
      $match: {
        "ord.order_status_clean": "delivered",
        "ord.purchase_ts": { $gte: START, $lt: END },
        "ord.delivered_ts": { $ne: null },
        "ord.estimated_ts": { $ne: null }
      }
    },
    { $lookup: { from: "reviews_dedup", localField: "_id.order_id", foreignField: "order_id", as: "rev" } },
    { $unwind: "$rev" },
    {
      $project: {
        category: "$_id.category",
        review_score: "$rev.review_score_clean",
        is_low: { $cond: [{ $lte: ["$rev.review_score_clean", 2] }, 1, 0] },
        is_late: { $cond: [{ $gt: [dayTrunc("$ord.delivered_ts"), dayTrunc("$ord.estimated_ts")] }, 1, 0] }
      }
    },
    {
      $group: {
        _id: "$category",
        reviewed_pairs: { $sum: 1 },
        low_reviews: { $sum: "$is_low" },
        avg_score: { $avg: "$review_score" },
        ontime_n: { $sum: { $cond: [{ $eq: ["$is_late", 0] }, 1, 0] } },
        ontime_low: { $sum: { $cond: [{ $and: [{ $eq: ["$is_late", 0] }, { $eq: ["$is_low", 1] }] }, 1, 0] } },
        late_n: { $sum: "$is_late" },
        late_low: { $sum: { $cond: [{ $and: [{ $eq: ["$is_late", 1] }, { $eq: ["$is_low", 1] }] }, 1, 0] } }
      }
    },
    {
      $facet: {
        top_20_by_ontime_low_rate: [
          { $match: { reviewed_pairs: { $gte: MIN_CAT_REVIEWS } } },
          {
            $project: {
              _id: 0,
              category: "$_id",
              reviewed_pairs: 1,
              low_reviews: 1,
              overall_low_pct: { $round: [{ $multiply: [{ $divide: ["$low_reviews", "$reviewed_pairs"] }, 100] }, 2] },
              ontime_n: 1,
              ontime_low_pct: {
                $cond: [{ $gt: ["$ontime_n", 0] }, { $round: [{ $multiply: [{ $divide: ["$ontime_low", "$ontime_n"] }, 100] }, 2] }, null]
              },
              late_n: 1,
              late_low_pct: {
                $cond: [{ $gt: ["$late_n", 0] }, { $round: [{ $multiply: [{ $divide: ["$late_low", "$late_n"] }, 100] }, 2] }, null]
              },
              avg_score: { $round: ["$avg_score", 2] }
            }
          },
          { $sort: { ontime_low_pct: -1, reviewed_pairs: -1 } },
          { $limit: 20 }
        ],
        ranked_summary: [
          { $match: { reviewed_pairs: { $gte: MIN_CAT_REVIEWS } } },
          { $group: { _id: null, cats: { $sum: 1 }, pairs: { $sum: "$reviewed_pairs" }, low: { $sum: "$low_reviews" }, ontime_n: { $sum: "$ontime_n" }, ontime_low: { $sum: "$ontime_low" }, late_n: { $sum: "$late_n" }, late_low: { $sum: "$late_low" } } }
        ],
        excluded_summary: [
          { $match: { reviewed_pairs: { $lt: MIN_CAT_REVIEWS } } },
          { $group: { _id: null, cats: { $sum: 1 }, pairs: { $sum: "$reviewed_pairs" }, low: { $sum: "$low_reviews" } } }
        ],
        pipeline_total: [
          { $group: { _id: null, cats: { $sum: 1 }, pairs: { $sum: "$reviewed_pairs" }, low: { $sum: "$low_reviews" }, ontime_n: { $sum: "$ontime_n" }, ontime_low: { $sum: "$ontime_low" }, late_n: { $sum: "$late_n" }, late_low: { $sum: "$late_low" } } }
        ]
      }
    }
  ], { allowDiskUse: true }).toArray()[0];

  const p2Direct = a2.orders_clean.aggregate([
    {
      $match: {
        order_status_clean: "delivered",
        purchase_ts: { $gte: START, $lt: END },
        delivered_ts: { $ne: null },
        estimated_ts: { $ne: null }
      }
    },
    { $lookup: { from: "reviews_dedup", localField: "order_id", foreignField: "order_id", as: "rev" } },
    {
      $group: {
        _id: null,
        delivered_orders: { $sum: 1 },
        with_review: { $sum: { $cond: [{ $gt: [{ $size: "$rev" }, 0] }, 1, 0] } },
        without_review: { $sum: { $cond: [{ $eq: [{ $size: "$rev" }, 0] }, 1, 0] } },
        low_review_unique_orders: {
          $sum: {
            $cond: [
              { $and: [{ $gt: [{ $size: "$rev" }, 0] }, { $lte: [{ $arrayElemAt: ["$rev.review_score_clean", 0] }, 2] }] },
              1, 0
            ]
          }
        }
      }
    }
  ], { allowDiskUse: true }).toArray()[0] || { delivered_orders: 0, with_review: 0, without_review: 0, low_review_unique_orders: 0 };

  const p2Bridge = a2.orders_clean.aggregate([
    {
      $match: {
        order_status_clean: "delivered",
        purchase_ts: { $gte: START, $lt: END },
        delivered_ts: { $ne: null },
        estimated_ts: { $ne: null }
      }
    },
    { $lookup: { from: "reviews_dedup", localField: "order_id", foreignField: "order_id", as: "rev" } },
    { $match: { "rev.0": { $exists: true } } },
    { $lookup: { from: "order_items_clean", localField: "order_id", foreignField: "order_id", as: "items" } },
    { $lookup: { from: "products_clean", localField: "items.product_id", foreignField: "product_id", as: "prods" } },
    {
      $project: {
        item_count: { $size: "$items" },
        orphan_prod_count: { $size: { $setDifference: ["$items.product_id", "$prods.product_id"] } },
        distinct_pt_cats: {
          $size: {
            $setUnion: [
              {
                $map: {
                  input: "$prods",
                  as: "p",
                  in: { $ifNull: ["$$p.product_category_name_clean", "__MISSING__"] }
                }
              },
              []
            ]
          }
        }
      }
    },
    {
      $group: {
        _id: null,
        reviewed_delivered_orders: { $sum: 1 },
        orders_with_zero_items: { $sum: { $cond: [{ $eq: ["$item_count", 0] }, 1, 0] } },
        orders_with_orphan_product: { $sum: { $cond: [{ $gt: ["$orphan_prod_count", 0] }, 1, 0] } },
        multi_cat_orders: { $sum: { $cond: [{ $gt: ["$distinct_pt_cats", 1] }, 1, 0] } },
        extra_cat_pairs: {
          $sum: { $cond: [{ $gt: ["$distinct_pt_cats", 1] }, { $subtract: ["$distinct_pt_cats", 1] }, 0] }
        }
      }
    }
  ], { allowDiskUse: true }).toArray()[0] || { reviewed_delivered_orders: 0, orders_with_zero_items: 0, orders_with_orphan_product: 0, multi_cat_orders: 0, extra_cat_pairs: 0 };

  print(`\n=== C2. PROBLEM 2: TOP 20 CATEGORIES BY ON-TIME LOW-REVIEW RATE (pairs >= ${MIN_CAT_REVIEWS}) ===`);
  print("category | pairs | low | overall_low% | ontime_n | ontime_low% | late_n | late_low% | avg_score");
  p2.top_20_by_ontime_low_rate.forEach((r) =>
    print(`  ${r.category} | ${r.reviewed_pairs} | ${r.low_reviews} | ${r.overall_low_pct}% | ${r.ontime_n} | ${r.ontime_low_pct}% | ${r.late_n} | ${r.late_low_pct}% | ${r.avg_score}`)
  );

  const p2R = p2.ranked_summary[0] || { cats: 0, pairs: 0, low: 0, ontime_n: 0, ontime_low: 0, late_n: 0, late_low: 0 };
  const p2E = p2.excluded_summary[0] || { cats: 0, pairs: 0, low: 0 };
  const p2T = p2.pipeline_total[0] || { cats: 0, pairs: 0, low: 0, ontime_n: 0, ontime_low: 0, late_n: 0, late_low: 0 };
  const expectedPairs = p2Bridge.reviewed_delivered_orders + p2Bridge.extra_cat_pairs - p2Bridge.orders_with_zero_items;

  print("\n--- P2 Reconciliation ---");
  print(`  Ranked (${p2R.cats} cats): pairs=${p2R.pairs}, low=${p2R.low}`);
  print(`  Excluded (${p2E.cats} cats): pairs=${p2E.pairs}, low=${p2E.low}`);
  print(`  Pipeline total (${p2T.cats} cats): pairs=${p2T.pairs}, low=${p2T.low} (${p2T.pairs ? ((p2T.low / p2T.pairs) * 100).toFixed(2) : 0}%)`);
  print(`  Overall on-time low rate: ${p2T.ontime_low}/${p2T.ontime_n} (${p2T.ontime_n ? ((p2T.ontime_low / p2T.ontime_n) * 100).toFixed(2) : 0}%)`);
  print(`  Overall late low rate: ${p2T.late_low}/${p2T.late_n} (${p2T.late_n ? ((p2T.late_low / p2T.late_n) * 100).toFixed(2) : 0}%)`);
  print(`  DIFF ((ranked+excluded) - pipeline): pairs=${(p2R.pairs + p2E.pairs) - p2T.pairs}, low=${(p2R.low + p2E.low) - p2T.low}`);
  print(`  Direct orders_clean+reviews_dedup: delivered=${p2Direct.delivered_orders}, with_review=${p2Direct.with_review}, without_review=${p2Direct.without_review}, low_unique_orders=${p2Direct.low_review_unique_orders}`);
  print(`  Bridge: zero_item_orders=${p2Bridge.orders_with_zero_items}, orphan_prod_orders=${p2Bridge.orders_with_orphan_product}, multi_cat_orders=${p2Bridge.multi_cat_orders}, extra_cat_pairs=${p2Bridge.extra_cat_pairs}`);
  print(`  Expected pairs (with_review + extra_cat_pairs - zero_item_orders): ${expectedPairs} | DIFF (pipeline - expected): ${p2T.pairs - expectedPairs}`);
  print("\nDONE.");
})();
