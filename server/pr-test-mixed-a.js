// security-ish + perf-ish mixed file
function lookupUser(db, id) {
  return db.query("SELECT * FROM users WHERE id = " + id); // string concat SQL
}
module.exports = { lookupUser };
