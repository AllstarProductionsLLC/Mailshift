import PostalMime from './vendor/postal-mime/postal-mime.js';
import {htmlToText} from './vendor/postal-mime/text-format.js';
import {base64ArrayBuffer} from './vendor/postal-mime/base64-encoder.js';

const encoder = new TextEncoder();
const visible = text => Boolean(text?.replace(/[\s\u200b-\u200d\ufeff]/gu, ''));
const wrap = value => value.replace(/.{76}(?=.)/g, '$&\n');

function attachmentPart(attachment) {
  const name = (attachment.filename || 'attachment').replace(/[\x00-\x1f\x7f/\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
  const filename = /^[\x20-\x7e]+$/.test(name)
    ? 'filename="' + name.replace(/"/g, '\\"') + '"'
    : "filename*=UTF-8''" + encoded;
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(attachment.mimeType) ? attachment.mimeType : 'application/octet-stream';
  // An attached email is a file here, so base64 is valid and its bytes survive intact.
  return ['Content-Type: ' + (type === 'message/rfc822' ? 'application/octet-stream' : type),
    'Content-Disposition: attachment; ' + filename,
    'Content-Transfer-Encoding: base64', '', wrap(attachment.content)].join('\n');
}

export async function readableBody(bytes, native) {
  const mail = await PostalMime.parse(bytes, {rfc822Attachments: true, attachmentEncoding: 'base64'});
  const type = mail.headers.find(h => h.key === 'content-type')?.value || '';
  if (/^\s*(?:multipart\/(?:signed|encrypted)|application\/(?:x-)?pkcs7-mime)\b/i.test(type)) {
    return {bytes, status: 'protected'};
  }
  const html = mail.html?.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');
  const body = visible(mail.text) ? mail.text : html ? htmlToText(html) : '';
  if (!visible(body)) return {bytes, status: 'empty'};

  const headers = mail.headerLines
    .filter(h => !/^(?:content-|mime-version$|dkim-signature$|domainkey-signature$|arc-|x-apple-content-length$)/i.test(h.key))
    .map(h => h.line.replace(/\r\n?/g, '\n'));
  headers.push('MIME-Version: 1.0');
  const bodyPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    wrap(base64ArrayBuffer(encoder.encode(body.replace(/\r\n?|\n/g, '\r\n')).buffer))].join('\n');
  if (mail.attachments.length) {
    const boundary = 'Mailshift-' + crypto.randomUUID();
    headers.push('Content-Type: multipart/mixed; boundary="' + boundary + '"', '', '--' + boundary, bodyPart);
    for (const attachment of mail.attachments) headers.push('--' + boundary, attachmentPart(attachment));
    headers.push('--' + boundary + '--');
  } else {
    headers.push(bodyPart);
  }
  const message = headers.join('\n') + '\n';
  return {bytes: encoder.encode(native ? message : message.replace(/\n/g, '\r\n')), status: 'rebuilt', snippet: body.trim().slice(0, 350)};
}
