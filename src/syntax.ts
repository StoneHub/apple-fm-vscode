// Parse check for a suggestion before it is shown. Ruby only: `ruby -c` on the buffer with the suggestion inserted.
import { execFile } from 'node:child_process';

// A check that has not answered by then is skipped and the suggestion is shown. Measured at 16 to 67 ms.
export const SYNTAX_TIMEOUT_MS = 100;
const CANDIDATES = ['ruby', '/opt/homebrew/opt/ruby/bin/ruby', '/usr/local/opt/ruby/bin/ruby'];
export type SyntaxCheck = { breaks: boolean; checked: boolean; ms: number };

function run(executable: string, args: string[], input: string, timeout: number): Promise<{ code?: number; stdout: string }> {
  return new Promise(resolve => {
    const child = execFile(executable, args, { timeout }, (error, stdout) =>
      resolve({ code: !error ? 0 : typeof error.code === 'number' && !error.killed ? error.code : undefined, stdout }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
// The first Ruby that is 3.1 or newer, looked up once. An older Ruby rejects current syntax, so it is not used.
let ruby: Promise<string | undefined> | undefined;
async function findRuby(): Promise<string | undefined> {
  for (const executable of CANDIDATES) {
    const [major, minor] = (await run(executable, ['--disable-gems', '-e', 'print RUBY_VERSION'], '', 2000)).stdout.split('.').map(Number);
    if (major > 3 || (major === 3 && minor >= 1)) return executable;
  }
  return undefined;
}
// True when the buffer parses without the cursor line's text but not with the suggestion inserted. A one-line suggestion
// that opens a block (def, if, do) cannot parse until its end is written, so it is also tried with an end after it.
// A buffer that is already broken elsewhere, a missing Ruby, a timeout and every other language are left unchecked.
export async function breaksSyntax(language: string, text: string, offset: number, insertion: string, timeout = SYNTAX_TIMEOUT_MS): Promise<SyntaxCheck> {
  const started = Date.now(), unchecked = () => ({ breaks: false, checked: false, ms: Date.now() - started });
  if (language !== 'ruby' || !insertion.trim()) return unchecked();
  const executable = await (ruby ??= findRuby());
  if (!executable) return unchecked();
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1, lineEnd = text.indexOf('\n', offset);
  const parse = (source: string) => run(executable, ['--disable-gems', '-c'], source, timeout);
  const began = Date.now();
  const [without, inserted, closed] = await Promise.all([
    parse(text.slice(0, lineStart) + text.slice(lineEnd < 0 ? text.length : lineEnd)),
    parse(text.slice(0, offset) + insertion + text.slice(offset)),
    insertion.includes('\n') ? { code: 1, stdout: '' } : parse(text.slice(0, offset) + insertion + '\nend' + text.slice(offset))
  ]);
  const ms = Date.now() - began;
  if (without.code !== 0 || inserted.code === undefined || closed.code === undefined) return { breaks: false, checked: false, ms };
  return { breaks: inserted.code !== 0 && closed.code !== 0, checked: true, ms };
}
