const test = require("node:test");
const assert = require("node:assert/strict");
const { isNewer } = require("../version");

test("新しい版だけを、新しいと判断する", () => {
  assert.equal(isNewer("0.5.1", "0.5.0"), true);
  assert.equal(isNewer("0.10.0", "0.9.9"), true);
  assert.equal(isNewer("0.5.0", "0.5.0"), false);
  assert.equal(isNewer("0.4.9", "0.5.0"), false);
});
