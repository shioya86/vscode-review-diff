const vscode = require("vscode");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { layout, ancestors, between, parentOf } = require("./graph");
const { notifyUpdate } = require("./update");

// Git 拡張機能の Status の値。型定義にしかなく、実行時に参照できない。
// https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
const Status = { INDEX_ADDED: 1, INDEX_DELETED: 2, DELETED: 6, UNTRACKED: 7 };

const MAX_COMMITS = 200;

// コミットしていない変更を、グラフの 1 行として扱うためのハッシュ。
const UNCOMMITTED = "";

// 最初のコミットには親がないため、代わりに、中身が空のツリーと比べる。
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function activate(context) {
  const git = vscode.extensions.getExtension("vscode.git").exports.getAPI(1);
  const view = new GraphView(git, context.extensionUri);
  const watch = (repository) => {
    repository.state.onDidChange(() => view.refreshSoon(), null, context.subscriptions);
    repository.ui.onDidChange(() => view.refreshSoon(), null, context.subscriptions);
    view.refreshSoon();
  };
  git.repositories.forEach(watch);
  git.onDidOpenRepository(watch, null, context.subscriptions);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("reviewDiff.graph", view),
    vscode.commands.registerCommand("reviewDiff.open", () => vscode.commands.executeCommand("reviewDiff.graph.focus")),
  );
  notifyUpdate(context);
}

class GraphView {
  constructor(git, extensionUri) {
    this.git = git;
    this.viewUri = vscode.Uri.joinPath(extensionUri, "view");
    this.range = undefined; // { from, to }。to がなければ、いつも最新までを範囲にする。
  }

  resolveWebviewView({ webview }) {
    this.webview = webview;
    webview.options = { enableScripts: true, localResourceRoots: [this.viewUri] };
    webview.onDidReceiveMessage((message) => this.receive(message));
    webview.html = html(webview, this.viewUri);
  }

  async receive({ type, hash }) {
    if (type === "from") {
      this.range = { from: hash };
    } else if (type === "to") {
      this.range = this.rangeTo(hash);
    } else if (type === "clear") {
      this.range = undefined;
    } else if (type === "follow") {
      this.range = { from: this.range.from };
    }
    await this.refresh();

    if (this.range && type !== "ready") {
      await openChanges(this.git, this.repository(), this.commits, this.range);
    }
  }

  rangeTo(hash) {
    const from = this.range?.from;
    if (from !== undefined && ancestors(this.commits, hash).has(from)) {
      return { from, to: hash };
    }
    if (from !== undefined && ancestors(this.commits, from).has(hash)) {
      return { from: hash, to: from };
    }
    return { from: hash };
  }

  // Git の操作 1 回で何度も通知が来るため、落ち着いてから 1 回だけ描き直す。
  refreshSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 200);
  }

  async refresh() {
    if (!this.webview) {
      return;
    }
    const repository = this.repository();
    if (!repository) {
      this.webview.postMessage({ error: "Git のリポジトリが見つかりません。" });
      return;
    }
    try {
      const [head, commits] = await Promise.all([
        runGit(this.git, repository, ["rev-parse", "HEAD"]),
        readCommits(this.git, repository),
      ]);
      const uncommitted = uncommittedRow(repository, head);
      this.commits = [...uncommitted, ...commits];
      const latest = uncommitted[0]?.hash ?? head;
      const current = ancestors(this.commits, latest);
      // ブランチを切り替えたり、コミットを作り直したりすると、選んだコミットがなくなることがある。
      if (this.range && ![this.range.from, this.range.to ?? latest].every((hash) => current.has(hash))) {
        this.range = undefined;
      }
      this.webview.postMessage({ rows: toRows(this.commits, current, latest, this.range) });
    } catch (error) {
      this.webview.postMessage({ error: `履歴を読めません。${error.stderr || error.message}` });
    }
  }

  repository() {
    return this.git.repositories.find((repository) => repository.ui.selected) ?? this.git.repositories[0];
  }
}

async function runGit(git, repository, args) {
  const options = { cwd: repository.rootUri.fsPath, maxBuffer: 16 * 1024 * 1024 };
  const { stdout } = await execFile(git.git.path, args, options);
  return stdout.trimEnd();
}

async function readCommits(git, repository) {
  const format = ["%H", "%P", "%an", "%ct", "%D", "%s"].join("%x00");
  const args = ["log", "--topo-order", `--max-count=${MAX_COMMITS}`, `--format=${format}`, "HEAD", "--branches"];
  const output = await runGit(git, repository, args);
  return output.split("\n").map((line) => {
    const [hash, parents, author, time, refs, subject] = line.split("\0");
    return {
      hash,
      parents: parents ? parents.split(" ") : [],
      author,
      time: Number(time) * 1000,
      refs: refs ? refs.split(", ") : [],
      subject,
    };
  });
}

function toRows(commits, current, latest, range) {
  const inRange = range ? between(commits, range.from, range.to ?? latest) : new Set();
  const positions = layout(commits);

  return commits.map((commit, i) => ({
    ...commit,
    ...positions[i],
    selectable: current.has(commit.hash),
    inRange: inRange.has(commit.hash),
    isFrom: range?.from === commit.hash,
    isTo: range?.to === commit.hash,
    isLatest: range !== undefined && range.to === undefined && commit.hash === latest,
  }));
}

function uncommittedRow(repository, head) {
  const { indexChanges, workingTreeChanges, untrackedChanges, mergeChanges } = repository.state;
  const changes = [...indexChanges, ...workingTreeChanges, ...untrackedChanges, ...mergeChanges];
  const files = new Set(changes.map((change) => change.uri.toString()));
  if (files.size === 0) {
    return [];
  }
  const subject = `コミットしていない変更（${files.size} ファイル）`;
  return [{ hash: UNCOMMITTED, parents: [head], refs: [], subject }];
}

async function openChanges(git, repository, commits, { from, to }) {
  const base = parentOf(commits, from) ?? EMPTY_TREE;
  const end = to === UNCOMMITTED ? undefined : to;
  const changes = end ? await repository.diffBetween(base, end) : await changesSince(repository, base);
  if (changes.length === 0) {
    vscode.window.showInformationMessage("選んだ範囲に、変更はありません。");
    return;
  }

  const subject = (hash) => `「${commits.find((commit) => commit.hash === hash).subject}」`;
  const title = `${subject(from)}から${end ? subject(end) : "最新"}まで`;
  const resources = changes.map((change) => toResource(git, change, base, end));
  await vscode.commands.executeCommand("vscode.changes", title, resources);
}

// まだ git add していない新しいファイルは、Git の差分に出ないため、別に足す。
async function changesSince(repository, hash) {
  const { workingTreeChanges, untrackedChanges } = repository.state;
  const untracked = [...workingTreeChanges, ...untrackedChanges].filter((c) => c.status === Status.UNTRACKED);
  return [...(await repository.diffWith(hash)), ...untracked];
}

// end がなければ、いまのファイルと比べる。
function toResource(git, change, base, end) {
  const added = [Status.INDEX_ADDED, Status.UNTRACKED].includes(change.status);
  const deleted = [Status.INDEX_DELETED, Status.DELETED].includes(change.status);
  const after = end ? git.toGitUri(change.uri, end) : change.uri;
  return [
    change.uri,
    added ? undefined : git.toGitUri(change.originalUri, base),
    deleted ? undefined : after,
  ];
}

function html(webview, viewUri) {
  const uri = (name) => webview.asWebviewUri(vscode.Uri.joinPath(viewUri, name));
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
  <link rel="stylesheet" href="${uri("style.css")}">
</head>
<body>
  <p id="message">読み込んでいます…</p>
  <div id="rows"></div>
  <script src="${uri("main.js")}"></script>
</body>
</html>`;
}

module.exports = { activate };
