(() => {
  const STYLE_ID = '__vk_color_style__';
  const SVG_ID = '__vk_color_svg__';
  const FILTER_ID = '__vk_color_filter__';
  const TOAST_ID = '__vk_color_toast__';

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

  const LIMITS = {
    saturate: [1, 1.6],
    contrast: [0.9, 1.2],
    brightness: [0.9, 1.2],
    fxStrength: [0.2, 1]
  };

  let opts = { ...DEFAULTS };
  let lastKey = null;
  let toastTimer = 0;
  const seed = Math.floor(Math.random() * 900) + 100;

  // Сайт, на котором сейчас открыта страница: домен без www.
  const siteKey = () => location.hostname.replace(/^www\./, '');
  // Активно ли расширение здесь: глобально включено и этот сайт не отключён.
  const activeHere = () => Boolean(opts.enabled) && !(opts.disabled && opts.disabled[siteKey()]);

  const clamp = (value, key) => {
    const [lo, hi] = LIMITS[key];
    return Math.min(hi, Math.max(lo, Math.round(value * 100) / 100));
  };

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // ---------- SVG-цепочка эффектов ----------

  // S-образная кривая с подъёмом теней: «фильмический» контраст без клиппинга.
  function toneTable(strength) {
    const n = 9;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const s = x * x * (3 - 2 * x);
      const y = x * (1 - 0.35 * strength) + s * (0.35 * strength);
      const lifted = y + 0.045 * strength * (1 - y);
      out.push(clamp01(lifted).toFixed(4));
    }
    return out.join(' ');
  }

  function effectsActive() {
    return Boolean(opts.fxCurve !== 'off' || opts.fxBloom || opts.fxDeband || opts.fxSharpen);
  }

  // «HDR-вид»: тени глубже, света с мягким плечом — имитация тональной компрессии.
  // Реального диапазона не добавляет (панель не станет ярче), но картинка читается «дороже».
  function hdrTable(strength) {
    const n = 9;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const sym = x < 0.5
        ? 0.5 * Math.pow(x / 0.5, 1 + 0.18 * strength)
        : 1 - 0.5 * Math.pow((1 - x) / 0.5, 1 - 0.10 * strength);
      const t = clamp01((sym - 0.85) / 0.15);
      const shoulder = 0.03 * strength * Math.sin(Math.PI * t);
      out.push(clamp01(sym - shoulder).toFixed(4));
    }
    return out.join(' ');
  }

  function buildFilterInner() {
    if (!effectsActive()) return '';

    const strength = clamp(opts.fxStrength, 'fxStrength');
    const parts = [];
    let input = 'SourceGraphic';

    if (opts.fxCurve && opts.fxCurve !== 'off') {
      const table = opts.fxCurve === 'hdr' ? hdrTable(strength) : toneTable(strength);
      parts.push(
        '<feComponentTransfer in="' + input + '" result="vkc_a">' +
          '<feFuncR type="table" tableValues="' + table + '"/>' +
          '<feFuncG type="table" tableValues="' + table + '"/>' +
          '<feFuncB type="table" tableValues="' + table + '"/>' +
        '</feComponentTransfer>'
      );
      input = 'vkc_a';
    }

    if (opts.fxSharpen) {
      // unsharp mask: orig * (1 + a) - blur * a. Маску размываем сильнее (1.3),
      // чтобы не поднимать 1-пиксельный шум сжатия; сила ограничена 0.3.
      const amount = 0.3 * strength;
      parts.push('<feGaussianBlur in="' + input + '" stdDeviation="1.3" result="vkc_blur"/>');
      parts.push(
        '<feComposite in="' + input + '" in2="vkc_blur" operator="arithmetic" ' +
        'k1="0" k2="' + (1 + amount).toFixed(3) + '" k3="' + (-amount).toFixed(3) + '" k4="0" result="vkc_b"/>'
      );
      input = 'vkc_b';
    }

    if (opts.fxBloom) {
      // Bloom: выделяем яркую часть кадра, размываем и подмешиваем обратно.
      // Это не свет, а «дыхание» светлого — но глаз читает как дорогой GI.
      const k = (0.55 * strength).toFixed(3);
      const maskTable = '0 0 0 0.05 0.2 0.5 0.85 1';
      parts.push(
        '<feColorMatrix in="' + input + '" type="matrix" values="' +
          '0.299 0.587 0.114 0 0 ' +
          '0.299 0.587 0.114 0 0 ' +
          '0.299 0.587 0.114 0 0 ' +
          '0 0 0 0 1" result="vkc_luma"/>'
      );
      parts.push(
        '<feComponentTransfer in="vkc_luma" result="vkc_mask">' +
          '<feFuncR type="table" tableValues="' + maskTable + '"/>' +
          '<feFuncG type="table" tableValues="' + maskTable + '"/>' +
          '<feFuncB type="table" tableValues="' + maskTable + '"/>' +
        '</feComponentTransfer>'
      );
      parts.push(
        '<feComposite in="' + input + '" in2="vkc_mask" operator="arithmetic" ' +
        'k1="1" k2="0" k3="0" k4="0" result="vkc_bcol"/>'
      );
      parts.push('<feGaussianBlur in="vkc_bcol" stdDeviation="14" result="vkc_bblur"/>');
      parts.push(
        '<feComposite in="' + input + '" in2="vkc_bblur" operator="arithmetic" ' +
        'k1="0" k2="1" k3="' + k + '" k4="0" result="vkc_bo"/>'
      );
      input = 'vkc_bo';
    }

    if (opts.fxDeband) {
      // Аддитивный дизеринг: out = in + (noise - 0.5) * amp.
      // Через feBlend (overlay/soft-light) нельзя: в тёмных сценах шум
      // усиливается и картинка превращается в «крупу» — проверено тестом.
      const amp = (0.015 * strength).toFixed(4);
      parts.push(
        '<feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="' + seed +
        '" result="vkc_noise"/>'
      );
      parts.push('<feColorMatrix in="vkc_noise" type="saturate" values="0" result="vkc_grey"/>');
      parts.push(
        '<feComposite in="' + input + '" in2="vkc_grey" operator="arithmetic" ' +
        'k1="0" k2="1" k3="' + amp + '" k4="' + (-Number(amp) / 2).toFixed(4) + '" result="vkc_c"/>'
      );
      input = 'vkc_c';
    }

    return parts.join('');
  }

  function svgMarkup(inner) {
    return (
      '<svg id="' + SVG_ID + '" xmlns="http://www.w3.org/2000/svg" width="0" height="0" ' +
      'style="position:absolute;left:-9999px;width:0;height:0;overflow:hidden" aria-hidden="true">' +
      '<filter id="' + FILTER_ID + '" color-interpolation-filters="sRGB" ' +
      'x="-5%" y="-5%" width="110%" height="110%">' + inner + '</filter></svg>'
    );
  }

  // ---------- корни (документ + shadow DOM) ----------

  function collectRoots() {
    const roots = [document];
    const walk = (root, depth) => {
      if (depth <= 0) return;
      let all;
      try {
        all = root.querySelectorAll('*');
      } catch (e) {
        return;
      }
      for (const el of all) {
        if (el.shadowRoot) {
          roots.push(el.shadowRoot);
          walk(el.shadowRoot, depth - 1);
        }
      }
    };
    walk(document, 4);
    return roots;
  }

  const findIn = (root, selector) =>
    root === document ? document.querySelector(selector) : root.querySelector(selector);

  function syncSvg(root, inner) {
    const existing = findIn(root, '#' + SVG_ID);

    if (!inner) {
      if (existing) existing.remove();
      return;
    }

    // Если такой же фильтр уже стоит — не трогаем узел: пересоздание
    // на миг ломает ссылку url(#id) и даёт мигание.
    if (existing && existing.dataset.vkcInner === inner) return;

    const holder = document.createElement('div');
    holder.innerHTML = svgMarkup(inner);
    const svg = holder.firstElementChild;
    if (!svg) return;

    if (existing) existing.replaceWith(svg);
    else (root === document ? document.documentElement : root).appendChild(svg);

    svg.dataset.vkcInner = inner;
  }

  // ---------- применение ----------

  // hasEffects передаётся снаружи и означает ровно «в этом корне уже лежит SVG-фильтр».
  // Так невозможно получить url(#id) без самого фильтра — иначе Chromium просто
  // перестал бы рисовать видео.
  function styleText(hasVideo, hasEffects) {
    const filter = activeHere()
      ? (hasVideo && hasEffects ? 'url(#' + FILTER_ID + ') ' : '') +
        'saturate(' + opts.saturate + ') ' +
        'contrast(' + opts.contrast + ') ' +
        'brightness(' + opts.brightness + ')'
      : '';

    if (!filter) return '';
    return 'video { filter: ' + filter + ' !important; transition: filter 250ms ease; }';
  }

  function apply() {
    const active = activeHere();
    const inner = active ? buildFilterInner() : '';
    const key = (active ? '1' : '0') + '|' + inner;

    const roots = collectRoots();
    for (const root of roots) {
      const hasVideo = Boolean(findIn(root, 'video'));
      const style = findIn(root, '#' + STYLE_ID);

      // 1) ставим фильтр в DOM и убеждаемся, что он реально появился
      let hasEffects = false;
      if (hasVideo && inner) {
        try {
          syncSvg(root, inner);
          hasEffects = Boolean(findIn(root, '#' + SVG_ID));
        } catch (e) {
          hasEffects = false;
        }
      } else {
        syncSvg(root, '');
      }

      // 2) только после этого разрешаем url(#id) в CSS
      const text = styleText(hasVideo, hasEffects);

      if (!text) {
        if (style) style.remove();
        if (root !== document) syncSvg(root, '');
        continue;
      }

      let node = style;
      if (!node) {
        node = document.createElement('style');
        node.id = STYLE_ID;
        (root === document ? (document.head || document.documentElement) : root).appendChild(node);
      }
      if (node.textContent !== text) node.textContent = text;
    }

    lastKey = key;
  }

  function ensure() {
    const active = activeHere();
    const inner = active ? buildFilterInner() : '';
    const key = (active ? '1' : '0') + '|' + inner;

    for (const root of collectRoots()) {
      const hasVideo = Boolean(findIn(root, 'video'));
      if (!hasVideo) continue;
      const style = findIn(root, '#' + STYLE_ID);
      const hasSvg = Boolean(findIn(root, '#' + SVG_ID));
      const wantSvg = Boolean(inner);
      if (!style || style.textContent !== styleText(true, hasSvg && wantSvg) || (wantSvg && !hasSvg)) {
        apply();
        return;
      }
    }

    if (key !== lastKey) apply();
  }

  // ---------- тост ----------

  function toast(message) {
    const host = document.fullscreenElement || document.body;
    if (!host) return;

    let box = document.getElementById(TOAST_ID);
    if (!box) {
      box = document.createElement('div');
      box.id = TOAST_ID;
      box.style.cssText = [
        'position:fixed',
        'left:50%',
        'top:24px',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'padding:8px 14px',
        'border-radius:999px',
        'background:rgba(18,18,18,.86)',
        'color:#fff',
        'font:600 13px/1.2 -apple-system,Segoe UI,Roboto,sans-serif',
        'letter-spacing:.2px',
        'box-shadow:0 6px 24px rgba(0,0,0,.45)',
        'border:1px solid rgba(255,255,255,.08)',
        'pointer-events:none',
        'opacity:0',
        'transition:opacity 180ms ease'
      ].join(';');
      host.appendChild(box);
    }

    box.textContent = message;
    box.style.opacity = '1';

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.style.opacity = '0';
    }, 1200);
  }

  const persist = () => chrome.storage.sync.set({ ...opts });

  // ---------- горячие клавиши ----------

  function isTyping(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function onKeyDown(event) {
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    if (isTyping(event.target)) return;

    const key = event.key;

    if (key === '0') {
      event.preventDefault();
      event.stopPropagation();
      opts.enabled = !opts.enabled;
      persist();
      apply();
      toast(opts.enabled ? 'Фильтр включён' : 'Фильтр выключен');
      return;
    }

    if (key === 'e' || key === 'E' || key === 'у' || key === 'У') {
      event.preventDefault();
      event.stopPropagation();
      const turnOn = !effectsActive();
      opts.fxCurve = turnOn ? (opts.fxCurve && opts.fxCurve !== 'off' ? opts.fxCurve : 'filmic') : 'off';
      opts.fxBloom = turnOn;
      opts.fxDeband = turnOn;
      opts.fxSharpen = turnOn;
      persist();
      apply();
      toast(turnOn ? 'Эффекты включены' : 'Эффекты выключены');
      return;
    }

    if (key !== 'ArrowUp' && key !== 'ArrowDown') return;

    const step = key === 'ArrowUp' ? 1 : -1;
    event.preventDefault();
    event.stopPropagation();

    if (event.shiftKey) {
      opts.brightness = clamp(opts.brightness + step * 0.02, 'brightness');
      toast('Яркость ' + Math.round(opts.brightness * 100) + '%');
    } else {
      opts.saturate = clamp(opts.saturate + step * 0.05, 'saturate');
      toast('Насыщенность ' + Math.round(opts.saturate * 100) + '%');
    }

    persist();
    apply();
  }

  // ---------- жизненный цикл ----------

  chrome.storage.sync.get(DEFAULTS, (stored) => {
    opts = { ...DEFAULTS, ...stored };
    apply();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, change] of Object.entries(changes)) {
      opts[key] = change.newValue;
    }
    apply();
  });

  window.addEventListener('keydown', onKeyDown, true);

  let debounce = 0;
  const observer = new MutationObserver(() => {
    clearTimeout(debounce);
    debounce = setTimeout(ensure, 350);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('fullscreenchange', () => setTimeout(ensure, 120));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) setTimeout(ensure, 120);
  });

  setInterval(ensure, 5000);
})();
