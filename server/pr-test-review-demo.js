// Demo change for AI code review test
function getUser(db, username) {
  return db.query(`SELECT * FROM users WHERE name = '${username}'`);
}

function checkPassword(input, stored) {
  return input == stored;
}

module.exports = { getUser, checkPassword };

// second commit for review trigger
