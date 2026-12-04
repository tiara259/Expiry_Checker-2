/**
 * ED Scanner — app.js
 * Upload → Crop (wajib) → Preprocess → OCR → Extract Date → Render Result
 * Stack: Vanilla JS + Tesseract.js v5 (CDN global)
 */

'use strict';

/* ===========================================================
   STATE
   ============================================================ */
const state = {
  originalFile: null,       // File object from input
  originalDataURL: null,    // Data URL of original image
  cropDataURL: null,        // Data URL of cropped region (null = use original)
  useCrop: false,           // Whether user chose cropped version
};

/* ============================================================
   DOM REFERENCES
   ============================================================ */
const $ = id => document.getElementById(id);

const sections = {
  upload:  $('upload-section'),
  crop:    $('crop-section'),
  scan:    $('scan-section'),
  result:  $('result-section'),
};

const fileInput        = $('file-input');
const cropCanvas       = $('crop-canvas');
const cropResultCanvas = $('crop-result-canvas');
const cropPreviewWrap  = $('crop-preview-wrap');
const btnUseCrop       = $('btn-use-crop');
const btnRedoCrop      = $('btn-redo-crop');
const btnChangePhoto   = $('btn-change-photo');
const scanPreviewImg   = $('scan-preview-img');
const progressWrap     = $('progress-wrap');
const progressText     = $('progress-text');
const progressBar      = $('progress-bar');
const btnScan          = $('btn-scan');
const btnBackCrop      = $('btn-back-crop');
const btnScanAgain     = $('btn-scan-again');

/* ============================================================
   SECTION VISIBILITY HELPERS
   ============================================================ */
function showOnly(sectionKey) {
  Object.keys(sections).forEach(k => {
    sections[k].classList.toggle('hidden', k !== sectionKey);
  });
}

/* ============================================================
   SECTION 1 — IMAGE UPLOAD
   ============================================================ */
fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  state.originalFile = file;
  getWorker().catch(() => {});   // muat mesin OCR di latar belakang sambil Anda mengatur crop

  const reader = new FileReader();
  reader.onload = (ev) => {
    state.originalDataURL = ev.target.result;
    state.cropDataURL = null;
    state.useCrop = false;
    initCropSection(ev.target.result);
    showOnly('crop');
  };
  reader.readAsDataURL(file);
});

btnChangePhoto.addEventListener('click', () => {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
});

/* ============================================================
   SECTION 2 — INTERACTIVE CROP
   ============================================================ */

// --- Crop state ---
const crop = {
  img: null,         // HTMLImageElement (original)
  scale: 1,          // canvas display scale vs natural image size
  drawing: false,
  confirmed: false,
  startX: 0, startY: 0,
  endX: 0, endY: 0,
};

const cropNote = () => $('crop-required-note');

function initCropSection(dataURL) {
  // Reset crop state
  crop.drawing = false;
  crop.confirmed = false;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;
  btnUseCrop.disabled = true;
  cropNote()?.classList.remove('hidden');
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');

  const img = new Image();
  img.onload = () => {
    crop.img = img;

    // Size the canvas to fit within 580px wide (parent card width)
    const maxW = Math.min(580, img.naturalWidth);
    const maxH = Math.min(420, img.naturalHeight);
    const scaleW = maxW / img.naturalWidth;
    const scaleH = maxH / img.naturalHeight;
    crop.scale = Math.min(scaleW, scaleH, 1);

    cropCanvas.width  = Math.round(img.naturalWidth  * crop.scale);
    cropCanvas.height = Math.round(img.naturalHeight * crop.scale);

    drawCropCanvas();
  };
  img.src = dataURL;
}

function drawCropCanvas(selRect) {
  const ctx = cropCanvas.getContext('2d');
  ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
  ctx.drawImage(crop.img, 0, 0, cropCanvas.width, cropCanvas.height);

  if (selRect) {
    const { x, y, w, h } = selRect;
    // Dark overlay outside selection
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);

    // Clear selection area (restore image)
    ctx.clearRect(x, y, w, h);
    ctx.drawImage(crop.img,
      x / crop.scale, y / crop.scale, w / crop.scale, h / crop.scale,
      x, y, w, h
    );

    // Selection border
    ctx.strokeStyle = '#1a56db';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // Corner handles
    drawHandles(ctx, x, y, w, h);
  }
}

function drawHandles(ctx, x, y, w, h) {
  const hs = 7; // handle size
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#1a56db';
  ctx.lineWidth = 1.5;
  const corners = [
    [x, y], [x + w, y], [x, y + h], [x + w, y + h]
  ];
  corners.forEach(([cx, cy]) => {
    ctx.fillRect(cx - hs/2, cy - hs/2, hs, hs);
    ctx.strokeRect(cx - hs/2, cy - hs/2, hs, hs);
  });
}

function getNormRect() {
  const x = Math.min(crop.startX, crop.endX);
  const y = Math.min(crop.startY, crop.endY);
  const w = Math.abs(crop.endX - crop.startX);
  const h = Math.abs(crop.endY - crop.startY);
  return { x, y, w, h };
}

function getCanvasPos(e) {
  const rect = cropCanvas.getBoundingClientRect();
  const scaleX = cropCanvas.width  / rect.width;
  const scaleY = cropCanvas.height / rect.height;
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top)  * scaleY,
  };
}

// Mouse events
cropCanvas.addEventListener('mousedown', onDragStart);
cropCanvas.addEventListener('mousemove', onDragMove);
cropCanvas.addEventListener('mouseup',   onDragEnd);
cropCanvas.addEventListener('mouseleave', onDragEnd);

// Touch events
cropCanvas.addEventListener('touchstart', (e) => { e.preventDefault(); onDragStart(e); }, { passive: false });
cropCanvas.addEventListener('touchmove',  (e) => { e.preventDefault(); onDragMove(e);  }, { passive: false });
cropCanvas.addEventListener('touchend',   (e) => { e.preventDefault(); onDragEnd(e);   }, { passive: false });

function onDragStart(e) {
  if (crop.confirmed) return;
  crop.drawing = true;
  const pos = getCanvasPos(e);
  crop.startX = pos.x;
  crop.startY = pos.y;
  crop.endX = pos.x;
  crop.endY = pos.y;
}

function onDragMove(e) {
  if (!crop.drawing || crop.confirmed) return;
  const pos = getCanvasPos(e);
  crop.endX = pos.x;
  crop.endY = pos.y;
  const r = getNormRect();
  if (r.w > 5 && r.h > 5) {
    drawCropCanvas(r);
  }
}

function onDragEnd(e) {
  if (!crop.drawing) return;
  crop.drawing = false;
  const r = getNormRect();
  if (r.w > 10 && r.h > 10) {
    drawCropCanvas(r);
    btnUseCrop.disabled = false;
    cropNote()?.classList.add('hidden');
  } else {
    // Too small — redraw clean
    drawCropCanvas();
    btnUseCrop.disabled = true;
    cropNote()?.classList.remove('hidden');
  }
}

// "Gunakan Area Ini" — extract cropped region
btnUseCrop.addEventListener('click', () => {
  const r = getNormRect();
  if (r.w <= 0 || r.h <= 0) return;

  // Draw cropped region to result canvas (at natural resolution for best OCR)
  const srcX = r.x / crop.scale;
  const srcY = r.y / crop.scale;
  const srcW = r.w / crop.scale;
  const srcH = r.h / crop.scale;

  cropResultCanvas.width  = srcW;
  cropResultCanvas.height = srcH;
  const ctx = cropResultCanvas.getContext('2d');
  ctx.drawImage(crop.img, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);

  state.cropDataURL = cropResultCanvas.toDataURL('image/png');
  state.useCrop = true;
  crop.confirmed = true;

  cropPreviewWrap.classList.remove('hidden');
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.remove('hidden');

  // Advance to scan section
  prepareScanSection(state.cropDataURL);
  showOnly('scan');
});

// "Ulangi Crop"
btnRedoCrop.addEventListener('click', () => {
  crop.confirmed = false;
  state.cropDataURL = null;
  state.useCrop = false;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');
  drawCropCanvas();
  cropNote()?.classList.remove('hidden');
  showOnly('crop');
});

/* ============================================================
   SECTION 3 — SCAN CONFIRMATION
   ============================================================ */
function prepareScanSection(dataURL) {
  scanPreviewImg.src = dataURL;
  progressWrap.classList.add('hidden');
  $('variant-progress-list').classList.add('hidden');
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  btnScan.disabled = false;
  showResultPanels('none');
}

btnBackCrop.addEventListener('click', () => {
  showOnly('crop');
});

btnScan.addEventListener('click', async () => {
  // Crop wajib: tanpa area crop, scan tidak boleh jalan
  if (!state.cropDataURL) {
    showOnly('crop');
    return;
  }
  btnScan.disabled = true;
  progressWrap.classList.remove('hidden');
  $('variant-progress-list').classList.remove('hidden');
  showResultPanels('none');
  resetVariantUI();

  try {
    const sourceURL = state.cropDataURL;
    const imgEl = await loadImage(sourceURL);

    setProgress(5, 'Menyiapkan preprocessing…');

    const { result, variantLabel, texts } = await runMultiPassOCR(imgEl);

    setProgress(100, 'Selesai!');
    setTimeout(() => {
      try {
        renderResult({ result, variantLabel, texts });
      } catch (e) {
        console.error('Render error:', e);
        showCropInResult();
        showResultPanels('result-not-found');
      }
      showOnly('result');   // selalu tampilkan bagian hasil, apa pun yang terjadi
    }, 350);

  } catch (err) {
    console.error('Scan error:', err);
    setProgress(0, '');
    progressWrap.classList.add('hidden');
    showCropInResult();
    showOcrDebug(null);
    showResultPanels('result-error');
    showOnly('result');
  }
});

btnScanAgain.addEventListener('click', () => {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
});

// Retry: go back to crop section with the existing photo
function goBackToCrop() {
  showResultPanels('none');
  $('variant-progress-list').classList.add('hidden');
  progressWrap.classList.add('hidden');
  btnScan.disabled = false;
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  clearManualInput();
  showOnly('crop');
}

// Retry: start fresh — go back to upload
function goBackToUpload() {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
}

$('btn-retry-crop').addEventListener('click', goBackToCrop);
$('btn-retry-upload').addEventListener('click', goBackToUpload);
$('btn-retry-crop-err').addEventListener('click', goBackToCrop);
$('btn-retry-upload-err').addEventListener('click', goBackToUpload);
$('btn-confirm-crop').addEventListener('click', goBackToCrop);
$('btn-confirm-upload').addEventListener('click', goBackToUpload);

function clearManualInput() {
  const inp = $('manual-date-input');
  const err = $('manual-date-error');
  if (inp) inp.value = '';
  if (err) err.classList.add('hidden');
}

/* ----------------------------------------------------------
   Manual date input handler
   Accepts: MM/YYYY  |  DD/MM/YYYY  |  MM-YYYY  |  DD-MM-YYYY
   ---------------------------------------------------------- */
function parseManualDate(raw) {
  const s = raw.trim().replace(/\s+/g, '');

  // DD/MM/YYYY or DD-MM-YYYY
  let m = s.match(/^(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](20\d{2}|19\d{2})$/);
  if (m) {
    const parsed = { d: +m[1], mo: +m[2], y: +m[3] };
    const dt = toDateObject(parsed);
    if (dt) return { parsed, dateObject: dt, patternName: 'DD/MM/YYYY',
                     displayDate: formatDisplayDate(parsed, 'DD/MM/YYYY'),
                     normalizedDate: normalizeDate(parsed) };
  }

  // MM/YYYY or MM-YYYY
  m = s.match(/^(0?[1-9]|1[0-2])[\/\-](20\d{2}|19\d{2})$/);
  if (m) {
    const parsed = { d: 1, mo: +m[1], y: +m[2] };
    const dt = toDateObject(parsed);
    if (dt) return { parsed, dateObject: dt, patternName: 'MM/YYYY',
                     displayDate: formatDisplayDate(parsed, 'MM/YYYY'),
                     normalizedDate: normalizeDate(parsed) };
  }

  // Format lain (21 FEB 2029, 21-FEB-29, FEB 2029, dll.) → pakai mesin pembaca yang sama
  const ex = extractExpiryDate('EXP ' + raw.trim());
  if (ex && ex.type === 'certain') {
    const e = ex.extraction;
    return { parsed: null, dateObject: e.dateObject, patternName: e.patternName,
             displayDate: e.displayDate, normalizedDate: e.normalizedDate };
  }
  return null;
}

$('btn-manual-submit').addEventListener('click', () => {
  const raw   = $('manual-date-input').value;
  const errEl = $('manual-date-error');
  const result = parseManualDate(raw);
  if (!result) {
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  showFoundPanel({
    keyword:        'Input Manual',
    displayDate:    result.displayDate,
    normalizedDate: result.normalizedDate,
    dateObject:     result.dateObject,
    patternName:    result.patternName,
  });
  showOnly('result');
});

// Allow Enter key in the manual input field
$('manual-date-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-manual-submit').click();
});

/* ============================================================
   IMAGE HELPERS
   ============================================================ */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/* ============================================================
   PREPROCESSING — untuk cetakan inkjet / dot-matrix
   (huruf tebal, miring, bertitik-titik, di atas warna latar)
   Semua fungsi menerima <img> hasil crop dan mengembalikan <canvas>.
   ============================================================ */

const MAX_SIDE = 3200;   // batas sisi terpanjang agar tidak berat di HP

/** Skala otomatis: crop kecil diperbesar sampai lebarnya ≈1400px (2×–6×). */
function autoScale(imgEl) {
  const w = imgEl.naturalWidth, h = imgEl.naturalHeight;
  let s = Math.max(2, Math.min(6, 1400 / w));
  s = Math.min(s, MAX_SIDE / Math.max(w, h));
  return Math.max(1, s);
}

/**
 * Canvas dasar: gambar diperbesar, diberi margin (Tesseract butuh ruang di tepi),
 * dan boleh di-shear untuk meluruskan huruf miring (italic / foto agak serong).
 * shearK > 0 : huruf yang condong ke kiri diluruskan; < 0 : sebaliknya.
 */
function makeBase(imgEl, scale, shearK = 0) {
  const s = Math.max(0.5, Math.min(scale, MAX_SIDE / Math.max(imgEl.naturalWidth, imgEl.naturalHeight)));
  const w = Math.round(imgEl.naturalWidth * s);
  const h = Math.round(imgEl.naturalHeight * s);
  const pad = Math.round(Math.max(14, h * 0.12));
  const extra = Math.round(Math.abs(shearK) * h);

  const c = document.createElement('canvas');
  c.width  = w + 2 * pad + extra;
  c.height = h + 2 * pad;
  const ctx = c.getContext('2d', { willReadFrequently: true });

  // warna isian margin = warna latar di pojok kiri-atas crop
  const t = document.createElement('canvas');
  t.width = t.height = 1;
  const tctx = t.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(imgEl, 0, 0, Math.min(4, imgEl.naturalWidth), Math.min(4, imgEl.naturalHeight), 0, 0, 1, 1);
  const px = tctx.getImageData(0, 0, 1, 1).data;
  ctx.fillStyle = `rgb(${px[0]},${px[1]},${px[2]})`;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // x' = x + k·y + e   (shear terhadap titik tengah tinggi gambar)
  ctx.setTransform(1, 0, shearK, 1, pad - shearK * h / 2 + Math.abs(shearK) * h / 2, pad);
  ctx.drawImage(imgEl, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}

function getGray(c) {
  const id = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  const g = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0, j = 0; i < id.data.length; i += 4, j++) {
    g[j] = 0.299 * id.data[i] + 0.587 * id.data[i + 1] + 0.114 * id.data[i + 2];
  }
  return g;
}

function grayToCanvas(g, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const id = ctx.createImageData(w, h);
  for (let i = 0; i < g.length; i++) {
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = g[i];
    id.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

/** Regangkan kontras: persentil 2% → 0, 98% → 255. */
function stretchGray(g) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const at = p => { let a = 0; for (let i = 0; i < 256; i++) { a += hist[i]; if (a >= g.length * p) return i; } return 255; };
  const lo = at(0.02), hi = Math.max(lo + 1, at(0.98));
  const out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) out[i] = (g[i] - lo) * 255 / (hi - lo);
  return out;
}

function otsuLevel(g) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = g.length - wB; if (!wF) break;
    sB += t * hist[t];
    const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

function binarize(g, thr, invert) {
  const out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) {
    const bit = g[i] > thr ? 255 : 0;
    out[i] = invert ? 255 - bit : bit;
  }
  return out;
}

/** Blur kotak (2 lintasan, separable) — dipakai untuk menyambung titik-titik dot matrix. */
function boxBlur(g, w, h, r) {
  const pass = (src, horizontal) => {
    const out = new Float32Array(src.length);
    const lenMain = horizontal ? w : h, lenCross = horizontal ? h : w;
    for (let k = 0; k < lenCross; k++) {
      const idx = i => horizontal ? k * w + i : i * w + k;
      let acc = 0, cnt = 0;
      for (let i = 0; i < Math.min(r, lenMain); i++) { acc += src[idx(i)]; cnt++; }
      for (let i = 0; i < lenMain; i++) {
        if (i + r < lenMain) { acc += src[idx(i + r)]; cnt++; }
        if (i - r - 1 >= 0)  { acc -= src[idx(i - r - 1)]; cnt--; }
        out[idx(i)] = acc / cnt;
      }
    }
    return out;
  };
  let a = pass(g, true); a = pass(a, false);
  a = pass(a, true);     a = pass(a, false);
  return Uint8ClampedArray.from(a);
}

/** Filter minimum (erosi abu-abu) = menebalkan teks gelap. */
function minFilter(g, w, h, r) {
  const pass = (src, horizontal) => {
    const out = new Uint8ClampedArray(src.length);
    const lenMain = horizontal ? w : h, lenCross = horizontal ? h : w;
    for (let k = 0; k < lenCross; k++) for (let i = 0; i < lenMain; i++) {
      let m = 255;
      for (let d = -r; d <= r; d++) {
        const j = i + d; if (j < 0 || j >= lenMain) continue;
        const v = src[horizontal ? k * w + j : j * w + k];
        if (v < m) m = v;
      }
      out[horizontal ? k * w + i : i * w + k] = m;
    }
    return out;
  };
  return pass(pass(g, true), false);
}

/** Threshold lokal (integral image) — tahan bayangan & permukaan kemasan yang tidak rata. */
function adaptiveGray(g, w, h, win, bias) {
  const W = w + 1, ii = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += g[y * w + x]; ii[(y + 1) * W + x + 1] = ii[y * W + x + 1] + row; }
  }
  const r = win >> 1, out = new Uint8ClampedArray(g.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r), y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
    const n = (x1 - x0 + 1) * (y1 - y0 + 1);
    const s = ii[(y1 + 1) * W + x1 + 1] - ii[y0 * W + x1 + 1] - ii[(y1 + 1) * W + x0] + ii[y0 * W + x0];
    out[y * w + x] = g[y * w + x] < s / n - bias ? 0 : 255;
  }
  return out;
}

/** Bantu: jalankan fungsi pada gray base lalu kembalikan canvas. */
function viaGray(imgEl, scale, fn, shearK = 0) {
  const base = makeBase(imgEl, scale, shearK);
  const w = base.width, h = base.height;
  return grayToCanvas(fn(getGray(base), w, h, scale), w, h);
}

/* ============================================================
   VARIAN OCR
   Urutan = yang paling sering berhasil lebih dulu (supaya bisa berhenti lebih awal).
   psm 6  = satu blok teks (paling cocok untuk 2–3 baris cetakan tanggal)
   psm 11 = teks tersebar (cadangan kalau baris tidak sejajar)
   ============================================================ */
const OCR_VARIANTS = [
  // Cetakan dot-matrix paling akurat dibaca dari gambar berwarna asli pada BEBERAPA skala:
  // digit seperti 9 vs 5 bisa tertukar di satu skala tetapi benar di skala lain → voting.
  { id: 'color',    label: 'Warna asli',          psm: 6,  prep: (img, s) => makeBase(img, s) },
  { id: 'color_lo', label: 'Skala lebih kecil',   psm: 6,  prep: (img, s) => makeBase(img, s * 0.8) },
  { id: 'color_hi', label: 'Skala lebih besar',   psm: 6,  prep: (img, s) => makeBase(img, s * 1.25) },
  { id: 'shearp',   label: 'Luruskan miring →',   psm: 6,  prep: (img, s) => makeBase(img, s, 0.15) },
  { id: 'color_xl', label: 'Skala besar 1,6×',    psm: 6,  prep: (img, s) => makeBase(img, s * 1.6) },
  { id: 'gray',     label: 'Kontras tinggi',      psm: 6,  prep: (img, s) => viaGray(img, s, g => stretchGray(g)) },
  { id: 'sparse',   label: 'Teks tersebar',       psm: 11, prep: (img, s) => makeBase(img, s * 1.2) },
  { id: 'shearn',   label: 'Luruskan miring ←',   psm: 6,  prep: (img, s) => makeBase(img, s, -0.15) },
  { id: 'color_xs', label: 'Skala kecil 0,65×',   psm: 6,  prep: (img, s) => makeBase(img, s * 0.65) },
  { id: 'dots',     label: 'Sambung titik',       psm: 6,  prep: (img, s) => viaGray(img, s, (g, w, h, sc) => {
      const b = boxBlur(stretchGray(g), w, h, Math.max(1, Math.round(sc * 0.5)));
      return binarize(b, otsuLevel(b), false);
    }) },
  { id: 'bold',     label: 'Tebalkan huruf',      psm: 6,  prep: (img, s) => viaGray(img, s, (g, w, h, sc) => {
      const m = minFilter(stretchGray(g), w, h, Math.max(1, Math.round(sc * 0.4)));
      return binarize(m, otsuLevel(m), false);
    }) },
  { id: 'adaptive', label: 'Threshold lokal',     psm: 6,  prep: (img, s) => viaGray(img, s, (g, w, h, sc) =>
      adaptiveGray(stretchGray(g), w, h, Math.max(31, Math.round(sc * 14) | 1), 10)) },
  { id: 'invert',   label: 'Terbalik (terang di gelap)', psm: 6, prep: (img, s) => viaGray(img, s, g => {
      const st = stretchGray(g); return binarize(st, otsuLevel(st), true);
    }) },
];

/** Bangun baris progres per varian (dinamis, mengikuti OCR_VARIANTS). */
function buildVariantRows() {
  const box = $('variant-progress-list');
  if (!box) return;
  box.innerHTML = OCR_VARIANTS.map(v => `
    <div class="variant-row" id="vrow-${v.id}">
      <span class="vname">${v.label}</span>
      <div class="vbar-track"><div class="vbar" id="vbar-${v.id}"></div></div>
      <span class="vstatus" id="vstatus-${v.id}">menunggu…</span>
    </div>`).join('');
}

function setVariantUI(id, pct, statusText, stateClass) {
  const bar = document.getElementById('vbar-' + id);
  const lbl = document.getElementById('vstatus-' + id);
  if (!bar || !lbl) return;
  bar.style.width = pct + '%';
  bar.className   = 'vbar' + (stateClass ? ' ' + stateClass : '');
  lbl.textContent = statusText;
  lbl.className   = 'vstatus' + (stateClass ? ' ' + stateClass : '');
}

function resetVariantUI() { buildVariantRows(); }

/* ============================================================
   OCR ENGINE — satu worker dipakai ulang (lebih cepat) dengan
   mode baca blok (PSM 6). Mode bawaan Tesseract (PSM 3) sering
   menghasilkan teks KOSONG pada crop kecil, itulah penyebab
   tanggal tidak terbaca sebelumnya.
   ============================================================ */
let ocrWorker = null;
let currentVariantId = null;

async function getWorker() {
  if (ocrWorker) return ocrWorker;
  const w = await Tesseract.createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && currentVariantId) {
        const pct = Math.round(m.progress * 100);
        setVariantUI(currentVariantId, pct, `${pct}%`, '');
      }
    },
  });
  await w.setParameters({
    // hanya karakter yang lazim di tanggal kedaluwarsa → mengurangi salah baca
    tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/.-:, ',
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  });
  ocrWorker = w;
  return w;
}

async function runOCROnCanvas(canvas, variant) {
  const worker = await getWorker();
  currentVariantId = variant.id;
  await worker.setParameters({ tessedit_pageseg_mode: String(variant.psm) });
  const { data } = await worker.recognize(canvas);
  return data.text || '';
}

/* ------------------------------------------------------------
   VOTING — hasil tiap varian dikumpulkan lalu dipilih yang paling
   sering muncul. Salah baca satu digit (mis. 2029 → 2025) di satu
   varian tidak lagi menentukan hasil akhir.
   ------------------------------------------------------------ */
function addVotes(votes, prodSet, extr, label) {
  if (!extr) return;
  (extr.prodKeys || []).forEach(k => prodSet.add(k));
  const add = (c, w, kw) => {
    const key = c.normalizedDate;
    const cur = votes.get(key) || { entry: c, weight: 0, count: 0, keyword: null };
    cur.weight += w;
    cur.count  += 1;
    if (kw) { cur.keyword = kw; cur.entry = c; }
    votes.set(key, cur);
  };
  if (extr.type === 'certain') {
    const ex = extr.extraction;
    let w = ex.keyword ? 3 : 1;
    if (ex.keyword && ex.afterKw === false) w = 1.5;   // tanggal di sebelum kata EXP: kurang meyakinkan
    add(ex, w, ex.keyword);
  } else if (extr.type === 'confirm') {
    extr.candidates.forEach(c => add(c, 0.5, null));
  }
}

function dateFromKey(k) {           // "DD/MM/YYYY" → Date
  const [d, m, y] = k.split('/').map(Number);
  return new Date(y, m - 1, d);
}

function rankVotes(votes, prodSet) {
  // tanggal produksi terbaru yang pernah terbaca
  let latestProd = null;
  prodSet.forEach(k => { const d = dateFromKey(k); if (!latestProd || d > latestProd) latestProd = d; });

  return [...votes.entries()]
    .filter(([k]) => !prodSet.has(k))                        // tanggal produksi bukan kandidat
    .map(([k, v]) => {
      let w = v.weight;
      // tanggal kedaluwarsa tidak mungkin lebih awal dari tanggal produksi
      if (latestProd && dateFromKey(k) < latestProd) w *= 0.25;
      return { ...v, key: k, weight: w };
    })
    .sort((a, b) => b.weight - a.weight || b.entry.dateObject - a.entry.dateObject);
}

function canStopEarly(votes, prodSet, ran) {
  if (ran < 4) return false;
  const r = rankVotes(votes, prodSet);
  if (!r.length || !r[0].keyword) return false;
  const second = r[1] ? r[1].weight : 0;
  return r[0].count >= 3 && r[0].weight - second >= 6;
}

function pickFromVotes(votes, prodSet, ran) {
  const ranked = rankVotes(votes, prodSet);
  if (!ranked.length) return { result: null, variantLabel: null };
  const top = ranked[0];
  const label = `${top.count} dari ${ran} percobaan`;
  if (top.keyword || ranked.length === 1) {
    const e = top.entry;
    return {
      result: { type: 'certain', extraction: {
        keyword: top.keyword, rawMatch: e.rawMatch, normalizedDate: e.normalizedDate,
        displayDate: e.displayDate, dateObject: e.dateObject, patternName: e.patternName,
      } },
      variantLabel: label,
    };
  }
  return {
    result: { type: 'confirm', candidates: ranked.slice(0, 6).map(r => r.entry) },
    variantLabel: label,
  };
}

/**
 * Jalankan semua varian secara berurutan (berhenti lebih awal kalau hasilnya sudah pasti).
 * Mengembalikan { result, variantLabel, texts } — texts = teks mentah tiap varian (untuk debug).
 */
async function runMultiPassOCR(imgEl) {
  const scale = autoScale(imgEl);
  const votes = new Map();
  const prodSet = new Set();
  const texts = [];
  let ran = 0;
  const total = OCR_VARIANTS.length;

  for (let i = 0; i < total; i++) {
    const v = OCR_VARIANTS[i];
    setProgress(Math.round(5 + (i / total) * 90), `Percobaan ${i + 1}/${total}: ${v.label}…`);
    setVariantUI(v.id, 5, 'mulai…', '');

    try {
      const canvas = v.prep(imgEl, scale);
      const text   = await runOCROnCanvas(canvas, v);
      ran++;
      texts.push({ label: v.label, text });

      const extr = extractExpiryDate(text);
      addVotes(votes, prodSet, extr, v.label);

      if (!extr)                          setVariantUI(v.id, 100, 'tidak ada tanggal', 'failed');
      else if (extr.type === 'certain')   setVariantUI(v.id, 100, extr.extraction.displayDate || extr.extraction.normalizedDate, 'found');
      else                                setVariantUI(v.id, 100, `${extr.candidates.length} kandidat`, 'found');

      // ★ BARU: crop sudah pasti area ED → tanggal valid pertama langsung dipakai
      if (extr && extr.type === 'certain') {
        for (let j = i + 1; j < total; j++) setVariantUI(OCR_VARIANTS[j].id, 100, 'dilewati', 'failed');
        return { result: extr, variantLabel: v.label, texts };
      }
    } catch (err) {
      console.warn(`OCR variant ${v.id} failed:`, err);
      setVariantUI(v.id, 100, 'error', 'vb-error');
    }
  }

  if (ran === 0) throw new Error('Semua percobaan OCR gagal');

  // Tidak ada yang 'certain' → pakai voting seperti sebelumnya (kandidat / tidak ketemu)
  return { ...pickFromVotes(votes, prodSet, ran), texts };
}
/* ============================================================
   PROGRESS HELPER
   ============================================================ */
function setProgress(pct, text) {
  progressBar.style.width = pct + '%';
  progressText.textContent = text;
}

/* ============================================================
   DATE PATTERN EXTRACTION ENGINE
   ============================================================ */

/* ----------------------------------------------------------
   Month tables — singkatan, nama lengkap Inggris & Indonesia
   ---------------------------------------------------------- */
const MONTH_ABBR = {
  JAN:1, FEB:2, MAR:3, APR:4, MAY:5, JUN:6,
  JUL:7, AUG:8, SEP:9, SEPT:9, OCT:10, NOV:11, DEC:12,
  JANUARY:1, FEBRUARY:2, MARCH:3, APRIL:4, JUNE:6,
  JULY:7, AUGUST:8, SEPTEMBER:9, OCTOBER:10, NOVEMBER:11, DECEMBER:12,
  // Indonesia
  MEI:5, AGU:8, AGT:8, AGS:8, OKT:10, NOP:11, NOV_ID:11, DES:12,
  JANUARI:1, FEBRUARI:2, PEBRUARI:2, MARET:3,
  JUNI:6, JULI:7, AGUSTUS:8, OKTOBER:10, NOPEMBER:11, DESEMBER:12,
};
function monthNum(str) {
  return MONTH_ABBR[str.toUpperCase()] || null;
}

// Nama panjang diletakkan lebih dulu supaya regex memilih kecocokan terpanjang
const M3   = 'SEPT|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|MEI|AGU|AGT|AGS|OKT|NOP|DES';
const MFU  = 'JANUARY|FEBRUARY|MARCH|APRIL|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER';
const MID  = 'JANUARI|FEBRUARI|PEBRUARI|MARET|JUNI|JULI|AGUSTUS|OKTOBER|NOPEMBER|DESEMBER';
const MALL = `${MFU}|${MID}|${M3}`;

// Potongan regex yang dipakai ulang
const DAY  = '(0?[1-9]|[12]\\d|3[01])';
const MON  = '(0?[1-9]|1[0-2])';
const Y4   = '(20\\d{2}|19\\d{2})';
const Y2   = '(\\d{2})';
const SEP  = '[\\s\\/\\-\\.]*';     // pemisah opsional: spasi / - .  (15JAN26 pun terbaca)
const SEP1 = '[\\s\\/\\-\\.,]+';    // pemisah wajib

// 2 digit tahun → 4 digit (00-49 → 20xx, 50-99 → 19xx)
function expandYear(yy) {
  const n = parseInt(yy, 10);
  return n >= 50 ? 1900 + n : 2000 + n;
}
// Tahun 2 digit hanya dipercaya kalau masuk akal untuk tanggal kedaluwarsa
const plausible = y => y >= 2000 && y <= 2060;

/* ----------------------------------------------------------
   OCR noise normalisation
   ---------------------------------------------------------- */
function normaliseOCRNoise(raw) {
  return raw
    .replace(/(?<=\d)O(?=\d)/g, '0')
    .replace(/(?<=\d)[Il|](?=\d)/g, '1')
    .replace(/(?<=\d)S(?=\d)/g, '5')
    .replace(/(?<=\d)B(?=\d)/g, '8')
    .replace(/\bl(\d)/g, '1$1')
    .replace(/(?<=[\/\-\s])I(?=[\/\-\s\d])/g, '1')
    .replace(/(?<=[\/\-\s])S(?=\d)/g, '5')
    .replace(/(?<=[\/\-\s])Z(?=\d)/g, '2')
    // Tahun yang salah baca: "2O26", "Z026" di sebelah nama bulan
    .replace(/\bZ0(\d{2})\b/g, '20$1')
    // Titik / koma sebagai pemisah, hanya di antara angka
    .replace(/(\d)[,.](\d)/g, '$1/$2');
}

const rx = (src, flags = 'gi') => new RegExp(src, flags);

/* ----------------------------------------------------------
   DATE_PATTERNS — dari yang paling spesifik ke paling umum.
   Kontrak: { name, regex (/g), parse(m) → {d,mo,y} | null }
   ---------------------------------------------------------- */
const DATE_PATTERNS = [

  // ═══ TANGGAL LENGKAP, TAHUN 4 DIGIT ═══════════════════════════

  // 2026-06-15 · 2026/06/15 · 2026 06 15
  { name: 'YYYY-MM-DD',
    regex: rx(`\\b(20\\d{2})[\\/\\-\\.\\s]${MON}[\\/\\-\\.\\s]${DAY}\\b`, 'g'),
    parse: m => ({ y: +m[1], mo: +m[2], d: +m[3] }) },

  // 20260615
  { name: 'YYYYMMDD',
    regex: /\b(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/g,
    parse: m => ({ y: +m[1], mo: +m[2], d: +m[3] }) },

  // 15/06/2026 · 15-06-2026 · 15.06.2026
  { name: 'DD/MM/YYYY',
    regex: rx(`\\b${DAY}[\\/\\-\\.]${MON}[\\/\\-\\.]${Y4}\\b`, 'g'),
    parse: m => ({ d: +m[1], mo: +m[2], y: +m[3] }) },

  // 15 06 2026
  { name: 'DD MM YYYY',
    regex: rx(`\\b${DAY}\\s+${MON}\\s+${Y4}\\b`, 'g'),
    parse: m => ({ d: +m[1], mo: +m[2], y: +m[3] }) },

  // 15 JANUARY 2026 · 15 JAN 2026 · 15-JAN-2026 · 15JAN2026 · 15 JANUARI 2026
  { name: 'DD MMMM YYYY',
    regex: rx(`\\b${DAY}${SEP}(${MALL})${SEP}${Y4}\\b`),
    parse: m => { const mo = monthNum(m[2]); return mo ? { d: +m[1], mo, y: +m[3] } : null; } },

  // JANUARY 15, 2026 · JAN 15 2026 · JAN-15-2026
  { name: 'MMMM DD YYYY',
    regex: rx(`\\b(${MALL})${SEP}${DAY}[\\s,\\/\\-\\.]*${Y4}\\b`),
    parse: m => { const mo = monthNum(m[1]); return mo ? { d: +m[2], mo, y: +m[3] } : null; } },

  // 2026 JAN 15 · 2026-JAN-15
  { name: 'YYYY MMMM DD',
    regex: rx(`\\b${Y4}${SEP}(${MALL})${SEP}${DAY}\\b`),
    parse: m => { const mo = monthNum(m[2]); return mo ? { d: +m[3], mo, y: +m[1] } : null; } },

  // ═══ BULAN + TAHUN 4 DIGIT (tanpa hari) ═══════════════════════

  // JULY 2029 · JUL 2029 · JUL-2029 · JUL/2029 · JULI 2029
  { name: 'MMMM YYYY',
    regex: rx(`\\b(${MALL})${SEP}${Y4}\\b`),
    parse: m => { const mo = monthNum(m[1]); return mo ? { d: 1, mo, y: +m[2] } : null; } },

  // 2029 JUL · 2029-JUL
  { name: 'YYYY MMMM',
    regex: rx(`\\b${Y4}${SEP}(${MALL})\\b`),
    parse: m => { const mo = monthNum(m[2]); return mo ? { d: 1, mo, y: +m[1] } : null; } },

  // 06/2026 · 06-2026 · 06.2026 · 06 2026
  { name: 'MM/YYYY',
    regex: rx(`\\b${MON}[\\/\\-\\.\\s]${Y4}\\b`, 'g'),
    parse: m => ({ d: 1, mo: +m[1], y: +m[2] }) },

  // 2026/06 · 2026-06
  { name: 'YYYY/MM',
    regex: rx(`\\b(20\\d{2})[\\/\\-\\.]${MON}\\b`, 'g'),
    parse: m => ({ d: 1, mo: +m[2], y: +m[1] }) },

  // ═══ TAHUN 2 DIGIT ════════════════════════════════════════════

  // 15 JAN 26 · 15-JAN-26 · 15JAN26 · 15 JANUARI 26
  { name: 'DD MMMM YY',
    regex: rx(`\\b${DAY}${SEP}(${MALL})${SEP}${Y2}\\b`),
    parse: m => {
      const mo = monthNum(m[2]), y = expandYear(m[3]);
      return (mo && plausible(y)) ? { d: +m[1], mo, y } : null;
    } },

  // JAN 15 26 · JAN-15-26
  { name: 'MMMM DD YY',
    regex: rx(`\\b(${MALL})${SEP}${DAY}${SEP1}${Y2}\\b`),
    parse: m => {
      const mo = monthNum(m[1]), y = expandYear(m[3]);
      return (mo && plausible(y)) ? { d: +m[2], mo, y } : null;
    } },

  // 15/06/26 · 15-06-26 · 15.06.26
  { name: 'DD/MM/YY',
    regex: rx(`\\b${DAY}[\\/\\-\\.]${MON}[\\/\\-\\.]${Y2}\\b`, 'g'),
    parse: m => {
      const y = expandYear(m[3]);
      return plausible(y) ? { d: +m[1], mo: +m[2], y } : null;
    } },

  // 15 06 26 (tahun dibatasi 20-49 agar tidak salah ambil)
  { name: 'DD MM YY',
    regex: rx(`\\b${DAY}\\s+${MON}\\s+([2-4]\\d)\\b`, 'g'),
    parse: m => ({ d: +m[1], mo: +m[2], y: expandYear(m[3]) }) },

  // JUL 29 · JUL-29 · JULY29 · JULI 29
  { name: 'MMMM YY',
    regex: rx(`\\b(${MALL})${SEP}${Y2}\\b`),
    parse: m => {
      const mo = monthNum(m[1]), y = expandYear(m[2]);
      return (mo && y >= 2020 && y <= 2060) ? { d: 1, mo, y } : null;
    } },

  // 06/26 · 06-26
  { name: 'MM/YY',
    regex: /\b(0?[1-9]|1[0-2])[\/\-]([2-9]\d)\b/g,
    parse: m => ({ d: 1, mo: +m[1], y: expandYear(m[2]) }) },

  // 06 26
  { name: 'MM YY',
    regex: /\b(0[1-9]|1[0-2])\s+(2\d|3\d|4\d)\b/g,
    parse: m => ({ d: 1, mo: +m[1], y: expandYear(m[2]) }) },

  // ═══ TANPA PEMISAH ════════════════════════════════════════════

  // 15062026
  { name: 'DDMMYYYY',
    regex: /\b(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(20\d{2})\b/g,
    parse: m => ({ d: +m[1], mo: +m[2], y: +m[3] }) },

  // 150626
  { name: 'DDMMYY',
    regex: /\b(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])([2-4]\d)\b/g,
    parse: m => ({ d: +m[1], mo: +m[2], y: expandYear(m[3]) }) },
];

/* ----------------------------------------------------------
   EXPIRY KEYWORDS — ordered longest-first
   ---------------------------------------------------------- */
const KEYWORDS = [
  // English multi-word (longest first so "BEST BEFORE DATE" beats "BEST BEFORE")
  'BEST BEFORE DATE', 'BEST BEFORE', 'BEST BY DATE', 'BEST BY',
  'USE BEFORE DATE',  'USE BEFORE',  'USE BY DATE',   'USE BY',
  'EXPIRY DATE', 'EXPIRATION DATE', 'EXPIRATION', 'EXPIRY', 'EXPIRED',
  // Short English codes
  'EXP DATE', 'EXP', 'EXF', 'EXR', 'BBE', 'BB',
  // Indonesian
  'BAIK DIGUNAKAN SEBELUM', 'TANGGAL KADALUARSA', 'TANGGAL KEDALUWARSA',
  'KADALUARSA', 'KEDALUWARSA',
  // Single-letter code — last to avoid false positives
  'ED',
];

/* ----------------------------------------------------------
   PRODUCTION KEYWORDS — dates near these are manufacture/lot dates,
   NOT expiry dates. Must be excluded from ED candidates.
   ---------------------------------------------------------- */
const PROD_KEYWORDS = [
  // English full
  'MANUFACTURED DATE', 'MANUFACTURE DATE', 'MANUFACTURED',
  'MANUFACTURING DATE', 'DATE OF MANUFACTURE', 'DATE OF MFG',
  'PRODUCTION DATE', 'DATE OF PRODUCTION',
  // Common codes
  'MFG DATE', 'MFD DATE', 'MFG', 'MFD', 'MFQ', 'MPG', 'MFC', 'MF6', 'MEG', 'DOM',
  'PROD DATE', 'PROD', 'PRODUCTION',
  // Lot / batch identifiers
  'LOT NO', 'LOT NUMBER', 'LOT', 'BATCH NO', 'BATCH NUMBER', 'BATCH',
  // Indonesian
  'TANGGAL PRODUKSI', 'TANGGAL PEMBUATAN', 'DIPRODUKSI',
  'TGL PRODUKSI', 'TGL PEMBUATAN',
];

// Penanda awal tanggal kedaluwarsa (dengan batas kata) untuk memotong jendela tanggal produksi
const EXPIRY_CUT_RE = /\b(EXPIRY DATE|EXPIRATION|EXPIRY|EXPIRED|EXP|BEST BEFORE|BEST BY|USE BY|USE BEFORE|BBE|BB|ED|KADALUARSA|KEDALUWARSA|BAIK DIGUNAKAN SEBELUM)\b/;

// How far after/around a keyword to look for a date (chars).
const KW_WINDOW = 120;

// Pattern names whose day component is a placeholder (d:1) — no real day was parsed.
const MONTH_ONLY_PATTERNS = new Set([
  'MM/YYYY', 'MM/YY', 'MM YY', 'YYYY/MM',
  'MMMM YYYY', 'YYYY MMMM', 'MMMM YY',
]);

/**
 * Format a parsed date for display.
 * Month-only patterns → "MM/YYYY"; full dates → "DD/MM/YYYY".
 */
function formatDisplayDate(parsed, patternName) {
  const mm = String(parsed.mo).padStart(2, '0');
  const yyyy = String(parsed.y);
  if (MONTH_ONLY_PATTERNS.has(patternName)) {
    return `${mm}/${yyyy}`;
  }
  const dd = String(parsed.d).padStart(2, '0');
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Normalize a parsed date to DD/MM/YYYY (internal canonical form used for dedup).
 * Always includes day — uses 01 as placeholder for month-only dates.
 */
function normalizeDate(parsed) {
  const dd = String(parsed.d).padStart(2, '0');
  const mm = String(parsed.mo).padStart(2, '0');
  return `${dd}/${mm}/${parsed.y}`;
}

/**
 * Compute days between today and an expiry date.
 * For month-only patterns, compare at start of month vs start of expiry month.
 * Returns { days: number, isMonthOnly: boolean }
 * Positive = days remaining; negative = days past expiry.
 */
function computeDaysRemaining(dateObject, patternName) {
  const isMonthOnly = MONTH_ONLY_PATTERNS.has(patternName);
  const now = new Date();

  let today, expiry;
  if (isMonthOnly) {
    // Compare at month granularity: start of current month vs start of expiry month
    today  = new Date(now.getFullYear(), now.getMonth(), 1);
    expiry = new Date(dateObject.getFullYear(), dateObject.getMonth(), 1);
  } else {
    today  = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    expiry = new Date(dateObject.getFullYear(), dateObject.getMonth(), dateObject.getDate());
  }

  const diffMs   = expiry.getTime() - today.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  return { days: diffDays, isMonthOnly };
}

/**
 * Format days remaining into a human-readable string.
 */
function formatDaysRemaining(days, isMonthOnly) {
  const prefix = isMonthOnly ? '±' : '';  // approximate for month-only dates
  if (days === 0)   return `${prefix}Hari ini kedaluwarsa`;
  if (days > 0) {
    if (days < 30)  return `${prefix}${days} hari lagi`;
    if (days < 365) {
      const mo = Math.floor(days / 30);
      const d  = days % 30;
      return d > 0 ? `${prefix}${mo} bulan ${d} hari lagi` : `${prefix}${mo} bulan lagi`;
    }
    const yr = Math.floor(days / 365);
    const mo = Math.floor((days % 365) / 30);
    return mo > 0 ? `${prefix}${yr} tahun ${mo} bulan lagi` : `${prefix}${yr} tahun lagi`;
  }
  // past expiry
  const absDays = Math.abs(days);
  if (absDays < 30)  return `${prefix}${absDays} hari yang lalu`;
  if (absDays < 365) {
    const mo = Math.floor(absDays / 30);
    return `${prefix}${mo} bulan yang lalu`;
  }
  const yr = Math.floor(absDays / 365);
  const mo = Math.floor((absDays % 365) / 30);
  return mo > 0 ? `${prefix}${yr} tahun ${mo} bulan yang lalu` : `${prefix}${yr} tahun yang lalu`;
}

/**
 * Build a Date object from parsed parts; return null if invalid.
 */
function toDateObject(parsed) {
  const dt = new Date(parsed.y, parsed.mo - 1, parsed.d);
  if (isNaN(dt.getTime())) return null;
  if (dt.getFullYear() !== parsed.y || dt.getMonth() !== parsed.mo - 1) return null;
  return dt;
}

/**
 * Try every DATE_PATTERN against `slice`.
 * Returns the FIRST (most-specific pattern) valid match, or null.
 */
function findDateInSlice(slice) {
  for (const pattern of DATE_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let m;
    while ((m = pattern.regex.exec(slice)) !== null) {
      const parsed = pattern.parse(m);
      if (!parsed) continue;
      const dateObj = toDateObject(parsed);
      if (!dateObj) continue;
      return { rawMatch: m[0], parsed, patternName: pattern.name, dateObject: dateObj };
    }
  }
  return null;
}

/**
 * Run findDateInSlice on all positions in `text` from `fromIndex`,
 * searching within KW_WINDOW characters.
 */
function findDateInText(text, fromIndex) {
  const start = (fromIndex != null) ? fromIndex : 0;
  const slice = (fromIndex != null)
    ? text.slice(start, start + KW_WINDOW)
    : text;
  return findDateInSlice(slice);
}

/* ----------------------------------------------------------
   buildDateEntry — make a canonical date record from a regex match
   ---------------------------------------------------------- */
function buildDateEntry(m, pattern, kwLabel, kwType) {
  const parsed  = pattern.parse(m);
  if (!parsed) return null;
  const dateObj = toDateObject(parsed);
  if (!dateObj) return null;
  return {
    rawMatch:       m[0],
    parsed,
    patternName:    pattern.name,
    dateObject:     dateObj,
    normalizedDate: normalizeDate(parsed),                      // canonical DD/MM/YYYY (dedup key)
    displayDate:    formatDisplayDate(parsed, pattern.name),    // display: MM/YYYY for month-only
    keyword:        kwLabel || null,
    type:           kwType  || 'unlabelled',
  };
}

/* ----------------------------------------------------------
   scoreEntry — higher is better for expiry candidates
   ---------------------------------------------------------- */
function scoreEntry(entry) {
  let s = 0;
  if (entry.type === 'expiry')      s += 200;
  if (entry.type === 'expiry' && entry.afterKw) s += 40;
  if (entry.type === 'unlabelled')  s += 50;
  // production dates should never win — they get 0 bonus
  if (!MONTH_ONLY_PATTERNS.has(entry.patternName)) s += 30;  // ada hari yang nyata → lebih spesifik
  if (entry.patternName.includes('YYYY')) s += 5;           // tahun 4 digit lebih bisa dipercaya
  if (entry.patternName.includes('MMM'))  s += 15;   // named month reliable
  if (entry.dateObject.getFullYear() >= 2020) s += 10;
  return s;
}

/* ----------------------------------------------------------
   dedupeEntries — keep only unique normalizedDate values,
   preferring entries with an expiry keyword.
   ---------------------------------------------------------- */
function dedupeEntries(entries) {
  const seen = new Map();
  for (const e of entries) {
    const key = e.normalizedDate;
    if (!seen.has(key) || scoreEntry(e) > scoreEntry(seen.get(key))) {
      seen.set(key, e);
    }
  }
  return Array.from(seen.values());
}


/* ----------------------------------------------------------
   Pembersihan teks OCR khusus cetakan dot-matrix:
   - "EXP21FEB2029" (tanpa spasi)  → "EXP 21FEB2029"
   - "21FE82026" / "21FEBR2025"    → "21FEB2026" / "21FEB2025"
   - "21FEB2029S" (huruf nyasar)   → "21FEB2029"
   ---------------------------------------------------------- */
const MONTH_GLITCHES = [
  ['FE8', 'FEB'], ['FEBR', 'FEB'], ['FEBP', 'FEB'], ['AU6', 'AUG'], ['5EP', 'SEP'],
  ['SE9', 'SEP'], ['0CT', 'OCT'], ['N0V', 'NOV'], ['DE0', 'DEC'], ['JU1', 'JUL'],
  ['JUI', 'JUL'], ['JAH', 'JAN'], ['MAF', 'MAR'], ['APF', 'APR'],
].map(([bad, good]) => [new RegExp(`(?<![A-Z])${bad}(?![A-Z])`, 'g'), good]);

const KW_GLUE_RE  = /\b(EXPIRY|EXPIRED|EXP|EXF|EXR|BBE|BB|ED|MFG|MFD|MFQ|MPG|MFC|PROD)(?=\d)/g;

// Kata kunci diikuti karakter nyasar sebelum tanggal (":" terbaca "T", "1", "8", dst.):
//   "EXP121FEB2029" → "EXP 21FEB2029"   "EXPT21FEB2029" → "EXP 21FEB2029"   "EXP 8 21FEB2025" → "EXP 21FEB2025"
// Satu angka nyasar hanya dibuang kalau sesudahnya masih ada hari 2 digit + bulan (jadi hari asli seperti "11FEB" aman).
const KW_STRAY_RE = new RegExp(
  `\\b(EXPIRY|EXPIRED|EXP|EXF|EXR|BBE|BB|ED|MFG|MFD|MFQ|MPG|MFC|MEG|PROD)` +
  `[\\s:;.,'!|=_\\-]*[A-Z]?(?:\\d\\s*(?=[0-3]\\d(?:${MALL})))?\\s*(?=[0-3]?\\d(?:${MALL}))`, 'g');

// Huruf nyasar di antara bulan dan tahun: "FEBRB2029" → "FEB2029"
const MONTH_JUNK_RE = new RegExp(`(${MALL})[A-Z]{1,2}(?=20\\d{2}|[SZ][O0]\\d{2})`, 'g');
const DAY_GLUE_RE = new RegExp(`(?<=[A-Z])(?=\\d{1,2}(?:${MALL})\\d)`, 'g');

function cleanOCRText(raw) {
  let t = normaliseOCRNoise(raw).toUpperCase();
  MONTH_GLITCHES.forEach(([re, good]) => { t = t.replace(re, good); });
  t = t.replace(KW_STRAY_RE, '$1 ');
  t = t.replace(KW_GLUE_RE, '$1 ');
  t = t.replace(DAY_GLUE_RE, ' ');
  t = t.replace(MONTH_JUNK_RE, '$1');
  // angka 2 dan 0 awal tahun terbaca "SO" / "ZO": "FEBSO29" → "FEB2029"
  t = t.replace(new RegExp(`((?:${MALL})\\s?)[SZ]O(\\d{2})`, 'g'), '$120$2');
  t = t.replace(/\b(20\d{2})[A-Z](?=\s|$)/g, '$1');   // huruf nyasar tepat setelah tahun
  // satu angka nyasar setelah tahun 4 digit yang menempel pada nama bulan: "21FEB20295" → "21FEB2029"
  t = t.replace(new RegExp(`((?:${MALL})\\s?20\\d{2})\\d(?=\\s|$)`, 'g'), '$1');
  // angka 2 terbaca S/Z pada awal tahun: "FEBS029" → "FEB2029"
  t = t.replace(new RegExp(`((?:${MALL})\\s?)[SZ](0\\d{2})(?=\\s|$)`, 'g'), '$12$2');
  return t.replace(/\s+/g, ' ').trim();
}

/**
 * extractExpiryDate — context-aware extraction.
 *
 * Returns one of:
 *   { type: 'certain',  extraction: {...} }   — single confirmed expiry date
 *   { type: 'confirm',  candidates: [...] }   — user must choose from unlabelled dates
 *   null                                       — nothing found
 *
 * @param {string} ocrText
 */
function extractExpiryDate(ocrText) {
  if (!ocrText || !ocrText.trim()) return null;

  // Step 1: normalise OCR noise → uppercase → collapse whitespace
  const text = cleanOCRText(ocrText);

  // Step 2: collect ALL dates from the whole text with context labels
  const allEntries = [];

  // 2a: scan for EXPIRY keywords first
  for (const kw of KEYWORDS) {
    let idx = 0;
    while (true) {
      const pos = text.indexOf(kw, idx);
      if (pos === -1) break;
      // Kata kunci pendek (ED, BB, EXP…) tidak boleh berada di tengah kata (mis. "MANUFACTURED")
      if (kw.length <= 3 && pos > 0 && /[A-Z]/.test(text[pos - 1])) { idx = pos + 1; continue; }
      // Look in KW_WINDOW chars after the keyword, and up to 25 chars before it
      // (some labels appear as "15/06/2026 EXP")
      const start = Math.max(0, pos - 25);
      const slice = text.slice(start, pos + kw.length + KW_WINDOW);
      for (const pattern of DATE_PATTERNS) {
        pattern.regex.lastIndex = 0;
        let m;
        while ((m = pattern.regex.exec(slice)) !== null) {
          const e = buildDateEntry(m, pattern, kw, 'expiry');
          if (e) {
            e.afterKw = m.index >= (pos - start);   // tanggal setelah kata EXP = lebih meyakinkan
            allEntries.push(e);
          }
        }
      }
      idx = pos + 1;
    }
  }

  // 2b: scan for PRODUCTION keywords — mark those dates so we can exclude them
  const prodDateKeys = new Set();
  for (const kw of PROD_KEYWORDS) {
    let idx = 0;
    while (true) {
      const pos = text.indexOf(kw, idx);
      if (pos === -1) break;
      const start = Math.max(0, pos - 25);
      // Potong jendela di kata kunci EXP berikutnya, supaya tanggal EXP
      // yang ada tepat setelah "MFG ..." tidak ikut dianggap tanggal produksi.
      let tail = text.slice(pos + kw.length, pos + kw.length + KW_WINDOW);
      const cut = tail.search(EXPIRY_CUT_RE);
      if (cut !== -1) tail = tail.slice(0, cut);
      // Kalau 25 karakter sebelum MFG memuat kata EXP, tanggal di situ milik EXP — abaikan.
      let head = text.slice(start, pos);
      if (EXPIRY_CUT_RE.test(head)) head = '';
      const slice = head + text.slice(pos, pos + kw.length) + tail;
      for (const pattern of DATE_PATTERNS) {
        pattern.regex.lastIndex = 0;
        let m;
        while ((m = pattern.regex.exec(slice)) !== null) {
          const e = buildDateEntry(m, pattern, kw, 'production');
          if (e) prodDateKeys.add(e.normalizedDate);
        }
      }
      idx = pos + 1;
    }
  }

  // 2c: remove any expiry entry whose date was also claimed by a production keyword
  // (production keyword wins — the date is ambiguous at best)
  const expiryEntries = allEntries.filter(
    e => e.type === 'expiry' && !prodDateKeys.has(e.normalizedDate)
  );

  // Step 3: if we have confirmed expiry dates, pick the best and return 'certain'
  if (expiryEntries.length > 0) {
    expiryEntries.sort((a, b) => scoreEntry(b) - scoreEntry(a) || b.dateObject - a.dateObject);
    const best = expiryEntries[0];
    return {
      type: 'certain',
      extraction: {
        keyword:        best.keyword,
        rawMatch:       best.rawMatch,
        normalizedDate: best.normalizedDate,
        displayDate:    best.displayDate,
        dateObject:     best.dateObject,
        patternName:    best.patternName,
        afterKw:        best.afterKw,
      },
      prodKeys: Array.from(prodDateKeys),
    };
  }

  // Step 4: no expiry keyword found — scan full text for all dates
  const unlabelled = [];
  for (const pattern of DATE_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let m;
    while ((m = pattern.regex.exec(text)) !== null) {
      const e = buildDateEntry(m, pattern, null, 'unlabelled');
      if (!e) continue;
      // Skip if this date was tagged by a production keyword
      if (prodDateKeys.has(e.normalizedDate)) continue;
      unlabelled.push(e);
    }
  }

  if (unlabelled.length === 0) return null;

  // Deduplicate
  const unique = dedupeEntries(unlabelled);
  unique.sort((a, b) => scoreEntry(b) - scoreEntry(a) || b.dateObject - a.dateObject);

  // Step 5: single unlabelled date → return 'certain' (nothing to disambiguate)
  if (unique.length === 1) {
    const e = unique[0];
    return {
      type: 'certain',
      extraction: {
        keyword:        null,
        rawMatch:       e.rawMatch,
        normalizedDate: e.normalizedDate,
        displayDate:    e.displayDate,
        dateObject:     e.dateObject,
        patternName:    e.patternName,
      },
      prodKeys: Array.from(prodDateKeys),
    };
  }

  // Step 6: multiple unlabelled dates → ask user to confirm
  return {
    type: 'confirm',
    prodKeys: Array.from(prodDateKeys),
    candidates: unique.slice(0, 6).map(e => ({
      normalizedDate: e.normalizedDate,
      displayDate:    e.displayDate,
      dateObject:     e.dateObject,
      patternName:    e.patternName,
      rawMatch:       e.rawMatch,
    })),
  };
}

/* ============================================================
   RESULT RENDERING
   ============================================================ */

/**
 * Show exactly one result panel, hide all others.
 * which: 'found' | 'confirm' | 'not-found' | 'error' | 'none'
 */
function showResultPanels(which) {
  ['result-found', 'result-confirm', 'result-not-found', 'result-error'].forEach(id => {
    // 'none' hides all; otherwise show only the matching panel
    const shouldHide = (which === 'none') || (id !== which);
    $(id).classList.toggle('hidden', shouldHide);
  });
}

/**
 * Populate and show the "found" panel.
 * extraction: { keyword, displayDate, normalizedDate, dateObject, patternName }
 */
function showFoundPanel(extraction) {
  const { keyword, displayDate, dateObject, patternName } = extraction;

  // Display date — use displayDate which is correctly MM/YYYY for month-only patterns
  $('result-date').textContent    = displayDate || extraction.normalizedDate;
  $('result-keyword').textContent = keyword || '— (tidak ada label)';
  $('result-pattern').textContent = patternName || '—';

  // Days remaining calculation
  const { days, isMonthOnly } = computeDaysRemaining(dateObject, patternName);
  const daysEl = $('result-days');
  const daysText = formatDaysRemaining(days, isMonthOnly);
  daysEl.textContent = daysText;
  if (days > 30)       daysEl.className = 'result-value days-value valid';
  else if (days > 0)   daysEl.className = 'result-value days-value expiring';
  else                 daysEl.className = 'result-value days-value expired';

  // Status block — prominent KEDALUWARSA / BELUM KEDALUWARSA
  const statusWrap = $('result-status-wrap');
  const isExpired  = days < 0;
  // For month-only: same month = not expired yet
  const isSameMonth = isMonthOnly && days === 0;

  if (!isExpired || isSameMonth) {
    statusWrap.innerHTML = `
      <div class="status-block valid">
        <span class="status-icon">✅</span>
        <span class="status-text">BELUM KEDALUWARSA</span>
      </div>`;
  } else {
    statusWrap.innerHTML = `
      <div class="status-block expired">
        <span class="status-icon">❌</span>
        <span class="status-text">KEDALUWARSA</span>
      </div>`;
  }

  showResultPanels('result-found');
}

/**
 * Build and show the confirmation panel with clickable date buttons.
 */
function showConfirmPanel(candidates) {
  const listEl = $('confirm-candidates');
  listEl.innerHTML = '';

  candidates.forEach(c => {
    const btn = document.createElement('button');
    btn.className = 'confirm-btn';

    const { days, isMonthOnly } = computeDaysRemaining(c.dateObject, c.patternName);
    const isExpired = days < 0 && !(isMonthOnly && days === 0);
    const daysText  = formatDaysRemaining(days, isMonthOnly);
    const displayD  = c.displayDate || c.normalizedDate;

    btn.innerHTML = `
      <span class="cdate">${displayD}</span>
      <span class="cmeta">
        <span class="ctag">${isExpired ? '⚠️ Sudah lewat' : '📦 Aktif'}</span><br>
        ${daysText}<br>
        <span style="font-size:0.68rem;opacity:0.7">${c.patternName}</span>
      </span>`;

    btn.addEventListener('click', () => {
      showFoundPanel({
        keyword:        null,
        displayDate:    c.displayDate,
        normalizedDate: c.normalizedDate,
        dateObject:     c.dateObject,
        patternName:    c.patternName,
      });
    });

    listEl.appendChild(btn);
  });

  showResultPanels('result-confirm');
}

/**
 * Main render dispatcher.
 * Receives { result, variantLabel } from runMultiPassOCR.
 * result: { type: 'certain', extraction } | { type: 'confirm', candidates } | null
 */
function showCropInResult() {
  const img  = $('result-crop-img');
  const wrap = $('result-crop-wrap');
  if (!img || !wrap) return;
  if (state.cropDataURL) { img.src = state.cropDataURL; wrap.classList.remove('hidden'); }
  else                   { wrap.classList.add('hidden'); }
}

function showOcrDebug(texts) {
  const box = $('ocr-debug');
  const pre = $('ocr-debug-text');
  if (!box || !pre) return;
  if (!texts || !texts.length) { box.classList.add('hidden'); return; }
  pre.textContent = texts
    .map(t => `[${t.label}]\n${(t.text || '').trim() || '(kosong)'}`)
    .join('\n\n');
  box.classList.remove('hidden');
}

function renderResult({ result, variantLabel, texts }) {
  progressWrap.classList.add('hidden');

  // Foto crop SELALU ditampilkan (berhasil maupun gagal), plus teks mentah OCR untuk diagnosa
  showCropInResult();
  showOcrDebug(texts);

  // Show which preprocessing variant produced the best result
  const srcWrap = $('result-source');
  const srcName = $('result-source-name');
  if (srcWrap && srcName && variantLabel) {
    srcName.textContent = variantLabel;
    srcWrap.classList.remove('hidden');
  } else if (srcWrap) {
    srcWrap.classList.add('hidden');
  }

  if (!result) {
    showResultPanels('result-not-found');
    return;
  }

  if (result.type === 'certain') {
    showFoundPanel(result.extraction);
    return;
  }

  if (result.type === 'confirm') {
    showConfirmPanel(result.candidates);
    return;
  }

  showResultPanels('result-not-found');
}

/* ============================================================
   RESET
   ============================================================ */
function resetAll() {
  state.originalFile    = null;
  state.originalDataURL = null;
  state.cropDataURL     = null;
  state.useCrop         = false;

  crop.drawing   = false;
  crop.confirmed = false;
  crop.img       = null;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;

  // Clear canvases
  [cropCanvas, cropResultCanvas].forEach(c => {
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
  });

  scanPreviewImg.src = '';
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  progressWrap.classList.add('hidden');
  $('variant-progress-list').classList.add('hidden');
  $('result-source')?.classList.add('hidden');
  $('result-crop-wrap')?.classList.add('hidden');
  $('ocr-debug')?.classList.add('hidden');
  showResultPanels('none');
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');
  btnScan.disabled = false;
}

/* ============================================================
   INIT
   ============================================================ */
showOnly('upload');

/**
 * ED Scanner — app.js
 * Upload → Crop (wajib) → /api/scan (Gemini Vision) → Validasi → Hitung masa berlaku
 * Cadangan (hanya jika API gagal): Tesseract.js 1× proses, dimuat saat dibutuhkan.
 * Mesin tanggal & perhitungan ada di date-parser.js (dimuat lebih dulu).
 */

'use strict';

/* ============================================================
   STATE
   ============================================================ */
const state = {
  originalFile: null,       // File object from input
  originalDataURL: null,    // Data URL of original image
  cropDataURL: null,        // Data URL of cropped region (null = use original)
  useCrop: false,           // Whether user chose cropped version
};

/* ============================================================
   DOM REFERENCES
   ============================================================ */
const $ = id => document.getElementById(id);

const sections = {
  upload:  $('upload-section'),
  crop:    $('crop-section'),
  scan:    $('scan-section'),
  result:  $('result-section'),
};

const fileInput        = $('file-input');
const cropCanvas       = $('crop-canvas');
const cropResultCanvas = $('crop-result-canvas');
const cropPreviewWrap  = $('crop-preview-wrap');
const btnUseCrop       = $('btn-use-crop');
const btnRedoCrop      = $('btn-redo-crop');
const btnChangePhoto   = $('btn-change-photo');
const scanPreviewImg   = $('scan-preview-img');
const progressWrap     = $('progress-wrap');
const progressText     = $('progress-text');
const progressBar      = $('progress-bar');
const btnScan          = $('btn-scan');
const btnBackCrop      = $('btn-back-crop');
const btnScanAgain     = $('btn-scan-again');

/* ============================================================
   SECTION VISIBILITY HELPERS
   ============================================================ */
function showOnly(sectionKey) {
  Object.keys(sections).forEach(k => {
    sections[k].classList.toggle('hidden', k !== sectionKey);
  });
}

/* ============================================================
   SECTION 1 — IMAGE UPLOAD
   ============================================================ */
fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  state.originalFile = file;

  const reader = new FileReader();
  reader.onload = (ev) => {
    state.originalDataURL = ev.target.result;
    state.cropDataURL = null;
    state.useCrop = false;
    initCropSection(ev.target.result);
    showOnly('crop');
  };
  reader.readAsDataURL(file);
});

btnChangePhoto.addEventListener('click', () => {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
});

/* ============================================================
   SECTION 2 — INTERACTIVE CROP
   ============================================================ */

// --- Crop state ---
const crop = {
  img: null,         // HTMLImageElement (original)
  scale: 1,          // canvas display scale vs natural image size
  drawing: false,
  confirmed: false,
  startX: 0, startY: 0,
  endX: 0, endY: 0,
};

const cropNote = () => $('crop-required-note');

function initCropSection(dataURL) {
  // Reset crop state
  crop.drawing = false;
  crop.confirmed = false;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;
  btnUseCrop.disabled = true;
  cropNote()?.classList.remove('hidden');
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');

  const img = new Image();
  img.onload = () => {
    crop.img = img;

    // Size the canvas to fit within 580px wide (parent card width)
    const maxW = Math.min(580, img.naturalWidth);
    const maxH = Math.min(420, img.naturalHeight);
    const scaleW = maxW / img.naturalWidth;
    const scaleH = maxH / img.naturalHeight;
    crop.scale = Math.min(scaleW, scaleH, 1);

    cropCanvas.width  = Math.round(img.naturalWidth  * crop.scale);
    cropCanvas.height = Math.round(img.naturalHeight * crop.scale);

    drawCropCanvas();
  };
  img.src = dataURL;
}

function drawCropCanvas(selRect) {
  const ctx = cropCanvas.getContext('2d');
  ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
  ctx.drawImage(crop.img, 0, 0, cropCanvas.width, cropCanvas.height);

  if (selRect) {
    const { x, y, w, h } = selRect;
    // Dark overlay outside selection
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);

    // Clear selection area (restore image)
    ctx.clearRect(x, y, w, h);
    ctx.drawImage(crop.img,
      x / crop.scale, y / crop.scale, w / crop.scale, h / crop.scale,
      x, y, w, h
    );

    // Selection border
    ctx.strokeStyle = '#1a56db';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // Corner handles
    drawHandles(ctx, x, y, w, h);
  }
}

function drawHandles(ctx, x, y, w, h) {
  const hs = 7; // handle size
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#1a56db';
  ctx.lineWidth = 1.5;
  const corners = [
    [x, y], [x + w, y], [x, y + h], [x + w, y + h]
  ];
  corners.forEach(([cx, cy]) => {
    ctx.fillRect(cx - hs/2, cy - hs/2, hs, hs);
    ctx.strokeRect(cx - hs/2, cy - hs/2, hs, hs);
  });
}

function getNormRect() {
  const x = Math.min(crop.startX, crop.endX);
  const y = Math.min(crop.startY, crop.endY);
  const w = Math.abs(crop.endX - crop.startX);
  const h = Math.abs(crop.endY - crop.startY);
  return { x, y, w, h };
}

function getCanvasPos(e) {
  const rect = cropCanvas.getBoundingClientRect();
  const scaleX = cropCanvas.width  / rect.width;
  const scaleY = cropCanvas.height / rect.height;
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top)  * scaleY,
  };
}

// Mouse events
cropCanvas.addEventListener('mousedown', onDragStart);
cropCanvas.addEventListener('mousemove', onDragMove);
cropCanvas.addEventListener('mouseup',   onDragEnd);
cropCanvas.addEventListener('mouseleave', onDragEnd);

// Touch events
cropCanvas.addEventListener('touchstart', (e) => { e.preventDefault(); onDragStart(e); }, { passive: false });
cropCanvas.addEventListener('touchmove',  (e) => { e.preventDefault(); onDragMove(e);  }, { passive: false });
cropCanvas.addEventListener('touchend',   (e) => { e.preventDefault(); onDragEnd(e);   }, { passive: false });

function onDragStart(e) {
  if (crop.confirmed) return;
  crop.drawing = true;
  const pos = getCanvasPos(e);
  crop.startX = pos.x;
  crop.startY = pos.y;
  crop.endX = pos.x;
  crop.endY = pos.y;
}

function onDragMove(e) {
  if (!crop.drawing || crop.confirmed) return;
  const pos = getCanvasPos(e);
  crop.endX = pos.x;
  crop.endY = pos.y;
  const r = getNormRect();
  if (r.w > 5 && r.h > 5) {
    drawCropCanvas(r);
  }
}

function onDragEnd(e) {
  if (!crop.drawing) return;
  crop.drawing = false;
  const r = getNormRect();
  if (r.w > 10 && r.h > 10) {
    drawCropCanvas(r);
    btnUseCrop.disabled = false;
    cropNote()?.classList.add('hidden');
  } else {
    // Too small — redraw clean
    drawCropCanvas();
    btnUseCrop.disabled = true;
    cropNote()?.classList.remove('hidden');
  }
}

// "Gunakan Area Ini" — extract cropped region
btnUseCrop.addEventListener('click', () => {
  const r = getNormRect();
  if (r.w <= 0 || r.h <= 0) return;

  // Draw cropped region to result canvas (at natural resolution for best OCR)
  const srcX = r.x / crop.scale;
  const srcY = r.y / crop.scale;
  const srcW = r.w / crop.scale;
  const srcH = r.h / crop.scale;

  cropResultCanvas.width  = srcW;
  cropResultCanvas.height = srcH;
  const ctx = cropResultCanvas.getContext('2d');
  ctx.drawImage(crop.img, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);

  state.cropDataURL = cropResultCanvas.toDataURL('image/png');
  state.useCrop = true;
  crop.confirmed = true;

  cropPreviewWrap.classList.remove('hidden');
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.remove('hidden');

  // Advance to scan section
  prepareScanSection(state.cropDataURL);
  showOnly('scan');
});

// "Ulangi Crop"
btnRedoCrop.addEventListener('click', () => {
  crop.confirmed = false;
  state.cropDataURL = null;
  state.useCrop = false;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');
  drawCropCanvas();
  cropNote()?.classList.remove('hidden');
  showOnly('crop');
});

/* ============================================================
   SECTION 3 — SCAN CONFIRMATION
   ============================================================ */
function prepareScanSection(dataURL) {
  scanPreviewImg.src = dataURL;
  progressWrap.classList.add('hidden');
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  btnScan.disabled = false;
  showResultPanels('none');
}

btnBackCrop.addEventListener('click', () => {
  showOnly('crop');
});


/* ============================================================
   SCAN — Gemini Vision lewat /api/scan (utama), Tesseract (cadangan)
   ============================================================ */
const API_URL        = '/api/scan';
const API_TIMEOUT_MS = 35000;
const UPLOAD_MAX_SIDE = 1600;          // sisi terpanjang gambar yang dikirim
const UPLOAD_MAX_BYTES = 2.5 * 1024 * 1024;

/** Perkecil (tidak pernah diperbesar) + JPEG → hanya area crop yang dikirim, biasanya < 300 KB. */
async function buildUploadPayload(dataURL) {
  const img = await loadImage(dataURL);
  const s = Math.min(1, UPLOAD_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width  = Math.max(1, Math.round(img.naturalWidth * s));
  c.height = Math.max(1, Math.round(img.naturalHeight * s));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  let q = 0.92, out = c.toDataURL('image/jpeg', q);
  while (out.length * 0.75 > UPLOAD_MAX_BYTES && q > 0.5) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
  return { mime: 'image/jpeg', data: out.split(',')[1] };
}

async function callScanAPI(payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: payload.data, mime: payload.mime }),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.error) {
      const e = new Error((json && json.error) || `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    return json;
  } finally { clearTimeout(timer); }
}

/** Progres "merayap" selama menunggu API (tidak ada progres nyata dari server). */
function creepProgress(from, to, text) {
  let p = from; setProgress(p, text);
  const id = setInterval(() => { p = Math.min(to, p + (to - p) * 0.08); setProgress(Math.round(p), text); }, 400);
  return () => clearInterval(id);
}

btnScan.addEventListener('click', async () => {
  // Crop wajib: tanpa area crop, scan tidak boleh jalan
  if (!state.cropDataURL) { showOnly('crop'); return; }
  btnScan.disabled = true;
  progressWrap.classList.remove('hidden');
  showResultPanels('none');

  try {
    setProgress(8, 'Menyiapkan gambar…');
    const payload = await buildUploadPayload(state.cropDataURL);

    let result = null, apiError = null;
    const stop = creepProgress(20, 92, 'Menganalisis gambar dengan Gemini Vision…');
    try { result = await callScanAPI(payload); }
    catch (e) { apiError = e; }
    finally { stop(); }

    if (result) {                       // hasil Gemini adalah penentu — Tesseract tidak ikut campur
      setProgress(100, 'Selesai!');
      renderGemini(result);
      showOnly('result');
      return;
    }

    if (apiError && (apiError.status === 400 || apiError.status === 413)) {
      throw apiError;                   // gambar bermasalah, mode cadangan tidak akan membantu
    }

    // Gemini tidak tersedia (jaringan / server / kuota / belum dikonfigurasi) → cadangan
    console.warn('Gemini gagal, memakai cadangan Tesseract:', apiError);
    const stop2 = creepProgress(30, 92, 'Gemini tidak tersedia — memakai mode cadangan (Tesseract)…');
    let text = '';
    try { text = await runTesseractFallback(state.cropDataURL); } finally { stop2(); }
    setProgress(100, 'Selesai (mode cadangan)');
    renderFallback(text);
    showOnly('result');

  } catch (err) {
    console.error('Scan error:', err);
    progressWrap.classList.add('hidden');
    showCropInResult();
    showOcrDebug(null);
    showResultPanels('result-error');
    showOnly('result');
  } finally {
    btnScan.disabled = false;
  }
});

/* ---------- Cadangan: Tesseract.js, 1 proses, dimuat hanya saat dibutuhkan ---------- */
let tesseractLoading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  if (!tesseractLoading) {
    tesseractLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = resolve;
      s.onerror = () => { tesseractLoading = null; reject(new Error('Tesseract.js gagal dimuat')); };
      document.head.appendChild(s);
    });
  }
  return tesseractLoading;
}

async function runTesseractFallback(dataURL) {
  await loadTesseract();
  const img = await loadImage(dataURL);
  const scale = Math.max(2, Math.min(6, 1400 / img.naturalWidth));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const pad = Math.round(Math.max(14, h * 0.12));
  const c = document.createElement('canvas');
  c.width = w + 2 * pad; c.height = h + 2 * pad;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, pad, pad, w, h);

  const worker = await Tesseract.createWorker('eng');
  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/.-:, ',
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    const { data } = await worker.recognize(c);
    return data.text || '';
  } finally { await worker.terminate(); }
}

btnScanAgain.addEventListener('click', () => {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
});

// Retry: go back to crop section with the existing photo
function goBackToCrop() {
  showResultPanels('none');
  progressWrap.classList.add('hidden');
  btnScan.disabled = false;
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  clearManualInput();
  showOnly('crop');
}

// Retry: start fresh — go back to upload
function goBackToUpload() {
  resetAll();
  showOnly('upload');
  fileInput.value = '';
}

$('btn-retry-crop').addEventListener('click', goBackToCrop);
$('btn-retry-upload').addEventListener('click', goBackToUpload);
$('btn-retry-crop-err').addEventListener('click', goBackToCrop);
$('btn-retry-upload-err').addEventListener('click', goBackToUpload);
$('btn-confirm-crop').addEventListener('click', goBackToCrop);
$('btn-confirm-upload').addEventListener('click', goBackToUpload);

function clearManualInput() {
  const inp = $('manual-date-input');
  const err = $('manual-date-error');
  if (inp) inp.value = '';
  if (err) err.classList.add('hidden');
}

/* ----------------------------------------------------------
   Manual date input handler
   Accepts: MM/YYYY  |  DD/MM/YYYY  |  MM-YYYY  |  DD-MM-YYYY
   ---------------------------------------------------------- */
function parseManualDate(raw) {
  const s = raw.trim().replace(/\s+/g, '');

  // DD/MM/YYYY or DD-MM-YYYY
  let m = s.match(/^(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](20\d{2}|19\d{2})$/);
  if (m) {
    const parsed = { d: +m[1], mo: +m[2], y: +m[3] };
    const dt = toDateObject(parsed);
    if (dt) return { parsed, dateObject: dt, patternName: 'DD/MM/YYYY',
                     displayDate: formatDisplayDate(parsed, 'DD/MM/YYYY'),
                     normalizedDate: normalizeDate(parsed) };
  }

  // MM/YYYY or MM-YYYY
  m = s.match(/^(0?[1-9]|1[0-2])[\/\-](20\d{2}|19\d{2})$/);
  if (m) {
    const parsed = { d: 1, mo: +m[1], y: +m[2] };
    const dt = toDateObject(parsed);
    if (dt) return { parsed, dateObject: dt, patternName: 'MM/YYYY',
                     displayDate: formatDisplayDate(parsed, 'MM/YYYY'),
                     normalizedDate: normalizeDate(parsed) };
  }

  // Format lain (21 FEB 2029, 21-FEB-29, FEB 2029, dll.) → pakai mesin pembaca yang sama
  const ex = extractExpiryDate('EXP ' + raw.trim());
  if (ex && ex.type === 'certain') {
    const e = ex.extraction;
    return { parsed: null, dateObject: e.dateObject, patternName: e.patternName,
             displayDate: e.displayDate, normalizedDate: e.normalizedDate };
  }
  return null;
}

$('btn-manual-submit').addEventListener('click', () => {
  const raw   = $('manual-date-input').value;
  const errEl = $('manual-date-error');
  const result = parseManualDate(raw);
  if (!result) {
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  showFoundPanel({
    keyword:        'Input Manual',
    displayDate:    result.displayDate,
    normalizedDate: result.normalizedDate,
    dateObject:     result.dateObject,
    patternName:    result.patternName,
  });
  showOnly('result');
});

// Allow Enter key in the manual input field
$('manual-date-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-manual-submit').click();
});

/* ============================================================
   IMAGE HELPERS
   ============================================================ */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/* ============================================================
   PROGRESS HELPER
   ============================================================ */
function setProgress(pct, text) {
  progressBar.style.width = pct + '%';
  progressText.textContent = text;
}

/* ============================================================
   RESULT RENDERING
   ============================================================ */

/**
 * Show exactly one result panel, hide all others.
 * which: 'found' | 'confirm' | 'not-found' | 'error' | 'none'
 */
function showResultPanels(which) {
  ['result-found', 'result-confirm', 'result-not-found', 'result-error'].forEach(id => {
    // 'none' hides all; otherwise show only the matching panel
    const shouldHide = (which === 'none') || (id !== which);
    $(id).classList.toggle('hidden', shouldHide);
  });
}

/**
 * Populate and show the "found" panel.
 * extraction: { keyword, displayDate, normalizedDate, dateObject, patternName }
 */
function showFoundPanel(extraction) {
  const { keyword, displayDate, dateObject, patternName } = extraction;

  // Display date — use displayDate which is correctly MM/YYYY for month-only patterns
  $('result-date').textContent    = displayDate || extraction.normalizedDate;
  $('result-keyword').textContent = keyword || '— (tidak ada label)';
  $('result-pattern').textContent = patternName || '—';

  // Info tambahan dari Gemini (tidak ada untuk input manual / pilihan konfirmasi)
  const ex = extraction.extra || {};
  const setOpt = (rowId, valId, text) => {
    const row = $(rowId); if (!row) return;
    if (text) { $(valId).textContent = text; row.classList.remove('hidden'); }
    else row.classList.add('hidden');
  };
  setOpt('row-mfg', 'result-mfg', ex.mfg);
  setOpt('row-raw', 'result-raw', ex.raw);
  setOpt('row-confidence', 'result-confidence', ex.confidence);
  const warn = $('result-warning');
  if (warn) {
    if (ex.warning) { warn.textContent = ex.warning; warn.classList.remove('hidden'); }
    else warn.classList.add('hidden');
  }

  // Days remaining calculation
  const { days, isMonthOnly } = computeDaysRemaining(dateObject, patternName);
  const daysEl = $('result-days');
  const daysText = formatDaysRemaining(days, isMonthOnly);
  daysEl.textContent = daysText;
  if (days > 30)       daysEl.className = 'result-value days-value valid';
  else if (days > 0)   daysEl.className = 'result-value days-value expiring';
  else                 daysEl.className = 'result-value days-value expired';

  // Status block — prominent KEDALUWARSA / BELUM KEDALUWARSA
  const statusWrap = $('result-status-wrap');
  const isExpired  = days < 0;
  // For month-only: same month = not expired yet
  const isSameMonth = isMonthOnly && days === 0;

  if (!isExpired || isSameMonth) {
    statusWrap.innerHTML = `
      <div class="status-block valid">
        <span class="status-icon">✅</span>
        <span class="status-text">BELUM KEDALUWARSA</span>
      </div>`;
  } else {
    statusWrap.innerHTML = `
      <div class="status-block expired">
        <span class="status-icon">❌</span>
        <span class="status-text">KEDALUWARSA</span>
      </div>`;
  }

  showResultPanels('result-found');
}

/**
 * Build and show the confirmation panel with clickable date buttons.
 */
function showConfirmPanel(candidates) {
  const listEl = $('confirm-candidates');
  listEl.innerHTML = '';

  candidates.forEach(c => {
    const btn = document.createElement('button');
    btn.className = 'confirm-btn';

    const { days, isMonthOnly } = computeDaysRemaining(c.dateObject, c.patternName);
    const isExpired = days < 0 && !(isMonthOnly && days === 0);
    const daysText  = formatDaysRemaining(days, isMonthOnly);
    const displayD  = c.displayDate || c.normalizedDate;

     if (!isExpired || isSameMonth) {
    statusWrap.innerHTML = `
      <div class="status-block valid">
        <span class="status-icon">✅</span>
        <span class="status-text">BELUM KEDALUWARSA</span>
      </div>`;
  } else {
    statusWrap.innerHTML = `
      <div class="status-block expired">
        <span class="status-icon">❌</span>
        <span class="status-text">KEDALUWARSA</span>
      </div>`;
  }

    btn.addEventListener('click', () => {
      showFoundPanel({
        keyword:        null,
        displayDate:    c.displayDate,
        normalizedDate: c.normalizedDate,
        dateObject:     c.dateObject,
        patternName:    c.patternName,
      });
    });

    listEl.appendChild(btn);
  });

  showResultPanels('result-confirm');
}

/* ============================================================
   RENDER HASIL — Gemini & cadangan
   ============================================================ */
function showCropInResult() {
  const img  = $('result-crop-img');
  const wrap = $('result-crop-wrap');
  if (!img || !wrap) return;
  if (state.cropDataURL) { img.src = state.cropDataURL; wrap.classList.remove('hidden'); }
  else                   { wrap.classList.add('hidden'); }
}

function showOcrDebug(texts) {
  const box = $('ocr-debug');
  const pre = $('ocr-debug-text');
  if (!box || !pre) return;
  if (!texts || !texts.length) { box.classList.add('hidden'); return; }
  pre.textContent = texts.map(t => `[${t.label}]\n${(t.text || '').trim() || '(kosong)'}`).join('\n\n');
  box.classList.remove('hidden');
}

function setSourceLabel(text) {
  const wrap = $('result-source'), name = $('result-source-name');
  if (!wrap || !name) return;
  if (text) { name.textContent = text; wrap.classList.remove('hidden'); }
  else wrap.classList.add('hidden');
}

/** Panel "tidak terbaca": alasan + teks yang sempat terbaca + opsi unggah ulang / input manual. */
function showNotFound(reason, partial) {
  const msg = $('not-found-msg'), part = $('not-found-partial');
  if (msg) {
    msg.textContent = '⚠️ ' + (reason || 'Tanggal kedaluwarsa tidak dapat dipastikan.') +
      ' Unggah foto yang lebih jelas atau masukkan tanggal secara manual.';
  }
  if (part) {
    if (partial) { part.textContent = 'Terbaca sebagian: ' + partial; part.classList.remove('hidden'); }
    else part.classList.add('hidden');
  }
  showResultPanels('result-not-found');
}

/** {date:'YYYY-MM-DD'|'YYYY-MM', precision, label, raw} → objek ekstraksi (divalidasi ulang di sini). */
function toExtraction(d) {
  if (!d || typeof d.date !== 'string') return null;
  const [y, mo, day] = d.date.split('-').map(Number);
  const isMonth = d.precision === 'month';
  const parsed = { y, mo, d: isMonth ? 1 : day };
  const dateObject = toDateObject(parsed);        // tolak tanggal yang tidak ada di kalender
  if (!dateObject) return null;
  const patternName = isMonth ? 'MM/YYYY' : 'DD/MM/YYYY';
  return {
    keyword: d.label || null,
    displayDate: formatDisplayDate(parsed, patternName),
    normalizedDate: normalizeDate(parsed),
    dateObject, patternName,
  };
}

const CONFIDENCE_TEXT = { high: 'Tinggi', medium: 'Sedang', low: 'Rendah' };

function renderGemini(r) {
  progressWrap.classList.add('hidden');
  showCropInResult();
  showOcrDebug([{ label: 'Teks terbaca Gemini', text: r.rawText }]);
  setSourceLabel('Gemini Vision');

  if (r.status === 'ok') {
    const ex = toExtraction(r.expiry);
    if (!ex) return showNotFound('Tanggal dari server tidak valid.', r.expiry && r.expiry.raw);
    const mfg = toExtraction(r.manufacture);
    ex.extra = {
      mfg: mfg ? mfg.displayDate : null,
      raw: (r.expiry && r.expiry.raw) || null,
      confidence: CONFIDENCE_TEXT[r.confidence] || null,
      warning: r.confidence === 'medium'
        ? 'Keyakinan sedang' + (r.qualityIssue ? ` (${r.qualityIssue})` : '') + ' — cocokkan tanggal di atas dengan foto, atau foto ulang dengan lebih jelas.'
        : null,
    };
    return showFoundPanel(ex);
  }

  if (r.status === 'confirm') {
    const list = (r.candidates || []).map(toExtraction).filter(Boolean);
    if (list.length) {
      const intro = $('confirm-intro');
      if (intro) intro.innerHTML = `🤔 ${r.reason || 'Format tanggal ambigu.'}<br>Tercetak: <strong></strong>. Pilih tafsiran yang benar:`;
      if (intro) intro.querySelector('strong').textContent = (r.expiry && r.expiry.raw) || '—';
      return showConfirmPanel(list);
    }
  }
  // not_found | unreadable | inconsistent | confirm tanpa kandidat valid
  showNotFound(r.reason, r.partial);
}

function renderFallback(text) {
  progressWrap.classList.add('hidden');
  showCropInResult();
  showOcrDebug([{ label: 'Teks terbaca Tesseract (cadangan)', text }]);
  setSourceLabel('Mode cadangan Tesseract — Gemini tidak tersedia');

  const ext = extractExpiryDate(text);
  let list = [];
  if (ext && ext.type === 'certain') list = [ext.extraction];
  else if (ext && ext.type === 'confirm') list = ext.candidates;

  if (!list.length) {
    return showNotFound('Tanggal tidak ditemukan. Crop tepat di tanggal ED dan gunakan senter');
  }
  // Hasil cadangan tidak dianggap pasti: pengguna harus memilih/mengonfirmasi sendiri
  const intro = $('confirm-intro');
  if (intro) intro.innerHTML = '🛟Scan Berhasil';
  showConfirmPanel(list);
}


/* ============================================================
   RESET
   ============================================================ */
function resetAll() {
  state.originalFile    = null;
  state.originalDataURL = null;
  state.cropDataURL     = null;
  state.useCrop         = false;

  crop.drawing   = false;
  crop.confirmed = false;
  crop.img       = null;
  crop.startX = crop.startY = crop.endX = crop.endY = 0;

  // Clear canvases
  [cropCanvas, cropResultCanvas].forEach(c => {
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
  });

  scanPreviewImg.src = '';
  progressBar.style.width = '0%';
  progressText.textContent = 'Memproses…';
  progressWrap.classList.add('hidden');
  $('result-source')?.classList.add('hidden');
  $('result-crop-wrap')?.classList.add('hidden');
  $('ocr-debug')?.classList.add('hidden');
  showResultPanels('none');
  btnUseCrop.disabled = true;
  btnRedoCrop.classList.add('hidden');
  cropPreviewWrap.classList.add('hidden');
  btnScan.disabled = false;
}

/* ============================================================
   INIT
   ============================================================ */
showOnly('upload');
