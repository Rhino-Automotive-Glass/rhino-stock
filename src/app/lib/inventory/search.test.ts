import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesStockSearch } from "./search.ts";

test("search finds product codes and rack names irrespective of case and order", () => {
  assert.equal(matchesStockSearch(" a14 rq000 ", "RQ00003GT", "A14", null), true);
  assert.equal(matchesStockSearch("RQ000 B35", "RQ00003GT", "A14", null), false);
});

test("search handles held stock and literal query characters", () => {
  assert.equal(matchesStockSearch("ana@", "123", null, "ana@example.test"), true);
  assert.equal(matchesStockSearch("00%", "000123", null), false);
  assert.equal(matchesStockSearch("   ", null), true);
});
