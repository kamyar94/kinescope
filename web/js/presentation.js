const { api, el, toast, ask } = window.kinesync;
const $ = s => document.querySelector(s);
const STARTABLE = new Set(['skeletons', 'kokoro', 'bridge', 'cameras', 'devices', 'markers']);
let active = false, timer = 0, data = null, lastQr = null, sshOpened = false;
const drawn = new Map();

export function setActive(on) {
  active = on;
  clearTimeout(timer);
  if (on) poll(true);
}

async function poll(first = false) {
  const r = await api('/api/rig');
  data = r.ok && r.data ? r.data : null;
  render();
  if (first && data?.kit && !data.running && !data.check.running && Date.now() / 1000 - (data.check.time || 0) > 60) look();
  if (active) timer = setTimeout(poll, data?.check?.running ? 1000 : 3000);
}
async function look() {
  const r = await api('/api/rig/check', true);
  if ((r.ok || r.status === 409) && data) { data.check.running = true; renderHosts(); }
  clearTimeout(timer);
  if (active) timer = setTimeout(poll, 1000);
}

const dotOf = ok => ok === true ? 'ok' : ok === false ? 'bad' : 'warn';
function row(dot, name, line, fix, ...acts) {
  acts = acts.filter(Boolean);
  return el('div', { class: 'row' }, el('i', { class: `dot ${dot}` }),
    el('div', { class: 'grow' }, ...[].concat(name), line ? el('small', {}, line) : null, fix ? el('small', { class: 'fix' }, fix) : null),
    acts.length ? el('div', { class: 'acts' }, ...acts) : null);
}
function put(sel, key, build) {
  const box = $(sel);
  if (drawn.get(sel) === key) return;
  drawn.set(sel, key);
  box.replaceChildren(...[].concat(build()));
}
const note = text => el('p', { class: 'muted' }, text);
const button = (text, onclick, cls = 'small') => el('button', { class: cls, onclick }, text);
const say = text => { $('#rigSaid').textContent = text; };

function render() {
  if (!data) return banner('bad', 'The Kinesync server does not answer.');
  if (!data.kit) {
    banner('bad', `The presentation kit is not in ${data.folder} (it needs rig.json there).`);
    for (const id of ['#rigStart', '#rigStop', '#rigPage', '#rigCheck', '#rigSelftest', '#rigSpeak']) $(id).disabled = true;
    return;
  }
  const L = data.live;
  if (!L) banner('', 'No presentation is running. Start presentation looks for the GPU computer on this laptop\'s networks and starts every part.');
  else banner(L.ready ? 'ok' : 'bad', L.ready ? `Everything is ready, with ${L.network.host_label} at ${L.network.host}.`
    : `Needs attention: ${L.red.join(', ')}.`);
  $('#rigStart').disabled = false;
  $('#rigStop').disabled = !L;
  $('#rigPage').disabled = !L;
  $('#rigSelftest').disabled = !L;
  $('#rigSpeak').disabled = !L || !(L.services || []).some(s => s.key === 'kokoro' && s.ok === true);
  $('#rigCheck').disabled = !!data.check.running;
  renderPhones(L); renderServices(L); renderHosts(); renderNet(L); renderChecks(L); renderSsh();
}
function banner(cls, text) {
  const b = $('#rigBanner');
  b.className = `rig-banner ${cls}`;
  b.textContent = text;
}

function renderPhones(L) {
  const phone = $('#rigPhone');
  phone.textContent = L?.phone_url || (L ? 'Waiting for the camera service' : 'Shown when the presentation runs');
  phone.className = 'rig-phone' + (L?.phone_url ? '' : ' waiting');
  const qr = L?.qr || '';
  if (qr !== lastQr) { $('#rigQr').innerHTML = qr; $('#rigQr').hidden = !qr; lastQr = qr; }    // the kit's own QR code
  const phones = L?.phones || [];
  put('#rigPhoneList', JSON.stringify([phones, L?.cameras_port]), () => phones.length ? [
    note('A phone used before keeps its calibration through its own link:'),
    ...phones.map(p => row(p.connected ? 'ok' : 'warn', el('b', {}, p.name),
      p.connected ? `${p.state}, ${p.pictures_per_s} pictures a second` +
        (p.battery != null ? `, battery ${Math.round(p.battery * (p.battery <= 1 ? 100 : 1))}%` : '') : 'not connected',
      p.url, p.connected ? null : el('img', { class: 'qr', width: 84, height: 84, alt: `${p.name}'s own code`,
        src: `http://127.0.0.1:${L.cameras_port}/phone-qr.svg?phone=${encodeURIComponent(p.id)}` })))] : []);
}

function renderServices(L) {
  if (!L) return put('#rigServices', 'none', () => note('Shown when the presentation runs.'));
  const list = (L.services || []).filter(s => s.key !== 'kinesync');
  put('#rigServices', JSON.stringify(list), () => list.map(s => row(dotOf(s.ok), el('b', {}, s.name), s.line, s.fix,
    s.private ? button('Set to Private', setPrivate)
      : s.restart && s.ok !== true && STARTABLE.has(s.key) ? button('Start again', () => service('start', s.key, s.name)) : null)));
}
async function service(what, key, name) {
  say(`${what === 'start' ? 'Starting' : 'Stopping'} ${name}…`);
  const r = await api(`/api/rig/service?do=${what}&key=${encodeURIComponent(key)}`, true);
  say(r.data?.message || r.data?.error || 'That did not work.');
}
async function setPrivate() {
  if (!(await ask('Set this network to Private? Windows asks for permission on this laptop (if no prompt shows, it is the blinking shield in the taskbar). Phones on this network can then open the phone page.', 'Set to Private'))) return;
  const r = await api('/api/rig/private', true);
  say(r.data?.message || r.data?.error || 'The status page did not answer.');
}

function renderHosts() {
  if (!data?.kit) return;
  const c = data.check, res = c.result && !c.result.error ? c.result : null, L = data.live;
  $('#rigLook').textContent = c.running ? 'Looking on this laptop\'s networks…'
    : c.result?.error ? `The kit's look-around did not work: ${c.result.error}`
    : res ? `Looked at ${res.time.slice(11, 16)}. ` + (res.would_use ? `Start presentation would use ${res.would_use}.` : res.why_not_found || 'No prepared GPU computer answers.')
    : 'Not looked yet.';
  $('#rigCheck').disabled = !!c.running;
  const hosts = res ? res.hosts : data.hosts;
  put('#rigHosts', JSON.stringify([hosts, !!res, L?.network?.host_label, L?.network?.host]), () =>
    hosts.length ? hosts.map(h => hostRow(h, !!res, L)) : note('rig.json names no GPU computer yet: run "Prepare GPU host.cmd" with --host user@address.'));
}
function hostRow(h, looked, L) {
  const f = looked ? h.found : undefined;
  const gpu = h.gpu?.name || '';
  const inUse = L && L.network.host_label === h.label;
  let dot = 'warn', line;
  if (inUse) { dot = 'ok'; line = `In use now, at ${L.network.host}${gpu ? `, ${gpu}` : ''}.`; }
  else if (f === undefined) line = h.prepared ? `Prepared ${h.prepared}${gpu ? `, ${gpu}` : ''}.` : 'Not prepared yet.';
  else if (f && h.prepared) { dot = 'ok'; line = `Answers at ${f.address} (${f.how}${f.hotspot ? ', on this laptop\'s hotspot' : ''})${gpu ? `, ${gpu}` : ''}. Prepared ${h.prepared}.`; }
  else if (f) line = `SSH answers at ${f.address}. Next: Check SSH and GPU, then Prepare.`;
  else if (h.prepared) { dot = 'bad'; line = `Not on this laptop's networks now (last at ${h.last_address || 'no address'}).`; }
  else if (!h.key_kept) { dot = 'bad'; line = `SSH is not set up there yet${h.last_address ? ` (nothing answers at ${h.last_address})` : ''}: run the lines under "Set up SSH on a new GPU computer" on it.`; }
  else { dot = 'bad'; line = `Does not answer at ${h.last_address}.`; }
  const t = h.selftest || {};
  const fix = h.prepared && t.message ? `Posture model when prepared: ${t.message}` : '';
  const name = [el('b', {}, h.label), h.hostname && h.hostname !== h.label ? el('span', { class: 'muted' }, ` · ${h.hostname}`) : null,
    h.target ? el('span', { class: 'tag' }, 'presentation computer') : null];
  return row(dot, name, line, fix,
    h.prepared && f && !L ? button('Start with this one', () => step('start', h.label)) : null,
    !h.prepared ? button('Check SSH and GPU', () => step('check_ssh', h.label)) : null,
    button(h.prepared ? 'Prepare again' : 'Prepare', () => step('prepare', h.label)));
}
async function step(name, host = '') {
  if (name === 'stop' && !(await ask('Stop the presentation? The placements the skeleton service found are kept; the skeleton service, Kokoro and this laptop\'s parts stop. Kinesync stays open.', 'Stop presentation'))) return;
  const r = await api(`/api/rig/open?step=${name}${host ? `&host=${encodeURIComponent(host)}` : ''}`, true);
  toast(r.ok ? r.data.message : (r.data?.error || 'That did not open.'));
}

function renderNet(L) {
  const res = data.check.result && !data.check.result.error ? data.check.result : null;
  if (!L && !res) return put('#rigNet', 'none', () => note('Shown once the kit has looked.'));
  const hs = L ? L.network.hotspot : res.hotspot;
  const nets = L ? (L.network.laptop || []) : res.networks.map(n => `${n.name} ${n.address}`);
  put('#rigNet', JSON.stringify([hs, nets, L?.network?.name]), () => [
    row(hs ? 'ok' : 'warn', el('b', {}, 'Mobile Hotspot'), hs ? `On, this laptop is ${hs} on it.` : 'Off.',
      hs ? '' : 'For the presentation, switch on Mobile hotspot in Quick Settings, then join the GPU computer and the phones to it.'),
    ...nets.filter(n => !hs || !n.endsWith(` ${hs}`)).map(n => row('ok', el('b', {}, n), L && L.network.name && n.startsWith(L.network.name) ? 'the phones\' network now' : '')),
    nets.length ? null : row('bad', el('b', {}, 'No network'), 'This laptop is on no network.')].filter(Boolean));
}

function renderChecks(L) {
  if (!L) return put('#rigChecks', 'none', () => note('Shown when the presentation runs.'));
  const t = L.prepared_selftest || {}, k = L.speech_test || {}, n = L.selftest;
  put('#rigChecks', JSON.stringify([L.prepared, t, k, n, L.sync]), () => [
    L.prepared ? row(t.ok === undefined ? 'warn' : t.ok ? 'ok' : 'bad', el('b', {}, `Posture model on ${L.network.host_label}`),
      `prepared ${L.prepared}${t.message || t.error ? `: ${t.message || t.error}` : ''}`)
      : row('bad', el('b', {}, `${L.network.host_label} has not been prepared`), '', 'Press Prepare for it under GPU computers.'),
    k.message || k.error ? row(k.ok ? 'ok' : 'bad', el('b', {}, 'Kokoro speech with no internet'), k.message || k.error) : null,
    n ? row(n.model ? (n.model.ok ? 'ok' : 'bad') : 'bad', el('b', {}, 'Self-test now'), n.message) : null,
    L.sync ? note(L.sync) : null].filter(Boolean));
}

function renderSsh() {
  const res = data.check.result && !data.check.result.error ? data.check.result : null;
  const block = res?.ssh_block || '';
  $('#rigBlock').textContent = block || (res ? 'This laptop has no SSH key yet. Make one in PowerShell with: ssh-keygen -t ed25519' : 'Shown once the kit has looked.');
  $('#rigCopy').disabled = !block;
  const waiting = (res?.hosts || []).some(h => !h.key_kept && !h.prepared && !h.found);
  if (waiting && !sshOpened) { $('#rigSsh').open = true; sshOpened = true; }
}

$('#rigStart').addEventListener('click', () => step('start'));
$('#rigStop').addEventListener('click', () => step('stop'));
$('#rigPage').addEventListener('click', () => { if (data?.status_page) window.open(data.status_page, '_blank', 'noopener'); });
$('#rigCheck').addEventListener('click', look);
$('#rigCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#rigBlock').textContent);
    toast('Copied. Paste them into PowerShell, run as administrator, on the new computer.');
  } catch (e) { toast('Copying did not work: select the lines and press Ctrl+C.'); }
});
$('#rigSelftest').addEventListener('click', async () => {
  $('#rigSelftest').disabled = true;
  say('Running the self-test on the GPU computer…');
  const r = await api('/api/rig/selftest', true);
  say(r.data?.message || (r.data?.gpu?.name ? `${r.data.gpu.name}, ${r.data.gpu.memory_free_mb} of ${r.data.gpu.memory_total_mb} MB free.` : 'The skeleton service did not answer.'));
  $('#rigSelftest').disabled = false;
});
$('#rigSpeak').addEventListener('click', async () => {
  $('#rigSpeak').disabled = true;
  try {
    const r = await fetch('/api/rig/speak', { method: 'POST', headers: { 'X-Kinesync': '1' }, cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    await new Audio(URL.createObjectURL(await r.blob())).play();
  } catch (e) { say('Kokoro did not answer.'); }
  $('#rigSpeak').disabled = false;
});
