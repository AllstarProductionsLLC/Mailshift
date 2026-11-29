/* PST parsing and mailbox creation run only inside this dedicated worker. */
importScripts('vendor/pst-reader.js');
const { PSTFile, PSTUtil, Buffer: Bytes } = PSTReader;
globalThis.Buffer = Bytes;
PSTUtil.arraycopy = (src, start, dest, offset, length) => dest.set(src.subarray(start, start + length), offset);
// All properties used for mail export have fixed MAPI tags.
PSTFile.prototype.processNameToIDMap = function () {};

async function connectFile(file) {
  const pageSize = 2 * 1024 * 1024;
  const pages = new Map();
  const syncReader = typeof FileReaderSync === 'function' ? new FileReaderSync() : null;
  const memory = syncReader ? null : new Uint8Array(await file.arrayBuffer());
  PSTFile.prototype.readSync = (buffer, length, offset) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > file.size)
      throw new Error('The archive ends before the requested data. Try a fresh PST export.');
    if (memory) {
      buffer.set(memory.subarray(offset, offset + length));
      return length;
    }
    let done = 0;
    while (done < length) {
      const position = offset + done;
      const start = Math.floor(position / pageSize) * pageSize;
      let page = pages.get(start);
      if (!page) {
        page = new Uint8Array(syncReader.readAsArrayBuffer(file.slice(start, start + pageSize)));
        if (pages.size >= 8) pages.delete(pages.keys().next().value);
      } else pages.delete(start);
      pages.set(start, page);
      const inside = position - start;
      const count = Math.min(length - done, page.length - inside);
      if (count <= 0) throw new Error('The archive could not be read.');
      buffer.set(page.subarray(inside, inside + count), done);
      done += count;
    }
    return done;
  };
}
const clean = value => String(value || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
function words(value) {
  const s = clean(value);
  if (!/[^\x20-\x7e]/.test(s)) return s;
  return (s.match(/.{1,10}/gu) || [])
    .map(piece => '=?UTF-8?B?' + Bytes.from(piece).toString('base64') + '?=').join('\n ');
}
function address(name, email) {
  email = clean(email);
  if (!/^[^\s<>@,;]+@[^\s<>@,;]+$/.test(email)) return words(name || email);
  const display = clean(name);
  if (!display || display === email) return email;
  const label = /[^\x20-\x7e]/.test(display) ? words(display) : '"' + display.replace(/["\\]/g, '\\$&') + '"';
  return label + ' <' + email + '>';
}
function messageHeaders(msg, stats) {
  const headers = [];
  const seen = new Set();
  const raw = String(msg.transportMessageHeaders || '').replace(/\r\n?/g, '\n').split(/\n\n/)[0];
  for (const line of raw.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const match = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
    if (!match || /^(?:Content-|MIME-Version$|Status$|X-Status$|Lines$)/i.test(match[1])) continue;
    headers.push(match[1] + ': ' + clean(match[2]));
    seen.add(match[1].toLowerCase());
  }
  function add(name, value) { if (!seen.has(name.toLowerCase()) && value) headers.push(name + ': ' + value); }
  add('From', address(msg.senderName, msg.getStringItem(0x5d01) || msg.senderEmailAddress));
  const recipientLists = [[], [], []];
  if (!['to', 'cc', 'bcc'].every(k => seen.has(k))) {
    try {
      for (let i = 0; i < msg.numberOfRecipients; i++) {
        const r = msg.getRecipient(i);
        const value = address(r.displayName, r.smtpAddress || r.emailAddress);
        if (value && recipientLists[r.recipientType - 1]) recipientLists[r.recipientType - 1].push(value);
      }
    } catch { stats.details++; }
  }
  ['To', 'Cc', 'Bcc'].forEach((k, i) => add(k, recipientLists[i].join(', ') || words([msg.displayTo, msg.displayCC, msg.displayBCC][i])));
  if (!seen.has('subject')) headers.push('Subject: ' + words(msg.subject));
  const date = msg.clientSubmitTime || msg.messageDeliveryTime;
  if (date && Number.isFinite(+date)) add('Date', date.toUTCString());
  add('Message-ID', clean(msg.internetMessageId));
  headers.push('MIME-Version: 1.0');
  return headers;
}
function base64Parts(bytes) {
  const parts = [];
  // Each segment ends at a MIME line boundary and a full base64 triplet.
  const step = 57 * 512;
  for (let p = 0; p < bytes.length; p += step) {
    const b64 = bytes.subarray(p, p + step).toString('base64');
    parts.push(b64.match(/.{1,76}/g).join('\n') + '\n');
  }
  return parts;
}
function part(type, bytes, extra = []) {
  return ['Content-Type: ' + type + '\n', ...extra.map(x => x + '\n'), 'Content-Transfer-Encoding: base64\n\n', ...base64Parts(bytes)];
}
function multipart(type, children) {
  const boundary = '=_pst_' + crypto.randomUUID();
  const parts = ['Content-Type: multipart/' + type + '; boundary="' + boundary + '"\n\n'];
  for (const child of children) parts.push('--' + boundary + '\n', new Blob(child), '\n');
  parts.push('--' + boundary + '--\n');
  return parts;
}
function encodeMessage(msg, stats, depth = 0) {
  if (depth > 12) throw new Error('Too many nested attachments.');
  const body = [];
  const plain = msg.body, html = msg.bodyHTML;
  if (plain) body.push(part('text/plain; charset=UTF-8', Bytes.from(plain)));
  if (html) body.push(part('text/html; charset=UTF-8', Bytes.from(html)));
  const contents = [body.length > 1 ? multipart('alternative', body) : body[0] || part('text/plain; charset=UTF-8', Bytes.alloc(0))];
  const rtf = !html && msg.bodyRTF;
  if (rtf) contents.push(part('application/rtf', Bytes.from(rtf, 'latin1'), ['Content-Disposition: attachment; filename="body.rtf"']));
  for (let i = 0; i < msg.numberOfAttachments; i++) {
    try {
      const att = msg.getAttachment(i);
      if (att.attachMethod === 5) {
        if (!att.embeddedPSTMessage) throw new Error('Missing embedded message');
        contents.push(['Content-Type: message/rfc822\nContent-Disposition: attachment; filename="message.eml"\n\n', ...encodeMessage(att.embeddedPSTMessage, stats, depth + 1)]);
        continue;
      }
      const stream = att.fileInputStream;
      if (!stream) throw new Error('Missing attachment data');
      const bytes = Bytes.alloc(att.filesize);
      if (bytes.length) stream.readCompletely(bytes);
      const name = clean(att.longFilename || att.filename || att.displayName || 'attachment');
      const fallback = name.replace(/[^a-zA-Z0-9 ._-]/g, '_');
      const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
      const cid = clean(att.contentId).replace(/[<>]/g, '');
      const extra = ['Content-Disposition: ' + (cid ? 'inline' : 'attachment') + '; filename="' + fallback + '";\n filename*=UTF-8\'\'' + encoded];
      if (cid) extra.push('Content-ID: <' + cid + '>');
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(att.mimeTag) ? att.mimeTag : 'application/octet-stream';
      contents.push(part(type, bytes, extra));
    } catch { stats.attachments++; }
  }
  const mime = contents.length === 1 ? contents[0] : multipart('mixed', contents);
  return [messageHeaders(msg, stats).join('\n') + '\n', ...mime];
}
function envelope(date) {
  const d = date && Number.isFinite(+date) ? date : new Date(0);
  const [day, number, month, year, time] = d.toUTCString().replace(',', '').split(' ');
  return 'From MAILER-DAEMON ' + [day, month, number, time, year].join(' ') + '\n';
}
self.onmessage = async ({ data: { file } }) => {
  try {
    if (await file.slice(0, 4).text() !== '!BDN') throw new Error('Choose an Outlook .pst archive. This file has a different format.');
    await connectFile(file);
    const pst = new PSTFile(Bytes.alloc(1));
    const tree = pst.getChildDescriptorTree();
    const groups = [...tree.values()];
    let total = 0;
    for (const group of groups) for (const node of group) if ((node.descriptorIdentifier & 31) === 4) total++;
    const stats = { messages: 0, unreadable: 0, other: 0, attachments: 0, details: 0 };
    const blocks = [];
    let batch = [], batchSize = 0, done = 0, lastStatus = 0;
    for (const group of groups) for (const node of group) {
      if ((node.descriptorIdentifier & 31) !== 4) continue;
      try {
        const msg = PSTUtil.detectAndLoadPSTObject(pst, node);
        if (/^IPM\.(?:Appointment|Contact|DistList|Task|Activity|StickyNote)(?:\.|$)/i.test(msg.messageClass)) stats.other++;
        else {
          const blob = new Blob([envelope(msg.messageDeliveryTime || msg.clientSubmitTime), ...encodeMessage(msg, stats), '\n']);
          batch.push(blob);
          batchSize += blob.size;
          if (batchSize >= 8 * 1024 * 1024 || batch.length >= 512) {
            blocks.push(new Blob(batch)); batch = []; batchSize = 0;
          }
          stats.messages++;
        }
      } catch { stats.unreadable++; }
      done++;
      if (done === total || performance.now() - lastStatus > 150) {
        postMessage({ type: 'progress', done, total }); lastStatus = performance.now();
      }
    }
    if (!stats.messages) throw new Error(stats.unreadable ? 'The reader could not recover any email messages from this archive. Try a fresh PST export from Outlook.' : 'This archive contains no email messages to export.');
    postMessage({ type: 'ready', blob: new Blob([...blocks, ...batch], { type: 'application/mbox' }), stats });
  } catch (error) {
    const msg = String(error?.message || error);
    const reason = /encrypted/i.test(msg) ? 'This PST uses an encryption method the browser reader cannot open.' :
      /Unrecognised PST File version/i.test(msg) ? 'This Outlook archive version is unsupported.' :
      /^(Choose |This archive |The reader |The archive )/.test(msg) ? msg :
      'This archive could not be read. Check that the PST is fully downloaded and try again.';
    postMessage({ type: 'error', reason });
  }
};
