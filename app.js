/* ══════════════════════════════════════════
   Tracer-Vault — app.js  (v3)
   Bank BTN · Inventori Bal Uang
   ══════════════════════════════════════════

   Data model stok:
   {
     id:        "BAL-100K-<ts>" | "BAL-MIX-<ts>",
     denom:     100000          | 0  (0 = campuran),
     jumlah:    10,
     totalNilai: 100000000,     // untuk campuran
     totalLembar: 1000,         // untuk campuran
     komposisi: [{denom, lembar, nilai}], // hanya campuran
     label:     "Bal Campuran", // hanya campuran
     tanggal:   "2026-06-26",
     ket:       "Kiriman BI",
     createdAt: <ts>
   }

   Riwayat:
   { id, denom, qty, tipe, tanggal, ket, ts, totalNilai }

   1 bal = 10 gepok = 1.000 lembar
   Nilai 1 bal = denom × 1.000
══════════════════════════════════════════ */
'use strict';

// ═══════════════════════════════════════
// STATE
// ═══════════════════════════════════════
let stok    = JSON.parse(localStorage.getItem('tv_stok')    || '[]');
let riwayat = JSON.parse(localStorage.getItem('tv_riwayat') || '[]');

let activeDetailId = null;
let activeItem     = null;   // ref ke item yang sedang dibuka
let scanResult     = null;
let html5QrScanner = null;
let currentMode    = 'standard'; // 'standard' | 'custom'

// Denominasi standar BI
const DENOMS = [100000, 50000, 20000, 10000, 5000, 2000, 1000];

// ═══════════════════════════════════════
// PERSISTENCE
// ═══════════════════════════════════════
const saveStok    = () => localStorage.setItem('tv_stok',    JSON.stringify(stok));
const saveRiwayat = () => localStorage.setItem('tv_riwayat', JSON.stringify(riwayat));

// ═══════════════════════════════════════
// HELPERS FORMAT
// ═══════════════════════════════════════
function formatRupiah(n) {
  return 'Rp' + Number(n).toLocaleString('id-ID');
}
function formatRupiahSingkat(n) {
  n = Number(n) || 0;
  if (n >= 1_000_000_000) return 'Rp' + (n / 1_000_000_000).toFixed(1).replace('.0', '') + ' M';
  if (n >= 1_000_000)     return 'Rp' + (n / 1_000_000).toFixed(0) + ' Jt';
  return formatRupiah(n);
}
function nilaiSatuBal(denom) { return denom * 1000; }
function nilaiItem(item) {
  // Nilai total 1 bal (atau seluruh nilai untuk custom)
  if (item.denom === 0) return item.totalNilai || 0;
  return nilaiSatuBal(item.denom);
}
function generateId(denom) {
  const tag = denom === 0 ? 'MIX' : `${Math.round(denom / 1000)}K`;
  return `BAL-${tag}-${Date.now()}`;
}
function today() { return new Date().toISOString().slice(0, 10); }
function formatTanggal(d) {
  if (!d) return '-';
  const [y, m, dd] = d.split('-');
  const b = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
  return `${parseInt(dd)} ${b[parseInt(m) - 1]} ${y}`;
}
function denomLabel(item) {
  if (item.denom === 0) return item.label || 'Campuran';
  return formatRupiah(item.denom);
}

// ═══════════════════════════════════════
// TOAST
// ═══════════════════════════════════════
function showToast(msg, type = 'success') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast-base toast-${type}`;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.className = 'toast-base hidden'; }, 2800);
}

// ═══════════════════════════════════════
// TAB SWITCHING
// ═══════════════════════════════════════
const TAB_IDS = ['stok', 'tambah', 'riwayat'];

function switchTab(name) {
  TAB_IDS.forEach(id => {
    const panel = document.getElementById(`tab-${id}`);
    const sb    = document.getElementById(`sb-${id}`);
    const bn    = document.getElementById(`bn-${id}`);
    if (id === name) {
      panel.classList.remove('hidden');
      panel.style.animation = 'none';
      void panel.offsetWidth;
      panel.style.animation = '';
      sb?.classList.add('active');
      bn?.classList.add('active');
    } else {
      panel.classList.add('hidden');
      sb?.classList.remove('active');
      bn?.classList.remove('active');
    }
  });
  if (name === 'riwayat') updateLogCounters();
}

// ═══════════════════════════════════════
// MODALS
// ═══════════════════════════════════════
function openModal(id) {
  const el = document.getElementById(id);
  el.classList.add('open');
  const box = el.querySelector('.modal-box');
  if (box) { box.style.animation = 'none'; void box.offsetWidth; box.style.animation = ''; }
  if (id === 'modal-scan') startScanner();
}
function closeModal(id) { document.getElementById(id).classList.remove('open'); }
function closeModalOutside(e, id) {
  if (e.target === document.getElementById(id)) {
    if (id === 'modal-scan') stopScanner();
    closeModal(id);
  }
}
function closeScanModal() { stopScanner(); closeModal('modal-scan'); }

// ═══════════════════════════════════════
// HEADER STATS
// ═══════════════════════════════════════
function updateStats() {
  const todayStr = today();
  let totalBal = 0, totalNilai = 0;
  stok.forEach(s => {
    totalBal   += s.jumlah;
    totalNilai += s.jumlah * nilaiItem(s);
  });
  const masukH  = riwayat.filter(r => r.tipe === 'masuk'  && r.tanggal === todayStr).reduce((a, r) => a + r.qty, 0);
  const keluarH = riwayat.filter(r => r.tipe === 'keluar' && r.tanggal === todayStr).reduce((a, r) => a + r.qty, 0);

  setEl('stat-total-bal', totalBal.toLocaleString('id-ID'));
  setEl('stat-nilai',     formatRupiahSingkat(totalNilai));
  setEl('stat-masuk',     masukH);
  setEl('stat-keluar',    keluarH);
}

function setEl(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ═══════════════════════════════════════
// LOG COUNTERS
// ═══════════════════════════════════════
function updateLogCounters() {
  const masukBal  = riwayat.filter(r => r.tipe === 'masuk').reduce((a, r) => a + r.qty, 0);
  const keluarBal = riwayat.filter(r => r.tipe === 'keluar').reduce((a, r) => a + r.qty, 0);
  const nilaiM    = riwayat.filter(r => r.tipe === 'masuk').reduce((a, r) => a + (r.totalNilai || r.qty * nilaiSatuBal(r.denom || 0)), 0);
  const nilaiK    = riwayat.filter(r => r.tipe === 'keluar').reduce((a, r) => a + (r.totalNilai || r.qty * nilaiSatuBal(r.denom || 0)), 0);
  const net       = masukBal - keluarBal;

  setEl('log-total-masuk',  masukBal);
  setEl('log-total-keluar', keluarBal);
  setEl('log-nilai-masuk',  formatRupiahSingkat(nilaiM));
  setEl('log-nilai-keluar', formatRupiahSingkat(nilaiK));
  setEl('log-total-log',    `${riwayat.length} transaksi`);

  const netEl = document.getElementById('log-net-flow');
  if (netEl) {
    netEl.textContent = (net >= 0 ? '+' : '') + net + ' bal';
    netEl.className   = `text-sm font-black ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
  }
}

// ═══════════════════════════════════════
// RENDER STOK
// ═══════════════════════════════════════
function renderStok() {
  const container = document.getElementById('stok-list');
  const fd = document.getElementById('filter-denom').value;
  let data = stok.slice().sort((a, b) => b.denom - a.denom);
  if (fd !== '') data = data.filter(i => String(i.denom) === fd);

  if (data.length === 0) {
    container.innerHTML = `
      <div class="empty-state animate-fade-up">
        <div class="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mb-4">
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.5"><path d="M20 7H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z"/><path d="M12 12h.01"/></svg>
        </div>
        <p class="text-sm font-semibold text-slate-400 mb-1">${fd !== '' ? 'Tidak ada stok untuk denominasi ini' : 'Belum ada stok terdaftar'}</p>
        <p class="text-xs text-slate-600 mb-4">Mulai daftarkan bal pertama Anda</p>
        ${fd === '' ? `<button onclick="switchTab('tambah')" class="px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-900 font-bold text-sm">+ Daftar Bal</button>` : ''}
      </div>`;
    return;
  }

  container.innerHTML = data.map((item, idx) => {
    const nilai     = item.jumlah * nilaiItem(item);
    const nilaiSatu = nilaiItem(item);
    const isMix     = item.denom === 0;
    let cardClass = '', badge = '';

    if (item.jumlah === 0) {
      cardClass = 'zero';
      badge = `<span class="stok-badge-zero"><span class="pulse-dot red"></span>Habis</span>`;
    } else if (item.jumlah <= 2) {
      cardClass = 'low';
      badge = `<span class="stok-badge-low"><span class="pulse-dot yellow"></span>${item.jumlah} bal</span>`;
    } else {
      badge = `<span class="stok-badge-ok"><span class="pulse-dot green"></span>${item.jumlah} bal</span>`;
    }

    const denomDisplay = isMix
      ? `<span class="text-base font-black text-amber-300">${item.label || 'Campuran'}</span><span class="ml-2 text-[10px] text-amber-600 font-semibold uppercase tracking-wider">Mix</span>`
      : `<span class="text-xl font-black text-white tracking-tight">${formatRupiah(item.denom)}</span>`;

    const lembarInfo = isMix
      ? `<p class="text-[9px] text-slate-600 mt-0.5">${(item.totalLembar || 0).toLocaleString('id-ID')} lembar</p>`
      : '';

    return `
    <div class="stok-card ${cardClass} animate-fade-up" style="animation-delay:${idx * 0.04}s" onclick="openDetail('${item.id}')">
      <div class="flex items-start justify-between mb-3">
        <div>
          <p class="text-[10px] font-semibold tracking-widest uppercase text-slate-600 mb-0.5">${isMix ? 'Bal Campuran' : 'Denominasi'}</p>
          ${denomDisplay}
          ${lembarInfo}
        </div>
        ${badge}
      </div>
      <div class="grid grid-cols-3 gap-2 mb-3">
        <div class="bg-slate-800/60 rounded-xl p-2.5">
          <p class="text-[9px] uppercase tracking-widest text-slate-600 mb-0.5">Stok</p>
          <p class="text-base font-black text-white">${item.jumlah}<span class="text-xs font-medium text-slate-500 ml-0.5">bal</span></p>
        </div>
        <div class="bg-slate-800/60 rounded-xl p-2.5">
          <p class="text-[9px] uppercase tracking-widest text-slate-600 mb-0.5">Nilai/Bal</p>
          <p class="text-sm font-bold text-slate-300">${formatRupiahSingkat(nilaiSatu)}</p>
        </div>
        <div class="bg-slate-800/60 rounded-xl p-2.5">
          <p class="text-[9px] uppercase tracking-widest text-slate-600 mb-0.5">Tgl Masuk</p>
          <p class="text-xs font-semibold text-slate-400">${formatTanggal(item.tanggal)}</p>
        </div>
      </div>
      <div class="bg-amber-500/8 border border-amber-500/15 rounded-xl px-3 py-2 flex items-center justify-between mb-3">
        <div>
          <p class="text-[9px] uppercase tracking-widest text-amber-700 mb-0.5">Total Nilai Stok</p>
          <p class="text-base font-black text-amber-400">${formatRupiah(nilai)}</p>
        </div>
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#92400e" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><path d="M12 6v12M8 10h8M8 14h8"/></svg>
      </div>
      <div class="flex items-center justify-between">
        <p class="text-[9px] font-mono text-slate-700 truncate">${item.id}</p>
        <button onclick="event.stopPropagation();openDetail('${item.id}')" class="text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg hover:bg-emerald-500/20 transition-all flex items-center gap-1">
          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="5" height="5"/><rect x="16" y="3" width="5" height="5"/><rect x="3" y="16" width="5" height="5"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v-4"/></svg>
          Detail &amp; QR
        </button>
      </div>
    </div>`;
  }).join('');
}

// ═══════════════════════════════════════
// RENDER RIWAYAT
// ═══════════════════════════════════════
function renderRiwayat(data) {
  const container = document.getElementById('riwayat-list');
  const source    = data ?? riwayat.slice().sort((a, b) => b.ts - a.ts);

  if (riwayat.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mb-4">
          <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.5"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>
        </div>
        <p class="text-sm font-semibold text-slate-400 mb-1">Belum ada riwayat transaksi</p>
        <p class="text-xs text-slate-600">Scan QR atau tambah bal untuk mencatat transaksi</p>
      </div>`;
    updateLogCounters(); return;
  }
  if (source.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="w-14 h-14 rounded-2xl bg-slate-800 flex items-center justify-center mb-3">
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        </div>
        <p class="text-sm font-semibold text-slate-400 mb-1">Tidak ditemukan</p>
        <p class="text-xs text-slate-600">Coba kata kunci lain</p>
      </div>`;
    return;
  }

  container.innerHTML = source.map((r, i) => {
    const denomTxt = r.denom === 0 ? (r.label || 'Campuran') : formatRupiah(r.denom);
    return `
    <div class="rw-item" style="animation-delay:${i * 0.025}s">
      <div class="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center ${r.tipe === 'masuk' ? 'bg-emerald-500/12 border border-emerald-500/20' : 'bg-rose-500/12 border border-rose-500/20'}">
        ${r.tipe === 'masuk'
          ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2.5"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>`
          : `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2.5"><path d="m12 5 7 7-7 7"/><path d="M5 12h14"/></svg>`}
      </div>
      <div class="flex-1 min-w-0">
        <p class="text-sm font-bold text-white">${denomTxt}</p>
        <p class="text-xs text-slate-500 mt-0.5">${r.qty} bal · ${formatTanggal(r.tanggal)}${r.ket ? ' · ' + r.ket : ''}</p>
        <p class="text-[9px] font-mono text-slate-700 mt-0.5 truncate">${r.id}</p>
      </div>
      <div class="flex-shrink-0 text-right">
        <span class="text-sm font-black ${r.tipe === 'masuk' ? 'text-emerald-400' : 'text-rose-400'}">${r.tipe === 'masuk' ? '+' : '−'}${r.qty}</span>
        <p class="text-[9px] text-slate-600 mt-0.5">${r.tipe === 'masuk' ? 'masuk' : 'keluar'}</p>
      </div>
    </div>`;
  }).join('');
  updateLogCounters();
}

// ─── Search / filter riwayat ────────────
function filterRiwayat() {
  const q        = (document.getElementById('search-riwayat').value || '').trim().toLowerCase();
  const clearBtn = document.getElementById('btn-clear-search');
  const countEl  = document.getElementById('search-count');
  clearBtn.classList.toggle('hidden', q.length === 0);
  if (q === '') { countEl.classList.add('hidden'); renderRiwayat(); return; }
  const filtered = riwayat
    .filter(r => {
      const dStr = r.denom === 0 ? (r.label || 'campuran') : formatRupiah(r.denom).toLowerCase();
      return dStr.toLowerCase().includes(q) || String(r.denom).includes(q)
          || r.id.toLowerCase().includes(q) || r.tipe.includes(q)
          || (r.ket || '').toLowerCase().includes(q)
          || formatTanggal(r.tanggal).toLowerCase().includes(q);
    })
    .sort((a, b) => b.ts - a.ts);
  countEl.textContent = `${filtered.length} dari ${riwayat.length} transaksi`;
  countEl.classList.remove('hidden');
  renderRiwayat(filtered);
}
function clearSearch() {
  document.getElementById('search-riwayat').value = '';
  document.getElementById('btn-clear-search').classList.add('hidden');
  document.getElementById('search-count').classList.add('hidden');
  renderRiwayat();
}

// ─── Hapus log ──────────────────────────
function clearRiwayat() {
  const el = document.getElementById('confirm-log-count');
  if (el) el.textContent = `${riwayat.length} transaksi`;
  openModal('modal-confirm-hapus');
}
function eksekusiHapusLog() {
  riwayat = []; saveRiwayat(); renderRiwayat(); updateStats(); updateLogCounters();
  clearSearch(); closeModal('modal-confirm-hapus');
  showToast('🗑️ Semua log berhasil dihapus', 'info');
}

// ═══════════════════════════════════════
// MODE FORM — STANDARD / CUSTOM
// ═══════════════════════════════════════
function setMode(mode) {
  currentMode = mode;
  const isCustom = mode === 'custom';

  document.getElementById('section-standard').classList.toggle('hidden', isCustom);
  document.getElementById('section-custom').classList.toggle('hidden', !isCustom);
  document.getElementById('preview-nilai').classList.add('hidden');

  // Active state tombol mode
  document.getElementById('mode-btn-standard').classList.toggle('active', !isCustom);
  document.getElementById('mode-btn-custom').classList.toggle('active', isCustom);

  if (isCustom) initCustomRows();
}

function initCustomRows() {
  const container = document.getElementById('custom-rows');
  container.innerHTML = DENOMS.map(d => `
    <div class="grid grid-cols-3 gap-0 px-3 py-2.5 items-center">
      <p class="text-xs font-semibold text-slate-300">${formatRupiah(d)}</p>
      <div class="flex justify-center">
        <input type="number" min="0" step="1"
          id="custom-${d}"
          oninput="updateCustomTotal()"
          placeholder="0"
          class="w-20 text-center py-1.5 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white outline-none focus:border-emerald-500 transition-all"
        />
      </div>
      <p class="text-xs font-semibold text-right text-slate-500" id="custom-val-${d}">—</p>
    </div>
  `).join('');
  updateCustomTotal();
}

function updateCustomTotal() {
  let totalLembar = 0, totalNilai = 0;
  DENOMS.forEach(d => {
    const el  = document.getElementById(`custom-${d}`);
    const val = parseInt(el?.value || '0') || 0;
    const n   = val * d;
    totalLembar += val;
    totalNilai  += n;
    const valEl = document.getElementById(`custom-val-${d}`);
    if (valEl) valEl.textContent = val > 0 ? formatRupiahSingkat(n) : '—';
  });
  setEl('custom-total-lembar', totalLembar.toLocaleString('id-ID') + ' lembar');
  setEl('custom-total-nilai',  formatRupiah(totalNilai));
}

// ═══════════════════════════════════════
// TAMBAH BAL
// ═══════════════════════════════════════
function tambahBal() {
  const tanggal = document.getElementById('input-tanggal').value;
  const ket     = document.getElementById('input-ket').value.trim();
  if (!tanggal) { showToast('Isi tanggal masuk terlebih dahulu', 'error'); return; }

  if (currentMode === 'standard') {
    // ── Mode Standar ──
    const denom  = parseInt(document.getElementById('input-denom').value);
    const jumlah = parseInt(document.getElementById('input-jumlah').value);
    if (!denom || !jumlah) { showToast('Lengkapi denominasi dan jumlah bal', 'error'); return; }

    const existing = stok.find(s => s.denom === denom);
    let itemId;
    if (existing) {
      existing.jumlah += jumlah;
      itemId = existing.id;
    } else {
      const newItem = {
        id: generateId(denom), denom, jumlah,
        totalNilai: nilaiSatuBal(denom), totalLembar: 1000,
        tanggal, ket, createdAt: Date.now()
      };
      stok.push(newItem);
      itemId = newItem.id;
    }
    saveStok();
    const logNilai = jumlah * nilaiSatuBal(denom);
    catatRiwayat(itemId, denom, jumlah, 'masuk', tanggal, ket, logNilai);
    showToast(`✅ +${jumlah} bal ${formatRupiah(denom)} disimpan`);
    resetForm();
    renderStok(); updateStats();
    switchTab('stok');
    setTimeout(() => openDetail(itemId), 320);

  } else {
    // ── Mode Custom/Campuran ──
    const label = document.getElementById('input-custom-label').value.trim() || 'Bal Campuran';
    const komposisi = [];
    let totalLembar = 0, totalNilai = 0;

    DENOMS.forEach(d => {
      const val = parseInt(document.getElementById(`custom-${d}`)?.value || '0') || 0;
      if (val > 0) {
        komposisi.push({ denom: d, lembar: val, nilai: val * d });
        totalLembar += val;
        totalNilai  += val * d;
      }
    });

    if (komposisi.length === 0) { showToast('Isi minimal satu denominasi', 'error'); return; }

    const newItem = {
      id: generateId(0), denom: 0,
      jumlah: 1,           // 1 bal campuran per entry
      label, komposisi, totalLembar, totalNilai,
      tanggal, ket, createdAt: Date.now()
    };
    stok.push(newItem);
    saveStok();
    catatRiwayat(newItem.id, 0, 1, 'masuk', tanggal, ket || label, totalNilai, label);
    showToast(`✅ Bal campuran "${label}" disimpan`);
    resetForm();
    renderStok(); updateStats();
    switchTab('stok');
    setTimeout(() => openDetail(newItem.id), 320);
  }
}

function resetForm() {
  ['input-denom','input-jumlah','input-ket','input-custom-label'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  document.getElementById('input-tanggal').value = today();
  document.getElementById('preview-nilai').classList.add('hidden');
  if (currentMode === 'custom') initCustomRows();
}

// Preview nilai (mode standard)
document.addEventListener('DOMContentLoaded', () => {
  ['input-denom','input-jumlah'].forEach(id => {
    document.getElementById(id)?.addEventListener('input',  updatePreview);
    document.getElementById(id)?.addEventListener('change', updatePreview);
  });
});
function updatePreview() {
  const denom  = parseInt(document.getElementById('input-denom')?.value)  || 0;
  const jumlah = parseInt(document.getElementById('input-jumlah')?.value) || 0;
  const pv = document.getElementById('preview-nilai');
  if (denom && jumlah) {
    setEl('preview-text', formatRupiah(nilaiSatuBal(denom) * jumlah));
    pv.classList.remove('hidden');
  } else {
    pv.classList.add('hidden');
  }
}

// ═══════════════════════════════════════
// RIWAYAT HELPER
// ═══════════════════════════════════════
function catatRiwayat(id, denom, qty, tipe, tanggal, ket, totalNilai, label) {
  riwayat.push({
    id, denom, qty, tipe,
    tanggal: tanggal || today(),
    ket: ket || '',
    totalNilai: totalNilai || 0,
    label: label || '',
    ts: Date.now()
  });
  saveRiwayat();
  renderRiwayat();
  updateLogCounters();
}

// ═══════════════════════════════════════
// DETAIL + LABEL QR (5cm × 20cm)
// ═══════════════════════════════════════

function openDetail(id) {
  const item = stok.find(s => s.id === id);
  if (!item) return;
  activeDetailId = id;
  activeItem     = item;

  const isMix      = item.denom === 0;
  const nilaiSatu  = nilaiItem(item);
  const totalNilai = item.jumlah * nilaiSatu;

  document.getElementById('detail-title').textContent =
    isMix ? `Bal Campuran — ${item.label || ''}` : `Bal ${formatRupiah(item.denom)}`;

  // ── Info grid ──
  let infoHtml = `
    ${diItem(isMix ? 'Label' : 'Denominasi', denomLabel(item))}
    ${diItem('Stok',        `${item.jumlah} bal`)}
    ${diItem('Nilai / Bal', formatRupiahSingkat(nilaiSatu))}
    ${diItem('Total Nilai', formatRupiahSingkat(totalNilai))}
    ${diItem('Tanggal',     formatTanggal(item.tanggal))}
    ${isMix
      ? diItem('Total Lembar', (item.totalLembar || 0).toLocaleString('id-ID') + ' lbr')
      : diItem('Isi / Bal', '1.000 lembar')}
    ${item.ket ? diItem('Keterangan', item.ket, true) : ''}`;

  // Komposisi (custom)
  if (isMix && item.komposisi?.length) {
    infoHtml += `<div class="col-span-2 mt-1 rounded-lg bg-slate-900 border border-slate-700 p-2">
      <p class="text-[9px] uppercase tracking-widest text-slate-600 mb-1.5">Komposisi</p>
      ${item.komposisi.map(k =>
        `<div class="flex justify-between text-xs py-0.5">
          <span class="text-slate-400">${formatRupiah(k.denom)}</span>
          <span class="text-slate-300">${k.lembar.toLocaleString('id-ID')} lbr</span>
          <span class="text-amber-400 font-semibold">${formatRupiahSingkat(k.nilai)}</span>
        </div>`
      ).join('')}
    </div>`;
  }

  document.getElementById('detail-info').innerHTML = infoHtml;

  // ── Render label QR ──
  renderQRLabel(item);
  openModal('modal-detail');
}

function diItem(label, value, full = false) {
  return `<div class="${full ? 'col-span-2' : ''}">
    <p class="text-[9px] uppercase tracking-widest text-slate-600 mb-0.5">${label}</p>
    <p class="text-sm font-bold text-white">${value}</p>
  </div>`;
}

// ═══════════════════════════════════════
// LABEL QR — Canvas 5cm × 20cm @ 96dpi
// ═══════════════════════════════════════

/*
  Layout (landscape 20cm × 5cm):
  ┌────────────┬───────────────────────┬────────────┐
  │            │  ID BAL (bold, besar) │            │
  │  BTN Logo  │  Tanggal masuk        │  QR Code   │
  │            │  Denom / Label        │            │
  └────────────┴───────────────────────┴────────────┘

  Ukuran pixel pada 96 DPI:
  20cm = 756px, 5cm = 189px
  Kita render 2x untuk kualitas (@192dpi):
  Canvas internal: 1512 × 378
*/

const LABEL_W = 1512;   // px internal (2× untuk retina)
const LABEL_H = 378;

// BTN Logo sebagai path SVG (diconvert ke inline untuk canvas)
function drawBtnLogo(ctx, x, y, size) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const r  = size / 2;

  // Lingkaran biru
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#003399';
  ctx.fill();

  // 8 segitiga sinar matahari (emas)
  ctx.fillStyle = '#F7A800';
  for (let i = 0; i < 8; i++) {
    const angle = (i * 45 - 90) * Math.PI / 180;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.78);
    ctx.lineTo(r * 0.09, -r * 0.36);
    ctx.lineTo(-r * 0.09, -r * 0.36);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Lingkaran emas tengah
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.29, 0, Math.PI * 2);
  ctx.fillStyle = '#F7A800';
  ctx.fill();

  // Lubang biru tengah
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.185, 0, Math.PI * 2);
  ctx.fillStyle = '#003399';
  ctx.fill();

  // Teks "BTN"
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${Math.round(r * 0.38)}px Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BTN', cx, cy + r * 0.63);
}

function renderQRLabel(item) {
  const previewEl = document.getElementById('qr-label-preview');
  previewEl.innerHTML = '';

  // ── Buat QR code sementara di off-screen div ──
  const qrDiv = document.createElement('div');
  qrDiv.style.cssText = 'position:absolute;left:-9999px;top:-9999px;';
  document.body.appendChild(qrDiv);

  const qrData = JSON.stringify({
    id:    item.id,
    denom: item.denom,
    label: denomLabel(item)
  });

  let qrInst;
  try {
    qrInst = new QRCode(qrDiv, {
      text:         qrData,
      width:        256,
      height:       256,
      colorDark:    '#000000',
      colorLight:   '#ffffff',
      correctLevel: QRCode.CorrectLevel.M
    });
  } catch (e) {
    previewEl.innerHTML = '<p style="color:#f87171;padding:1rem;font-size:.75rem">Gagal generate QR</p>';
    document.body.removeChild(qrDiv);
    return;
  }

  // Tunggu QR render (sedikit async)
  setTimeout(() => {
    const qrCanvas = qrDiv.querySelector('canvas') || qrDiv.querySelector('img');
    buildLabelCanvas(item, qrCanvas, previewEl);
    document.body.removeChild(qrDiv);
  }, 120);
}

function buildLabelCanvas(item, qrSource, previewEl) {
  const canvas  = document.createElement('canvas');
  canvas.width  = LABEL_W;
  canvas.height = LABEL_H;
  const ctx     = canvas.getContext('2d');

  // ── Background putih ──
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, LABEL_W, LABEL_H);

  // ── Border luar ──
  ctx.strokeStyle = '#003399';
  ctx.lineWidth   = 6;
  ctx.strokeRect(3, 3, LABEL_W - 6, LABEL_H - 6);

  // ── Garis divider kiri (logo | teks) ──
  const divLeft  = 280;
  const divRight = LABEL_W - 290;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth   = 2;
  ctx.beginPath(); ctx.moveTo(divLeft, 20); ctx.lineTo(divLeft, LABEL_H - 20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(divRight, 20); ctx.lineTo(divRight, LABEL_H - 20); ctx.stroke();

  // ── BTN Logo (kiri) ──
  const logoSize = 160;
  const logoX    = (divLeft - logoSize) / 2;
  const logoY    = (LABEL_H - logoSize) / 2;
  drawBtnLogo(ctx, logoX, logoY, logoSize);

  // Teks "Bank BTN" di bawah logo
  ctx.fillStyle    = '#003399';
  ctx.font         = `700 22px Arial`;
  ctx.textAlign    = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('Bank BTN', divLeft / 2, logoY + logoSize + 8);

  // ── TEKS TENGAH ──
  const textCx = divLeft + (divRight - divLeft) / 2;
  const isMix  = item.denom === 0;

  // Label denom / nama bal (baris atas — besar & bold)
  const denomStr = isMix ? (item.label || 'Bal Campuran') : formatRupiah(item.denom);
  ctx.fillStyle    = '#003399';
  ctx.font         = `900 52px Arial`;
  ctx.textAlign    = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(denomStr, textCx, LABEL_H * 0.28);

  // Nilai
  const nilaiStr = formatRupiah(nilaiItem(item));
  ctx.fillStyle = '#1a4731';
  ctx.font      = `700 34px Arial`;
  ctx.fillText(nilaiStr + ' / bal', textCx, LABEL_H * 0.46);

  // Kode ID bal (baris berikutnya — monospace medium)
  ctx.fillStyle = '#334155';
  ctx.font      = `600 26px "Courier New", monospace`;
  ctx.fillText(item.id, textCx, LABEL_H * 0.63);

  // Tanggal (baris terakhir)
  ctx.fillStyle = '#64748b';
  ctx.font      = `500 24px Arial`;
  ctx.fillText(`Masuk: ${formatTanggal(item.tanggal)}`, textCx, LABEL_H * 0.79);

  // Keterangan (jika ada, kecil)
  if (item.ket) {
    ctx.fillStyle = '#94a3b8';
    ctx.font      = `400 20px Arial`;
    ctx.fillText(item.ket, textCx, LABEL_H * 0.91);
  }

  // ── QR Code (kanan) ──
  if (qrSource) {
    const qrSize = 200;
    const qrX    = divRight + (LABEL_W - divRight - qrSize) / 2;
    const qrY    = (LABEL_H - qrSize) / 2;
    try {
      ctx.drawImage(qrSource, qrX, qrY, qrSize, qrSize);
    } catch (e) { /* gambar mungkin belum siap */ }
  }

  // Strip biru bawah
  ctx.fillStyle = '#003399';
  ctx.fillRect(0, LABEL_H - 18, LABEL_W, 18);
  ctx.fillStyle = '#F7A800';
  ctx.font      = `700 11px Arial`;
  ctx.textAlign = 'center';
  ctx.fillText('TRACER-VAULT · INVENTORI KAS BANK BTN', LABEL_W / 2, LABEL_H - 5);

  // ── Simpan ke preview ──
  // Tampilkan sebagai img responsif (div punya aspect ratio 4:1)
  const img    = document.createElement('img');
  img.src      = canvas.toDataURL('image/png');
  img.style.cssText = 'width:100%;height:auto;border-radius:4px;display:block;';
  previewEl.innerHTML = '';
  previewEl.appendChild(img);

  // Simpan canvas ke global agar bisa didownload / print
  previewEl._canvas = canvas;
  document.getElementById('qr-hint-text').textContent = item.id;
}

// ── Print label ─────────────────────────
function printLabel() {
  const previewEl = document.getElementById('qr-label-preview');
  const canvas    = previewEl._canvas;
  if (!canvas) { showToast('Label belum siap', 'error'); return; }

  const dataUrl = canvas.toDataURL('image/png');
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html>
<html><head><title>Label Bal — ${activeItem?.id || ''}</title>
<style>
  @page { size: 20cm 5cm landscape; margin: 0; }
  body  { margin: 0; padding: 0; }
  img   { width: 20cm; height: 5cm; display: block; }
</style></head>
<body>
  <img src="${dataUrl}" onload="window.print(); window.close();"/>
</body></html>`);
  win.document.close();
  showToast('🖨️ Membuka dialog cetak…');
}

// ── Download label PNG ───────────────────
function downloadLabel() {
  const previewEl = document.getElementById('qr-label-preview');
  const canvas    = previewEl._canvas;
  if (!canvas) { showToast('Label belum siap', 'error'); return; }
  const a = document.createElement('a');
  a.href     = canvas.toDataURL('image/png');
  a.download = `Label_${activeDetailId || 'bal'}.png`;
  a.click();
  showToast('📥 Label PNG diunduh!');
}

// ═══════════════════════════════════════
// TRANSAKSI DARI DETAIL
// ═══════════════════════════════════════
function transaksiDariDetail(tipe) {
  const item = stok.find(s => s.id === activeDetailId);
  if (!item) return;
  if (tipe === 'keluar' && item.jumlah <= 0) { showToast('⚠️ Stok sudah habis!', 'error'); return; }
  tipe === 'masuk' ? item.jumlah++ : item.jumlah--;
  saveStok();
  const logNilai = nilaiItem(item);
  catatRiwayat(item.id, item.denom, 1, tipe, today(), '', logNilai, item.label);
  renderStok(); updateStats();
  showToast(`${tipe === 'masuk' ? '⬆️ +1 bal masuk' : '⬇️ −1 bal keluar'} · Sisa ${item.jumlah} bal`);
  openDetail(activeDetailId);
}

// ═══════════════════════════════════════
// QR SCANNER
// ═══════════════════════════════════════
function startScanner() {
  document.getElementById('scan-result').classList.add('hidden');
  document.getElementById('scan-reader').innerHTML = '';
  scanResult = null;
  html5QrScanner = new Html5Qrcode('scan-reader');
  html5QrScanner.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: { width: 200, height: 200 }, aspectRatio: 1.0 },
    onScanSuccess, () => {}
  ).catch(() => {
    document.getElementById('scan-reader').innerHTML = `
      <div class="flex flex-col items-center justify-center min-h-60 text-slate-500 p-6 text-center">
        <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.5" class="mb-3"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
        <p class="text-sm font-semibold mb-1">Kamera tidak dapat diakses</p>
        <p class="text-xs">Berikan izin kamera di pengaturan browser</p>
      </div>`;
  });
}
function stopScanner() {
  if (html5QrScanner) { html5QrScanner.stop().catch(() => {}); html5QrScanner = null; }
}
function onScanSuccess(decodedText) {
  stopScanner();
  let parsed;
  try { parsed = JSON.parse(decodedText); } catch { showToast('QR tidak valid', 'error'); return; }
  const item = stok.find(s => s.id === parsed.id);
  if (!item) {
    document.getElementById('scan-reader').innerHTML = `
      <div class="flex flex-col items-center justify-center min-h-40 text-center p-5">
        <p class="text-2xl mb-2">⚠️</p>
        <p class="text-sm font-semibold text-rose-400 mb-1">Bal tidak ditemukan</p>
        <p class="text-xs text-slate-500 font-mono">${parsed.id}</p>
        <button onclick="resetScan()" class="mt-4 text-xs font-semibold text-emerald-400 border border-emerald-500/30 px-4 py-2 rounded-lg">Scan Lagi</button>
      </div>`;
    return;
  }
  scanResult = item;
  const totalNilai = item.jumlah * nilaiItem(item);
  document.getElementById('scan-result-inner').innerHTML = `
    <div class="flex items-center gap-3 mb-2">
      <div class="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/20 flex items-center justify-center">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2"><path d="M20 7H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z"/><path d="M12 12h.01"/></svg>
      </div>
      <div>
        <p class="text-base font-black text-white">${denomLabel(item)}</p>
        <p class="text-xs text-slate-500">Stok: <span class="font-bold text-emerald-400">${item.jumlah} bal</span> · ${formatRupiahSingkat(totalNilai)}</p>
      </div>
    </div>
    <p class="text-[9px] font-mono text-slate-700">${item.id}</p>
    <p class="text-xs font-semibold text-slate-400 mt-3">Pilih jenis transaksi:</p>
  `;
  document.getElementById('scan-result').classList.remove('hidden');
}
function resetScan() {
  scanResult = null;
  document.getElementById('scan-result').classList.add('hidden');
  document.getElementById('scan-reader').innerHTML = '';
  startScanner();
}
function konfirmasiScan(tipe) {
  if (!scanResult) return;
  const item = stok.find(s => s.id === scanResult.id);
  if (!item) { showToast('Data tidak ditemukan', 'error'); return; }
  if (tipe === 'keluar' && item.jumlah <= 0) { showToast('Stok sudah habis!', 'error'); return; }
  tipe === 'masuk' ? item.jumlah++ : item.jumlah--;
  saveStok();
  catatRiwayat(item.id, item.denom, 1, tipe, today(), 'Scan QR', nilaiItem(item), item.label);
  renderStok(); updateStats();
  showToast(`${tipe === 'masuk' ? '⬆️ Bal masuk' : '⬇️ Bal keluar'} · Sisa ${item.jumlah} bal`);
  closeScanModal();
}

// ═══════════════════════════════════════
// EXPORT XLSX
// ═══════════════════════════════════════
function exportXlsx() {
  if (riwayat.length === 0) { showToast('Tidak ada data untuk diekspor', 'error'); return; }
  if (!window.XLSX) { showToast('Library XLSX belum siap', 'error'); return; }

  const wb = XLSX.utils.book_new();

  const logData = riwayat.slice().sort((a, b) => b.ts - a.ts).map(r => ({
    'Kode Bal':       r.id,
    'Denominasi':     r.denom === 0 ? (r.label || 'Campuran') : formatRupiah(r.denom),
    'Jumlah (Bal)':   r.qty,
    'Tipe':           r.tipe === 'masuk' ? 'MASUK' : 'KELUAR',
    'Total Nilai (Rp)': r.totalNilai || r.qty * nilaiSatuBal(r.denom || 0),
    'Tanggal':        r.tanggal,
    'Keterangan':     r.ket || '',
    'Timestamp':      new Date(r.ts).toLocaleString('id-ID'),
  }));
  const wsLog = XLSX.utils.json_to_sheet(logData);
  wsLog['!cols'] = [{ wch:28 },{ wch:18 },{ wch:14 },{ wch:10 },{ wch:20 },{ wch:12 },{ wch:30 },{ wch:22 }];
  XLSX.utils.book_append_sheet(wb, wsLog, 'Log Transaksi');

  const masukBal  = riwayat.filter(r => r.tipe==='masuk').reduce((a,r)=>a+r.qty,0);
  const keluarBal = riwayat.filter(r => r.tipe==='keluar').reduce((a,r)=>a+r.qty,0);
  const nilaiM    = riwayat.filter(r => r.tipe==='masuk').reduce((a,r)=>a+(r.totalNilai||0),0);
  const nilaiK    = riwayat.filter(r => r.tipe==='keluar').reduce((a,r)=>a+(r.totalNilai||0),0);
  const wsRing = XLSX.utils.json_to_sheet([
    { Metrik:'Total Transaksi',   Nilai: riwayat.length,   Satuan:'transaksi' },
    { Metrik:'Total Bal Masuk',   Nilai: masukBal,          Satuan:'bal' },
    { Metrik:'Total Bal Keluar',  Nilai: keluarBal,         Satuan:'bal' },
    { Metrik:'Net Flow',          Nilai: masukBal-keluarBal,Satuan:'bal' },
    { Metrik:'Nilai Masuk (Rp)',  Nilai: nilaiM,            Satuan:'rupiah' },
    { Metrik:'Nilai Keluar (Rp)', Nilai: nilaiK,            Satuan:'rupiah' },
    { Metrik:'Net Nilai (Rp)',    Nilai: nilaiM-nilaiK,     Satuan:'rupiah' },
    { Metrik:'Diekspor pada',     Nilai: new Date().toLocaleString('id-ID'), Satuan:'' },
  ]);
  wsRing['!cols'] = [{ wch:22 },{ wch:26 },{ wch:12 }];
  XLSX.utils.book_append_sheet(wb, wsRing, 'Ringkasan');

  const wsStok = XLSX.utils.json_to_sheet(stok.slice().sort((a,b)=>b.denom-a.denom).map(s=>({
    'Kode Bal':      s.id,
    'Denom/Label':   denomLabel(s),
    'Stok (Bal)':    s.jumlah,
    'Nilai/Bal(Rp)': nilaiItem(s),
    'Total Nilai':   s.jumlah * nilaiItem(s),
    'Tgl Masuk':     s.tanggal,
    'Keterangan':    s.ket||'',
  })));
  wsStok['!cols'] = [{ wch:28 },{ wch:18 },{ wch:12 },{ wch:16 },{ wch:18 },{ wch:12 },{ wch:30 }];
  XLSX.utils.book_append_sheet(wb, wsStok, 'Stok Saat Ini');

  const ts = new Date().toISOString().slice(0,10);
  XLSX.writeFile(wb, `TracerVault_Log_${ts}.xlsx`);
  showToast(`📊 Berhasil diekspor!`);
}

// ═══════════════════════════════════════
// DATE HEADER
// ═══════════════════════════════════════
function setHeaderDate() {
  const el = document.getElementById('header-date-desktop');
  if (!el) return;
  el.textContent = new Date().toLocaleDateString('id-ID', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
}

// ═══════════════════════════════════════
// INIT
// ═══════════════════════════════════════
function init() {
  document.getElementById('input-tanggal').value = today();
  setMode('standard');
  updateStats();
  renderStok();
  renderRiwayat();
  updateLogCounters();
  setHeaderDate();
  if (window.lucide) lucide.createIcons();
}

document.addEventListener('DOMContentLoaded', init);
