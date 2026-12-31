const vscode = require("vscode");
const { isNewer } = require("./version");

const LATEST_RELEASE = "https://api.github.com/repos/shioya86/vscode-review-diff/releases/latest";
const ONE_DAY = 24 * 60 * 60 * 1000;

// VSIX から入れた拡張機能は、VS Code が更新を確かめないため、自分で確かめる。
async function notifyUpdate(context) {
  if (Date.now() - context.globalState.get("checkedAt", 0) < ONE_DAY) {
    return;
  }

  let release;
  try {
    release = await (await get(LATEST_RELEASE)).json();
  } catch (error) {
    // ネットにつながらないだけのことが多く、グラフは使えるため、画面には出さない。
    console.warn("Review Diff の更新を確かめられません。", error);
    return;
  }
  await context.globalState.update("checkedAt", Date.now());

  const version = release.tag_name.replace(/^v/, "");
  if (!isNewer(version, context.extension.packageJSON.version)) {
    return;
  }
  if ((await vscode.window.showInformationMessage(`Review Diff ${version} があります。`, "更新する")) !== "更新する") {
    return;
  }

  try {
    await install(context, release);
  } catch (error) {
    vscode.window.showErrorMessage(`更新できません。${release.html_url} から VSIX を入れてください。（${error.message ?? error}）`);
    return;
  }
  const answer = await vscode.window.showInformationMessage("更新しました。再読み込みすると、新しい版になります。", "再読み込み");
  if (answer === "再読み込み") {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

async function install(context, release) {
  const asset = release.assets.find(({ name }) => name.endsWith(".vsix"));
  if (!asset) {
    throw new Error("リリースに VSIX がありません");
  }
  const content = await (await get(asset.browser_download_url)).arrayBuffer();
  // globalStorageUri のままだと file: ではないことがあり、installExtension が「No Servers」で失敗する。
  const file = vscode.Uri.file(vscode.Uri.joinPath(context.globalStorageUri, "update.vsix").fsPath);
  await vscode.workspace.fs.writeFile(file, new Uint8Array(content));
  await vscode.commands.executeCommand("workbench.extensions.installExtension", file);
}

async function get(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} が ${response.status} を返しました`);
  }
  return response;
}

module.exports = { notifyUpdate };
