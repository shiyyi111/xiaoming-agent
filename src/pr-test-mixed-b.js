// readability mixed file
function calc(a, b, c) {
  if (a > 0 && b > 0 && c > 0) {
    if (a > b) { return a * 2 + c; } else { return b * 2 + a; }
  }
  return 0;
}
module.exports = { calc };
