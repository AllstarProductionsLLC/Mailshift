'use strict';
importScripts('vendor/zip.min.js');
zip.configure({useWebWorkers: false});

// Mail exports a parent mailbox beside a directory holding its submailboxes:
// Clients.mbox/mbox and Clients/Invoices.mbox/mbox.
const exportRoot = 'Mailshift Import';
const encoder = new TextEncoder();
const headerDecoder = new TextDecoder('latin1');
const marker = encoder.encode('From ');

function folderNode(path) {
  return {path, entries: [], children: new Map(), reserved: new Set()};
}

function childFolder(parent, original) {
  if (parent.children.has(original)) return parent.children.get(original);
  // Both the package and child-directory names must be distinct on macOS.
  const natural = original.normalize('NFC').replace(/[\x00-\x1f\x7f:]/g, '_').replace(/^\.+/, '_').trim() || 'Folder';
  let base = '', bytes = 0;
  for (const c of natural) {
    const size = encoder.encode(c).length;
    if (bytes + size > 235) break;
    base += c;
    bytes += size;
  }
  let name = base;
  let suffix = 2;
  const key = s => s.normalize('NFD').toLowerCase();
  while (parent.reserved.has(key(name)) || parent.reserved.has(key(name + '.mbox'))) name = base + ' (' + suffix++ + ')';
  parent.reserved.add(key(name));
  parent.reserved.add(key(name + '.mbox'));
  const child = folderNode(parent.path + '/' + name);
  parent.children.set(original, child);
  return child;
}

function pathParts(entry) {
  const name = entry.filename.replace(/\\/g, '/');
  if (/^(?:\/|[A-Za-z]:\/)/.test(name)) throw new Error('The ZIP contains an absolute path. Re-create it from the folder containing your emails.');
  const parts = name.split('/').filter(p => p && p !== '.');
  if (parts.some(p => p === '..' || p.includes('\0'))) throw new Error('The ZIP contains an invalid folder path. Re-create it from the folder containing your emails.');
  return parts;
}

function collect(entries) {
  const root = folderNode(exportRoot);
  const folders = new Set();
  let total = 0;
  for (const entry of entries) {
    const parts = pathParts(entry);
    if (!parts.length || parts.some(p => p === '__MACOSX' || p.startsWith('._'))) continue;
    if ((entry.unixMode & 0o170000) === 0o120000 || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) continue;
    if (!entry.directory && !/\.eml$/i.test(parts.pop())) continue;
    let folder = root;
    for (const name of parts) {
      folder = childFolder(folder, name);
      folders.add(folder);
    }
    if (!entry.directory) { folder.entries.push(entry); total++; }
  }
  if (!total) throw new Error('No .eml files were found. Choose a ZIP containing email messages.');
  if (root.entries.length) {
    // A virtual mailbox for loose messages must never absorb a real folder.
    let name = 'Archive messages';
    while (root.children.has(name)) name += ' (root)';
    const loose = childFolder(root, name);
    loose.entries = root.entries;
    folders.add(loose);
  }
  return {folders, total};
}

function startsWithFrom(bytes, i) {
  return bytes[i] === 70 && marker.every((byte, offset) => bytes[i + offset] === byte);
}

function mailRecord(bytes, modified) {
  // Work on bytes. Decoding an entire EML as text can corrupt MIME attachments.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  if (!bytes.includes(10) && bytes.includes(13)) bytes = bytes.map(b => b === 13 ? 10 : b);
  if (startsWithFrom(bytes, 0)) {
    const newline = bytes.indexOf(10);
    if (newline >= 0) bytes = bytes.subarray(newline + 1);
  }
  const head = headerDecoder.decode(bytes.subarray(0, 65536)).split(/\r?\n\r?\n/, 1)[0];
  if (!/^[!-9;-~]+:/.test(head)) throw new Error('does not start with an email header');
  const dateField = head.replace(/\r?\n[ \t]+/g, ' ').match(/^Date:[ \t]*(.+)$/im);
  const dateMs = Date.parse(dateField?.[1]);
  const date = Number.isFinite(dateMs) ? new Date(dateMs) : modified instanceof Date && Number.isFinite(+modified) ? modified : new Date(0);
  const [day, number, month, year, time] = date.toUTCString().replace(',', '').split(' ');
  const parts = ['From MAILER-DAEMON ' + [day, month, number, time, year].join(' ') + '\n'];
  // mboxrd quoting prevents literal From lines from splitting a message.
  let start = 0;
  for (let i = 0; i < bytes.length;) {
    let j = i;
    while (bytes[j] === 62) j++;
    if (startsWithFrom(bytes, j)) {
      parts.push(bytes.subarray(start, i), '>');
      start = i;
    }
    const newline = bytes.indexOf(10, j);
    if (newline < 0) break;
    i = newline + 1;
  }
  parts.push(bytes.subarray(start), bytes.at(-1) === 10 ? '\n' : '\n\n');
  return new Blob(parts);
}

async function exportMail(file) {
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    let entries;
    try { entries = await reader.getEntries(); }
    catch { throw new Error('This ZIP could not be opened. Check that it downloaded completely.'); }
    const {folders, total} = collect(entries);
    const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'), {level: 0});
    let done = 0, lastUpdate = 0;
    for (const folder of folders) {
      const messages = [];
      for (const entry of folder.entries) {
        if (entry.encrypted) throw new Error('Remove the ZIP password and try again. Encrypted message: ' + entry.filename);
        try {
          const bytes = await entry.getData(new zip.Uint8ArrayWriter(), {checkSignature: true});
          messages.push(mailRecord(bytes, entry.lastModDate));
        } catch (error) {
          throw new Error('Could not convert ' + entry.filename + ': ' + error.message);
        }
        done++;
        if (done === total || performance.now() - lastUpdate > 150) {
          postMessage({type: 'progress', done, total});
          lastUpdate = performance.now();
        }
      }
      await writer.add(folder.path + '.mbox/mbox', new zip.BlobReader(new Blob(messages)));
    }
    const blob = await writer.close();
    postMessage({type: 'ready', blob, stats: {messages: done, folders: folders.size}});
  } finally { await reader.close(); }
}
self.onmessage = ({data}) => exportMail(data.file).catch(error =>
  postMessage({type: 'error', reason: error.message || 'The ZIP conversion could not finish.'})
);
