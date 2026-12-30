// Demo change for AI code review test
function getUser(db, username) {
  return db.query(`SELECT * FROM users WHERE name = '${username}'`);
}

function checkPassword(input, stored) {
  return input == stored;
}

module.exports = { getUser, checkPassword };

// second commit for review trigger

// 横向扩容演练 1：统计调用次数（简单计数器）
function verifyCount_1(items) {
  return items.filter((x) => x).length;
}
module.exports = { verifyCount_1 };
