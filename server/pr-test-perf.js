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
