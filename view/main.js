const LANE = 14;
const HEIGHT = 26;
const COLORS = ["blue", "orange", "green", "purple", "red", "yellow"];

const vscode = acquireVsCodeApi();
const message = document.getElementById("message");
const rows = document.getElementById("rows");

window.addEventListener("message", ({ data }) => {
  const chosen = data.rows?.some((row) => row.isFrom);
  const hint = chosen
    ? "Shift を押しながらクリックすると、そこまでで固定します。"
    : "クリックしたコミットから最新までの差分を開きます。";
  message.textContent = data.error ?? hint;
  rows.replaceChildren(...(data.rows ?? []).map(toElement));
});
vscode.postMessage({ type: "ready" });

function toElement(row) {
  const element = document.createElement("div");
  element.className = "row";
  element.classList.toggle("in-range", row.inRange);
  element.classList.toggle("from", row.isFrom);
  element.classList.toggle("to", row.isTo || row.isLatest);
  element.classList.toggle("other", !row.selectable);

  const button = document.createElement("button");
  button.className = "commit";
  button.disabled = !row.selectable;
  button.title = row.hash ? `${row.subject}\n${row.author}  ${formatTime(row.time)}` : row.subject;
  button.addEventListener("click", (event) => {
    vscode.postMessage({ type: event.shiftKey ? "to" : "from", hash: row.hash });
  });

  button.append(drawGraph(row), text("subject", row.subject));
  row.refs.forEach((ref) => button.append(text("badge", ref.replace("HEAD -> ", ""))));
  if (row.hash) {
    button.append(text("time", formatTime(row.time)), text("hash", row.hash.slice(0, 7)));
  }
  element.append(button);
  if (row.isLatest) {
    element.append(text("mark", "最新まで"));
  }
  if (row.isTo) {
    element.append(markButton("ここまで ✕", "固定をやめて、最新までにする", "follow"));
  }
  if (row.isFrom) {
    element.append(markButton("ここから ✕", "範囲を解除する", "clear"));
  }
  return element;
}

function markButton(label, title, type) {
  const button = document.createElement("button");
  button.className = "mark";
  button.textContent = label;
  button.title = title;
  button.addEventListener("click", () => vscode.postMessage({ type }));
  return button;
}

function text(className, content) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = content;
  return span;
}

function formatTime(time) {
  return new Date(time).toLocaleString("ja", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function drawGraph(row) {
  const lanes = Math.max(row.column, ...row.lines.flatMap((line) => [line.from, line.to])) + 1;
  const svg = svgElement("svg", { width: lanes * LANE, height: HEIGHT });
  const x = (lane) => lane * LANE + LANE / 2;
  const middle = HEIGHT / 2;

  for (const { part, from, to } of row.lines) {
    const top = part === "bottom" ? middle : 0;
    const bottom = part === "top" ? middle : HEIGHT;
    const bend = (top + bottom) / 2;
    const d = `M ${x(from)} ${top} C ${x(from)} ${bend}, ${x(to)} ${bend}, ${x(to)} ${bottom}`;
    // 分かれる線と合わさる線は、枝のほうの色にする。
    svg.append(svgElement("path", { d, class: `line ${color(Math.max(from, to))}` }));
  }
  const kind = row.hash === "" ? "dot hollow" : "dot";
  svg.append(svgElement("circle", { cx: x(row.column), cy: middle, r: 4, class: `${kind} ${color(row.column)}` }));
  return svg;
}

function color(lane) {
  return COLORS[lane % COLORS.length];
}

function svgElement(name, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
  return element;
}
