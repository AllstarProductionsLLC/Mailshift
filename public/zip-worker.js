'use strict';
importScripts('vendor/zip.min.js');
zip.configure({useWebWorkers: false});

// The enclosing folder is the one item the user selects in Mail's Apple Mail importer.
const encoder = new TextEncoder();
const headerDecoder = new TextDecoder('latin1');

function folderNode(name) {
  return {name, entries: [], children: new Map(), reserved: new Set()};
}

function childFolder(parent, original) {
  if (parent.children.has(original)) return parent.children.get(original);
  // Both the package and child-directory names must be distinct on macOS.
  const natural = original.normalize('NFC').replace(/[\x00-\x1f\x7f/\\:]/g, '_').replace(/^\.+/, '_').trim() || 'Folder';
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
  const child = folderNode(name);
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

function collect(entries, filename, groupName) {
  const root = folderNode('');
  let total = 0;
  for (const entry of entries) {
    const parts = pathParts(entry);
    if (!parts.length || parts.some(p => p === '__MACOSX' || p.startsWith('._'))) continue;
    if ((entry.unixMode & 0o170000) === 0o120000 || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) continue;
    if (!entry.directory && !/\.eml$/i.test(parts.pop())) continue;
    let folder = root;
    for (const name of parts) {
      folder = childFolder(folder, name);
    }
    if (!entry.directory) { folder.entries.push(entry); total++; }
  }
  if (!total) throw new Error('No .eml files were found. Choose a ZIP containing email messages.');
  const onlyChild = root.children.size === 1 && !root.entries.length
    ? root.children.values().next().value : null;
  const requested = (groupName || '').trim();
  if (onlyChild && (!requested || requested.normalize('NFC') === onlyChild.name)) {
    return {top: onlyChild, total};
  }
  const archiveName = (filename || 'Mail archive').replace(/\.zip$/i, '') || 'Mail archive';
  root.name = childFolder(folderNode(''), requested || archiveName).name;
  return {top: root, total};
}

function plist(dictionary) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0"><dict>' + dictionary + '</dict></plist>\n';
}

function mailboxInfo(name) {
  const escaped = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return plist('<key>MailboxName</key><string>' + escaped + '</string>');
}

function messageBytes(bytes) {
  // Work on bytes. Decoding an entire EML as text can corrupt MIME attachments.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  if (headerDecoder.decode(bytes.subarray(0, 5)) === 'From ') {
    const newline = bytes.indexOf(10);
    if (newline >= 0) bytes = bytes.subarray(newline + 1);
  }
  const head = headerDecoder.decode(bytes.subarray(0, 65536)).split(/\r?\n\r?\n/, 1)[0];
  if (!/^[!-9;-~]+:/.test(head)) throw new Error('does not start with an email header');
  return bytes;
}

function emlxRecord(bytes) {
  // EMLX declares the exact MIME byte length. Separator-like body lines and
  // attachment encodings belong to the message and must pass through untouched.
  return new Blob([String(bytes.length) + '\n', bytes, '\n', plist('')]);
}

const marker = encoder.encode('From ');
function startsWithFrom(bytes, i) {
  return bytes[i] === 70 && marker.every((byte, offset) => bytes[i + offset] === byte);
}

function mboxRecord(bytes, modified) {
  const head = headerDecoder.decode(bytes.subarray(0, 65536)).split(/\r?\n\r?\n/, 1)[0];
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

async function exportMail(file, groupName, format = 'mbox', repair = false) {
  const native = format === 'apple';
  const exportRoot = native ? 'Mailshift Import' : 'Mailshift MBOX Import';
  const repairBody = repair ? (await import('./readable-body.mjs')).readableBody : null;
  const bodyReport = repair ? {rebuilt: 0, empty: 0, protected: 0, failed: 0, examples: [], sample: null} : null;
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    let entries;
    try { entries = await reader.getEntries(); }
    catch { throw new Error('This ZIP could not be opened. Check that it downloaded completely.'); }
    const {top, total} = collect(entries, file.name, groupName);
    const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'), {level: 0});
    let done = 0, lastUpdate = 0;
    const stack = [{folder: top, path: exportRoot + '/' + top.name}];
    const preview = [];
    let folderCount = 0;
    while (stack.length) {
      const {folder, path} = stack.pop();
      folderCount++;
      if (preview.length < 50) preview.push({path: path.slice(exportRoot.length + 1), count: folder.entries.length});
      const bundle = path + '.mbox';
      const records = [];
      if (native) {
        await writer.add(bundle + '/Info.plist', new zip.TextReader(mailboxInfo(folder.name)));
        await writer.add(bundle + '/Messages/', null, {directory: true});
      } else if (folder.children.size || !folder.entries.length) {
        await writer.add(path + '/', null, {directory: true});
      }
      for (const entry of folder.entries) {
        if (entry.encrypted) throw new Error('Remove the ZIP password and try again. Encrypted message: ' + entry.filename);
        try {
          const bytes = await entry.getData(new zip.Uint8ArrayWriter(), {checkSignature: true});
          let message = messageBytes(bytes);
          if (repairBody) {
            let result;
            try { result = await repairBody(message, native); }
            catch { result = {bytes: message, status: 'failed'}; }
            message = result.bytes;
            bodyReport[result.status]++;
            if (result.status === 'rebuilt' && !bodyReport.sample) {
              bodyReport.sample = {name: entry.filename, text: result.snippet};
            } else if (result.status !== 'rebuilt' && bodyReport.examples.length < 5) {
              bodyReport.examples.push(entry.filename);
            }
          }
          if (native) {
            await writer.add(bundle + '/Messages/' + (done + 1) + '.emlx', new zip.BlobReader(emlxRecord(message)));
          } else {
            records.push(mboxRecord(message, entry.lastModDate));
          }
        } catch (error) {
          throw new Error('Could not convert ' + entry.filename + ': ' + error.message);
        }
        done++;
        if (done === total || performance.now() - lastUpdate > 150) {
          postMessage({type: 'progress', done, total});
          lastUpdate = performance.now();
        }
      }
      if (records.length) await writer.add(bundle, new zip.BlobReader(new Blob(records)));
      // Submailboxes live in the parallel directory
      // named after the parent mailbox, alongside the parent's .mbox bundle.
      for (const child of Array.from(folder.children.values()).reverse()) {
        stack.push({folder: child, path: path + '/' + child.name});
      }
    }
    const blob = await writer.close();
    postMessage({type: 'ready', blob, format, exportRoot, rootName: top.name, preview, bodyReport, stats: {messages: done, folders: folderCount}});
  } finally { await reader.close(); }
}
self.onmessage = ({data}) => exportMail(data.file, data.groupName, data.format, data.repair).catch(error =>
  postMessage({type: 'error', reason: error.message || 'The ZIP conversion could not finish.'})
);
