// Readability / testing demo file
function processOrder(o, flag, x) {
  if (o != null) {
    if (flag == 1) {
      if (o.items.length > 0) {
        let total = 0;
        for (let i = 0; i < o.items.length; i++) {
          total = total + o.items[i].price * o.items[i].qty;
        }
        if (x == 2) {
          total = total * 1.13;
        }
        try {
          saveOrder(o, total);
        } catch (e) {}
        return total;
      } else { return 0; }
    } else { return -1; }
  } else { return -1; }
}

function saveOrder(o, total) {
  return globalThis.db.save(o.id, total);
}

module.exports = { processOrder };
