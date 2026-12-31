const test = require("node:test");
const assert = require("node:assert/strict");
const { layout, ancestors, between, moveFrom, moveTo } = require("../graph");

const commit = (hash, ...parents) => ({ hash, parents });

// merge ─┬─ main ──┬─ base
//        └─ topic ─┘
const merged = [commit("merge", "main", "topic"), commit("topic", "base"), commit("main", "base"), commit("base")];

const line = [commit("d", "c"), commit("c", "b"), commit("b", "a"), commit("a")];

test("一直線の履歴は、1 列に並ぶ", () => {
  const rows = layout([commit("b", "a"), commit("a")]);

  assert.deepEqual(rows, [
    { column: 0, lines: [{ part: "bottom", from: 0, to: 0 }] },
    { column: 0, lines: [{ part: "top", from: 0, to: 0 }] },
  ]);
});

test("マージで 2 列に分かれ、分かれた元で 1 列に戻る", () => {
  const rows = layout(merged);

  assert.deepEqual(rows.map((row) => row.column), [0, 1, 0, 0]);
  assert.deepEqual(rows[0].lines, [
    { part: "bottom", from: 0, to: 0 },
    { part: "bottom", from: 0, to: 1 },
  ]);
  assert.deepEqual(rows[3].lines, [
    { part: "top", from: 0, to: 0 },
    { part: "top", from: 1, to: 0 },
  ]);
});

test("さかのぼれるコミットだけを返す", () => {
  assert.deepEqual([...ancestors(merged, "topic")].sort(), ["base", "topic"]);
});

test("範囲には、両端のコミットを含む", () => {
  assert.deepEqual([...between(line, "b", "c")].sort(), ["b", "c"]);
  assert.deepEqual([...between(line, "a", "d")].sort(), ["a", "b", "c", "d"]);
});

test("マージから始めると、マージで入ったコミットも範囲に入る", () => {
  assert.deepEqual([...between(merged, "merge", "merge")].sort(), ["merge", "topic"]);
});

test("始まりを選び直しても、固定した終わりは残る", () => {
  assert.deepEqual(moveFrom(line, { from: "b", to: "c" }, "a"), { from: "a", to: "c" });
  assert.deepEqual(moveFrom(line, { from: "b", to: "c" }, "c"), { from: "c", to: "c" });
});

test("固定した終わりより新しいコミットから始めると、最新までになる", () => {
  assert.deepEqual(moveFrom(line, { from: "b", to: "c" }, "d"), { from: "d" });
});

test("始まりより古いコミットを終わりに選ぶと、入れ替える", () => {
  assert.deepEqual(moveTo(line, { from: "b" }, "c"), { from: "b", to: "c" });
  assert.deepEqual(moveTo(line, { from: "c" }, "a"), { from: "a", to: "c" });
});
