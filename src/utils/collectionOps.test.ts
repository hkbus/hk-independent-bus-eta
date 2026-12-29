import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addItem,
  duplicateCollection,
  moveBetween,
  moveBetweenAt,
  moveWithin,
  removeItem,
  sanitizeCollections,
} from "./collectionOps";

const c = (name: string, list: string[]) => ({ name, list, schedules: [] });

describe("collectionOps", () => {
  it("addItem ignores duplicates", () => {
    assert.deepEqual(addItem(c("a", ["1/1"]), "1/1").list, ["1/1"]);
    assert.deepEqual(addItem(c("a", ["1/1"]), "2/1").list, ["1/1", "2/1"]);
  });
  it("removeItem removes only that item", () => {
    assert.deepEqual(removeItem(c("a", ["1/1", "2/1"]), "1/1").list, ["2/1"]);
  });
  it("moveWithin reorders, clamps, ignores bad index", () => {
    assert.deepEqual(moveWithin(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
    assert.deepEqual(moveWithin(["a", "b", "c"], 2, -5), ["c", "a", "b"]);
    assert.deepEqual(moveWithin(["a"], 3, 0), ["a"]);
  });
  it("moveBetween moves and dedupes", () => {
    const r = moveBetween([c("a", ["x", "y"]), c("b", ["y"])], "y", 0, 1);
    assert.deepEqual(r[0].list, ["x"]);
    assert.deepEqual(r[1].list, ["y"]);
  });
  it("duplicateCollection gives unique names and deep copy", () => {
    const r = duplicateCollection([c("a", ["x"]), c("a copy", [])], 0);
    assert.deepEqual(
      r.map((x) => x.name),
      ["a", "a copy 2", "a copy"]
    );
    assert.notEqual(r[1].list, r[0].list);
  });
  it("sanitizeCollections drops garbage", () => {
    assert.deepEqual(sanitizeCollections("oops"), []);
    const r = sanitizeCollections([
      { name: "ok", list: ["1/1", 5] },
      { name: 3 },
      null,
    ]);
    assert.deepEqual(r, [{ name: "ok", list: ["1/1"], schedules: [] }]);
  });
  it("moveBetweenAt inserts at index, clamps, and never drops an item on duplicate", () => {
    const cs = [c("a", ["1/1", "2/1"]), c("b", ["3/1", "4/1"])];
    assert.deepEqual(moveBetweenAt(cs, "1/1", 0, 1, 1)[1].list, [
      "3/1",
      "1/1",
      "4/1",
    ]);
    assert.deepEqual(moveBetweenAt(cs, "1/1", 0, 1, 1)[0].list, ["2/1"]);
    assert.deepEqual(moveBetweenAt(cs, "1/1", 0, 1, 99)[1].list, [
      "3/1",
      "4/1",
      "1/1",
    ]);
    const dup = [c("a", ["1/1"]), c("b", ["1/1"])];
    assert.equal(moveBetweenAt(dup, "1/1", 0, 1, 0), dup);
    assert.equal(moveBetweenAt(cs, "9/9", 0, 1, 0), cs);
  });
});
