import * as vscode from 'vscode';
import { ModelMeter } from './modelMeter';
import { RefactorOverlay } from './refactorOverlay';
import { RefactorController } from './refactor';
import { StatusView } from './statusView';
import { Backend, Diagnostics, createBackend } from './backend';
import { ImageQuestion } from './imageQuestion';
import { CommitMessage } from './commitMessage';
import { FM_PATH, ImageBackend } from './imageRunner';
import { finish, prepare, stopWhen } from './pipeline';
import { breaksSyntax } from './syntax';

let enabled = true;
let backend: Backend;
let generation = 0;
let configuring = false;
let configurationRevision = 0;
let output: vscode.OutputChannel;
let status: vscode.StatusBarItem;
let offered: { uri: string; line: number; character: number; text: string } | undefined;
const suppressed = new Set<string>();
const justAccepted = new Set<string>();
let lastAutomaticRequest = '';
let acceptedDecoration: vscode.TextEditorDecorationType;
let acceptedTimer: ReturnType<typeof setTimeout> | undefined;
let panel: StatusView | undefined;
let refactor: RefactorController;
let refactorOverlay: RefactorOverlay | undefined;
let imageQuestion: ImageQuestion | undefined;
let commitMessage: CommitMessage | undefined;
let modelMeter: ModelMeter;
function refreshPanel() { panel?.update(); refactorOverlay?.update(); }

function isCredential(document: vscode.TextDocument) {
  return /(^|\/)(\.env(?:\.[^/]+)?|[^/]+\.(?:pem|key|p12|pfx|secret|secrets)|id_rsa|id_ed25519|credentials)$/i.test(document.uri.fsPath);
}
function label() {
  return enabled ? `Apple FM · ${vscode.workspace.getConfiguration('appleFm').get('backend') === 'swift' ? 'Swift' : 'CLI'}` : 'Apple FM · disabled';
}
function invalidate() { generation++; backend?.cancel(); if (status) { status.text = label(); status.color = undefined; } refreshPanel(); }
function current(document: vscode.TextDocument, position: vscode.Position, version: number) {
  const editor = vscode.window.activeTextEditor;
  return document.version === version && editor?.document === document && editor.selection.active.isEqual(position);
}
async function debounce(token: vscode.CancellationToken): Promise<void> {
  if (token.isCancellationRequested) return;
  await new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); listener.dispose(); resolve(); };
    const timer = setTimeout(finish, 350);
    const listener = token.onCancellationRequested(finish);
  });
}
class Provider implements vscode.InlineCompletionItemProvider {
  async provideInlineCompletionItems(document: vscode.TextDocument, position: vscode.Position, ctx: vscode.InlineCompletionContext, token: vscode.CancellationToken): Promise<vscode.InlineCompletionItem[]> {
    if (refactor?.isGenerating || imageQuestion?.isGenerating || !vscode.window.activeTextEditor?.selection.isEmpty || !enabled || configuring || token.isCancellationRequested || process.platform !== 'darwin' || vscode.env.remoteName || vscode.env.uiKind === vscode.UIKind.Web || isCredential(document)) return [];
    const automatic = ctx.triggerKind === vscode.InlineCompletionTriggerKind.Automatic;
    if (automatic && !vscode.workspace.getConfiguration('appleFm').get('automaticSuggestions', true)) return [];
    if (automatic && suppressed.has(`${document.uri.toString()}:${position.line}`)) return [];
    if (automatic && /\b(?:javascript|typescript|javascriptreact|typescriptreact)\b/i.test(document.languageId) && document.lineAt(position.line).text.trimEnd().endsWith(';')) return [];
    const requestKey = `${document.uri}:${document.version}:${position.line}:${position.character}:${configurationRevision}`;
    if (automatic && requestKey === lastAutomaticRequest) return [];
    const mine = ++generation, version = document.version;
    backend.cancel();
    if (ctx.triggerKind === vscode.InlineCompletionTriggerKind.Automatic) await debounce(token);
    if (mine !== generation || !enabled || configuring || token.isCancellationRequested || !current(document, position, version)) return [];
    const cfg = vscode.workspace.getConfiguration('appleFm');
    const controller = new AbortController();
    const listener = token.onCancellationRequested(() => controller.abort());
    lastAutomaticRequest = requestKey;
    status.text = '$(loading~spin) Apple FM · generating'; refreshPanel();
    const text = document.getText(), offset = document.offsetAt(position);
    const prepared = prepare(text, offset, document.languageId, cfg.get('contextScope', 'nearby'), message => output.appendLine(message));
    try {
      const result = await backend.run(prepared.request, controller.signal, stopWhen(prepared));
      // The parse check comes before the staleness test, so a result that went stale while it ran is still dropped.
      let insertion = result.status === 'ok' ? finish(result.insertText!, prepared) : '';
      const syntax = await breaksSyntax(document.languageId, text, offset, insertion);
      if (syntax.breaks) { output.appendLine(`Dropped a suggestion that fails ruby -c (${syntax.ms} ms)`); insertion = ''; }
      if (mine !== generation || !enabled || token.isCancellationRequested || !current(document, position, version)) return [];
      if (result.status !== 'ok') {
        status.text = result.status === 'error' || result.status === 'unavailable' ? `Apple FM · ${result.status}` : label();
        status.tooltip = result.reason;
        return [];
      }
      if (!insertion) { status.text = label(); return []; }
      status.text = '$(sparkle) Apple FM · ready';
      status.color = new vscode.ThemeColor('charts.blue');
      status.tooltip = 'Apple FM returned a suggestion. With multiple providers enabled, VS Code may display another provider. Click for request details.';
      offered = { uri: document.uri.toString(), line: position.line, character: position.character, text: insertion };
      return [new vscode.InlineCompletionItem(insertion, new vscode.Range(position, position), {
        command: 'appleFm.accepted', title: 'Record Apple FM acceptance', arguments: [document.uri.toString(), position.line]
      })];
    } finally { listener.dispose(); refreshPanel(); }
  }
}
export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('Apple FM');
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.name = 'Apple FM';
  acceptedDecoration = vscode.window.createTextEditorDecorationType({
    gutterIconPath: vscode.Uri.joinPath(context.extensionUri, 'media', 'accepted.svg'), gutterIconSize: 'contain'
  });
  status.command = 'appleFm.statusView.focus'; status.tooltip = 'Open Apple FM controls and latest request';
  modelMeter = new ModelMeter(`${context.extensionPath}/bin/apple-fm-info`, refreshPanel);
  context.subscriptions.push(modelMeter);
  // Image requests follow the selected backend; the Swift path uses the same helper as inline completion.
  const imageBackend = (): ImageBackend => {
    const cfg = vscode.workspace.getConfiguration('appleFm');
    return cfg.get<string>('backend', 'fm') === 'swift' ? { kind: 'swift', executable: cfg.get<string>('swiftHelperPath', '') || `${context.extensionPath}/bin/apple-fm-helper` } : { kind: 'fm', executable: FM_PATH };
  };
  // One model request at a time: starting a refactor or an image question stops the others.
  refactor = new RefactorController(refreshPanel, async () => { invalidate(); await Promise.all([imageQuestion?.cancelAndWait(), backend?.dispose()]); }, imageBackend);
  refactorOverlay = new RefactorOverlay(refactor);
  imageQuestion = new ImageQuestion(refreshPanel, async () => { invalidate(); await Promise.all([refactor.cancelAndWait(), backend?.dispose()]); }, imageBackend);
  commitMessage = new CommitMessage(refreshPanel, async () => { invalidate(); await Promise.all([refactor.cancelAndWait(), imageQuestion?.cancelAndWait(), backend?.dispose()]); });
  context.subscriptions.push(refactor, refactorOverlay, imageQuestion, commitMessage);
  const newer = (a?: Diagnostics, b?: Diagnostics) => (a?.startedAt ?? -1) >= (b?.startedAt ?? -1) ? a ?? b : b;
  panel = new StatusView(() => {
    const cfg = vscode.workspace.getConfiguration('appleFm');
    const refactorState = refactor.snapshot();
    const diagnostics = refactorState.candidates[refactorState.selected]?.diagnostics ?? newer(commitMessage?.diagnostics(), newer(imageQuestion?.diagnostics(), backend?.diagnostics()));
    modelMeter.observe(diagnostics);
    return { enabled, automatic: cfg.get('automaticSuggestions', true), backend: cfg.get('backend', 'fm'), scope: cfg.get('contextScope', 'nearby'),
      phase: !enabled ? 'Paused' : status.text.includes('generating') ? 'Generating' : status.text.includes('accepted') ? 'Accepted' : status.text.includes('ready') ? 'Ready' : 'On', diagnostics, refactor: refactorState, meter: modelMeter.state };
  });
  context.subscriptions.push(vscode.commands.registerCommand('appleFm.refactorSelection', () => refactorOverlay?.start()));
  context.subscriptions.push(vscode.commands.registerCommand('appleFm.askAboutImage', () => imageQuestion?.ask().catch(error =>
    void vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error)))));
  context.subscriptions.push(vscode.commands.registerCommand('appleFm.writeCommitMessage', () => commitMessage?.write().catch(error =>
    void vscode.window.showWarningMessage(`Apple FM could not write a commit message: ${error instanceof Error ? error.message : String(error)}`))));
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('appleFm.statusView', panel));
  context.subscriptions.push(vscode.languages.registerCodeActionsProvider([{ scheme: 'file' }, { scheme: 'untitled' }], {
    provideCodeActions(_document, range) {
      if (range.isEmpty) return [];
      const action = new vscode.CodeAction('Refactor with Apple FM', vscode.CodeActionKind.RefactorRewrite);
      action.command = { command: 'appleFm.refactorSelection', title: 'Refactor with Apple FM' };
      return [action];
    }
  }, { providedCodeActionKinds: [vscode.CodeActionKind.RefactorRewrite] }));
  const configure = async () => {
    const mine = ++configurationRevision;
    generation++;
    configuring = true;
    await backend?.dispose();
    if (mine !== configurationRevision) return;
    const cfg = vscode.workspace.getConfiguration('appleFm');
    enabled = cfg.get('enabled', true);
    backend = createBackend(cfg.get('backend', 'fm'), cfg.get<string>('swiftHelperPath', '') || `${context.extensionPath}/bin/apple-fm-helper`);
    configuring = false; status.text = label(); status.show(); refreshPanel();
  };
  void configure();
  const changeListener = vscode.workspace.onDidChangeTextDocument(e => {
    if (offered && e.document.uri.toString() === offered.uri) {
      const accepted = e.contentChanges.some(c => c.range.start.line === offered!.line && c.range.start.character === offered!.character && c.text === offered!.text);
      if (accepted) { const key=`${offered.uri}:${offered.line}`; suppressed.add(key); justAccepted.add(key); } else suppressed.clear();
      offered = undefined;
    } else if (justAccepted.size) { justAccepted.clear(); suppressed.clear(); }
    invalidate();
  });
  const showPanel = vscode.commands.registerCommand('appleFm.showMenu', () => vscode.commands.executeCommand('appleFm.statusView.focus'));
  const acceptedCommand = vscode.commands.registerCommand('appleFm.accepted', (uri: string, line: number) => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.toString() !== uri || line >= editor.document.lineCount) return;
    suppressed.add(`${uri}:${line}`);
    justAccepted.add(`${uri}:${line}`);
    status.text = '$(check) Apple FM · accepted'; status.color = new vscode.ThemeColor('charts.green');
    status.tooltip = 'This completion was accepted from Apple FM. Click for its prompt and timing.';
    for (const visible of vscode.window.visibleTextEditors) visible.setDecorations(acceptedDecoration, []);
    editor.setDecorations(acceptedDecoration, [{ range: new vscode.Range(line, 0, line, 0), hoverMessage: 'Accepted from Apple FM' }]);
    refreshPanel();
    if (acceptedTimer) clearTimeout(acceptedTimer);
    acceptedTimer = setTimeout(() => {
      editor.setDecorations(acceptedDecoration, []);
      if (status.text.includes('accepted')) { status.text = label(); status.color = undefined; }
      refreshPanel();
    }, 1500);
  });
  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider([{ scheme: 'file' }, { scheme: 'untitled' }], new Provider()),
    vscode.window.onDidChangeActiveTextEditor(invalidate),
    vscode.window.onDidChangeTextEditorSelection(invalidate),
    changeListener,
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('appleFm')) void configure(); }),
    vscode.commands.registerCommand('appleFm.enable', () => { enabled = true; invalidate(); return vscode.workspace.getConfiguration('appleFm').update('enabled', true, vscode.ConfigurationTarget.Global); }),
    vscode.commands.registerCommand('appleFm.disable', () => { enabled = false; invalidate(); return vscode.workspace.getConfiguration('appleFm').update('enabled', false, vscode.ConfigurationTarget.Global); }),
    vscode.commands.registerCommand('appleFm.requestSuggestion', () => vscode.commands.executeCommand('editor.action.inlineSuggest.trigger')), showPanel,
    acceptedCommand, acceptedDecoration, { dispose: () => { if (acceptedTimer) clearTimeout(acceptedTimer); } }, status, output
  );
}
export function deactivate(): void { generation++; configurationRevision++; void backend?.dispose(); }
