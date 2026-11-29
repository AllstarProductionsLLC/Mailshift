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
  get('choose').hidden = screen !== 'empty';
  get('convert').hidden = screen !== 'selected';
  get('cancel').hidden = screen !== 'busy';
  get('progress-wrap').hidden = screen !== 'busy';
  save.hidden = screen !== 'ready';
  get('change').hidden = !['selected', 'ready', 'error'].includes(screen);
}
function stop() {
  if (worker) worker.terminate();
  worker = null;
  if (url) URL.revokeObjectURL(url);
  url = null;
  save.removeAttribute('href');
}
function selectedScreen() {
  const size = new Intl.NumberFormat(undefined, {maximumFractionDigits:1}).format(selected.size / (1024 * 1024));
  show('selected', selected.name, size + ' MB · Mail folders will be combined into one mailbox.');
}
function select(file) {
  if (!file || state === 'busy') return;
  stop(); selected = file;
  if (!/\.pst$/i.test(file.name)) {
    show('error', 'Choose a PST file', 'Look for an Outlook archive with a .pst extension.');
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
  try {
    worker = new Worker('convert-worker.js');
    worker.onerror = () => fail('The browser could not finish this conversion. Try a current desktop browser with more memory available.');
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        get('progress').max = data.total; get('progress').value = data.done;
        description.textContent = 'Processed ' + data.done.toLocaleString() + ' of ' + data.total.toLocaleString() + ' archive items.';
      } else if (data.type === 'error') fail(data.reason);
      else if (data.type === 'ready') {
        worker.terminate(); worker = null;
        const s = data.stats, notices = [];
        if (s.other) notices.push(s.other + ' non-email items excluded.');
        if (s.unreadable) notices.push(s.unreadable + ' unreadable messages skipped.');
        if (s.attachments) notices.push(s.attachments + ' attachments could not be read.');
        if (s.details) notices.push('Some recipient details could not be read.');
        url = URL.createObjectURL(data.blob); save.href = url;
        save.download = (selected.name.replace(/\.pst$/i, '') || 'Converted Mail') + '.mbox';
        const count = s.messages.toLocaleString() + (s.messages === 1 ? ' message' : ' messages');
        show('ready', notices.length && (s.unreadable || s.attachments || s.details) ? 'Mailbox ready with warnings' : 'Your mailbox is ready',
          count + ' in ' + save.download, notices.join(' '));
        save.focus();
      }
    };
    worker.postMessage({file:selected});
  } catch { fail('The conversion worker could not start. Reload the page and try again.'); }
};
window.addEventListener('pagehide', stop);
window.addEventListener('pageshow', e => { if (e.persisted && selected) selectedScreen(); });
