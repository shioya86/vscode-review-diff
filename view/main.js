const LANE = 14;
const HEIGHT = 26;
const COLORS = ["blue", "orange", "green", "purple", "red", "yellow"];

const vscode = acquireVsCodeApi();
const message = document.getElementById("message");
const rows = document.getElementById("rows");

window.addEventListener("message", ({ data }) => {
  const chosen = data.rows?.some((row) => row.selected);
  message.textContent = data.error ?? (chosen ? "" : "最後に見たコミットを選ぶと、それより後の差分を開きます。");
  rows.replaceChildren(...(data.rows ?? []).map(toElement));
});
vscode.postMessage({ type: "ready" });

function toElement(row) {
  const element = document.createElement("div");
  element.className = "row";
  element.classList.toggle("unseen", row.unseen);
  element.classList.toggle("selected", row.selected);
  element.classList.toggle("other", !row.selectable && row.hash !== "");

  const button = document.createElement("button");
  button.className = "commit";
  button.disabled = !row.selectable;
  button.title = row.hash ? `${row.subject}\n${row.author}  ${row.hash.slice(0, 7)}` : row.subject;
  button.addEventListener("click", () => vscode.postMessage({ type: "select", hash: row.hash }));

  button.append(drawGraph(row), text("subject", row.subject));
  row.refs.forEach((ref) => button.append(text("badge", ref.replace("HEAD -> ", ""))));
  if (row.time) {
    button.append(text("time", formatTime(row.time)));
  }
  element.append(button);
  if (row.selected) {
    element.append(clearButton());
  }
  return element;
}

function clearButton() {
  const button = document.createElement("button");
  button.className = "clear";
  button.textContent = "ここまで見た ✕";
  button.title = "解除する";
  button.addEventListener("click", () => vscode.postMessage({ type: "clear" }));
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
