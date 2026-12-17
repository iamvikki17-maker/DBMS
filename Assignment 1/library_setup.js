// library_setup.js
// Creates library_db, inserts the raw synthetic data, cleans and validates it.
// Run:  mongosh library_setup.js
// Requires MongoDB 5.0+ ($dateAdd, $dateDiff).

db = db.getSiblingDB("library_db");

function heading(t) { print("\n==== " + t + " ===="); }
function show(cursorOrArray) {
  const arr = Array.isArray(cursorOrArray) ? cursorOrArray : cursorOrArray.toArray();
  printjson(arr);
}
function counts(label) {
  print(`${label}: books=${db.books.countDocuments()}  members=${db.members.countDocuments()}  ` +
        `loans=${db.loans.countDocuments()}  loans_rejected=${db.loans_rejected.countDocuments()}`);
}

// ------------------------------------------------------------------
// 1. RAW DATA (synthetic, with deliberately injected errors)
// ------------------------------------------------------------------
heading("1. Creating raw data");
db.books.drop(); db.members.drop(); db.loans.drop(); db.loans_rejected.drop();

db.books.insertMany([
  { book_id: "B001", title: "The Pragmatic Programmer", authors: [{ name: "Andrew Hunt" }, { name: "David Thomas" }], genre: "Technology", year: 1999, pages: 352, total_copies: 3 },
  { book_id: "B002", title: "Dune", authors: [{ name: "Frank Herbert" }], genre: "Sci-Fi", year: "1965", pages: 412, total_copies: 2 },
  { book_id: "B003", title: "Sapiens", authors: [{ name: "Yuval Noah Harari" }], genre: "History", year: 2011, pages: 443, total_copies: 2 },
  { book_id: "B003", title: "Sapiens", authors: [{ name: "Yuval Noah Harari" }], genre: "History", year: 2011, pages: 443, total_copies: 2 },
  { book_id: "B004", title: "Foundation", authors: [{ name: "Isaac Asimov" }], genre: "science fiction", year: 1951, pages: 255, total_copies: 1 },
  { book_id: "B005", title: "Clean Code", authors: [{ name: "Robert C. Martin" }], genre: "technology ", year: 2008, pages: -464, total_copies: 2 }
]);

db.members.insertMany([
  { member_id: "M001", name: "Aisha Khan", email: "aisha.khan@example.com", membership: "standard", joined_on: ISODate("2023-01-15"), address: { city: "Delhi", pincode: "110001" } },
  { member_id: "M002", name: "Rohan Mehta", email: "rohan.m@example.com", membership: "Premium", joined_on: "2023-06-02", address: { city: "Mumbai", pincode: "400001" } },
  { member_id: "M003", name: "Priya Sharma", membership: "standard", joined_on: ISODate("2024-02-10"), address: { city: "Delhi", pincode: "110017" } },
  { member_id: "M004", name: "Rohan Mehta", email: "ROHAN.M@EXAMPLE.COM", membership: "standard", joined_on: ISODate("2024-01-20"), address: { city: "Mumbai", pincode: "400001" } },
  { member_id: "M005", name: "Kabir Singh", email: "kabir.s@example.com", membership: "student", joined_on: ISODate("2024-05-05"), address: { city: "Pune", pincode: "411001" } }
]);

db.loans.insertMany([
  { loan_id: "L001", member_id: "M001", book_id: "B001", borrowed_on: ISODate("2025-01-05"), due_on: ISODate("2025-01-19"), returned_on: ISODate("2025-01-18"), fine_inr: 0, status: "returned" },
  { loan_id: "L002", member_id: "M002", book_id: "B002", borrowed_on: ISODate("2025-01-10"), due_on: ISODate("2025-01-24"), returned_on: ISODate("2025-01-27"), fine_inr: 30, status: "returned" },
  { loan_id: "L003", member_id: "M003", book_id: "B003", borrowed_on: ISODate("2025-02-01"), due_on: ISODate("2025-02-15"), returned_on: null, fine_inr: 0, status: "borrowed" },
  { loan_id: "L004", member_id: "M004", book_id: "B004", borrowed_on: ISODate("2025-02-03"), due_on: ISODate("2025-02-17"), returned_on: ISODate("2025-02-16"), fine_inr: 0, status: "Returned" },
  { loan_id: "L005", member_id: "M005", book_id: "B999", borrowed_on: ISODate("2025-02-05"), due_on: ISODate("2025-02-19"), returned_on: null, fine_inr: 0, status: "borrowed" },
  { loan_id: "L006", member_id: "M001", book_id: "B005", borrowed_on: "05/03/2025", due_on: ISODate("2025-03-19"), returned_on: null, fine_inr: 0, status: "borrowed" },
  { loan_id: "L007", member_id: "M002", book_id: "B001", borrowed_on: ISODate("2025-03-01"), due_on: ISODate("2025-03-15"), returned_on: ISODate("2025-03-14"), fine_inr: -10, status: "returned" },
  { loan_id: "L008", member_id: "M005", book_id: "B003", borrowed_on: ISODate("2025-03-10"), due_on: ISODate("2025-03-24"), returned_on: ISODate("2025-03-02"), fine_inr: 0, status: "returned" },
  { loan_id: "L001", member_id: "M001", book_id: "B001", borrowed_on: ISODate("2025-01-05"), due_on: ISODate("2025-01-19"), returned_on: ISODate("2025-01-18"), fine_inr: 0, status: "returned" }
]);

counts("BEFORE");   // books=6 members=5 loans=9 loans_rejected=0

// ------------------------------------------------------------------
// 2. DUPLICATES
// ------------------------------------------------------------------
heading("2. Duplicates");
function removeDuplicates(coll, key) {
  db[coll].aggregate([
    { $group: { _id: "$" + key, ids: { $push: "$_id" }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } }
  ]).forEach(g => {
    const extra = g.ids.slice(1);
    db[coll].deleteMany({ _id: { $in: extra } });
    print(`${coll}: removed ${extra.length} duplicate(s) of ${g._id}`);
  });
}
removeDuplicates("books", "book_id");
removeDuplicates("loans", "loan_id");

print("Members sharing an email (case-insensitive):");
show(db.members.aggregate([
  { $match: { email: { $type: "string" } } },
  { $group: { _id: { $toLower: "$email" }, ids: { $push: "$member_id" }, n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } }
]));
let r = db.loans.updateMany({ member_id: "M004" }, { $set: { member_id: "M002" } });
print(`Re-pointed ${r.modifiedCount} loan(s) from M004 to M002`);
r = db.members.deleteOne({ member_id: "M004" });
print(`Deleted ${r.deletedCount} duplicate member (M004)`);
db.members.updateMany({ email: { $type: "string" } }, [{ $set: { email: { $toLower: "$email" } } }]);

// ------------------------------------------------------------------
// 3. MISSING VALUES
// ------------------------------------------------------------------
heading("3. Missing values");
print("Books missing required fields: " + db.books.countDocuments({ $or: [{ title: { $exists: false } }, { genre: { $exists: false } }, { year: { $exists: false } }] }));
print("Loans missing required fields: " + db.loans.countDocuments({ $or: [{ member_id: { $exists: false } }, { book_id: { $exists: false } }, { borrowed_on: { $exists: false } }] }));
print("Members with no email field:");
show(db.members.find({ email: { $exists: false } }, { _id: 0, member_id: 1, name: 1 }));
r = db.members.updateMany({ email: { $exists: false } }, { $set: { email: null } });
print(`Set email: null on ${r.modifiedCount} member(s)`);

// ------------------------------------------------------------------
// 4. INCONSISTENT TYPES AND DATES
// ------------------------------------------------------------------
heading("4. Types and dates");
show(db.books.find({ year: { $type: "string" } }, { _id: 0, book_id: 1, year: 1 }));
db.books.updateMany({ year: { $type: "string" } }, [{ $set: { year: { $toInt: "$year" } } }]);

show(db.members.find({ joined_on: { $type: "string" } }, { _id: 0, member_id: 1, joined_on: 1 }));
db.members.updateMany({ joined_on: { $type: "string" } }, [{ $set: { joined_on: { $toDate: "$joined_on" } } }]);

show(db.loans.find({ borrowed_on: { $type: "string" } }, { _id: 0, loan_id: 1, borrowed_on: 1 }));
db.loans.updateMany({ borrowed_on: { $type: "string" } },
  [{ $set: { borrowed_on: { $dateFromString: { dateString: "$borrowed_on", format: "%d/%m/%Y" } } } }]);
print("Remaining string-typed year/date fields: " +
  (db.books.countDocuments({ year: { $type: "string" } }) +
   db.members.countDocuments({ joined_on: { $type: "string" } }) +
   db.loans.countDocuments({ borrowed_on: { $type: "string" } })));

// ------------------------------------------------------------------
// 5. SPELLING / CATEGORY VARIANTS
// ------------------------------------------------------------------
heading("5. Category variants");
print("Genres before: " + JSON.stringify(db.books.distinct("genre")));
db.books.updateMany({ genre: { $in: ["Sci-Fi", "science fiction"] } }, { $set: { genre: "Science Fiction" } });
db.books.updateMany({ genre: "technology " }, { $set: { genre: "Technology" } });
print("Genres after:  " + JSON.stringify(db.books.distinct("genre")));

print("Membership before: " + JSON.stringify(db.members.distinct("membership")));
db.members.updateMany({}, [{ $set: { membership: { $toLower: "$membership" } } }]);
print("Membership after:  " + JSON.stringify(db.members.distinct("membership")));

print("Status before: " + JSON.stringify(db.loans.distinct("status")));
db.loans.updateMany({}, [{ $set: { status: { $toLower: "$status" } } }]);
print("Status after:  " + JSON.stringify(db.loans.distinct("status")));

print("Status/returned_on mismatches: " + db.loans.countDocuments({ $or: [
  { status: "borrowed", returned_on: { $ne: null } },
  { status: "returned", returned_on: null }] }));

// ------------------------------------------------------------------
// 6. INVALID RANGES
// ------------------------------------------------------------------
heading("6. Invalid ranges");
show(db.books.find({ $or: [{ pages: { $lte: 0 } }, { total_copies: { $lt: 1 } }, { year: { $lt: 1450 } }, { year: { $gt: 2026 } }] },
                   { _id: 0, book_id: 1, pages: 1, total_copies: 1, year: 1 }));
db.books.updateOne({ book_id: "B005", pages: { $lt: 0 } }, [{ $set: { pages: { $abs: "$pages" } } }]);

show(db.loans.find({ fine_inr: { $lt: 0 } }, { _id: 0, loan_id: 1, fine_inr: 1 }));
db.loans.updateOne({ loan_id: "L007" }, { $set: { fine_inr: 0 } });   // returned before due date -> fine is 0

// ------------------------------------------------------------------
// 7. DATE LOGIC AND BROKEN REFERENCES (quarantine)
// ------------------------------------------------------------------
heading("7. Date logic and broken references");
function quarantine(docs, reason) {
  docs.forEach(d => {
    db.loans_rejected.insertOne({ ...d, reject_reason: reason, rejected_at: new Date() });
    db.loans.deleteOne({ _id: d._id });
    print(`quarantined ${d.loan_id}: ${reason}`);
  });
}
quarantine(db.loans.find({ returned_on: { $type: "date" },
  $expr: { $lt: ["$returned_on", "$borrowed_on"] } }).toArray(),
  "returned_on is earlier than borrowed_on");

quarantine(db.loans.aggregate([
  { $lookup: { from: "books",   localField: "book_id",   foreignField: "book_id",   as: "b" } },
  { $lookup: { from: "members", localField: "member_id", foreignField: "member_id", as: "m" } },
  { $match: { $or: [{ b: { $size: 0 } }, { m: { $size: 0 } }] } },
  { $project: { b: 0, m: 0 } }
]).toArray(), "broken reference (member or book not found)");

// ------------------------------------------------------------------
// 8. BUSINESS RULES
// ------------------------------------------------------------------
heading("8. Business rules");
print("Loans where due_on != borrowed_on + 14 days: " + db.loans.countDocuments({ $expr: { $ne: ["$due_on",
  { $dateAdd: { startDate: "$borrowed_on", unit: "day", amount: 14 } }] } }));
print("Returned loans with wrong fine: " + db.loans.countDocuments({ status: "returned", $expr: { $ne: ["$fine_inr",
  { $multiply: [10, { $max: [0, { $dateDiff: { startDate: "$due_on", endDate: "$returned_on", unit: "day" } }] }] }] } }));

// ------------------------------------------------------------------
// 9. LOCK IN THE RULES: indexes + schema validation
// ------------------------------------------------------------------
heading("9. Indexes and validation");
db.books.createIndex({ book_id: 1 }, { unique: true });
db.members.createIndex({ member_id: 1 }, { unique: true });
db.members.createIndex({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string" } } });
db.loans.createIndex({ loan_id: 1 }, { unique: true });
db.loans.createIndex({ member_id: 1 });
db.loans.createIndex({ book_id: 1 });

db.runCommand({ collMod: "loans", validationLevel: "strict", validator: { $jsonSchema: {
  bsonType: "object",
  required: ["loan_id", "member_id", "book_id", "borrowed_on", "due_on", "fine_inr", "status"],
  properties: {
    loan_id:     { bsonType: "string", pattern: "^L[0-9]{3}$" },
    member_id:   { bsonType: "string", pattern: "^M[0-9]{3}$" },
    book_id:     { bsonType: "string", pattern: "^B[0-9]{3}$" },
    borrowed_on: { bsonType: "date" },
    due_on:      { bsonType: "date" },
    returned_on: { bsonType: ["date", "null"] },
    fine_inr:    { bsonType: ["int", "long", "double"], minimum: 0 },
    status:      { enum: ["borrowed", "returned"] }
  } } } });

try {
  db.loans.insertOne({ loan_id: "L010", member_id: "M001", book_id: "B002", borrowed_on: "yesterday",
    due_on: ISODate("2025-04-14"), fine_inr: -5, status: "lost" });
  print("Validation test: invalid loan was ACCEPTED (unexpected)");
} catch (e) {
  print("Validation test: invalid loan rejected as expected -> " + e.message);
}

// ------------------------------------------------------------------
heading("Final counts");
counts("AFTER");    // books=5 members=4 loans=6 loans_rejected=2
