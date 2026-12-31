// version と current は、"0.5.0" の形。
function isNewer(version, current) {
  const [a, b] = [version, current].map((v) => v.split(".").map(Number));
  const i = a.findIndex((number, index) => number !== b[index]);
  return i !== -1 && a[i] > b[i];
}

module.exports = { isNewer };
