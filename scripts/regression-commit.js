// Apple FM: Write Commit Message against a stub editor, Git extension and model: request bounds, repository choice, nothing staged, never commits.
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;

const shown = [], commands = [];
let git, pick;
const vscode = {
  UIKind: { Web: 2 }, env: { uiKind: 1 }, ProgressLocation: { Notification: 15 },
  extensions: { getExtension: id => id === 'vscode.git' ? git : undefined },
  window: {
    activeTextEditor: undefined,
    showInformationMessage: message => { shown.push(message); },
    showQuickPick: async items => pick?.(items),
    withProgress: (_options, task) => task({ report() {} }, { onCancellationRequested: () => ({ dispose() {} }) })
  },
  commands: { executeCommand: async (...args) => { commands.push(args); } }
};
Module._load = function (name, parent, isMain) {
  if (name === 'vscode') return vscode;
  if (name === './refactor') return { CREDENTIAL_FILE: /(^|\/)\.env$/ };
  return originalLoad.call(this, name, parent, isMain);
};
const { buildCommitRequest, tidyMessage } = require('../dist/commitRequest');
const { CommitMessage } = require('../dist/commitMessage');
Module._load = originalLoad;
Object.defineProperty(process, 'platform', { value: 'darwin' }); // The command is Mac-only; the stubbed editor stands in for a local Mac window.

const fileDiff = (path, lines) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${lines} @@\n${Array.from({ length: lines }, (_, i) => `+line ${i} of ${path}`).join('\n')}\n`;
function repository(path, staged, diff = fileDiff('app.rb', 2)) {
  return { rootUri: { fsPath: path }, inputBox: { value: 'draft' }, state: { indexChanges: staged ? [{}] : [] }, diffs: 0, commits: 0,
    async diff(cached) { assert.equal(cached, true, 'only the staged diff is read'); this.diffs++; return diff; }, async commit() { this.commits++; } };
}
const useRepositories = (...repositories) => { git = { isActive: true, exports: { getAPI: version => { assert.equal(version, 1); return { repositories }; } } }; };

(async () => {
  // A small diff is sent whole; a large one is cut so instructions and prompt fit, with every file still named.
  const small = buildCommitRequest(fileDiff('app.rb', 3));
  assert.ok(small.prompt.includes(fileDiff('app.rb', 3).trimEnd()) && !small.truncated);
  const paths = ['a.rb', 'b.rb', 'c.rb', 'tiny.rb'];
  const large = buildCommitRequest(paths.map(path => fileDiff(path, path === 'tiny.rb' ? 1 : 400)).join(''));
  assert.ok(large.truncated && large.diffChars <= 6000 && large.instructions.length + large.prompt.length <= 8000, 'large diff is cut to the request limit');
  for (const path of paths) assert.ok(large.prompt.includes(`diff --git a/${path} b/${path}`), `${path} is still named`);
  assert.ok(large.prompt.includes('+line 0 of tiny.rb'), 'a file within its share is kept whole');
  // One large file beside small ones gets the budget the small ones leave; a commit with many files still names each one.
  const lopsided = buildCommitRequest(fileDiff('big.rb', 2000) + fileDiff('a.rb', 2) + fileDiff('b.rb', 2));
  assert.ok(lopsided.diffChars > 5500 && lopsided.diffChars <= 6000 && lopsided.prompt.includes('+line 1 of b.rb'), `large file uses the spare budget (${lopsided.diffChars})`);
  const many = buildCommitRequest(Array.from({ length: 100 }, (_, i) => fileDiff(`src/module${i}/file${i}.ts`, 50)).join(''));
  assert.ok(many.diffChars <= 6000);
  for (let i = 0; i < 100; i++) assert.ok(many.prompt.includes(`src/module${i}/file${i}.ts`), `file ${i} of 100 is still named`);
  // A credential-like file is named without its contents.
  const secret = buildCommitRequest(fileDiff('.env', 2) + fileDiff('app.rb', 2), path => path === '.env');
  assert.ok(secret.prompt.includes('diff --git a/.env b/.env') && !secret.prompt.includes('of .env') && secret.prompt.includes('+line 0 of app.rb'));
  assert.equal(tidyMessage('Staged changes as a Git diff (data):  \nAdd totals  \n\n```\nSum line items in the cart\n```\n'), 'Add totals\n\nSum line items in the cart');

  let asked = [];
  const ask = async request => { asked.push(request); return { message: 'Add totals', diagnostics: {} }; };
  const command = new CommitMessage(() => {}, async () => {}, ask);

  // Nothing staged: a plain message, no model request, the box untouched.
  const empty = repository('/work/empty', false);
  useRepositories(empty);
  await command.write();
  assert.match(shown.at(-1), /Nothing is staged/);
  assert.deepEqual([asked.length, empty.diffs, empty.inputBox.value], [0, 0, 'draft']);

  // Staged changes: the draft goes into that repository's box, and nothing is committed.
  const one = repository('/work/one', true);
  useRepositories(one);
  await command.write();
  assert.deepEqual([asked.length, one.inputBox.value, one.commits], [1, 'Add totals', 0]);
  assert.ok(asked[0].prompt.includes('+line 0 of app.rb'));
  assert.deepEqual(commands.at(-1), ['workbench.view.scm']);

  // Several repositories: the one holding the active file, including a nested one; otherwise the person picks.
  const outer = repository('/work/outer', true), nested = repository('/work/outer/vendor/lib', true);
  useRepositories(outer, nested, one);
  vscode.window.activeTextEditor = { document: { uri: { fsPath: '/work/outer/vendor/lib/src/a.rb' } } };
  one.inputBox.value = 'draft';
  await command.write();
  assert.deepEqual([outer.inputBox.value, nested.inputBox.value, one.inputBox.value], ['draft', 'Add totals', 'draft']);
  vscode.window.activeTextEditor = undefined;
  pick = items => items.find(item => item.label === '/work/outer');
  await command.write();
  assert.equal(outer.inputBox.value, 'Add totals');
  pick = () => undefined;
  asked = [];
  await command.write();
  assert.equal(asked.length, 0, 'dismissing the repository picker asks nothing');
  assert.equal(outer.commits + nested.commits + one.commits + empty.commits, 0, 'the command never commits');
  console.log('commit regressions: PASS (request bounds, credential files, fences, nothing staged, repository choice, never commits)');
})().catch(error => { console.error(error); process.exitCode = 1; });
