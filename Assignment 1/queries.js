// queries.js
// Runs the assignment queries on the cleaned library_db.
// Run AFTER library_setup.js:  mongosh queries.js

db = db.getSiblingDB("library_db");

function heading(t) { print("\n==== " + t + " ===="); }
function show(cursor) { printjson(cursor.toArray()); }

heading("Q1. Filter + sort: Science Fiction published before 1970");
show(db.books.find({ genre: "Science Fiction", year: { $lt: 1970 } }, { _id: 0, title: 1, year: 1 }).sort({ year: 1 }));
// Expected: Foundation (1951), Dune (1965)

heading("Q2. Projection + sort: catalogue, newest first");
show(db.books.find({}, { _id: 0, title: 1, year: 1, "authors.name": 1 }).sort({ year: -1 }));
// Expected order: Sapiens, Clean Code, The Pragmatic Programmer, Dune, Foundation

heading("Q3. Embedded array: books by Isaac Asimov");
show(db.books.find({ "authors.name": "Isaac Asimov" }, { _id: 0, title: 1 }));
// Expected: Foundation

heading("Q4. Embedded object: members living in Delhi");
show(db.members.find({ "address.city": "Delhi" }, { _id: 0, name: 1, email: 1 }).sort({ name: 1 }));
// Expected: Aisha Khan, Priya Sharma (email null)

heading("Q5. Counts");
print("Books currently borrowed: " + db.loans.countDocuments({ status: "borrowed" }));   // 2
show(db.members.aggregate([
  { $group: { _id: "$address.city", members: { $sum: 1 } } },
  { $sort: { members: -1, _id: 1 } }
]));
// Expected: Delhi 2, Mumbai 1, Pune 1

heading("Q6. $lookup: loan history with member and book names");
show(db.loans.aggregate([
  { $lookup: { from: "members", localField: "member_id", foreignField: "member_id", as: "member" } },
  { $lookup: { from: "books",   localField: "book_id",   foreignField: "book_id",   as: "book" } },
  { $unwind: "$member" }, { $unwind: "$book" },
  { $project: { _id: 0, loan_id: 1, member: "$member.name", book: "$book.title", borrowed_on: 1, status: 1 } },
  { $sort: { borrowed_on: 1 } }
]));
// Expected: 6 rows - L001, L002, L003, L004, L007, L006

heading("Q7. Overdue loans as of 31 March 2025");
const asOf = ISODate("2025-03-31");
show(db.loans.aggregate([
  { $match: { status: "borrowed", due_on: { $lt: asOf } } },
  { $lookup: { from: "members", localField: "member_id", foreignField: "member_id", as: "member" } },
  { $unwind: "$member" },
  { $project: { _id: 0, loan_id: 1, member: "$member.name", email: "$member.email",
      days_overdue: { $dateDiff: { startDate: "$due_on", endDate: asOf, unit: "day" } } } },
  { $sort: { days_overdue: -1 } }
]));
// Expected: L003 Priya Sharma 44 days; L006 Aisha Khan 12 days

heading("Q8. Loans and fines per member (including members with none)");
show(db.members.aggregate([
  { $lookup: { from: "loans", localField: "member_id", foreignField: "member_id", as: "loans" } },
  { $project: { _id: 0, name: 1, total_loans: { $size: "$loans" }, total_fines_inr: { $sum: "$loans.fine_inr" } } },
  { $sort: { total_loans: -1, name: 1 } }
]));
// Expected: Rohan Mehta 3/30, Aisha Khan 2/0, Priya Sharma 1/0, Kabir Singh 0/0

heading("Rejected loans (audit)");
show(db.loans_rejected.find({}, { _id: 0, loan_id: 1, reject_reason: 1 }));
// Expected: L008 (date logic), L005 (broken reference)
