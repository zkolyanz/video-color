const DEFAULTS = {
  enabled: true,
  saturate: 1.2,
  contrast: 1.08,
  brightness: 1.02,
  fxCurve: 'off',
  fxBloom: false,
  fxDeband: false,
  fxSharpen: false,
  fxStrength: 0.7,
  disabled: {}
};

// Попап должен открываться и вне расширения (превью/отладка), иначе падал бы на chrome.storage.
const store =
  typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync ? chrome.storage.sync : null;
const readStore = (fallback, cb) => (store ? store.get(fallback, cb) : cb(fallback));
const writeStore = (values) => {
  if (store) store.set(values);
};
const hasTabs = typeof chrome !== 'undefined' && Boolean(chrome.tabs);

const PRESETS = {
  'Ровно': { saturate: 1, contrast: 1, brightness: 1 },
  'Ночь': { saturate: 1.15, contrast: 1.04, brightness: 1.08 },
  'Аниме': { saturate: 1.25, contrast: 1.06, brightness: 1.03 },
  'Кино': { saturate: 1.12, contrast: 1.1, brightness: 1 },
  'Ярко': { saturate: 1.35, contrast: 1.08, brightness: 1.06 },
  'HDR': { saturate: 1.12, contrast: 1.05, brightness: 0.98, fxCurve: 'hdr', fxBloom: true, fxStrength: 0.85 }
};

const els = {
  enabled: document.getElementById('enabled'),
  saturate: document.getElementById('saturate'),
  contrast: document.getElementById('contrast'),
  brightness: document.getElementById('brightness'),
  fxBloom: document.getElementById('fxBloom'),
  fxDeband: document.getElementById('fxDeband'),
  fxSharpen: document.getElementById('fxSharpen'),
  fxStrength: document.getElementById('fxStrength'),
  siteEnabled: document.getElementById('siteEnabled')
};

const out = {
  saturate: document.getElementById('saturate-val'),
  contrast: document.getElementById('contrast-val'),
  brightness: document.getElementById('brightness-val'),
  fxStrength: document.getElementById('fxStrength-val')
};

const siteName = document.getElementById('siteName');
const presetsBox = document.getElementById('presets');
const controls = document.getElementById('controls');
const fxStrengthRow = document.getElementById('fx-strength-row');
const curveSeg = document.getElementById('curveSeg');

let curve = 'off';
let disabledSites = {};
let currentHost = '';

const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

function currentValues() {
  return {
    saturate: Number(els.saturate.value),
    contrast: Number(els.contrast.value),
    brightness: Number(els.brightness.value)
  };
}

function paintFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const pct = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty('--fill', pct + '%');
}

function fxOn() {
  return curve !== 'off' || els.fxBloom.checked || els.fxDeband.checked || els.fxSharpen.checked;
}

function paintCurveSeg() {
  for (const button of curveSeg.children) {
    button.classList.toggle('active', button.dataset.v === curve);
  }
}

function paint() {
  const values = currentValues();

  for (const key of ['saturate', 'contrast', 'brightness']) {
    out[key].textContent = Math.round(values[key] * 100) + '%';
    paintFill(els[key]);
  }

  out.fxStrength.textContent = Math.round(Number(els.fxStrength.value) * 100) + '%';
  paintFill(els.fxStrength);
  fxStrengthRow.classList.toggle('dimmed', !fxOn());
  paintCurveSeg();

  controls.classList.toggle('dimmed', !els.enabled.checked);
  els.siteEnabled.disabled = !currentHost;

  for (const chip of presetsBox.children) {
    const preset = PRESETS[chip.dataset.name];
    if (!preset) continue;
    const valuesMatch =
      same(preset.saturate, values.saturate) &&
      same(preset.contrast, values.contrast) &&
      same(preset.brightness, values.brightness);
    const curveMatch = preset.fxCurve === undefined ? true : preset.fxCurve === curve;
    chip.classList.toggle('active', valuesMatch && curveMatch);
  }
}

function save() {
  writeStore({
    enabled: els.enabled.checked,
    ...currentValues(),
    fxCurve: curve,
    fxBloom: els.fxBloom.checked,
    fxDeband: els.fxDeband.checked,
    fxSharpen: els.fxSharpen.checked,
    fxStrength: Number(els.fxStrength.value),
    disabled: disabledSites
  });
}

function refreshSite() {
  if (!hasTabs) {
    siteName.textContent = '—';
    els.siteEnabled.disabled = true;
    return;
  }

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const url = tabs && tabs[0] && tabs[0].url;
    if (!url || !/^https?:/i.test(url)) {
      currentHost = '';
      siteName.textContent = '—';
      els.siteEnabled.disabled = true;
      return;
    }
    try {
      currentHost = new URL(url).hostname.replace(/^www\./, '');
    } catch (e) {
      currentHost = '';
      siteName.textContent = '—';
      els.siteEnabled.disabled = true;
      return;
    }
    siteName.textContent = currentHost;
    els.siteEnabled.disabled = false;
    els.siteEnabled.checked = !disabledSites[currentHost];
  });
}

function load(values) {
  els.enabled.checked = Boolean(values.enabled);
  els.saturate.value = values.saturate;
  els.contrast.value = values.contrast;
  els.brightness.value = values.brightness;
  els.fxDeband.checked = Boolean(values.fxDeband);
  els.fxBloom.checked = Boolean(values.fxBloom);
  els.fxSharpen.checked = Boolean(values.fxSharpen);
  els.fxStrength.value = values.fxStrength;
  disabledSites = values.disabled && typeof values.disabled === 'object' ? { ...values.disabled } : {};

  // миграция со старого булева fxFilmic
  curve = values.fxCurve || (values.fxFilmic ? 'filmic' : 'off');

  paint();
  refreshSite();
}

function applyPreset(name) {
  const preset = PRESETS[name];
  if (!preset) return;
  els.saturate.value = preset.saturate;
  els.contrast.value = preset.contrast;
  els.brightness.value = preset.brightness;
  if (preset.fxCurve) curve = preset.fxCurve;
  if (preset.fxBloom !== undefined) els.fxBloom.checked = preset.fxBloom;
  if (preset.fxStrength) els.fxStrength.value = preset.fxStrength;
  els.enabled.checked = true;
  paint();
  save();
}

for (const name of Object.keys(PRESETS)) {
  const chip = document.createElement('button');
  chip.className = 'chip';
  chip.type = 'button';
  chip.dataset.name = name;
  chip.textContent = name;
  chip.addEventListener('click', () => applyPreset(name));
  presetsBox.appendChild(chip);
}

curveSeg.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-v]');
  if (!button) return;
  curve = button.dataset.v;
  paint();
  save();
});

els.siteEnabled.addEventListener('change', () => {
  if (!currentHost) return;
  if (els.siteEnabled.checked) delete disabledSites[currentHost];
  else disabledSites[currentHost] = true;
  save();
});

for (const key of ['enabled', 'saturate', 'contrast', 'brightness', 'fxBloom', 'fxDeband', 'fxSharpen', 'fxStrength']) {
  const el = els[key];
  el.addEventListener('input', () => {
    paint();
    save();
  });
  el.addEventListener('change', () => {
    paint();
    save();
  });
}

document.getElementById('reset').addEventListener('click', () => {
  curve = DEFAULTS.fxCurve;
  disabledSites = {};
  load(DEFAULTS);
  save();
});

document.getElementById('close').addEventListener('click', () => window.close());

readStore(DEFAULTS, load);
