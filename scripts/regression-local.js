// The side panel says requests run on this Mac and the extension makes no network requests. Check the line is shown,
// and that the compiled extension still gives it no reason to be false: no network API, and every fm call names the
// on-device system model, never Private Cloud Compute or another provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const dist = path.join(__dirname, '..', 'dist');
const files = fs.readdirSync(dist).filter(file => file.endsWith('.js'));
assert.ok(files.length > 0, 'run npm run compile first');
let fmCalls = 0;
for (const file of files) {
  const code = fs.readFileSync(path.join(dist, file), 'utf8');
  assert.doesNotMatch(code, /require\(["'](node:)?(http|https|http2|net|tls|dgram|dns|undici|ws)["']\)|\bfetch\(|XMLHttpRequest|WebSocket|EventSource/, `${file}: network API`);
  assert.doesNotMatch(code, /model-provider|['"]pcc['"]/, `${file}: a model other than the on-device system model`);
  const models = code.match(/'--model',\s*'[^']*'/g) ?? [];
  for (const model of models) assert.match(model, /'system'$/, `${file}: ${model}`);
  assert.equal((code.match(/'respond'/g) ?? []).length, models.length, `${file}: every fm respond call names its model`);
  fmCalls += models.length;
}
assert.ok(fmCalls >= 4, 'inline, refactor, image and commit-message requests each name the system model');

const originalLoad = Module._load;
Module._load = function (name, parent, isMain) { return name === 'vscode' ? {} : originalLoad.call(this, name, parent, isMain); };
const { StatusView, LOCAL_LINE } = require('../dist/statusView');
Module._load = originalLoad;
const view = { webview: { options: {}, html: '', onDidReceiveMessage: () => ({ dispose() {} }), postMessage: async () => true }, onDidDispose() {}, onDidChangeVisibility() {} };
new StatusView(() => ({})).resolveWebviewView(view);
assert.match(LOCAL_LINE, /on this Mac/);
assert.match(LOCAL_LINE, /no network requests/);
assert.ok(view.webview.html.includes(`<p id="local" class="muted">${LOCAL_LINE}</p>`), 'the panel shows the line under Latest request');
assert.match(view.webview.html, /default-src 'none'/, 'the panel itself can load nothing from the network');
console.log(`local regressions: PASS (${files.length} compiled files without network APIs, ${fmCalls} fm calls on the system model, panel line shown)`);
