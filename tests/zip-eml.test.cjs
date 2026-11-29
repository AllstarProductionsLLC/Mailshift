'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const zip = require('../public/vendor/zip.min.js');

// Exercise the worker's public message interface with an in-memory archive.
global.self = global;
global.importScripts = filename => { global.zip = require(path.join(__dirname, '../public', filename)); };
require('../public/zip-worker.js');

async function run(entries, filename = 'Outlook PST November 2026.zip', groupName = '', format = 'apple') {
  const writer = new zip.ZipWriter(new zip.BlobWriter());
  for (const [name, text] of entries) {
    if (text === null) await writer.add(name, null, {directory: true});
    else await writer.add(name, typeof text === 'string' ? new zip.TextReader(text) : new zip.Uint8ArrayReader(text));
  }
  const file = new File([await writer.close()], filename);
  return new Promise(resolve => {
    global.postMessage = result => { if (result.type !== 'progress') resolve(result); };
    self.onmessage({data: {file, groupName, format}});
  });
}

async function unpack(result) {
  assert.equal(result.type, 'ready', result.reason);
  const reader = new zip.ZipReader(new zip.BlobReader(result.blob));
  try {
    const files = new Map();
    for (const entry of await reader.getEntries()) {
      if (!entry.directory) files.set(entry.filename, Buffer.from(await entry.getData(new zip.Uint8ArrayWriter(), {checkSignature: true})));
    }
    return files;
  } finally { await reader.close(); }
}

const group = 'Outlook PST November 2026';
const eml = subject => 'Subject: ' + subject + '\r\n\r\nFrom a colleague\r\n';
function contents(record) {
  const newline = record.indexOf(10);
  const size = Number(record.subarray(0, newline).toString());
  assert.ok(Number.isSafeInteger(size) && size > 0);
  assert.match(record.subarray(newline + 1 + size).toString(), /^\n<\?xml/);
  return record.subarray(newline + 1, newline + 1 + size);
}
test('one Mail import contains the named archive, both test folders, and nested mail', async () => {
  const binary = Buffer.concat([Buffer.from('Subject: attachment\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: binary\r\n\r\n'), Buffer.from([0, 255, 128, 1])]);
  const result = await run([
    ['Test 1/one.eml', eml('One')],
    ['Test 2/one.EML', eml('Two')],
    ['Test 1/Receipts/one.eml', binary],
    ['Test 2/Receipts/', null],
    ['loose.eml', eml('Parent')],
    ['__MACOSX/._one.eml', 'metadata']
  ]);
  const files = await unpack(result);
  assert.deepEqual(result.stats, {messages: 4, folders: 5});
  const prefix = 'Mailshift Import/' + group;
  for (const [suffix, source] of [['', eml('Parent')], ['/Test 1', eml('One')], ['/Test 2', eml('Two')], ['/Test 1/Receipts', binary]]) {
    const path = prefix + suffix + '.mbox/';
    const records = [...files].filter(([key]) => key.startsWith(path + 'Messages/'));
    assert.equal(records.length, 1);
    assert.deepEqual(contents(records[0][1]), Buffer.from(source));
    const expectedName = (group + suffix).split('/').pop();
    assert.ok(files.get(path + 'Info.plist').toString().includes('<string>' + expectedName + '</string>'));
  }
  assert.ok(files.has(prefix + '/Test 2/Receipts.mbox/Info.plist'));
  assert.equal([...files.keys()].some(path => path.endsWith('/mbox')), false);
});
test('an enclosing folder retains its name without a duplicate wrapper', async () => {
  for (const name of ['', 'R&D']) {
    const out = await run([['R&D/Test 1/m.eml', eml('Test 1')], ['R&D/Test 2/m.eml', eml('Test 2')]], 'Downloads.zip', name);
    const files = await unpack(out);
    assert.equal(out.rootName, 'R&D');
    assert.equal(out.stats.folders, 3);
    assert.ok(files.has('Mailshift Import/R&D/Test 1.mbox/Messages/1.emlx'));
    assert.match(files.get('Mailshift Import/R&D.mbox/Info.plist').toString(), /R&amp;D/);
  }
});
test('custom parent groups the existing folder and loose email uses the archive name', async () => {
  const out = await run([['Test 1/m.eml', eml('One')]], 'Other.zip', group);
  assert.ok((await unpack(out)).has('Mailshift Import/' + group + '/Test 1.mbox/Info.plist'));
  const loose = await run([['m.eml', eml('One')]], 'Single test.zip');
  assert.ok((await unpack(loose)).has('Mailshift Import/Single test.mbox/Messages/1.emlx'));
});

test('returns an actionable error for a ZIP without email', async () => {
  const output = await run([['document.txt', 'Not email']]);
  assert.equal(output.type, 'error');
  assert.match(output.reason, /No \.eml files/);
});

test('standard mode creates regular named MBOX files for a whole-folder import', async () => {
  const entries = [['Test 1/sample.eml', eml('First')], ['Test 2/one.eml', eml('Second')], ['Test 2/two.eml', eml('Third')], ['Test 2/Nested/x.eml', eml('Nested')], ['loose.eml', eml('Parent')]];
  const result = await run(entries, group + '.zip', '', 'mbox');
  const files = await unpack(result);
  const path = 'Mailshift MBOX Import/' + group;
  assert.equal(result.stats.messages, 5);
  assert.deepEqual([...files.keys()].sort(), [path + '.mbox', path + '/Test 1.mbox', path + '/Test 2.mbox', path + '/Test 2/Nested.mbox'].sort());
  const second = files.get(path + '/Test 2.mbox').toString();
  assert.equal(second.match(/^From /gm).length, 2);
  assert.equal(second.match(/^>From a colleague/gm).length, 2);
  assert.match(second, /Subject: Second/);
  assert.match(second, /Subject: Third/);
});
