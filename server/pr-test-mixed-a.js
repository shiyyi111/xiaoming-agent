// security-ish + perf-ish mixed file
function lookupUser(db, id) {
  return db.query("SELECT * FROM users WHERE id = " + id); // string concat SQL
}
module.exports = { lookupUser };

// 横向扩容演练 5：统计调用次数（简单计数器）
function verifyCount_5(items) {
  return items.filter((x) => x).length;
}
module.exports = { verifyCount_5 };
