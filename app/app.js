import { $, h, fill, icon, toast, download, group, bytes, int, dropFiles } from './ds/ds.js';
import { inspect, strip, canStrip, formatOf } from './lib/metadata.js';
import { FORMATS, outputName, outputFormat } from './lib/plan.js';
import { zip } from './lib/zip.js';

const MAX = 150 * 1024 * 1024;
const state = { items: [], sel: null, tab: 'convert' };
let nextId = 1;
let version = 0;
const options = {
  format: 'webp',
  quality: 80,
  colors: 0,
  background: '#ffffff',
  resize: { mode: 'none', width: 1920, height: 1920, percent: 50, enlarge: false },
};

/* Conversion pool. Jobs carry a version so results from old settings are dropped. */
const pool = Array.from({ length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) >> 1)) }, () => ({
  worker: null,
  job: null,
}));
let queue = [];
function pump() {
  for (const slot of pool) {
    if (slot.job || !queue.length) continue;
    const job = queue.shift();
    slot.job = job;
    job.item.busy = true;
    slot.worker ??= Object.assign(new Worker('worker.js', { type: 'module' }), {
      onmessage: ({ data }) => {
        const j = slot.job;
        slot.job = null;
        j.item.busy = false;
        if (j.version === version && !j.item.gone) finish(j.item, data);
        pump();
      },
    });
    slot.worker.postMessage({
      id: job.item.id,
      file: job.item.file,
      format: job.item.format,
      options: structuredClone(options),
    });
  }
  total();
}
function finish(item, { done, error }) {
  if (item.result) URL.revokeObjectURL(item.result.url);
  item.result = null;
  item.error = error || null;
  if (done) {
    const blob = new Blob([done.bytes], { type: FORMATS[done.format].mime });
    Object.assign(item, {
      width: done.sourceWidth,
      height: done.sourceHeight,
      result: { ...done, blob, url: URL.createObjectURL(blob), size: blob.size },
    });
    delete item.result.bytes;
  }
  renderItem(item);
  if (state.sel === item) renderStage();
}
let wait = 0;
function convertAll(delay = 220) {
  version++;
  clearTimeout(wait);
  wait = setTimeout(() => {
    queue = [];
    const list = [...state.items].sort((a, b) => (b === state.sel) - (a === state.sel));
    for (const item of list) {
      item.busy = true;
      queue.push({ item, version });
      renderItem(item);
    }
    renderStage();
    pump();
  }, delay);
}

async function add(files) {
  let bad = 0;
  const fresh = [];
  for (const file of files) {
    if (file.size > MAX) {
      bad++;
      continue;
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const format = formatOf(data);
    if (format === 'unknown') {
      bad++;
      continue;
    }
    let info;
    try {
      info = inspect(data);
    } catch {
      info = { format, parts: [], tags: [], orientation: 1, gps: null };
    }
    const item = {
      id: nextId++,
      file,
      name: file.name,
      size: file.size,
      format,
      info,
      url: URL.createObjectURL(file),
      result: null,
      error: null,
      busy: true,
      width: 0,
      height: 0,
    };
    item.el = h('li.item', {
      role: 'option',
      tabindex: '0',
      onclick: () => select(item),
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          select(item);
        }
      },
    });
    fresh.push(item);
  }
  if (bad)
    toast(`${bad} ${bad === 1 ? 'file was' : 'files were'} skipped: not a supported image or over 150 MB`, 'warn');
  if (!fresh.length) return;
  state.items.push(...fresh);
  $('#start').hidden = true;
  $('#main').hidden = $('#save-all').hidden = false;
  $('#queue').append(...fresh.map((i) => i.el));
  if (!state.sel) select(fresh[0]);
  for (const item of fresh) {
    renderItem(item);
    queue.push({ item, version });
  }
  pump();
}
function remove(item) {
  item.gone = true;
  URL.revokeObjectURL(item.url);
  if (item.result) URL.revokeObjectURL(item.result.url);
  queue = queue.filter((j) => j.item !== item);
  item.el.remove();
  state.items = state.items.filter((i) => i !== item);
  if (state.sel === item) {
    state.sel = null;
    if (state.items[0]) select(state.items[0]);
  }
  if (!state.items.length) {
    $('#start').hidden = false;
    $('#main').hidden = $('#save-all').hidden = true;
  }
  total();
}
const change = (a, b) => {
  const p = Math.round((1 - b / a) * 100);
  return p > 0 ? [`-${p}%`, ''] : [p === 0 ? '0%' : `+${-p}%`, 'up'];
};
function renderItem(item) {
  const r = item.result;
  const [p, cls] = r ? change(item.size, r.size) : ['', ''];
  item.el.classList.toggle('busy', item.busy);
  item.el.setAttribute('aria-selected', String(state.sel === item));
  fill(
    item.el,
    h('img', { src: item.url, alt: '', loading: 'lazy' }),
    h(
      'div',
      { style: { 'min-width': 0 } },
      h('div.truncate', null, item.name),
      h(
        'small',
        null,
        item.error
          ? h('span', { style: { color: '#ff8a8a' } }, 'Failed')
          : [bytes(item.size), r && !item.busy && h('b', { class: cls }, p)],
      ),
    ),
    h(
      'button.btn.sm.ghost.square',
      {
        tip: 'Remove from list',
        'aria-label': `Remove ${item.name}`,
        onclick: (e) => {
          e.stopPropagation();
          remove(item);
        },
      },
      icon('close', 's'),
    ),
  );
}
function total() {
  const done = state.items.filter((i) => i.result && !i.busy);
  const a = done.reduce((n, i) => n + i.size, 0);
  const b = done.reduce((n, i) => n + i.result.size, 0);
  $('#total').textContent =
    done.length < state.items.length && state.items.some((i) => i.busy)
      ? `Converting ${int(done.length + 1)} of ${int(state.items.length)}`
      : done.length
        ? `${bytes(a)} to ${bytes(b)}`
        : '';
  $('#save-all').disabled = !done.length || state.items.some((i) => i.busy);
}
function select(item) {
  const old = state.sel;
  state.sel = item;
  if (old) renderItem(old);
  renderItem(item);
  renderStage();
  renderMeta();
}

function renderStage() {
  const i = state.sel;
  if (!i) return;
  const r = i.result;
  $('#failed').hidden = !i.error;
  $('#canvas').hidden = Boolean(i.error);
  if (i.error)
    fill(
      $('#failed'),
      icon('image-off', 'xl'),
      h('h2', null, 'This image could not be converted'),
      h('p', null, i.error),
    );
  $('#before').src = i.url;
  const ready = r && !i.busy;
  if (r) $('#after').src = r.url;
  else $('#after').removeAttribute('src');
  $('#canvas').style.setProperty('--ratio', r ? `${i.width} / ${i.height}` : '1');
  if (r) {
    const box = $('#compare').getBoundingClientRect();
    const s = Math.min((box.width - 52) / i.width, (box.height - 52) / i.height, 4);
    $('#canvas').style.setProperty('--w', `${Math.max(40, i.width * s)}px`);
  }
  $('#was').textContent = bytes(i.size);
  $('#was-size').textContent = `${i.format.toUpperCase()}${i.width ? `, ${int(i.width)} x ${int(i.height)}` : ''}`;
  $('#now').textContent = ready ? bytes(r.size) : i.error ? '-' : 'Working';
  $('#now-size').textContent = ready ? `${FORMATS[r.format].label}, ${int(r.width)} x ${int(r.height)}` : '';
  const [p, cls] = ready ? change(i.size, r.size) : ['', ''];
  $('#saving').textContent = p;
  $('#saving').className = `saving ${cls}`;
  $('#save-one').disabled = !ready;
}
new ResizeObserver(() => renderStage()).observe($('#compare'));
$('#split').addEventListener('input', (e) => $('#canvas').style.setProperty('--at', `${e.target.value}%`));

function renderMeta() {
  const i = state.sel;
  if (!i) return;
  const { info } = i;
  const removable = info.parts.filter((p) => p.id !== 'icc');
  $('#meta-count').textContent = removable.length || '';
  const groups = Map.groupBy(info.tags, (t) => t.group);
  fill(
    $('#tab-meta'),
    info.gps &&
      h(
        'div.note.warn',
        { id: 'gps' },
        icon('pin'),
        h(
          'span',
          null,
          h('strong', null, 'This image contains a location. '),
          `${info.gps.lat.toFixed(4)}, ${info.gps.lon.toFixed(4)}`,
        ),
      ),
    !info.parts.length
      ? h('div.note.ok', null, icon('check-circle'), h('span', null, 'No metadata was found in this file.'))
      : h(
          'ul.parts',
          null,
          info.parts.map((p) =>
            h('li', null, p.label, h('span.muted.num', null, p.size ? bytes(p.size) : 'Present')),
          ),
        ),
    info.parts.length > 0 &&
      (canStrip(i.format)
        ? h(
            'div.stack',
            { style: { gap: '10px' } },
            h(
              'button.btn.primary',
              {
                id: 'strip',
                onclick: async () => {
                  const out = strip(new Uint8Array(await i.file.arrayBuffer()));
                  const left = inspect(out).parts.filter((p) => p.id !== 'icc' && p.id !== 'exif').length;
                  download(
                    outputName(i.name, FORMATS[outputFormat(i.format, 'keep')].ext, new Set(), '-clean'),
                    out,
                    i.file.type,
                  );
                  toast(
                    left ? 'Some data could not be removed' : 'Saved a copy without metadata',
                    left ? 'warn' : 'ok',
                  );
                },
              },
              icon('shield-check'),
              'Save without metadata',
            ),
            state.items.length > 1 &&
              h('button.btn', { id: 'strip-all', onclick: stripAll }, icon('images'), 'Clean all as ZIP'),
            h(
              'p.small.muted',
              null,
              'Pixels are copied unchanged, so there is no quality loss. The color profile and rotation are kept.',
            ),
          )
        : h('p.small.muted', null, 'Use Convert to create a clean copy of this format.')),
    info.tags.length > 0 &&
      h(
        'dl.tags',
        null,
        [...groups].flatMap(([g, tags]) => [
          h('h3', null, g),
          ...tags.flatMap((t) => [h('dt', null, t.name), h('dd', { class: t.sensitive ? 'hot' : '' }, t.value)]),
        ]),
      ),
  );
}
async function stripAll() {
  const used = new Set();
  const files = [];
  let skipped = 0;
  for (const i of state.items) {
    if (!canStrip(i.format)) {
      skipped++;
      continue;
    }
    files.push({
      name: outputName(i.name, FORMATS[outputFormat(i.format, 'keep')].ext, used, '-clean'),
      data: strip(new Uint8Array(await i.file.arrayBuffer())),
    });
  }
  download('images-clean.zip', await zip(files), 'application/zip');
  toast(
    skipped ? `${files.length} cleaned, ${skipped} need conversion` : `${files.length} images cleaned`,
    skipped ? 'warn' : 'ok',
  );
}

$('#save-one').addEventListener('click', () => {
  const { name, result } = state.sel;
  download(outputName(name, FORMATS[result.format].ext, new Set()), result.blob);
});
$('#save-all').addEventListener('click', async () => {
  const done = state.items.filter((i) => i.result);
  const used = new Set();
  if (done.length === 1) {
    download(outputName(done[0].name, FORMATS[done[0].result.format].ext, used), done[0].result.blob);
    return;
  }
  download(
    'images.zip',
    await zip(
      await Promise.all(
        done.map(async (i) => ({
          name: outputName(i.name, FORMATS[i.result.format].ext, used),
          data: new Uint8Array(await i.result.blob.arrayBuffer()),
        })),
      ),
    ),
    'application/zip',
  );
  toast(`${done.length} images packed`);
});
function fields() {
  const f = options.format;
  const lossy = f === 'jpeg' || f === 'webp' || f === 'avif' || f === 'keep';
  $('#quality-field').hidden = !lossy;
  $('#colors-field').hidden = !(f === 'png' || f === 'keep');
  $('#background-field').hidden = !(f === 'jpeg' || f === 'keep');
  const m = options.resize.mode;
  $('#box').hidden = !(m === 'fit' || m === 'exact');
  $('#percent-field').hidden = m !== 'percent';
}
group($('#format'), 'aria-pressed', (v) => {
  if (v === options.format) return;
  options.format = v;
  fields();
  convertAll();
})(options.format, true);
group($('#tabs'), 'aria-selected', (v) => {
  state.tab = v;
  $('#tab-convert').hidden = v !== 'convert';
  $('#tab-meta').hidden = v !== 'meta';
})('convert', true);
$('#quality').addEventListener('input', (e) => {
  options.quality = Number(e.target.value);
  $('#quality-out').textContent = e.target.value;
  convertAll();
});
$('#colors').addEventListener('change', (e) => {
  options.colors = Number(e.target.value);
  convertAll();
});
$('#background').addEventListener('change', (e) => {
  options.background = e.target.value;
  convertAll();
});
$('#resize').addEventListener('change', (e) => {
  options.resize.mode = e.target.value;
  fields();
  convertAll();
});
for (const k of ['width', 'height'])
  $(`#${k}`).addEventListener('input', (e) => {
    options.resize[k] = Math.max(0, Math.min(16384, Number.parseInt(e.target.value, 10) || 0));
    convertAll(400);
  });
$('#percent').addEventListener('input', (e) => {
  options.resize.percent = Number(e.target.value);
  $('#percent-out').textContent = `${e.target.value}%`;
  convertAll();
});
for (const id of ['#add', '#add-2']) $(id).addEventListener('click', () => $('#files').click());
$('#files').addEventListener('change', (e) => {
  const list = [...e.target.files];
  e.target.value = '';
  add(list);
});
dropFiles($('#drop'), add);
dropFiles($('#main'), add);
for (const t of ['dragover', 'drop']) window.addEventListener(t, (e) => e.preventDefault());
window.addEventListener('paste', (e) => {
  const list = [...e.clipboardData.files];
  if (list.length) add(list);
});
fields();
