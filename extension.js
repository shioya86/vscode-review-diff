const vscode = require("vscode");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { layout, ancestors } = require("./graph");

// Git 拡張機能の Status の値。型定義にしかなく、実行時に参照できない。
// https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
const Status = { INDEX_ADDED: 1, INDEX_DELETED: 2, DELETED: 6, UNTRACKED: 7 };

const MAX_COMMITS = 200;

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
}

class GraphView {
  constructor(git, extensionUri) {
    this.git = git;
    this.viewUri = vscode.Uri.joinPath(extensionUri, "view");
    this.selected = undefined;
  }

  resolveWebviewView({ webview }) {
    this.webview = webview;
    webview.options = { enableScripts: true, localResourceRoots: [this.viewUri] };
    webview.onDidReceiveMessage((message) => {
      if (message.type === "select") {
        this.select(message.hash);
        return;
      }
      if (message.type === "clear") {
        this.selected = undefined;
      }
      this.refresh();
    });
    webview.html = html(webview, this.viewUri);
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
      const commits = await readCommits(this.git.git.path, repository);
      this.webview.postMessage({ rows: toRows(commits, repository, this.selected) });
    } catch (error) {
      this.webview.postMessage({ error: `履歴を読めません。${error.stderr || error.message}` });
    }
  }

  async select(hash) {
    this.selected = hash;
    this.refresh();
    await openChanges(this.git, this.repository(), hash);
  }

  repository() {
    return this.git.repositories.find((repository) => repository.ui.selected) ?? this.git.repositories[0];
  }
}

async function readCommits(gitPath, repository) {
  const format = ["%H", "%P", "%an", "%ct", "%D", "%s"].join("%x00");
  const args = ["log", "--topo-order", `--max-count=${MAX_COMMITS}`, `--format=${format}`, "HEAD", "--branches"];
  const { stdout } = await execFile(gitPath, args, { cwd: repository.rootUri.fsPath, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trimEnd().split("\n").map((line) => {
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

function toRows(commits, repository, selected) {
  const head = repository.state.HEAD.commit;
  const current = ancestors(commits, head);
  const seen = selected ? ancestors(commits, selected) : current;
  const all = [...uncommitted(repository, head), ...commits];
  const positions = layout(all);

  return all.map((commit, i) => ({
    ...commit,
    ...positions[i],
    selected: commit.hash === selected,
    selectable: current.has(commit.hash),
    unseen: selected !== undefined && !seen.has(commit.hash) && (commit.hash === "" || current.has(commit.hash)),
  }));
}

function uncommitted(repository, head) {
  const { indexChanges, workingTreeChanges, untrackedChanges, mergeChanges } = repository.state;
  const changes = [...indexChanges, ...workingTreeChanges, ...untrackedChanges, ...mergeChanges];
  const files = new Set(changes.map((change) => change.uri.toString()));
  if (files.size === 0) {
    return [];
  }
  return [{ hash: "", parents: [head], refs: [], subject: `コミットしていない変更（${files.size} ファイル）` }];
}

async function openChanges(git, repository, hash) {
  const changes = await changesSince(repository, hash);
  if (changes.length === 0) {
    vscode.window.showInformationMessage("選んだコミットより後に、変更はありません。");
    return;
  }

  const { message } = await repository.getCommit(hash);
  const resources = changes.map((change) => toResource(git, change, hash));
  await vscode.commands.executeCommand("vscode.changes", `「${message.split("\n")[0]}」より後`, resources);
}

// まだ git add していない新しいファイルは、Git の差分に出ないため、別に足す。
async function changesSince(repository, hash) {
  const { workingTreeChanges, untrackedChanges } = repository.state;
  const untracked = [...workingTreeChanges, ...untrackedChanges].filter((c) => c.status === Status.UNTRACKED);
  return [...(await repository.diffWith(hash)), ...untracked];
}

function toResource(git, change, hash) {
  const added = [Status.INDEX_ADDED, Status.UNTRACKED].includes(change.status);
  const deleted = [Status.INDEX_DELETED, Status.DELETED].includes(change.status);
  return [
    change.uri,
    added ? undefined : git.toGitUri(change.originalUri, hash),
    deleted ? undefined : change.uri,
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
