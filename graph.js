// commits は、子が親より先に並んでいること（git log --topo-order の順）。

// 各コミットを置く列と、その行に引く線を決める。
// lanes[列] は、その列の線が次に着くコミットのハッシュ。
function layout(commits) {
  const lanes = [];
  return commits.map(({ hash, parents }) => {
    const column = lanes.includes(hash) ? lanes.indexOf(hash) : freeLane(lanes);
    const lines = [];

    lanes.forEach((next, lane) => {
      if (next === hash) {
        lines.push({ part: "top", from: lane, to: column });
        lanes[lane] = null;
      } else if (next !== null) {
        lines.push({ part: "full", from: lane, to: lane });
      }
    });

    parents.forEach((parent, i) => {
      let lane = column;
      if (i > 0) {
        lane = lanes.includes(parent) ? lanes.indexOf(parent) : freeLane(lanes);
      }
      lanes[lane] = parent;
      lines.push({ part: "bottom", from: column, to: lane });
    });

    return { column, lines };
  });
}

function freeLane(lanes) {
  const lane = lanes.indexOf(null);
  return lane === -1 ? lanes.length : lane;
}

// start と、そこからさかのぼれるコミットのハッシュを返す。
function ancestors(commits, start) {
  const found = new Set([start]);
  for (const { hash, parents } of commits) {
    if (found.has(hash)) {
      parents.forEach((parent) => found.add(parent));
    }
  }
  return found;
}

// from から to までの範囲に入るコミットのハッシュを返す。from と to も含む。
function between(commits, from, to) {
  const before = ancestors(commits, parentOf(commits, from));
  return new Set([...ancestors(commits, to)].filter((hash) => !before.has(hash)));
}

function parentOf(commits, hash) {
  return commits.find((commit) => commit.hash === hash).parents[0];
}

module.exports = { layout, ancestors, between, parentOf };
