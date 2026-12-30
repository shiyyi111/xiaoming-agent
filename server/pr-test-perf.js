// Performance test demo file
function findDuplicateUsers(users) {
  const result = [];
  for (let i = 0; i < users.length; i++) {
    for (let j = 0; j < users.length; j++) {
      if (i !== j && users[i].email === users[j].email) {
        result.push(users[i]);
      }
    }
  }
  return result;
}

function buildReport(rows) {
  let out = '';
  for (const r of rows) {
    out += r.id + ':' + r.name + ','; // repeated string concatenation in a loop
  }
  return out;
}

function loadAll(fs, files) {
  return files.map((f) => fs.readFileSync(f, 'utf8')); // synchronous IO for each file
}

module.exports = { findDuplicateUsers, buildReport, loadAll };

// 横向扩容演练 3：统计调用次数（简单计数器）
function verifyCount_3(items) {
  return items.filter((x) => x).length;
}
module.exports = { verifyCount_3 };
