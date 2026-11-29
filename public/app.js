'use strict';
const get = id => document.getElementById(id);
const input = get('file'), drop = get('drop'), title = get('state-title');
const description = get('description'), feedback = get('feedback'), save = get('save');
let selected, worker, url, state = 'empty';
function show(screen, heading, text, note = '') {
  state = screen;
  title.textContent = heading;
  description.textContent = text;
  feedback.textContent = note;
  if (screen !== 'ready') { get('body-view').hidden = true; get('body-view').open = false; }
  get('choose').hidden = screen !== 'empty';
  get('convert').hidden = screen !== 'selected';
  get('cancel').hidden = screen !== 'busy';
  get('progress-wrap').hidden = screen !== 'busy';
  save.hidden = screen !== 'ready';
  get('group-row').hidden = screen !== 'selected' || !isZip();
  get('folder-view').hidden = screen !== 'ready' || !isZip();
  get('change').hidden = !['selected', 'ready', 'error'].includes(screen);
}
function stop() {
  if (worker) worker.terminate();
  worker = null;
  if (url) URL.revokeObjectURL(url);
  url = null;
  save.removeAttribute('href');
}
function isZip() { return /\.zip$/i.test(selected.name); }
function selectedScreen() {
  const size = new Intl.NumberFormat(undefined, {maximumFractionDigits:1}).format(selected.size / (1024 * 1024));
  const zipped = isZip();
  get('convert').textContent = zipped ? 'Convert folders' : 'Convert to MBOX';
  show('selected', selected.name, size + (zipped ? ' MB · Each folder becomes a mailbox.' : ' MB · Mail folders will be combined into one mailbox.'));
}
function select(file) {
  if (!file || state === 'busy') return;
  stop(); selected = file;
  get('group-name').value = '';
  get('folder-view').open = false;
  if (!/\.(pst|zip)$/i.test(file.name)) {
    show('error', 'Choose a PST or ZIP file', 'Select an Outlook .pst file or a .zip containing folders of .eml messages.');
    return;
  }
  selectedScreen();
}
get('choose').onclick = get('change').onclick = () => { input.value = ''; input.click(); };
input.onchange = () => select(input.files[0]);
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
drop.ondragover = e => { e.preventDefault(); if (state !== 'busy') drop.classList.add('drag'); };
drop.ondragleave = () => drop.classList.remove('drag');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('drag'); select(e.dataTransfer.files[0]); };
get('cancel').onclick = () => { stop(); selectedScreen(); feedback.textContent = 'Conversion canceled.'; };
function fail(reason) { stop(); show('error', 'Conversion stopped', reason); }
get('convert').onclick = () => {
  get('progress').removeAttribute('value');
  show('busy', 'Reading your archive', 'Keep this tab open while your mailbox is being created.');
  const zipped = isZip();
  try {
    worker = new Worker(zipped ? 'zip-worker.js' : 'convert-worker.js');
    worker.onerror = () => fail('The browser could not finish this conversion. Try a current desktop browser with more memory available.');
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        get('progress').max = data.total; get('progress').value = data.done;
        description.textContent = 'Processed ' + data.done.toLocaleString() + ' of ' + data.total.toLocaleString() + ' archive items.';
      } else if (data.type === 'error') fail(data.reason);
      else if (data.type === 'ready') {
        worker.terminate(); worker = null;
        const s = data.stats, notices = [];
        if (zipped) {
          const count = s.folders.toLocaleString() + (s.folders === 1 ? ' mailbox' : ' mailboxes');
          const source = data.format === 'apple' ? 'Apple Mail' : 'Files in mbox format';
          notices.push(count + '. Unzip the download. In Mail, choose File › Import Mailboxes › ' + source + ', then select the ' + data.exportRoot + ' folder and include all listed mailboxes.');
          const report = data.bodyReport;
          if (report) {
            notices.push('Messages rebuilt with readable text: ' + report.rebuilt + '.');
            if (report.empty) notices.push('No readable body found: ' + report.empty + '. Check the original .eml in Outlook.');
            if (report.protected) notices.push('Signed or encrypted originals kept: ' + report.protected + '.');
            if (report.failed) notices.push('Could not decode: ' + report.failed + '. Original messages kept.');
            if (report.examples.length) notices.push('Kept in original format: ' + report.examples.join(', ') + '.');
            if (report.sample) {
              get('body-name').textContent = report.sample.name;
              get('body-sample').textContent = report.sample.text;
              get('body-view').hidden = false;
            }
          }
          const list = get('folder-list');
          list.replaceChildren();
          for (const mailbox of data.preview) {
            const row = document.createElement('li');
            row.textContent = mailbox.path.split('/').join(' › ') + ' (' + mailbox.count.toLocaleString() + ')';
            list.append(row);
          }
          if (s.folders > data.preview.length) {
            const more = document.createElement('li');
            more.textContent = (s.folders - data.preview.length).toLocaleString() + ' additional mailboxes in the download';
            list.append(more);
          }
        }
        if (s.other) notices.push(s.other + ' non-email items excluded.');
        if (s.unreadable) notices.push(s.unreadable + ' unreadable messages skipped.');
        if (s.attachments) notices.push(s.attachments + ' attachments could not be read.');
        if (s.details) notices.push('Some recipient details could not be read.');
        url = URL.createObjectURL(data.blob); save.href = url;
        const stem = selected.name.replace(/\.(pst|zip)$/i, '') || 'Converted Mail';
        save.download = stem + (data.bodyReport ? '-readable' : '') + (zipped ? '-' + data.format + '-mailboxes.zip' : '.mbox');
        save.textContent = zipped ? 'Download mailbox ZIP' : 'Download MBOX';
        const count = s.messages.toLocaleString() + (s.messages === 1 ? ' message' : ' messages');
        show('ready', notices.length && (s.unreadable || s.attachments || s.details) ? 'Mailbox ready with warnings' : (zipped ? 'Your mailboxes are ready' : 'Your mailbox is ready'),
          count + ' in ' + save.download, notices.join(' '));
        save.focus();
      }
    };
    worker.postMessage({file: selected, repair: zipped && get('repair').checked, format: zipped ? get('zip-format').value : undefined, groupName: zipped ? get('group-name').value : ''});
  } catch { fail('The conversion worker could not start. Reload the page and try again.'); }
};
window.addEventListener('pagehide', stop);
window.addEventListener('pageshow', e => { if (e.persisted && selected) selectedScreen(); });
