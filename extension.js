const vscode = require("vscode");

// Git 拡張機能の Status の値。型定義にしかなく、実行時に参照できない。
// https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
const Status = { INDEX_ADDED: 1, INDEX_DELETED: 2, DELETED: 6, UNTRACKED: 7 };

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand("reviewDiff.open", open));
}

async function open(sourceControl) {
  const git = vscode.extensions.getExtension("vscode.git").exports.getAPI(1);
  const repository = findRepository(git, sourceControl);
  if (!repository) {
    vscode.window.showErrorMessage("Git のリポジトリが見つかりません。リポジトリのフォルダを開いてください。");
    return;
  }

  const commit = await pickCommit(repository);
  if (!commit) {
    return;
  }

  const changes = await changesSince(repository, commit.hash);
  if (changes.length === 0) {
    vscode.window.showInformationMessage("選んだコミットより後に、変更はありません。");
    return;
  }

  const resources = changes.map((change) => toResource(git, change, commit.hash));
  await vscode.commands.executeCommand("vscode.changes", `${commit.hash.slice(0, 7)} から今まで`, resources);
}

function findRepository(git, sourceControl) {
  const uri = sourceControl?.rootUri ?? vscode.window.activeTextEditor?.document.uri;
  return (uri && git.getRepository(uri)) ?? git.repositories[0];
}

async function pickCommit(repository) {
  const commits = await repository.log({ maxEntries: 100 });
  const items = commits.map((commit) => ({
    label: commit.message.split("\n")[0],
    description: commit.hash.slice(0, 7),
    commit,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: "最後に見たコミットを選ぶ（それより後の変更を開きます）",
    matchOnDescription: true,
  });
  return picked?.commit;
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

module.exports = { activate };
