'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const zip = require('../public/vendor/zip.min.js');

// Exercise the worker's public message interface with an in-memory archive.
global.self = global;
global.importScripts = filename => { global.zip = require(path.join(__dirname, '../public', filename)); };
require('../public/zip-worker.js');

async function run(entries) {
  const writer = new zip.ZipWriter(new zip.BlobWriter());
  for (const [name, text] of entries) {
    if (text === null) await writer.add(name, null, {directory: true});
    else await writer.add(name, new zip.TextReader(text));
  }
  const file = await writer.close();
  return new Promise(resolve => {
    global.postMessage = result => { if (result.type !== 'progress') resolve(result); };
    self.onmessage({data: {file}});
  });
}

test('keeps mail in its source folder, even when a parent also has children', async () => {
  const eml = subject => 'Subject: ' + subject + '\r\n\r\nFrom a colleague\r\n';
  const output = await run([
    ['Projects/one.eml', eml('Parent')],
    ['Projects/Invoices/2026/one.EML', eml('Invoice')],
    ['Personal/2026/one.eml', eml('Personal')],
    ['Projects/Empty/', null],
    ['loose.eml', eml('Loose')],
    ['__MACOSX/._one.eml', 'metadata']
  ]);
  assert.equal(output.type, 'ready', output.reason);
  assert.deepEqual(output.stats, {messages: 4, folders: 7});
  const reader = new zip.ZipReader(new zip.BlobReader(output.blob));
  try {
    const files = new Map();
    for (const entry of await reader.getEntries()) {
      files.set(entry.filename, await entry.getData(new zip.TextWriter(), {checkSignature: true}));
    }
    const box = name => files.get('Mailshift Import/' + name + '.mbox/mbox');
    assert.equal(files.size, 7);
    assert.match(box('Projects'), /Subject: Parent/);
    assert.doesNotMatch(box('Projects'), /Subject: Invoice/);
    assert.match(box('Projects/Invoices/2026'), /Subject: Invoice/);
    assert.match(box('Personal/2026'), /Subject: Personal/);
    assert.match(box('Archive messages'), /\n>From a colleague/);
    assert.equal(box('Projects/Empty'), '');
  } finally { await reader.close(); }
});

test('returns an actionable error for a ZIP without email', async () => {
  const output = await run([['document.txt', 'Not email']]);
  assert.equal(output.type, 'error');
  assert.match(output.reason, /No \.eml files/);
});
