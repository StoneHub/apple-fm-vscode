import * as vscode from 'vscode';
import { Diagnostics } from './backend';
import { askForCommitMessage, buildCommitRequest } from './commitRequest';
import { requireLocalMac } from './imageQuestion';
import { CREDENTIAL_FILE } from './refactor';

// The parts of the built-in Git extension's API (version 1) this command uses.
type Repository = { rootUri: vscode.Uri; inputBox: { value: string }; state: { indexChanges: unknown[] }; diff(cached?: boolean): Promise<string> };

// The repository holding the active file, else the only one, else the one the person picks.
async function pickRepository(repositories: Repository[]): Promise<Repository | undefined> {
  const active = vscode.window.activeTextEditor?.document.uri.fsPath;
  const holding = repositories.filter(r => active?.startsWith(r.rootUri.fsPath + '/')).sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0];
  if (holding || repositories.length < 2) return holding ?? repositories[0];
  const picked = await vscode.window.showQuickPick(repositories.map(repository => ({ label: repository.rootUri.fsPath, repository })), { title: 'Apple FM: write a commit message for which repository?' });
  return picked?.repository;
}

// Apple FM: Write Commit Message. Drafts a message from the staged diff into the Source Control box. It never commits.
export class CommitMessage implements vscode.Disposable {
  private abort?: AbortController;
  private last?: Diagnostics;
  constructor(private readonly changed: () => void, private readonly beforeAsk: () => Promise<void>, private readonly ask = askForCommitMessage) {}

  diagnostics(): Diagnostics | undefined { return this.last; }
  dispose(): void { this.abort?.abort(); }

  async write(): Promise<void> {
    if (this.abort) { void vscode.window.showInformationMessage('Apple FM is already writing a commit message.'); return; }
    requireLocalMac('Writing a commit message');
    const abort = new AbortController();
    this.abort = abort;
    try {
      const git = vscode.extensions.getExtension('vscode.git');
      const repositories: Repository[] = (git?.isActive ? git.exports : await git?.activate())?.getAPI(1).repositories ?? [];
      if (!repositories.length) { void vscode.window.showInformationMessage('No Git repository is open in this window.'); return; }
      const repository = await pickRepository(repositories);
      if (!repository) return;
      if (!repository.state.indexChanges.length) { void vscode.window.showInformationMessage('Nothing is staged. Stage the changes to describe, then run Apple FM: Write Commit Message again.'); return; }
      const request = buildCommitRequest(await repository.diff(true), path => CREDENTIAL_FILE.test(path));
      await this.beforeAsk();
      const { message } = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Apple FM · writing a commit message', cancellable: true }, async (_progress, token) => {
        const listener = token.onCancellationRequested(() => abort.abort());
        try { return await this.ask(request, abort.signal, diagnostics => { this.last = diagnostics; this.changed(); }); } finally { listener.dispose(); }
      });
      repository.inputBox.value = message;
      await vscode.commands.executeCommand('workbench.view.scm');
      if (request.truncated) void vscode.window.showInformationMessage('The staged diff was cut to fit the on-device model, so the message may miss some changes.');
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally {
      this.abort = undefined;
      this.changed();
    }
  }
}
