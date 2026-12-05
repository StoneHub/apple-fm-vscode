#!/usr/bin/env node
// Authored replies, plus one recorded model reply. The Ruby parse check drops a suggestion only when the buffer parses
// without the cursor line's text and stops parsing with the suggestion inserted, even with an end after it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepare, finish } = require('../dist/pipeline');
const { breaksSyntax } = require('../dist/syntax');
// A longer limit than the editor's 100 ms, so a busy machine does not turn a verdict into a skipped check.
const LIMIT = 2000;

const CLASS = body => `class Report\n  def total(items)\n${body}\n  end\nend\n`;
// Recorded from the CLI backend on 2026-12-04 for scripts/dogfood/ruby_open_brace.rb: the reply restarts the statement and leaves the brace open.
const recorded = fs.readFileSync(path.join(__dirname, 'dogfood', 'ruby_open_brace.rb'), 'utf8');
const cases = [
  ['recorded reply that breaks syntax', 'ruby', recorded, 'total(items.map { |item| item.price })\n', true, true],
  // name, language, source, raw reply, expected breaks, expected checked
  ['call left open', 'ruby', CLASS('    sum = items.sum(<CURSOR>'), '&:price', true, true],
  ['call closed', 'ruby', CLASS('    sum = items.sum(<CURSOR>'), '&:price)', false, true],
  ['block left open on an empty line', 'ruby', CLASS('    <CURSOR>'), 'items.each do |item|\n  puts item', true, true],
  ['broken block on an empty line', 'ruby', CLASS('    <CURSOR>'), 'items.each do |item|\n  puts(item', true, true],
  ['line that opens a method', 'ruby', CLASS('    0') + 'def <CURSOR>\n', 'average(items)', false, true],
  ['line that opens a block', 'ruby', CLASS('    items.each <CURSOR>'), 'do |item|', false, true],
  ['complete block on an empty line', 'ruby', CLASS('    <CURSOR>'), 'items.each do |item|\n  puts item\nend', false, true],
  ['buffer already broken elsewhere', 'ruby', 'class Report\n  def total(items)\n    sum = items.sum(<CURSOR>\n', '&:price', false, false],
  ['other languages are not checked', 'python', 'def total(items):\n    return sum(<CURSOR>\n', 'items', false, false]
];
(async () => {
  const available = (await breaksSyntax('ruby', 'x = \n', 4, '1', LIMIT)).checked;
  if (!available) { console.log('syntax regressions: UNCHECKED (Ruby 3.1 or newer unavailable; suggestions are shown without the parse check)'); return; }
  let slowest = 0;
  for (const [name, language, source, raw, breaks, checked] of cases) {
    const offset = source.indexOf('<CURSOR>'), text = source.replace('<CURSOR>', '');
    const insertion = finish(raw, prepare(text, offset, language, 'nearby'));
    assert.ok(insertion, `${name}: shaping must keep the reply so the parse check decides`);
    const result = await breaksSyntax(language, text, offset, insertion, LIMIT);
    assert.deepEqual([result.breaks, result.checked], [breaks, checked], name);
    slowest = Math.max(slowest, result.ms);
  }
  console.log(`syntax regressions: PASS (${cases.length - 1} authored replies and 1 recorded, slowest parse check ${slowest} ms)`);
})().catch(error => { console.error(error); process.exitCode = 1; });
