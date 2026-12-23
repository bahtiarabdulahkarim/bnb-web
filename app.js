/* Brew and Bloom (BnB) — Aplikasi Pencatatan Keuangan & Stok Kafe */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = n => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const num = n => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const todayJkt = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
const dayRange = d => { const s = new Date(d + 'T00:00:00+07:00'); return [s.toISOString(), new Date(s.getTime() + 86400000).toISOString()]; };
const timeJkt = iso => new Date(iso).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const CAT = { solid: 'Padat', liquid: 'Cair', supplies: 'Kebersihan' };
const KAS_CAT = {
  penjualan: 'Penjualan',
  belanja_bahan: 'Belanja Bahan',
  produksi_bahan: 'Produksi Prep',
  pengeluaran_kasir: 'Pengeluaran Laci',
  gaji: 'Gaji Karyawan',
  operasional_owner: 'Operasional Owner',
  setor_tarik: 'Setor / Tarik Kas',
  lainnya: 'Lainnya',
};

const SHIFT_AREAS = [
  ['bar', 'Kondisi Bar', 'bi-cup-hot'],
  ['lantai_2', 'Lantai 2', 'bi-building'],
  ['ruang_tengah', 'Ruang Tengah', 'bi-shop'],
  ['kamar_mandi', 'Kamar Mandi', 'bi-droplet'],
];

let db;
const state = {
  profile: null,
  userEmail: '',
  ingredients: [],
  menus: [],
  recipes: [],
  tolerance: [],
  todayShift: null,
  todaySales: [],
  todayKasirCash: [],
  prepItems: [],
  cart: {},
  bahanCat: 'all',
  payMethod: 'cash',
  repWallet: 'all',
  ownerFinTab: 'payroll',
  openPhotos: {},
  closePhotos: {},
  openBills: [],
  checkoutCtx: null,
  splitCtx: null,
  appSettings: {
    cafe_name: 'BREW AND BLOOM',
    cafe_subtitle: 'Kafe Usaha Keluarga · Wonogiri',
    cafe_phone: '',
    receipt_footer: 'Terima kasih sudah berkunjung!\nSimpan struk ini sebagai bukti pembayaran.',
    receipt_show_cashier: true,
    receipt_show_method: true,
  },
};

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = ''; }, 3800);
}

const ok = r => { if (r.error) throw r.error; return r.data; };
async function guard(fn) {
  try {
    await fn();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), true);
  }
}
const ingById = id => state.ingredients.find(i => i.id === Number(id));
const unitCost = ing => {
  if (!ing) return 0;
  const packPrice = Number(ing.pack_price || 0);
  const packSize = Number(ing.pack_size || 0);
  return packSize > 0 ? packPrice / packSize : packPrice;
};
const menuRecipeCost = menuId => state.recipes
  .filter(r => r.menu_id === Number(menuId))
  .reduce((sum, r) => sum + Number(r.qty) * unitCost(ingById(r.ingredient_id)), 0);
const menuHPP = menu => menuRecipeCost(menu.id) + Number(menu.operational_cost || 0);

function show(view) {
  $('#loading').hidden = true;
  ['setup', 'login', 'app'].forEach(v => { $('#view-' + v).hidden = v !== view; });
}

function fatal(msg) {
  show('setup');
  $('#setup-title').textContent = 'Terjadi Masalah Konfigurasi';
  $('#setup-text').textContent = msg;
}

window.addEventListener('error', e => {
  console.error(e.error || e.message);
  toast('Kesalahan: ' + e.message, true);
});
window.addEventListener('unhandledrejection', e => {
  console.error(e.reason);
  toast('Kesalahan: ' + (e.reason?.message || e.reason), true);
});

/* ---------- THEME TOGGLE ---------- */
function syncThemeIcon() {
  const isDark = document.documentElement.dataset.bsTheme === 'dark';
  const btn = $('#btn-theme');
  if (btn) btn.innerHTML = isDark ? '<i class="bi bi-sun"></i>' : '<i class="bi bi-moon-stars"></i>';
}
$('#btn-theme')?.addEventListener('click', () => {
  const next = document.documentElement.dataset.bsTheme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.bsTheme = next;
  localStorage.setItem('bnb_theme', next);
  syncThemeIcon();
});

/* ---------- AUTH & PENDAFTARAN ---------- */
let authMode = 'login';
let signupStatus = 'staff';

function setAuthAlert(msg = '', type = 'err') {
  const box = $('#auth-alert');
  if (!msg) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.className = 'auth-alert ' + type;
  box.innerHTML = `<i class="bi ${type === 'ok' ? 'bi-check-circle-fill' : 'bi-exclamation-circle-fill'}" style="margin-top:2px;"></i><span>${esc(msg)}</span>`;
  box.hidden = false;
}

function translateAuthError(rawMsg) {
  const m = String(rawMsg || '').toLowerCase();
  if (m.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Cek kotak masuk/spam email Anda, atau nonaktifkan "Confirm email" di Supabase (Authentication > Providers > Email).';
  }
  if (m.includes('invalid login credentials')) {
    return 'Email atau kata sandi salah. Pastikan email sudah terdaftar dan kata sandi benar.';
  }
  if (m.includes('user already registered') || m.includes('already been registered')) {
    return 'Email ini sudah terdaftar. Silakan masuk di tab Masuk.';
  }
  if (m.includes('database error saving new user')) {
    return 'Pendaftaran gagal di database (kemungkinan pendaftaran karyawan masih ditutup atau trigger lama). Jalankan file supabase_fix.sql di Supabase SQL Editor.';
  }
  if (m.includes('password should be at least')) {
    return 'Kata sandi minimal 6 karakter.';
  }
  if (m.includes('email rate limit') || m.includes('over_email_send_rate_limit')) {
    return 'Batas pengiriman email Supabase tercapai. Matikan "Confirm email" di Supabase (Authentication > Providers > Email) agar daftar akun tidak perlu kirim email, atau tunggu beberapa saat.';
  }
  if (m.includes('rate limit') || m.includes('too many requests') || m.includes('only request this after')) {
    return 'Terlalu banyak percobaan. Tunggu sekitar 1 menit (atau matikan "Confirm email" di Supabase Auth Settings) lalu coba lagi.';
  }
  if (m.includes('invalid email') || m.includes('unable to validate email')) {
    return 'Format email tidak valid.';
  }
  return rawMsg || 'Terjadi kesalahan autentikasi.';
}

function goLogin() {
  show('login');
  setAuthAlert('');
  setAuthMode('login');
  loadSignupStatus();
}

async function loadSignupStatus() {
  try {
    const r = await db.rpc('signup_status');
    signupStatus = r.error ? 'staff' : (r.data || 'staff');
    if (r.error) console.warn('signup_status RPC error:', r.error.message);
  } catch (e) {
    signupStatus = 'staff';
  }
  updateRolePill();
}

function updateRolePill() {
  const pill = $('#role-info');
  if (authMode !== 'register') {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  if (signupStatus === 'owner') {
    pill.className = 'role-pill owner';
    pill.innerHTML = '<i class="bi bi-award-fill"></i> Akun pertama otomatis menjadi Pemilik (Owner)';
  } else if (signupStatus === 'closed') {
    pill.className = 'role-pill closed';
    pill.innerHTML = '<i class="bi bi-lock-fill"></i> Pendaftaran karyawan ditutup oleh Pemilik';
  } else {
    pill.className = 'role-pill staff';
    pill.innerHTML = '<i class="bi bi-person-badge-fill"></i> Akun baru akan terdaftar sebagai Karyawan';
  }
  $('#login-submit').disabled = signupStatus === 'closed';
}

function setAuthMode(mode) {
  authMode = mode;
  const isReg = mode === 'register';
  $$('#auth-tabs button').forEach(b => b.classList.toggle('active', b.dataset.authMode === mode));
  $('#lbl-name').hidden = !isReg;
  $('#login-name').required = isReg;
  $('#login-pass').autocomplete = isReg ? 'new-password' : 'current-password';
  $('#login-submit .btn-label').textContent = isReg ? 'Daftar Sekarang' : 'Masuk';
  $('#login-submit').disabled = isReg && signupStatus === 'closed';
  setAuthAlert('');
  updateRolePill();
}

$('#auth-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-auth-mode]');
  if (b) setAuthMode(b.dataset.authMode);
});

$('#toggle-pass').addEventListener('click', () => {
  const inp = $('#login-pass');
  const showPass = inp.type === 'password';
  inp.type = showPass ? 'text' : 'password';
  $('#toggle-pass').innerHTML = showPass ? '<i class="bi bi-eye-slash"></i>' : '<i class="bi bi-eye"></i>';
});

$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  setAuthAlert('');

  const email = $('#login-email').value.trim();
  const password = $('#login-pass').value;
  const name = $('#login-name').value.trim();

  if (!email) return setAuthAlert('Masukkan email Anda terlebih dahulu.');
  if (password.length < 6) return setAuthAlert('Kata sandi minimal 6 karakter.');
  if (authMode === 'register' && !name) return setAuthAlert('Masukkan nama lengkap Anda.');

  const btn = $('#login-submit');
  const oldLabel = $('#login-submit .btn-label').textContent;
  btn.disabled = true;
  $('#login-submit .btn-label').textContent = authMode === 'register' ? 'Mendaftarkan…' : 'Memeriksa…';

  try {
    if (authMode === 'register') {
      const { data, error } = await db.auth.signUp({
        email,
        password,
        options: { data: { name } },
      });
      if (error) throw new Error(translateAuthError(error.message));

      if (data.session) {
        toast('Akun berhasil dibuat!');
        await enterApp(data.user);
      } else {
        setAuthMode('login');
        $('#login-email').value = email;
        setAuthAlert(
          'Akun berhasil dibuat! Jika tidak bisa langsung masuk, cek email untuk klik link konfirmasi atau matikan "Confirm email" di Supabase.',
          'ok'
        );
      }
      return;
    }

    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw new Error(translateAuthError(error.message));
    await enterApp(data.user);
  } catch (err) {
    setAuthAlert(err.message || String(err), 'err');
  } finally {
    btn.disabled = authMode === 'register' && signupStatus === 'closed';
    $('#login-submit .btn-label').textContent = oldLabel;
  }
});

$('#btn-logout').addEventListener('click', () => guard(async () => {
  await db.auth.signOut();
  state.cart = {};
  state.profile = null;
  goLogin();
}));

async function boot() {
  syncThemeIcon();
  try {
    if (typeof CONFIG === 'undefined') {
      return fatal('File config.js tidak terbaca atau formatnya salah.');
    }
    if (typeof supabase === 'undefined') {
      return fatal('Pustaka Supabase gagal dimuat. Periksa koneksi internet Anda, lalu muat ulang.');
    }
    const url = String(CONFIG.SUPABASE_URL || '').trim();
    const key = String(CONFIG.SUPABASE_ANON_KEY || '').trim();
    if (!url || !key || url.startsWith('ISI_') || key.startsWith('ISI_')) {
      return fatal('SUPABASE_URL atau SUPABASE_ANON_KEY di config.js masih kosong.');
    }
    if (key.startsWith('sb_secret_') || key.includes('service_role')) {
      return fatal('Jangan gunakan kunci secret/service_role di config.js! Gunakan kunci publishable/anon.');
    }

    db = supabase.createClient(url, key);
    const { data } = await db.auth.getSession();
    if (data.session) {
      try {
        await enterApp(data.session.user);
      } catch (err) {
        console.error(err);
        goLogin();
        setAuthAlert(err.message || String(err), 'err');
      }
    } else {
      goLogin();
    }

    db.auth.onAuthStateChange(ev => {
      if (ev === 'SIGNED_OUT') goLogin();
    });
  } catch (e) {
    console.error(e);
    fatal(e.message || String(e));
  }
}

async function enterApp(user) {
  const p = ok(await db.from('profiles').select('*').eq('id', user.id).maybeSingle());
  if (!p) {
    await db.auth.signOut();
    throw new Error('Profil akun tidak ditemukan di tabel profiles. Jalankan supabase_fix.sql di Supabase SQL Editor untuk memperbaikinya otomatis.');
  }
  state.profile = p;
  state.userEmail = user.email || '';
  document.body.dataset.role = p.role;
  const roleLabel = p.role === 'owner' ? 'Pemilik' : 'Karyawan';
  $('#who-name').textContent = p.name;
  $('#who-role').textContent = roleLabel;
  $('#who-avatar').textContent = (p.name || 'U').trim().charAt(0).toUpperCase();
  show('app');
  await loadMaster();
  showTab('kasir');
}

async function loadMaster() {
  const [i, m, r, t, sh, st] = await Promise.all([
    db.from('ingredients').select('*').order('name'),
    db.from('menus').select('*').order('name'),
    db.from('recipe_items').select('*'),
    db.from('tolerance_settings').select('*'),
    db.from('cash_shifts').select('*').eq('shift_date', todayJkt()).maybeSingle(),
    db.from('app_settings').select('*').eq('id', 1).maybeSingle(),
  ]);
  state.ingredients = ok(i);
  state.menus = ok(m);
  state.recipes = ok(r);
  state.tolerance = ok(t);
  if (sh.error) {
    console.warn('cash_shifts error:', sh.error.message);
    state.todayShift = null;
  } else {
    state.todayShift = sh.data || null;
  }
  if (st.data) {
    state.appSettings = {
      ...state.appSettings,
      ...st.data,
    };
  }
}

/* ---------- TABS ---------- */
const renderers = {
  kasir: renderKasir,
  bahan: renderBahan,
  opname: renderOpname,
  laporan: renderLaporan,
  atur: renderAtur,
};

function showTab(name) {
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + name; });
  guard(() => renderers[name]());
}
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});

/* ---------- KASIR ---------- */
function stockWarnings() {
  const bad = state.ingredients.filter(
    i => Number(i.stock) < 0 || (Number(i.min_stock) > 0 && Number(i.stock) <= Number(i.min_stock))
  );
  const b = $('#low-banner');
  b.hidden = bad.length === 0;
  b.innerHTML = bad.length
    ? `<i class="bi bi-exclamation-triangle-fill fs-5"></i><div><strong>Perhatikan Stok:</strong> ${bad.map(i => `${esc(i.name)} (${num(i.stock)} ${i.unit})`).join(' · ')}</div>`
    : '';
}

function renderMenuGrid() {
  const q = ($('#kasir-search')?.value || '').trim().toLowerCase();
  const menus = state.menus.filter(m => m.is_active && (!q || m.name.toLowerCase().includes(q)));
  $('#menu-grid').innerHTML = menus.length
    ? menus.map(m => {
        const qty = state.cart[m.id] || 0;
        return `<button type="button" class="menu-btn ${qty > 0 ? 'in-cart' : ''}" data-id="${m.id}">
          ${qty > 0 ? `<span class="menu-badge-qty">${qty}</span>` : ''}
          <div class="menu-icon"><i class="bi bi-cup-hot"></i></div>
          <div>
            <div class="menu-name">${esc(m.name)}</div>
            <div class="menu-price num">${rp(m.price)}</div>
          </div>
        </button>`;
      }).join('')
    : '<p class="muted">Menu tidak ditemukan atau belum ada menu aktif.</p>';
}

function calcKasLaciSeharusnya() {
  const cashSales = state.todaySales
    .filter(s => (s.payment_method || 'cash') === 'cash')
    .reduce((a, s) => a + Number(s.total), 0);
  const qrisSales = state.todaySales
    .filter(s => s.payment_method === 'qris')
    .reduce((a, s) => a + Number(s.total), 0);
  const kasirInNonSale = state.todayKasirCash
    .filter(x => x.type === 'income' && x.category !== 'penjualan')
    .reduce((a, x) => a + Number(x.amount), 0);
  const kasirOut = state.todayKasirCash
    .filter(x => x.type === 'expense')
    .reduce((a, x) => a + Number(x.amount), 0);
  const opening = Number(state.todayShift?.opening_cash || 0);
  return {
    opening,
    cashSales,
    qrisSales,
    kasirInNonSale,
    kasirOut,
    kasSeharusnya: opening + cashSales + kasirInNonSale - kasirOut,
  };
}

function renderShiftPhotoGrid(phase) {
  const target = phase === 'open' ? $('#open-shift-photos-grid') : $('#close-shift-photos-grid');
  const map = phase === 'open' ? state.openPhotos : state.closePhotos;
  if (!target) return;
  target.innerHTML = SHIFT_AREAS.map(([key, label, icon]) => {
    const p = map[key];
    return `<div class="photo-check-card ${p ? 'done' : ''}">
      <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
        <span class="fw-semibold" style="font-size:0.84rem;"><i class="bi ${icon}"></i> ${label}</span>
        ${p ? '<span class="status-pill ok">Sudah Difoto</span>' : '<span class="status-pill warn">Wajib</span>'}
      </div>
      ${p ? `<img src="${p.previewUrl}" class="photo-thumb mb-2" alt="${esc(label)}" data-view-img="${p.previewUrl}" data-img-title="${esc(label)}">` : ''}
      <button type="button" class="btn btn-outline-secondary btn-sm w-100" data-cam-phase="${phase}" data-cam-area="${key}">
        <i class="bi bi-camera-fill"></i> ${p ? 'Foto Ulang' : 'Ambil Foto Kamera'}
      </button>
    </div>`;
  }).join('');
}

function renderShiftUI() {
  const hasShift = !!state.todayShift;
  $('#shift-gate').hidden = hasShift;
  $('#shift-bar').hidden = !hasShift;
  if (!hasShift) {
    renderShiftPhotoGrid('open');
    return;
  }
  const { opening, cashSales, qrisSales, kasirOut, kasSeharusnya } = calcKasLaciSeharusnya();
  const isClosed = !!state.todayShift.closed_at;

  $('#shift-bar').innerHTML = `
    <div class="shift-stats">
      <span><i class="bi bi-safe2"></i> Modal Awal: <strong class="num">${rp(opening)}</strong></span>
      <span>Tunai Masuk: <strong class="num">${rp(cashSales)}</strong></span>
      <span>QRIS Masuk: <strong class="num">${rp(qrisSales)}</strong></span>
      <span>Keluar Laci: <strong class="num text-danger">-${rp(kasirOut)}</strong></span>
      <span>Kas Laci Seharusnya: <strong class="num text-success">${rp(kasSeharusnya)}</strong></span>
    </div>
    <div class="d-flex flex-wrap gap-2">
      <button type="button" data-owner class="btn btn-outline-secondary btn-sm" id="btn-edit-shift">
        <i class="bi bi-pencil"></i> Ubah Modal
      </button>
      ${isClosed
        ? `<span class="status-pill ok"><i class="bi bi-lock-fill"></i> Shift Ditutup (${rp(state.todayShift.closing_cash)})</span>`
        : `<button type="button" class="btn btn-danger btn-sm" id="btn-close-shift"><i class="bi bi-lock-fill"></i> Tutup Shift</button>`
      }
    </div>`;
}

async function renderKasir() {
  stockWarnings();
  renderMenuGrid();
  renderCart();
  await Promise.all([loadTodaySales(), loadTodayKasirExpenses(), loadOpenBills()]);
  renderShiftUI();
}

async function uploadPhotoToStorage(blobOrFile, folder) {
  const ext = (blobOrFile.name && blobOrFile.name.split('.').pop()) || 'jpg';
  const filePath = `${folder}/${todayJkt()}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const up = await db.storage.from('bnb-photos').upload(filePath, blobOrFile, {
    contentType: blobOrFile.type || 'image/jpeg',
    upsert: false,
  });
  if (up.error) throw up.error;
  return db.storage.from('bnb-photos').getPublicUrl(filePath).data.publicUrl;
}

/* ---------- LIVE CAMERA & WATERMARK ---------- */
const dlgCam = $('#dlg-camera');
const dlgCloseShift = $('#dlg-close-shift');
const dlgImgPreview = $('#dlg-img-preview');
let camStream = null;
let camFacing = 'environment';
let camCtx = { phase: 'open', area: 'bar', lat: null, lng: null, locationText: 'Mencari GPS…', pendingBlob: null, pendingUrl: null, takenAt: null };

function stopCamStream() {
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
  }
}

async function startCameraStream() {
  stopCamStream();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Browser tidak mendukung kamera langsung. Gunakan Chrome/Safari HTTPS.');
  }
  camStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: camFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  $('#cam-video').srcObject = camStream;
}

function fetchGpsForCamera() {
  camCtx.lat = null;
  camCtx.lng = null;
  camCtx.locationText = 'GPS tidak tersedia';
  $('#cam-gps-status').textContent = 'Mengambil lokasi GPS…';
  if (!navigator.geolocation) {
    $('#cam-gps-status').textContent = 'Perangkat tidak mendukung GPS';
    return;
  }
  navigator.geolocation.getCurrentPosition(
    pos => {
      camCtx.lat = Number(pos.coords.latitude.toFixed(6));
      camCtx.lng = Number(pos.coords.longitude.toFixed(6));
      camCtx.locationText = `${camCtx.lat}, ${camCtx.lng}`;
      $('#cam-gps-status').textContent = `Lokasi terkunci: ${camCtx.locationText}`;
    },
    () => {
      camCtx.locationText = 'Izin lokasi ditolak/tidak aktif';
      $('#cam-gps-status').textContent = camCtx.locationText;
    },
    { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 }
  );
}

async function openCameraModal(phase, area) {
  const areaMeta = SHIFT_AREAS.find(a => a[0] === area);
  camCtx.phase = phase;
  camCtx.area = area;
  camCtx.pendingBlob = null;
  camCtx.pendingUrl = null;
  $('#cam-title').innerHTML = `<i class="bi bi-camera-fill text-success"></i> ${phase === 'open' ? 'Buka Shift' : 'Tutup Shift'} — ${esc(areaMeta?.[1] || area)}`;
  $('#cam-video').hidden = false;
  $('#cam-preview').hidden = true;
  $('#cam-snap').hidden = false;
  $('#cam-retake').hidden = true;
  $('#cam-use').hidden = true;
  dlgCam.showModal();
  fetchGpsForCamera();
  try {
    await startCameraStream();
  } catch (err) {
    toast(err.message || 'Gagal membuka kamera. Pastikan izin kamera aktif.', true);
    dlgCam.close();
  }
}

document.addEventListener('click', e => {
  const camBtn = e.target.closest('[data-cam-area]');
  if (camBtn) {
    openCameraModal(camBtn.dataset.camPhase, camBtn.dataset.camArea);
    return;
  }
  const imgBtn = e.target.closest('[data-view-img]');
  if (imgBtn) {
    $('#img-preview-title').textContent = imgBtn.dataset.imgTitle || 'Foto Bukti';
    $('#img-preview-el').src = imgBtn.dataset.viewImg;
    dlgImgPreview.showModal();
  }
});

$('#img-preview-x').addEventListener('click', () => dlgImgPreview.close());

$('#cam-switch').addEventListener('click', async () => {
  camFacing = camFacing === 'environment' ? 'user' : 'environment';
  try {
    await startCameraStream();
  } catch (_) {
    toast('Kamera lain tidak tersedia', true);
  }
});

$('#cam-snap').addEventListener('click', () => {
  const video = $('#cam-video');
  const canvas = $('#cam-canvas');
  if (!video.videoWidth) return toast('Kamera belum siap', true);

  const maxW = 1280;
  const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, w, h);

  // Watermark tag: Area, Kasir, Jam, Lokasi
  const now = new Date();
  const dtStr = now.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }) + ' WIB';
  const areaLbl = SHIFT_AREAS.find(a => a[0] === camCtx.area)?.[1] || camCtx.area;
  const phaseLbl = camCtx.phase === 'open' ? 'BUKA SHIFT' : 'TUTUP SHIFT';
  const cafeLbl = state.appSettings?.cafe_name || 'BREW AND BLOOM';

  const barH = Math.max(76, Math.round(h * 0.14));
  ctx.fillStyle = 'rgba(15, 23, 20, 0.72)';
  ctx.fillRect(0, h - barH, w, barH);

  const fontSize = Math.max(14, Math.round(w * 0.02));
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.fillText(`${cafeLbl} · ${phaseLbl} · ${areaLbl}`, 16, h - barH + fontSize + 8);

  ctx.font = `${Math.round(fontSize * 0.88)}px sans-serif`;
  ctx.fillStyle = '#d1fae5';
  ctx.fillText(`Kasir: ${state.profile?.name || '-'}   |   ${dtStr}`, 16, h - barH + fontSize * 2 + 14);
  ctx.fillStyle = '#fef3c7';
  ctx.fillText(`Lokasi: ${camCtx.locationText}`, 16, h - barH + fontSize * 3 + 20);

  canvas.toBlob(blob => {
    if (!blob) return;
    camCtx.pendingBlob = blob;
    camCtx.pendingUrl = URL.createObjectURL(blob);
    camCtx.takenAt = now.toISOString();
    $('#cam-preview').src = camCtx.pendingUrl;
    $('#cam-video').hidden = true;
    $('#cam-preview').hidden = false;
    $('#cam-snap').hidden = true;
    $('#cam-retake').hidden = false;
    $('#cam-use').hidden = false;
  }, 'image/jpeg', 0.85);
});

$('#cam-retake').addEventListener('click', () => {
  $('#cam-video').hidden = false;
  $('#cam-preview').hidden = true;
  $('#cam-snap').hidden = false;
  $('#cam-retake').hidden = true;
  $('#cam-use').hidden = true;
});

$('#cam-use').addEventListener('click', () => {
  if (!camCtx.pendingBlob) return;
  const map = camCtx.phase === 'open' ? state.openPhotos : state.closePhotos;
  map[camCtx.area] = {
    blob: camCtx.pendingBlob,
    previewUrl: camCtx.pendingUrl,
    takenAt: camCtx.takenAt,
    locationText: camCtx.locationText,
    lat: camCtx.lat,
    lng: camCtx.lng,
  };
  stopCamStream();
  dlgCam.close();
  renderShiftPhotoGrid(camCtx.phase);
});

$('#cam-close-x').addEventListener('click', () => {
  stopCamStream();
  dlgCam.close();
});
dlgCam.addEventListener('close', stopCamStream);

$('#form-shift').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const missing = SHIFT_AREAS.filter(([k]) => !state.openPhotos[k]);
    if (missing.length) {
      return toast(`Ambil foto kamera dulu untuk: ${missing.map(m => m[1]).join(', ')}`, true);
    }
    const btn = $('#btn-open-shift');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Mengunggah Foto…';
    try {
      const opening = Number($('#shift-opening').value) || 0;
      const note = $('#shift-note').value.trim() || null;
      const r = await db.from('cash_shifts').upsert(
        {
          user_id: state.profile.id,
          opened_by_name: state.profile.name,
          shift_date: todayJkt(),
          opening_cash: opening,
          note,
        },
        { onConflict: 'shift_date' }
      ).select().single();
      if (r.error) throw r.error;
      const shiftId = r.data.id;

      const photoRows = await Promise.all(
        SHIFT_AREAS.map(async ([area]) => {
          const p = state.openPhotos[area];
          const url = await uploadPhotoToStorage(p.blob, `shifts/${shiftId}/open`);
          return {
            shift_id: shiftId,
            phase: 'open',
            area,
            photo_url: url,
            taken_at: p.takenAt,
            taken_by: state.profile.id,
            cashier_name: state.profile.name,
            location_text: p.locationText,
            lat: p.lat,
            lng: p.lng,
          };
        })
      );
      ok(await db.from('shift_photos').insert(photoRows));

      state.openPhotos = {};
      toast('Kasir dibuka & 4 foto kondisi tersimpan!');
      $('#shift-opening').value = '';
      $('#shift-note').value = '';
      await loadMaster();
      await renderKasir();
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-unlock-fill"></i> Mulai Transaksi';
    }
  });
});

$('#shift-bar').addEventListener('click', e => {
  if (e.target.closest('#btn-close-shift')) {
    const { kasSeharusnya } = calcKasLaciSeharusnya();
    $('#close-expected').textContent = rp(kasSeharusnya);
    $('#close-cash-input').value = '';
    $('#close-note').value = '';
    renderShiftPhotoGrid('close');
    dlgCloseShift.showModal();
    return;
  }
  if (!e.target.closest('#btn-edit-shift')) return;
  const cur = Number(state.todayShift?.opening_cash || 0);
  const val = prompt('Ubah jumlah uang modal awal hari ini (Rp):', cur);
  if (val === null) return;
  const numVal = Number(val);
  if (isNaN(numVal) || numVal < 0) return toast('Nominal modal tidak valid', true);
  guard(async () => {
    ok(await db.from('cash_shifts').update({ opening_cash: numVal }).eq('id', state.todayShift.id));
    toast('Modal awal diperbarui');
    await loadMaster();
    renderShiftUI();
  });
});

$('#close-shift-x').addEventListener('click', () => dlgCloseShift.close());
$('#close-shift-cancel').addEventListener('click', () => dlgCloseShift.close());

$('#form-close-shift').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const missing = SHIFT_AREAS.filter(([k]) => !state.closePhotos[k]);
    if (missing.length) {
      return toast(`Ambil 4 foto kondisi akhir dulu: ${missing.map(m => m[1]).join(', ')}`, true);
    }
    const btn = $('#btn-submit-close-shift');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Menyimpan…';
    try {
      const shiftId = state.todayShift.id;
      const { kasSeharusnya } = calcKasLaciSeharusnya();
      const closingCash = Number($('#close-cash-input').value) || 0;
      const closingNote = $('#close-note').value.trim() || null;

      const photoRows = await Promise.all(
        SHIFT_AREAS.map(async ([area]) => {
          const p = state.closePhotos[area];
          const url = await uploadPhotoToStorage(p.blob, `shifts/${shiftId}/close`);
          return {
            shift_id: shiftId,
            phase: 'close',
            area,
            photo_url: url,
            taken_at: p.takenAt,
            taken_by: state.profile.id,
            cashier_name: state.profile.name,
            location_text: p.locationText,
            lat: p.lat,
            lng: p.lng,
          };
        })
      );
      ok(await db.from('shift_photos').insert(photoRows));

      ok(await db.from('cash_shifts').update({
        closed_at: new Date().toISOString(),
        closed_by: state.profile.id,
        closed_by_name: state.profile.name,
        closing_cash: closingCash,
        expected_cash: kasSeharusnya,
        closing_note: closingNote,
      }).eq('id', shiftId));

      state.closePhotos = {};
      dlgCloseShift.close();
      toast('Shift berhasil ditutup & foto kondisi tersimpan');
      await loadMaster();
      await renderKasir();
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-check2-square"></i> Simpan &amp; Tutup Shift';
    }
  });
});

$('#kasir-search').addEventListener('input', renderMenuGrid);

$('#menu-grid').addEventListener('click', e => {
  const b = e.target.closest('.menu-btn');
  if (!b) return;
  state.cart[b.dataset.id] = (state.cart[b.dataset.id] || 0) + 1;
  renderMenuGrid();
  renderCart();
});

$('#cart').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  const q = (state.cart[id] || 0) + (b.dataset.act === 'plus' ? 1 : -1);
  if (q <= 0) delete state.cart[id];
  else state.cart[id] = q;
  renderMenuGrid();
  renderCart();
});

function cartRows() {
  return Object.entries(state.cart)
    .map(([id, q]) => ({ m: state.menus.find(x => x.id === Number(id)), q }))
    .filter(x => x.m);
}

function renderCart() {
  const rows = cartRows();
  $('#cart').innerHTML = rows.length
    ? rows.map(({ m, q }) => `<div class="cart-row">
        <span class="n">${esc(m.name)}</span>
        <button type="button" class="qty-btn" data-act="minus" data-id="${m.id}">−</button>
        <strong class="num" style="min-width:20px;text-align:center;">${q}</strong>
        <button type="button" class="qty-btn" data-act="plus" data-id="${m.id}">+</button>
        <span class="sub num">${rp(m.price * q)}</span>
      </div>`).join('')
    : '<p class="muted mb-0 py-3 text-center">Belum ada pesanan. Ketuk menu di samping untuk menambah.</p>';

  const total = rows.reduce((s, { m, q }) => s + m.price * q, 0);
  $('#cart-total').textContent = rp(total);
  const empty = rows.length === 0;
  $('#btn-checkout').disabled = empty;
  $('#btn-pay-later').disabled = empty;
  $('#btn-split-cart').disabled = empty;
}

$('#btn-clear-cart').addEventListener('click', () => {
  state.cart = {};
  $('#cart-customer').value = '';
  renderMenuGrid();
  renderCart();
});

/* ---------- BAYAR NANTI (OPEN BILLS) & SPLIT BILL ---------- */
const dlgSplit = $('#dlg-split-bill');

async function loadOpenBills() {
  const res = await db.from('open_bills').select('*').order('created_at', { ascending: false });
  if (res.error) {
    $('#open-bills-section').hidden = true;
    return;
  }
  const bills = res.data || [];
  state.openBills = bills;
  $('#open-bills-section').hidden = bills.length === 0;
  $('#open-bills-count').textContent = `${bills.length} tagihan`;
  $('#open-bills-list').innerHTML = bills.map(b => {
    const itemsHtml = (b.items || []).map(it =>
      `<div class="d-flex justify-content-between" style="font-size:0.82rem;">
        <span>${esc(it.name)} ×${it.qty}</span>
        <span class="num">${rp(it.price * it.qty)}</span>
      </div>`
    ).join('');
    return `<div class="card-box open-bill-card">
      <div class="row-between mb-2">
        <div>
          <strong style="font-size:0.96rem;"><i class="bi bi-person-fill text-warning"></i> ${esc(b.customer_name)}</strong>
          <div class="muted" style="font-size:0.75rem;">${timeJkt(b.created_at)} · Kasir: ${esc(b.cashier_name || '-')}</div>
        </div>
        <strong class="num text-success" style="font-size:1.05rem;">${rp(b.total)}</strong>
      </div>
      <div class="mb-3 d-grid gap-1">${itemsHtml}</div>
      <div class="d-flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary btn-sm flex-fill" data-bill-pay="${b.id}">
          <i class="bi bi-credit-card"></i> Bayar Lunas
        </button>
        <button type="button" class="btn btn-outline-secondary btn-sm" data-bill-split="${b.id}">
          <i class="bi bi-scissors"></i> Split
        </button>
        <button type="button" class="btn btn-outline-secondary btn-sm" data-bill-edit="${b.id}" title="Muat ke keranjang / tambah pesanan">
          <i class="bi bi-pencil"></i>
        </button>
        <button type="button" class="btn btn-outline-secondary btn-sm" data-bill-del="${b.id}" title="Hapus tagihan">
          <i class="bi bi-trash"></i>
        </button>
      </div>
    </div>`;
  }).join('');
}

$('#btn-pay-later').addEventListener('click', () => {
  if (!state.todayShift) {
    toast('Buka kasir terlebih dahulu sebelum menyimpan pesanan!', true);
    $('#shift-opening').focus();
    return;
  }
  const rows = cartRows();
  if (!rows.length) return;
  let cust = $('#cart-customer').value.trim();
  if (!cust) {
    cust = prompt('Masukkan Nama Pelanggan / Nomor Meja untuk Bayar Nanti:', '');
    if (cust === null) return;
    cust = cust.trim();
    if (!cust) return toast('Nama pelanggan wajib diisi untuk Bayar Nanti', true);
  }
  guard(async () => {
    const items = rows.map(({ m, q }) => ({ menu_id: m.id, name: m.name, price: Number(m.price), qty: q }));
    const total = rows.reduce((s, { m, q }) => s + Number(m.price) * q, 0);
    ok(await db.from('open_bills').insert({
      user_id: state.profile.id,
      cashier_name: state.profile.name,
      customer_name: cust,
      items,
      total,
    }));
    state.cart = {};
    $('#cart-customer').value = '';
    toast(`Pesanan "${cust}" disimpan ke Bayar Nanti`);
    renderMenuGrid();
    renderCart();
    await loadOpenBills();
  });
});

$('#open-bills-list').addEventListener('click', e => {
  const payBtn = e.target.closest('[data-bill-pay]');
  if (payBtn) {
    const bill = state.openBills.find(b => b.id === Number(payBtn.dataset.billPay));
    if (!bill) return;
    openCheckoutModal({
      mode: 'bill',
      billId: bill.id,
      customerName: bill.customer_name,
      rows: (bill.items || []).map(it => ({ m: { id: it.menu_id, name: it.name, price: Number(it.price) }, q: it.qty })),
    });
    return;
  }
  const splitBtn = e.target.closest('[data-bill-split]');
  if (splitBtn) {
    const bill = state.openBills.find(b => b.id === Number(splitBtn.dataset.billSplit));
    if (bill) openSplitModal({ mode: 'bill', billId: bill.id, customerName: bill.customer_name, items: bill.items || [] });
    return;
  }
  const editBtn = e.target.closest('[data-bill-edit]');
  if (editBtn) {
    const bill = state.openBills.find(b => b.id === Number(editBtn.dataset.billEdit));
    if (!bill) return;
    if (Object.keys(state.cart).length && !confirm('Keranjang saat ini tidak kosong. Timpa dengan pesanan ini?')) return;
    guard(async () => {
      state.cart = {};
      (bill.items || []).forEach(it => { state.cart[it.menu_id] = it.qty; });
      $('#cart-customer').value = bill.customer_name;
      ok(await db.from('open_bills').delete().eq('id', bill.id));
      toast(`Pesanan "${bill.customer_name}" dimuat ke keranjang`);
      renderMenuGrid();
      renderCart();
      await loadOpenBills();
    });
    return;
  }
  const delBtn = e.target.closest('[data-bill-del]');
  if (delBtn) {
    const bill = state.openBills.find(b => b.id === Number(delBtn.dataset.billDel));
    if (!bill || !confirm(`Hapus tagihan belum lunas "${bill.customer_name}"?`)) return;
    guard(async () => {
      ok(await db.from('open_bills').delete().eq('id', bill.id));
      toast('Tagihan dihapus');
      await loadOpenBills();
    });
  }
});

function setSplitMode(mode) {
  if (!state.splitCtx) return;
  state.splitCtx.tab = mode;
  $$('#split-mode-tabs button').forEach(b => b.classList.toggle('active', b.dataset.splitMode === mode));
  $('#split-item-box').hidden = mode !== 'item';
  $('#split-equal-box').hidden = mode !== 'equal';
  updateSplitSummary();
}

function updateSplitSummary() {
  const ctx = state.splitCtx;
  if (!ctx) return;
  const fullTotal = ctx.items.reduce((s, it) => s + Number(it.price) * it.qty, 0);
  if (ctx.tab === 'equal') {
    const ppl = Math.max(2, Number($('#split-people').value) || 2);
    const perPerson = Math.ceil(fullTotal / ppl);
    $('#split-per-person').textContent = rp(perPerson);
    $('#split-equal-note').textContent = `Total ${rp(fullTotal)} ÷ ${ppl} orang`;
    $('#split-pay-total').textContent = rp(fullTotal);
    $('#split-rem-total').textContent = rp(0);
    $('#btn-split-proceed').disabled = false;
    $('#btn-split-proceed').innerHTML = '<i class="bi bi-credit-card"></i> Bayar Penuh Sekarang';
    return;
  }
  let paySum = 0;
  ctx.items.forEach(it => {
    const q = ctx.selected[it.menu_id] || 0;
    paySum += Number(it.price) * q;
  });
  $('#split-pay-total').textContent = rp(paySum);
  $('#split-rem-total').textContent = rp(Math.max(0, fullTotal - paySum));
  $('#btn-split-proceed').disabled = paySum <= 0;
  $('#btn-split-proceed').innerHTML = '<i class="bi bi-credit-card"></i> Bayar Bagian Ini';
}

function openSplitModal(ctx) {
  if (!state.todayShift) {
    toast('Buka kasir terlebih dahulu!', true);
    return;
  }
  const selected = {};
  ctx.items.forEach(it => { selected[it.menu_id] = 0; });
  state.splitCtx = { ...ctx, selected, tab: 'item' };
  $('#split-cust-label').textContent = ctx.customerName ? `Pelanggan: ${ctx.customerName}` : 'Pesanan Keranjang';
  $('#split-items-list').innerHTML = ctx.items.map(it => `
    <div class="cart-row">
      <span class="n">${esc(it.name)} <span class="muted">(maks ${it.qty})</span></span>
      <button type="button" class="qty-btn" data-sp-act="minus" data-sp-id="${it.menu_id}">−</button>
      <strong class="num" id="sp-qty-${it.menu_id}" style="min-width:20px;text-align:center;">0</strong>
      <button type="button" class="qty-btn" data-sp-act="plus" data-sp-id="${it.menu_id}">+</button>
      <span class="sub num" id="sp-sub-${it.menu_id}">Rp0</span>
    </div>
  `).join('');
  setSplitMode('item');
  dlgSplit.showModal();
}

$('#split-items-list').addEventListener('click', e => {
  const b = e.target.closest('button[data-sp-act]');
  if (!b || !state.splitCtx) return;
  const id = Number(b.dataset.spId);
  const item = state.splitCtx.items.find(x => Number(x.menu_id) === id);
  if (!item) return;
  const cur = state.splitCtx.selected[id] || 0;
  const next = b.dataset.spAct === 'plus' ? Math.min(item.qty, cur + 1) : Math.max(0, cur - 1);
  state.splitCtx.selected[id] = next;
  $(`#sp-qty-${id}`).textContent = next;
  $(`#sp-sub-${id}`).textContent = rp(Number(item.price) * next);
  updateSplitSummary();
});

$('#split-mode-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-split-mode]');
  if (b) setSplitMode(b.dataset.splitMode);
});
$('#split-people').addEventListener('input', updateSplitSummary);
$('#split-close-x').addEventListener('click', () => dlgSplit.close());
$('#split-cancel').addEventListener('click', () => dlgSplit.close());

$('#btn-split-cart').addEventListener('click', () => {
  const rows = cartRows();
  if (!rows.length) return;
  openSplitModal({
    mode: 'cart',
    customerName: $('#cart-customer').value.trim(),
    items: rows.map(({ m, q }) => ({ menu_id: m.id, name: m.name, price: Number(m.price), qty: q })),
  });
});

$('#btn-split-proceed').addEventListener('click', () => {
  const ctx = state.splitCtx;
  if (!ctx) return;
  let chosenRows = [];
  if (ctx.tab === 'equal') {
    chosenRows = ctx.items.map(it => ({ m: { id: it.menu_id, name: it.name, price: Number(it.price) }, q: it.qty }));
  } else {
    chosenRows = ctx.items
      .filter(it => (ctx.selected[it.menu_id] || 0) > 0)
      .map(it => ({ m: { id: it.menu_id, name: it.name, price: Number(it.price) }, q: ctx.selected[it.menu_id] }));
  }
  if (!chosenRows.length) return;
  dlgSplit.close();
  openCheckoutModal({
    mode: ctx.mode === 'bill' ? (ctx.tab === 'equal' ? 'bill' : 'bill_split') : (ctx.tab === 'equal' ? 'cart' : 'cart_split'),
    billId: ctx.billId,
    customerName: ctx.customerName,
    rows: chosenRows,
  });
});

/* ---------- CHECKOUT (CASH / QRIS) & STRUK ---------- */
const dlgCheckout = $('#dlg-checkout');
const dlgReceipt = $('#dlg-receipt');

function checkoutTotal() {
  const rows = state.checkoutCtx?.rows || [];
  return rows.reduce((s, { m, q }) => s + Number(m.price) * q, 0);
}

function openCheckoutModal(ctx) {
  if (!state.todayShift) {
    toast('Masukkan uang modal awal kasir terlebih dahulu sebelum bertransaksi!', true);
    $('#shift-opening').focus();
    return;
  }
  state.checkoutCtx = ctx;
  const rows = ctx.rows || [];
  if (!rows.length) return;
  const total = checkoutTotal();
  $('#checkout-items').innerHTML =
    (ctx.customerName ? `<div class="ck-row pb-1 mb-1" style="border-bottom:1px dashed var(--line);"><span>Pelanggan</span><strong>${esc(ctx.customerName)}</strong></div>` : '') +
    rows.map(({ m, q }) =>
      `<div class="ck-row"><span>${esc(m.name)} ×${q}</span><strong class="num">${rp(Number(m.price) * q)}</strong></div>`
    ).join('');
  $('#checkout-total').textContent = rp(total);
  $('#pay-cash-input').value = total;
  setPayMethod('cash');
  dlgCheckout.showModal();
}

function setPayMethod(method) {
  state.payMethod = method;
  $$('#pay-method-tabs button').forEach(b => b.classList.toggle('active', b.dataset.pay === method));
  $('#pay-cash-box').hidden = method !== 'cash';
  $('#pay-qris-box').hidden = method !== 'qris';
  updateCashChange();
}

function updateCashChange() {
  const total = checkoutTotal();
  const paid = Number($('#pay-cash-input').value) || 0;
  const diff = paid - total;
  const el = $('#pay-change');
  if (diff < 0) {
    el.textContent = 'Kurang ' + rp(Math.abs(diff));
    el.style.color = 'var(--err)';
  } else {
    el.textContent = rp(diff);
    el.style.color = 'var(--ok)';
  }
}

$('#btn-checkout').addEventListener('click', () => {
  const rows = cartRows();
  if (!rows.length) return;
  openCheckoutModal({
    mode: 'cart',
    customerName: $('#cart-customer').value.trim(),
    rows,
  });
});

$('#checkout-cancel').addEventListener('click', () => dlgCheckout.close());
$('#checkout-close-x').addEventListener('click', () => dlgCheckout.close());
$('#pay-method-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-pay]');
  if (b) setPayMethod(b.dataset.pay);
});
$('#pay-cash-input').addEventListener('input', updateCashChange);
$('#pay-quick-btns').addEventListener('click', e => {
  const b = e.target.closest('button[data-quick]');
  if (!b) return;
  const total = checkoutTotal();
  $('#pay-cash-input').value = b.dataset.quick === 'exact' ? total : Number(b.dataset.quick);
  updateCashChange();
});

$('#form-checkout').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const ctx = state.checkoutCtx;
    const rows = ctx?.rows || [];
    if (!rows.length) return;
    const total = checkoutTotal();
    const method = state.payMethod;
    const paid = method === 'qris' ? total : Number($('#pay-cash-input').value) || 0;
    if (method === 'cash' && paid < total) {
      throw new Error('Uang tunai yang diterima kurang dari total tagihan');
    }

    const btn = $('#btn-confirm-pay');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Memproses…';
    try {
      const items = rows.map(({ m, q }) => ({ menu_id: m.id, qty: q }));
      let saleId;
      if (ctx.mode === 'bill' || ctx.mode === 'bill_split') {
        saleId = ok(await db.rpc('pay_open_bill', {
          p_bill_id: ctx.billId,
          p_items: items,
          p_payment_method: method,
          p_paid_amount: paid,
        }));
      } else {
        saleId = ok(await db.rpc('create_sale', {
          p_items: items,
          p_payment_method: method,
          p_paid_amount: paid,
          p_customer_name: ctx.customerName || null,
        }));
        if (ctx.mode === 'cart_split') {
          rows.forEach(({ m, q }) => {
            const rem = (state.cart[m.id] || 0) - q;
            if (rem <= 0) delete state.cart[m.id];
            else state.cart[m.id] = rem;
          });
        } else {
          state.cart = {};
          $('#cart-customer').value = '';
        }
      }
      dlgCheckout.close();
      toast('Penjualan berhasil, stok terpotong otomatis');
      await loadMaster();
      await renderKasir();
      await openReceipt(saleId);
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-check2-circle"></i> Konfirmasi &amp; Struk';
    }
  });
});

async function openReceipt(saleId) {
  const sale = ok(
    await db
      .from('sales')
      .select('id,sold_at,total,payment_method,paid_amount,change_amount,customer_name,sale_items(qty,price,subtotal,menus(name))')
      .eq('id', saleId)
      .single()
  );
  const dt = new Date(sale.sold_at);
  const dateStr = dt.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = timeJkt(sale.sold_at);
  const methodLabel = (sale.payment_method || 'cash') === 'qris' ? 'QRIS' : 'Tunai (Cash)';
  const paid = Number(sale.paid_amount || sale.total);
  const change = Number(sale.change_amount || 0);

  const cfg = state.appSettings || {};
  const cafeName = cfg.cafe_name || 'BREW AND BLOOM';
  const cafeSub = cfg.cafe_subtitle || '';
  const cafePhone = cfg.cafe_phone || '';
  const footerHtml = esc(cfg.receipt_footer || 'Terima kasih sudah berkunjung!').replace(/\n/g, '<br>');

  $('#receipt-paper').innerHTML = `
    <div class="rc-head">
      <h4>${esc(cafeName)}</h4>
      ${cafeSub ? `<div>${esc(cafeSub)}</div>` : ''}
      ${cafePhone ? `<div>${esc(cafePhone)}</div>` : ''}
    </div>
    <div class="rc-meta">
      <div class="rc-row"><span>No. Struk</span><span>#${sale.id}</span></div>
      <div class="rc-row"><span>Tanggal</span><span>${dateStr} ${timeStr}</span></div>
      ${sale.customer_name ? `<div class="rc-row"><span>Pelanggan</span><span>${esc(sale.customer_name)}</span></div>` : ''}
      ${cfg.receipt_show_cashier !== false ? `<div class="rc-row"><span>Kasir</span><span>${esc(state.profile?.name || '-')}</span></div>` : ''}
    </div>
    <div class="rc-items">
      ${(sale.sale_items || []).map(it => `
        <div><strong>${esc(it.menus?.name || 'Menu')}</strong></div>
        <div class="rc-row">
          <span>${it.qty} × ${rp(it.price)}</span>
          <span>${rp(it.subtotal)}</span>
        </div>
      `).join('')}
    </div>
    <div class="rc-row fw-bold" style="font-size:0.95rem;">
      <span>TOTAL</span>
      <span>${rp(sale.total)}</span>
    </div>
    ${cfg.receipt_show_method !== false ? `
      <div class="rc-row mt-1">
        <span>Metode Bayar</span>
        <span>${methodLabel}</span>
      </div>
    ` : ''}
    ${sale.payment_method === 'qris' ? '' : `
      <div class="rc-row"><span>Tunai</span><span>${rp(paid)}</span></div>
      <div class="rc-row"><span>Kembalian</span><span>${rp(change)}</span></div>
    `}
    <div class="rc-foot">${footerHtml}</div>
  `;
  dlgReceipt.showModal();
}

$('#btn-print-receipt').addEventListener('click', () => window.print());
$('#btn-close-receipt').addEventListener('click', () => dlgReceipt.close());
$('#receipt-close-x').addEventListener('click', () => dlgReceipt.close());

async function loadTodaySales() {
  const [s, e] = dayRange(todayJkt());
  const rows = ok(
    await db
      .from('sales')
      .select('id,sold_at,total,payment_method,customer_name,sale_items(qty,menus(name))')
      .gte('sold_at', s)
      .lt('sold_at', e)
      .order('sold_at', { ascending: false })
      .limit(40)
  );
  state.todaySales = rows;
  const sum = rows.reduce((a, r) => a + Number(r.total), 0);
  $('#today-sales').innerHTML = rows.length
    ? `<p class="muted mb-2"><strong>${rows.length}</strong> transaksi · Total <strong>${rp(sum)}</strong></p>
       <div class="scroll"><table class="table table-sm table-hover align-middle mb-0">
         <tr><th>Jam</th><th>Pesanan</th><th>Metode</th><th class="r">Total</th><th class="r">Struk</th></tr>` +
         rows.map(r => {
           const isQris = r.payment_method === 'qris';
           const cust = r.customer_name ? `<div><small class="text-success fw-semibold"><i class="bi bi-person"></i> ${esc(r.customer_name)}</small></div>` : '';
           return `<tr>
             <td class="num">${timeJkt(r.sold_at)}</td>
             <td>${cust}${(r.sale_items || []).map(i => `${esc(i.menus?.name)} ×${i.qty}`).join(', ')}</td>
             <td><span class="status-pill ${isQris ? 'ok' : 'warn'}">${isQris ? 'QRIS' : 'Tunai'}</span></td>
             <td class="r num fw-semibold">${rp(r.total)}</td>
             <td class="r"><button type="button" class="btn btn-outline-secondary btn-sm" data-receipt="${r.id}"><i class="bi bi-receipt"></i></button></td>
           </tr>`;
         }).join('') +
       `</table></div>`
    : '<div class="card-box muted text-center">Belum ada penjualan hari ini.</div>';
}

$('#today-sales').addEventListener('click', e => {
  const b = e.target.closest('[data-receipt]');
  if (b) guard(() => openReceipt(Number(b.dataset.receipt)));
});

async function loadTodayKasirExpenses() {
  const rows = ok(
    await db
      .from('cash_entries')
      .select('id,type,amount,description,category,receipt_url,created_at')
      .eq('entry_date', todayJkt())
      .eq('wallet', 'kas_kasir')
      .order('id', { ascending: false })
  );
  state.todayKasirCash = rows;
  const expenses = rows.filter(x => x.type === 'expense');
  const totalExp = expenses.reduce((a, x) => a + Number(x.amount), 0);
  $('#today-kasir-expenses').innerHTML = expenses.length
    ? `<p class="muted mb-2" style="font-size:0.82rem;">Total keluar laci hari ini: <strong class="text-danger num">${rp(totalExp)}</strong></p>
       <div class="scroll"><table class="table table-sm align-middle mb-0">
         <tr><th>Keterangan</th><th class="r">Nominal</th><th class="r">Bukti</th></tr>` +
         expenses.map(x => `<tr>
           <td>${esc(x.description)} <span class="muted" style="font-size:0.75rem;">(${esc(KAS_CAT[x.category] || x.category)})</span></td>
           <td class="r num text-danger fw-semibold">-${rp(x.amount)}</td>
           <td class="r">${x.receipt_url ? `<button type="button" class="btn btn-outline-secondary btn-sm" data-view-img="${esc(x.receipt_url)}" data-img-title="Struk: ${esc(x.description)}"><i class="bi bi-image"></i></button>` : '<span class="muted">—</span>'}</td>
         </tr>`).join('') +
       `</table></div>`
    : '<p class="muted mb-0 text-center" style="font-size:0.82rem;">Belum ada pengeluaran dari laci hari ini.</p>';
}

$('#form-kasir-expense').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const amount = Number($('#kasir-exp-amount').value);
    const description = $('#kasir-exp-desc').value.trim();
    if (!amount || amount <= 0 || !description) return;
    const file = $('#kasir-exp-receipt').files?.[0];
    let receiptUrl = null;
    if (file) {
      receiptUrl = await uploadPhotoToStorage(file, 'receipts');
    }
    ok(await db.from('cash_entries').insert({
      type: 'expense',
      amount,
      entry_date: todayJkt(),
      description,
      wallet: 'kas_kasir',
      category: 'pengeluaran_kasir',
      user_id: state.profile.id,
      receipt_url: receiptUrl,
    }));
    $('#kasir-exp-amount').value = '';
    $('#kasir-exp-desc').value = '';
    $('#kasir-exp-receipt').value = '';
    toast('Pengeluaran laci kasir tercatat');
    await loadTodayKasirExpenses();
    renderShiftUI();
  });
});

/* ---------- BAHAN & PEMBELIAN ---------- */
function statusBadge(i) {
  const s = Number(i.stock), m = Number(i.min_stock);
  if (s < 0) return '<span class="status-pill err">Minus</span>';
  if (m > 0 && s <= m) return '<span class="status-pill warn">Rendah</span>';
  return '<span class="status-pill ok">OK</span>';
}

function stockText(i) {
  let t = `<span class="num fw-semibold">${num(i.stock)} ${i.unit}</span>`;
  if (Number(i.pack_size) > 0) {
    t += ` <span class="muted">(≈ ${num(i.stock / i.pack_size)} ${esc(i.pack_name || 'kemasan')})</span>`;
  }
  return t;
}

function renderBahanTable() {
  const q = ($('#bahan-search')?.value || '').trim().toLowerCase();
  const list = state.ingredients.filter(
    i => (state.bahanCat === 'all' || i.category === state.bahanCat) && (!q || i.name.toLowerCase().includes(q))
  );

  $('#tbl-ing').innerHTML =
    '<tr><th>Bahan</th><th>Kategori</th><th>Konversi Kemasan</th><th class="r">Stok Saat Ini</th><th class="r">Minimum</th><th class="r">Harga Beli</th><th>Status</th><th data-owner class="r">Aksi</th></tr>' +
    (list.length
      ? list.map(i => {
          const uc = unitCost(i);
          const packLbl = i.pack_size > 0 ? (i.pack_name || 'kemasan') : i.unit;
          const convTxt = Number(i.pack_size) > 0
            ? `<span class="num">1 ${esc(packLbl)} = ${num(i.pack_size)} ${i.unit}</span>`
            : `<span class="muted">Satuan dasar (${i.unit})</span>`;
          const priceUp = Number(i.prev_pack_price) > 0 && Number(i.pack_price) > Number(i.prev_pack_price);
          const priceTxt = Number(i.pack_price) > 0
            ? `<span class="num fw-semibold">${rp(i.pack_price)}</span> <span class="muted">/ ${esc(packLbl)}</span> ${priceUp ? '<span class="status-pill err" style="font-size:0.7rem;">Naik</span>' : ''}<br><span class="muted num" style="font-size:0.78rem;">(${rp(uc)} / ${i.unit})</span>`
            : '<span class="muted">—</span>';
          return `<tr>
            <td class="fw-semibold">${esc(i.name)}</td>
            <td><span class="muted">${CAT[i.category]}</span></td>
            <td>${convTxt}</td>
            <td class="r">${stockText(i)}</td>
            <td class="r num">${num(i.min_stock)} ${i.unit}</td>
            <td class="r">${priceTxt}</td>
            <td>${statusBadge(i)}</td>
            <td data-owner class="r text-nowrap">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-edit="${i.id}" title="Ubah"><i class="bi bi-pencil"></i></button>
              <button type="button" class="btn btn-outline-danger btn-sm" data-deling="${i.id}" title="Hapus"><i class="bi bi-trash"></i></button>
            </td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="8" class="muted text-center py-4">Tidak ada bahan yang cocok.</td></tr>');
}

function renderBahan() {
  const total = state.ingredients.length;
  const minus = state.ingredients.filter(i => Number(i.stock) < 0).length;
  const low = state.ingredients.filter(i => Number(i.stock) >= 0 && Number(i.min_stock) > 0 && Number(i.stock) <= Number(i.min_stock)).length;
  const okCount = total - minus - low;

  $('#bahan-kpi').innerHTML = [
    ['Total Bahan', total, 'bi-boxes', ''],
    ['Stok Aman', okCount, 'bi-check-circle', 'text-success'],
    ['Stok Rendah', low, 'bi-exclamation-triangle', 'text-warning'],
    ['Stok Minus', minus, 'bi-x-circle', 'text-danger'],
  ].map(([k, v, ic, cls]) => `<div class="kpi-card">
    <span class="kpi-label"><i class="bi ${ic} ${cls}"></i> ${k}</span>
    <strong class="kpi-value ${cls}">${v}</strong>
  </div>`).join('');

  renderBahanTable();

  const sel = $('#pur-ing');
  const cur = sel.value;
  sel.innerHTML = state.ingredients.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('');
  if (cur) sel.value = cur;
  updatePurchaseHint();
  renderPrepUI();
  return loadPriceHistory();
}

$('#bahan-cat-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-cat]');
  if (!b) return;
  state.bahanCat = b.dataset.cat;
  $$('#bahan-cat-tabs button').forEach(x => x.classList.toggle('active', x === b));
  renderBahanTable();
});
$('#bahan-search').addEventListener('input', renderBahanTable);

function updatePurchaseHint(autoFillCost = false) {
  const i = ingById($('#pur-ing').value);
  if (!i) return;
  const hasPack = Number(i.pack_size) > 0;
  const modeSel = $('#pur-mode');
  if (!hasPack) modeSel.value = 'base';
  modeSel.querySelector('option[value="pack"]').disabled = !hasPack;

  const isPack = modeSel.value === 'pack' && hasPack;
  const packName = i.pack_name || 'kemasan';
  const unitLabel = isPack ? packName : i.unit;
  $('#pur-unit').textContent = `(${unitLabel})`;

  const q = Number($('#pur-qty').value);
  const addBase = isPack ? q * Number(i.pack_size) : q;
  if (autoFillCost && q > 0) {
    const cost = isPack ? q * Number(i.pack_price || 0) : q * unitCost(i);
    if (cost > 0) $('#pur-cost').value = Math.round(cost);
  }
  $('#pur-preview').textContent = q > 0
    ? `Konversi: Stok bertambah +${num(addBase)} ${i.unit}` +
      (isPack ? ` (${num(q)} ${packName} × ${num(i.pack_size)} ${i.unit})` : hasPack ? ` (≈ ${num(q / Number(i.pack_size))} ${packName})` : '')
    : (hasPack ? `Info konversi: 1 ${packName} = ${num(i.pack_size)} ${i.unit}` : '');
  updatePurchasePriceAlert();
}

function updatePurchasePriceAlert() {
  const box = $('#pur-price-alert');
  const i = ingById($('#pur-ing').value);
  const q = Number($('#pur-qty').value);
  const totalCost = Number($('#pur-cost').value) || 0;
  if (!i || q <= 0 || totalCost <= 0) {
    box.hidden = true;
    return;
  }
  const hasPack = Number(i.pack_size) > 0;
  const isPack = $('#pur-mode').value === 'pack' && hasPack;
  const packQty = isPack ? q : (hasPack ? q / Number(i.pack_size) : q);
  const newPackPrice = packQty > 0 ? totalCost / packQty : 0;
  const oldPackPrice = Number(i.pack_price || 0);
  const packLbl = hasPack ? (i.pack_name || 'kemasan') : i.unit;

  if (oldPackPrice <= 0) {
    box.hidden = false;
    box.style.background = 'var(--pri-soft)';
    box.style.color = 'var(--pri)';
    box.style.borderColor = 'color-mix(in srgb, var(--pri) 25%, transparent)';
    box.innerHTML = `<i class="bi bi-info-circle-fill fs-5"></i><div>Harga beli baru dicatat: <strong>${rp(newPackPrice)} / ${esc(packLbl)}</strong> (${rp(newPackPrice / (hasPack ? Number(i.pack_size) : 1))} / ${i.unit}).</div>`;
    return;
  }

  const diffPct = ((newPackPrice - oldPackPrice) / oldPackPrice) * 100;
  if (Math.abs(diffPct) < 0.5) {
    box.hidden = true;
    return;
  }

  const affectedMenus = state.recipes
    .filter(r => r.ingredient_id === i.id)
    .map(r => state.menus.find(m => m.id === r.menu_id)?.name)
    .filter(Boolean);

  box.hidden = false;
  if (diffPct > 0) {
    box.style.background = 'var(--err-soft)';
    box.style.color = 'var(--err)';
    box.style.borderColor = 'color-mix(in srgb, var(--err) 30%, transparent)';
    box.innerHTML = `<i class="bi bi-graph-up-arrow fs-5"></i><div>
      <strong>Peringatan Harga Naik +${num(diffPct)}%!</strong>
      Harga ${esc(i.name)} naik dari <strong>${rp(oldPackPrice)}</strong> → <strong>${rp(newPackPrice)} / ${esc(packLbl)}</strong>.
      ${affectedMenus.length ? `<br><small>Berdampak ke HPP menu: <strong>${affectedMenus.map(esc).join(', ')}</strong>. Pilih mode update harga HPP di atas (Rata-rata atau Pakai Harga Baru) agar margin tetap aman.</small>` : ''}
    </div>`;
  } else {
    box.style.background = 'var(--ok-soft)';
    box.style.color = 'var(--ok)';
    box.style.borderColor = 'color-mix(in srgb, var(--ok) 30%, transparent)';
    box.innerHTML = `<i class="bi bi-graph-down-arrow fs-5"></i><div>
      <strong>Harga Turun ${num(diffPct)}%!</strong>
      Harga ${esc(i.name)} turun dari <strong>${rp(oldPackPrice)}</strong> → <strong>${rp(newPackPrice)} / ${esc(packLbl)}</strong>.
    </div>`;
  }
}

$('#pur-ing').addEventListener('change', () => updatePurchaseHint(true));
$('#pur-mode').addEventListener('change', () => updatePurchaseHint(true));
$('#pur-qty').addEventListener('input', () => updatePurchaseHint(true));
$('#pur-cost').addEventListener('input', updatePurchasePriceAlert);

$('#form-purchase').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const i = ingById($('#pur-ing').value);
    const q = Number($('#pur-qty').value);
    const hasPack = Number(i?.pack_size) > 0;
    const isPack = $('#pur-mode').value === 'pack' && hasPack;
    const pPackQty = isPack ? q : (hasPack ? q / Number(i.pack_size) : q);

    ok(await db.rpc('create_purchase', {
      p_ingredient_id: Number($('#pur-ing').value),
      p_pack_qty: pPackQty,
      p_total_cost: Number($('#pur-cost').value) || 0,
      p_price_mode: $('#pur-price-mode').value || 'avg',
      p_wallet: $('#pur-wallet').value || 'kas_owner',
    }));
    toast('Pembelian tersimpan, stok & harga diperbarui');
    $('#pur-qty').value = '';
    $('#pur-cost').value = 0;
    $('#pur-price-alert').hidden = true;
    await loadMaster();
    await renderBahan();
  });
});

/* ---------- PRODUKSI BAHAN SENDIRI (HOMEMADE BATCH) ---------- */
function renderPrepUI() {
  const tSel = $('#prep-target');
  const aSel = $('#prep-add-ing');
  const curT = tSel.value;
  const curA = aSel.value;
  const opts = state.ingredients.map(i => `<option value="${i.id}">${esc(i.name)} (${i.unit})</option>`).join('');
  tSel.innerHTML = opts;
  aSel.innerHTML = opts;
  if (curT) tSel.value = curT;
  else {
    const def = state.ingredients.find(i => /simple syrup|sirup lemon/i.test(i.name));
    if (def) tSel.value = def.id;
  }
  if (curA) aSel.value = curA;
  updatePrepUnits();
  renderPrepItems();
}

function updatePrepUnits() {
  const t = ingById($('#prep-target').value);
  const a = ingById($('#prep-add-ing').value);
  $('#prep-target-unit').textContent = t ? `(${t.unit})` : '';
  $('#prep-add-unit').textContent = a ? `(${a.unit})` : '';
}
$('#prep-target').addEventListener('change', () => { updatePrepUnits(); renderPrepSummary(); });
$('#prep-add-ing').addEventListener('change', updatePrepUnits);
$('#prep-output').addEventListener('input', renderPrepSummary);
$('#prep-extra').addEventListener('input', renderPrepSummary);

$('#btn-prep-add').addEventListener('click', () => {
  const ingId = Number($('#prep-add-ing').value);
  const qty = Number($('#prep-add-qty').value);
  const targetId = Number($('#prep-target').value);
  if (!ingId || qty <= 0) return toast('Isi takaran bahan penyusun dengan benar', true);
  if (ingId === targetId) return toast('Bahan penyusun tidak boleh sama dengan bahan hasil produksi', true);

  const existing = state.prepItems.find(x => x.ingredient_id === ingId);
  if (existing) existing.qty += qty;
  else state.prepItems.push({ ingredient_id: ingId, qty });

  $('#prep-add-qty').value = '';
  renderPrepItems();
});

$('#tbl-prep-items').addEventListener('click', e => {
  const b = e.target.closest('[data-delprep]');
  if (!b) return;
  state.prepItems = state.prepItems.filter(x => x.ingredient_id !== Number(b.dataset.delprep));
  renderPrepItems();
});

function renderPrepItems() {
  $('#tbl-prep-items').innerHTML =
    '<tr><th>Bahan Penyusun</th><th class="r">Takaran</th><th class="r">Biaya Bahan</th><th class="r">Aksi</th></tr>' +
    (state.prepItems.length
      ? state.prepItems.map(it => {
          const i = ingById(it.ingredient_id);
          const cost = Number(it.qty) * unitCost(i);
          return `<tr>
            <td class="fw-semibold">${esc(i?.name)}</td>
            <td class="r num">${num(it.qty)} ${i?.unit || ''}</td>
            <td class="r num">${rp(cost)}</td>
            <td class="r"><button type="button" class="btn btn-outline-danger btn-sm" data-delprep="${it.ingredient_id}"><i class="bi bi-trash"></i></button></td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="4" class="muted text-center py-3">Belum ada bahan penyusun. Tambahkan di atas (mis. Gula pasir 1000 g + Air 1000 ml).</td></tr>');
  renderPrepSummary();
}

function renderPrepSummary() {
  const t = ingById($('#prep-target').value);
  const matCost = state.prepItems.reduce((s, it) => s + Number(it.qty) * unitCost(ingById(it.ingredient_id)), 0);
  const extra = Number($('#prep-extra').value) || 0;
  const total = matCost + extra;
  const outQty = Number($('#prep-output').value) || 0;
  const unitPrice = outQty > 0 ? total / outQty : 0;

  $('#prep-summary').innerHTML = [
    ['Modal Bahan', rp(matCost), ''],
    ['Biaya Tambahan', rp(extra), ''],
    ['Total Biaya Batch', rp(total), 'text-warning'],
    [`Harga Dasar / ${t?.unit || 'satuan'}`, outQty > 0 ? `${rp(unitPrice)} / ${t?.unit || ''}` : 'Isi hasil jadi', 'text-success'],
  ].map(([k, v, cls]) => `<div class="kpi-card" style="padding:12px;">
    <span class="kpi-label">${k}</span>
    <strong class="kpi-value ${cls}" style="font-size:1.05rem;">${v}</strong>
  </div>`).join('');
}

$('#form-prep').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    if (!state.prepItems.length) throw new Error('Tambahkan minimal satu bahan penyusun');
    const outQty = Number($('#prep-output').value);
    if (!outQty || outQty <= 0) throw new Error('Isi jumlah hasil jadi (> 0)');

    ok(await db.rpc('create_prep_batch', {
      p_target_ingredient_id: Number($('#prep-target').value),
      p_output_qty: outQty,
      p_extra_cost: Number($('#prep-extra').value) || 0,
      p_items: state.prepItems,
      p_note: null,
      p_update_price: $('#prep-update-price').checked,
    }));
    toast('Produksi bahan sendiri tersimpan! Stok & harga dasar diperbarui');
    state.prepItems = [];
    $('#prep-output').value = '';
    $('#prep-extra').value = 0;
    await loadMaster();
    await renderBahan();
  });
});

async function loadPriceHistory() {
  const [purRes, prepRes] = await Promise.all([
    db.from('purchases').select('id,purchased_at,pack_qty,base_qty,total_cost,pack_price,price_diff_pct,ingredients(name,unit,pack_name,pack_size)').order('id', { ascending: false }).limit(12),
    db.from('prep_batches').select('id,created_at,output_qty,total_cost,unit_cost,ingredients(name,unit)').order('id', { ascending: false }).limit(8),
  ]);

  const purRows = purRes.error ? [] : (purRes.data || []);
  const prepRows = prepRes.error ? [] : (prepRes.data || []);

  let html = '<div class="row g-3">';
  html += `<div class="col-lg-7"><div class="card-box">
    <h4 class="section-title mt-0" style="font-size:0.95rem;">Riwayat Harga Beli (Lama vs Baru)</h4>` +
    (purRows.length
      ? '<div class="scroll"><table class="table table-sm align-middle mb-0"><tr><th>Tanggal</th><th>Bahan</th><th class="r">Qty</th><th class="r">Harga / Kemasan</th><th>Perubahan</th></tr>' +
        purRows.map(r => {
          const packLbl = r.ingredients?.pack_size > 0 ? (r.ingredients?.pack_name || 'kemasan') : (r.ingredients?.unit || '');
          const pct = Number(r.price_diff_pct || 0);
          const badge = pct > 0.5
            ? `<span class="status-pill err num">+${num(pct)}%</span>`
            : pct < -0.5
              ? `<span class="status-pill ok num">${num(pct)}%</span>`
              : '<span class="muted">Tetap</span>';
          return `<tr>
            <td class="num">${r.purchased_at}</td>
            <td class="fw-semibold">${esc(r.ingredients?.name)}</td>
            <td class="r num">${num(r.pack_qty)} ${esc(packLbl)}</td>
            <td class="r num fw-semibold">${Number(r.pack_price) > 0 ? rp(r.pack_price) : rp(r.total_cost)}</td>
            <td>${badge}</td>
          </tr>`;
        }).join('') + '</table></div>'
      : '<p class="muted mb-0">Belum ada riwayat pembelian.</p>') +
    '</div></div>';

  html += `<div class="col-lg-5"><div class="card-box">
    <h4 class="section-title mt-0" style="font-size:0.95rem;">Riwayat Produksi Sendiri</h4>` +
    (prepRows.length
      ? '<div class="scroll"><table class="table table-sm align-middle mb-0"><tr><th>Bahan Jadi</th><th class="r">Hasil</th><th class="r">Harga Dasar</th></tr>' +
        prepRows.map(r => `<tr>
          <td class="fw-semibold">${esc(r.ingredients?.name)}</td>
          <td class="r num">${num(r.output_qty)} ${esc(r.ingredients?.unit)}</td>
          <td class="r num fw-semibold">${rp(r.unit_cost)} / ${esc(r.ingredients?.unit)}</td>
        </tr>`).join('') + '</table></div>'
      : '<p class="muted mb-0">Belum ada catatan produksi bahan sendiri.</p>') +
    '</div></div></div>';

  $('#price-history-box').innerHTML = html;
}

// Dialog tambah/ubah/hapus bahan (pemilik)
const dlg = $('#dlg-ing');
function updateIngUnitPricePreview() {
  const pack = Number($('#ing-pack').value) || 0;
  const packName = $('#ing-packname').value.trim() || 'kemasan';
  const price = Number($('#ing-packprice').value) || 0;
  const unit = $('#ing-unit').value || 'g';
  const perUnit = pack > 0 ? price / pack : price;
  const convText = pack > 0 ? `1 ${packName} = ${num(pack)} ${unit}` : `Satuan dasar (${unit})`;
  const priceText = price > 0 ? ` · ${rp(perUnit)} / ${unit}` : '';
  $('#ing-unitprice-preview').textContent = `Konversi: ${convText}${priceText}`;
}
$('#ing-pack').addEventListener('input', updateIngUnitPricePreview);
$('#ing-packname').addEventListener('input', updateIngUnitPricePreview);
$('#ing-packprice').addEventListener('input', updateIngUnitPricePreview);
$('#ing-unit').addEventListener('change', updateIngUnitPricePreview);

function openIng(i) {
  $('#dlg-title').textContent = i ? 'Ubah Bahan' : 'Tambah Bahan Baru';
  $('#ing-id').value = i?.id || '';
  $('#ing-name').value = i?.name || '';
  $('#ing-cat').value = i?.category || 'liquid';
  $('#ing-unit').value = i?.unit || 'ml';
  $('#ing-min').value = i?.min_stock ?? 0;
  $('#ing-pack').value = i?.pack_size ?? '';
  $('#ing-packname').value = i?.pack_name || '';
  $('#ing-packprice').value = i?.pack_price ?? 0;
  updateIngUnitPricePreview();
  dlg.showModal();
}
$('#btn-add-ing').addEventListener('click', () => openIng(null));
$('#ing-cancel').addEventListener('click', () => dlg.close());
$('#ing-close-x').addEventListener('click', () => dlg.close());

$('#tbl-ing').addEventListener('click', e => {
  const editBtn = e.target.closest('[data-edit]');
  if (editBtn) return openIng(ingById(editBtn.dataset.edit));

  const delBtn = e.target.closest('[data-deling]');
  if (delBtn) {
    const ing = ingById(delBtn.dataset.deling);
    if (!ing || !confirm(`Hapus bahan "${ing.name}"?`)) return;
    guard(async () => {
      const r = await db.from('ingredients').delete().eq('id', ing.id);
      if (r.error) {
        if (r.error.code === '23503') {
          throw new Error('Bahan tidak bisa dihapus karena sudah dipakai di resep, pembelian, atau opname.');
        }
        throw r.error;
      }
      toast('Bahan dihapus');
      await loadMaster();
      renderBahan();
    });
  }
});

$('#form-ing').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const row = {
      name: $('#ing-name').value.trim(),
      category: $('#ing-cat').value,
      unit: $('#ing-unit').value,
      min_stock: Number($('#ing-min').value) || 0,
      pack_size: $('#ing-pack').value ? Number($('#ing-pack').value) : null,
      pack_name: $('#ing-packname').value.trim() || null,
      pack_price: Number($('#ing-packprice').value) || 0,
    };
    const id = $('#ing-id').value;
    ok(id ? await db.from('ingredients').update(row).eq('id', id) : await db.from('ingredients').insert(row));
    dlg.close();
    toast('Bahan tersimpan');
    await loadMaster();
    renderBahan();
  });
});

/* ---------- STOCK OPNAME ---------- */
function tolFor(cat) {
  const t = state.tolerance.find(x => x.category === cat);
  return t ? Number(t.percent) : 0;
}

function renderOpnameTable() {
  const q = ($('#opname-search')?.value || '').trim().toLowerCase();
  const list = state.ingredients.filter(i => !q || i.name.toLowerCase().includes(q));
  $('#tbl-opname').innerHTML =
    '<tr><th>Bahan</th><th>Kategori</th><th class="r">Stok Sistem</th><th>Stok Fisik</th><th>Pratinjau Selisih</th></tr>' +
    list.map(i => `<tr>
      <td class="fw-semibold">${esc(i.name)}</td>
      <td class="muted">${CAT[i.category]}</td>
      <td class="r num">${num(i.stock)} ${i.unit}</td>
      <td><input type="number" min="0" step="any" data-ing="${i.id}" placeholder="${i.unit}"></td>
      <td class="op-preview muted" data-prev="${i.id}">—</td>
    </tr>`).join('');
}

function renderOpname() {
  renderOpnameTable();
  $('#opname-result').innerHTML = '';
  return loadOpnameHistory();
}

$('#opname-search').addEventListener('input', renderOpnameTable);

$('#tbl-opname').addEventListener('input', e => {
  const inp = e.target.closest('input[data-ing]');
  if (!inp) return;
  const ing = ingById(inp.dataset.ing);
  const cell = $(`[data-prev="${ing.id}"]`);
  if (inp.value === '') {
    cell.innerHTML = '—';
    return;
  }
  const phys = Number(inp.value);
  const sys = Number(ing.stock);
  const diff = phys - sys;
  const pct = sys !== 0 ? (Math.abs(diff) / Math.abs(sys)) * 100 : (diff === 0 ? 0 : 100);
  const tol = tolFor(ing.category);
  const isOk = pct <= tol;
  cell.innerHTML = `<span class="status-pill ${isOk ? 'ok' : 'err'} num">
    ${diff > 0 ? '+' : ''}${num(diff)} ${ing.unit} (${num(pct)}%) · ${isOk ? 'Wajar' : 'Periksa'}
  </span>`;
});

$('#btn-save-opname').addEventListener('click', () => guard(async () => {
  const items = $$('#tbl-opname input[data-ing]')
    .filter(x => x.value !== '')
    .map(x => ({ ingredient_id: Number(x.dataset.ing), physical: Number(x.value) }));
  if (!items.length) throw new Error('Isi stok fisik minimal satu bahan');
  const id = ok(await db.rpc('create_opname', { p_items: items, p_note: $('#opname-note').value.trim() || null }));
  toast('Stock opname tersimpan, stok disesuaikan');
  $('#opname-note').value = '';
  await loadMaster();
  await renderOpname();
  await showOpname(id);
}));

async function showOpname(id) {
  const rows = ok(
    await db
      .from('stock_opname_items')
      .select('*,ingredients(name,unit)')
      .eq('stock_opname_id', id)
      .order('id')
  );
  $('#opname-result').innerHTML = `<h4 class="section-title">Hasil Stock Opname #${id}</h4>
    <div class="scroll"><table class="table table-sm table-hover align-middle mb-0">
      <tr><th>Bahan</th><th class="r">Sistem</th><th class="r">Fisik</th><th class="r">Selisih</th><th class="r">%</th><th class="r">Toleransi</th><th>Status</th></tr>` +
      rows.map(r => `<tr>
        <td class="fw-semibold">${esc(r.ingredients?.name)}</td>
        <td class="r num">${num(r.system_qty)}</td>
        <td class="r num">${num(r.physical_qty)}</td>
        <td class="r num">${r.diff > 0 ? '+' : ''}${num(r.diff)} ${esc(r.ingredients?.unit)}</td>
        <td class="r num">${num(r.diff_percent)}%</td>
        <td class="r num">${num(r.tolerance_percent)}%</td>
        <td>${r.status === 'ok' ? '<span class="status-pill ok">Wajar</span>' : '<span class="status-pill err">Periksa</span>'}</td>
      </tr>`).join('') +
    `</table></div>`;
  $('#opname-result').scrollIntoView({ behavior: 'smooth' });
}

async function loadOpnameHistory() {
  const rows = ok(
    await db.from('stock_opnames').select('id,opname_date,note').order('id', { ascending: false }).limit(10)
  );
  $('#opname-history').innerHTML = rows.length
    ? rows.map(r => `<div class="cart-row">
        <span class="n">#${r.id} · ${r.opname_date}${r.note ? ' · ' + esc(r.note) : ''}</span>
        <button type="button" class="btn btn-outline-secondary btn-sm" data-op="${r.id}">Lihat Detail</button>
      </div>`).join('')
    : '<p class="muted mb-0">Belum ada riwayat stock opname.</p>';
}
$('#opname-history').addEventListener('click', e => {
  const b = e.target.closest('[data-op]');
  if (b) guard(() => showOpname(b.dataset.op));
});

/* ---------- LAPORAN (PEMILIK) ---------- */
function renderShiftMonitor(shift, photos) {
  const box = $('#owner-shift-monitor');
  if (!shift) {
    box.innerHTML = '<p class="muted mb-0">Belum ada shift yang dibuka pada tanggal ini.</p>';
    return;
  }
  const isClosed = !!shift.closed_at;
  const openPhotos = (photos || []).filter(p => p.phase === 'open');
  const closePhotos = (photos || []).filter(p => p.phase === 'close');
  const diff = isClosed ? Number(shift.closing_cash || 0) - Number(shift.expected_cash || 0) : 0;

  const renderPhotoCards = (list, emptyText) => list.length
    ? `<div class="shift-gallery-grid mt-2">${list.map(p => {
        const areaLbl = SHIFT_AREAS.find(a => a[0] === p.area)?.[1] || p.area;
        return `<div class="shift-photo-card" data-view-img="${esc(p.photo_url)}" data-img-title="${esc(areaLbl)} (${p.phase === 'open' ? 'Buka' : 'Tutup'} Shift · ${esc(p.cashier_name)})">
          <img src="${esc(p.photo_url)}" alt="${esc(areaLbl)}" loading="lazy">
          <div class="shift-photo-meta">
            <strong>${esc(areaLbl)}</strong>
            <span><i class="bi bi-person"></i> ${esc(p.cashier_name)} · ${timeJkt(p.taken_at)}</span>
            ${p.location_text ? `<span class="text-truncate"><i class="bi bi-geo-alt"></i> ${esc(p.location_text)}</span>` : ''}
          </div>
        </div>`;
      }).join('')}</div>`
    : `<p class="muted mt-2 mb-0" style="font-size:0.82rem;">${emptyText}</p>`;

  box.innerHTML = `
    <div class="row-between mb-2">
      <div class="d-flex flex-wrap align-items-center gap-2">
        <span class="status-pill ${isClosed ? 'ok' : 'warn'}">
          <i class="bi ${isClosed ? 'bi-lock-fill' : 'bi-unlock-fill'}"></i>
          ${isClosed ? 'Shift Sudah Ditutup' : 'Shift Sedang Berjalan'}
        </span>
        <span class="muted" style="font-size:0.84rem;">
          Buka: <strong>${esc(shift.opened_by_name || '-')}</strong> (${timeJkt(shift.opened_at)}) · Modal <strong>${rp(shift.opening_cash)}</strong>
        </span>
      </div>
      ${isClosed ? `<span class="muted" style="font-size:0.84rem;">
        Tutup: <strong>${esc(shift.closed_by_name || '-')}</strong> (${timeJkt(shift.closed_at)}) ·
        Fisik <strong>${rp(shift.closing_cash)}</strong> / Seharusnya <strong>${rp(shift.expected_cash)}</strong>
        (<span class="${diff >= 0 ? 'text-success' : 'text-danger'} fw-bold">${diff >= 0 ? '+' : ''}${rp(diff)}</span>)
      </span>` : ''}
    </div>
    ${shift.note ? `<div class="muted mb-2" style="font-size:0.82rem;"><i class="bi bi-chat-left-text"></i> Catatan Buka: ${esc(shift.note)}</div>` : ''}
    ${shift.closing_note ? `<div class="muted mb-2" style="font-size:0.82rem;"><i class="bi bi-chat-left-text"></i> Catatan Tutup: ${esc(shift.closing_note)}</div>` : ''}
    <div class="mt-2">
      <strong style="font-size:0.85rem;"><i class="bi bi-sunrise text-warning"></i> Foto Kondisi Buka Shift</strong>
      ${renderPhotoCards(openPhotos, 'Belum ada foto kondisi buka shift.')}
    </div>
    ${isClosed || closePhotos.length ? `
      <div class="mt-3 pt-2" style="border-top:1px dashed var(--line);">
        <strong style="font-size:0.85rem;"><i class="bi bi-sunset text-danger"></i> Foto Kondisi Tutup Shift</strong>
        ${renderPhotoCards(closePhotos, 'Belum ada foto kondisi tutup shift.')}
      </div>
    ` : ''}
  `;
}

function renderRepCashTable(c) {
  const rows = state.repWallet === 'all' ? c : c.filter(x => (x.wallet || 'kas_kasir') === state.repWallet);
  $('#rep-cash').innerHTML = rows.length
    ? '<div class="scroll"><table class="table table-sm table-hover align-middle mb-0"><tr><th>Sumber</th><th>Kategori</th><th>Keterangan</th><th class="r">Jumlah</th><th class="r">Bukti</th></tr>' +
      rows.map(x => {
        const w = x.wallet || 'kas_kasir';
        const isInc = x.type === 'income';
        const catLbl = KAS_CAT[x.category] || x.category || 'Lainnya';
        const extra = x.employee_name ? ` <span class="muted">(${esc(x.employee_name)})</span>` : '';
        return `<tr>
          <td><span class="wallet-pill ${w === 'kas_owner' ? 'owner' : 'kasir'}">${w === 'kas_owner' ? 'Kas Owner' : 'Laci Kasir'}</span></td>
          <td><span class="muted" style="font-size:0.78rem;">${esc(catLbl)}</span></td>
          <td>${esc(x.description)}${extra}</td>
          <td class="r num fw-semibold ${isInc ? 'text-success' : 'text-danger'}">${isInc ? '+' : '-'}${rp(x.amount)}</td>
          <td class="r">${x.receipt_url ? `<button type="button" class="btn btn-outline-secondary btn-sm" data-view-img="${esc(x.receipt_url)}" data-img-title="Struk: ${esc(x.description)}"><i class="bi bi-image"></i></button>` : '<span class="muted">—</span>'}</td>
        </tr>`;
      }).join('') +
      '</table></div>'
    : '<div class="card-box muted">Belum ada catatan kas pada filter ini.</div>';
}

function setOwnerFinTab(tab) {
  state.ownerFinTab = tab;
  $$('#owner-fin-tabs button').forEach(b => b.classList.toggle('active', b.dataset.ofin === tab));
  $('#form-payroll').hidden = tab !== 'payroll';
  $('#form-expense').hidden = tab !== 'opex';
  $('#form-transfer').hidden = tab !== 'transfer';
}

async function loadOwnerFinances(monthPrefix) {
  const startMonth = monthPrefix + '-01';
  const [y, m] = monthPrefix.split('-').map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

  const [finRes, profRes] = await Promise.all([
    db.from('cash_entries')
      .select('id,entry_date,type,amount,description,wallet,category,employee_name,receipt_url')
      .gte('entry_date', startMonth)
      .lt('entry_date', nextMonth)
      .in('category', ['gaji', 'operasional_owner', 'belanja_bahan', 'setor_tarik', 'lainnya'])
      .order('entry_date', { ascending: false })
      .order('id', { ascending: false })
      .limit(50),
    db.from('profiles').select('name,role').order('name'),
  ]);

  const profs = ok(profRes);
  $('#emp-datalist').innerHTML = profs.map(p => `<option value="${esc(p.name)}">`).join('');

  const rows = ok(finRes).filter(x => x.wallet === 'kas_owner' || x.category === 'setor_tarik' || x.category === 'gaji');
  $('#owner-finance-list').innerHTML = rows.length
    ? '<div class="scroll"><table class="table table-sm table-hover align-middle mb-0"><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th class="r">Nominal</th><th class="r">Aksi</th></tr>' +
      rows.map(x => {
        const isInc = x.type === 'income';
        const catLbl = KAS_CAT[x.category] || x.category;
        return `<tr>
          <td class="num" style="white-space:nowrap;">${esc(x.entry_date)}</td>
          <td><span class="status-pill ${x.category === 'gaji' ? 'warn' : (isInc ? 'ok' : 'err')}">${esc(catLbl)}</span></td>
          <td>${x.employee_name ? `<strong>${esc(x.employee_name)}</strong> · ` : ''}${esc(x.description)}</td>
          <td class="r num fw-semibold ${isInc ? 'text-success' : 'text-danger'}">${isInc ? '+' : '-'}${rp(x.amount)}</td>
          <td class="r" style="white-space:nowrap;">
            ${x.receipt_url ? `<button type="button" class="btn btn-outline-secondary btn-sm me-1" data-view-img="${esc(x.receipt_url)}" data-img-title="Struk: ${esc(x.description)}" title="Lihat struk"><i class="bi bi-image"></i></button>` : ''}
            <button type="button" class="btn btn-outline-secondary btn-sm" data-del-cash="${x.id}" title="Hapus catatan"><i class="bi bi-trash"></i></button>
          </td>
        </tr>`;
      }).join('') +
      '</table></div>'
    : '<p class="muted mb-0">Belum ada catatan gaji atau keuangan owner bulan ini.</p>';
}

async function renderLaporan() {
  if (!$('#rep-date').value) $('#rep-date').value = todayJkt();
  const d = $('#rep-date').value;
  if (!$('#pay-date').value) $('#pay-date').value = d;
  if (!$('#exp-date').value) $('#exp-date').value = d;
  if (!$('#trf-date').value) $('#trf-date').value = d;
  const [s, e] = dayRange(d);

  const [cash, items, salesDay, shiftDay] = await Promise.all([
    db.from('cash_entries').select('*').eq('entry_date', d).order('id'),
    db.from('sale_items').select('qty,subtotal,menus(name),sales!inner(sold_at)').gte('sales.sold_at', s).lt('sales.sold_at', e),
    db.from('sales').select('id,total,payment_method').gte('sold_at', s).lt('sold_at', e),
    db.from('cash_shifts').select('*').eq('shift_date', d).maybeSingle(),
  ]);
  const c = ok(cash);
  const it = ok(items);
  const sd = ok(salesDay);
  state.lastRepCash = c;

  let shiftPhotos = [];
  if (shiftDay.data?.id) {
    const spRes = await db.from('shift_photos').select('*').eq('shift_id', shiftDay.data.id).order('id');
    if (!spRes.error) shiftPhotos = spRes.data || [];
  }
  renderShiftMonitor(shiftDay.data || null, shiftPhotos);

  const cashSum = sd.filter(x => (x.payment_method || 'cash') === 'cash').reduce((a, x) => a + Number(x.total), 0);
  const qrisSum = sd.filter(x => x.payment_method === 'qris').reduce((a, x) => a + Number(x.total), 0);
  const opening = shiftDay.data ? Number(shiftDay.data.opening_cash || 0) : 0;
  const hasShift = !!shiftDay.data;

  // Hitung per dompet
  const kasirIn = c.filter(x => (x.wallet || 'kas_kasir') === 'kas_kasir' && x.type === 'income').reduce((a, x) => a + Number(x.amount), 0);
  const kasirOut = c.filter(x => (x.wallet || 'kas_kasir') === 'kas_kasir' && x.type === 'expense').reduce((a, x) => a + Number(x.amount), 0);
  const kasLaciSeharusnya = opening + kasirIn - kasirOut;

  const ownerIn = c.filter(x => x.wallet === 'kas_owner' && x.type === 'income').reduce((a, x) => a + Number(x.amount), 0);
  const ownerOut = c.filter(x => x.wallet === 'kas_owner' && x.type === 'expense').reduce((a, x) => a + Number(x.amount), 0);
  const ownerNet = ownerIn - ownerOut;

  const kasirBaristaOut = c.filter(x => (x.wallet || 'kas_kasir') === 'kas_kasir' && x.type === 'expense' && x.category !== 'setor_tarik').reduce((a, x) => a + Number(x.amount), 0);
  const ownerRealOut = c.filter(x => x.wallet === 'kas_owner' && x.type === 'expense' && x.category !== 'setor_tarik').reduce((a, x) => a + Number(x.amount), 0);
  const omzet = cashSum + qrisSum;
  const labaBersih = omzet - kasirBaristaOut - ownerRealOut;

  $('#rep-summary').innerHTML = [
    ['Kas Laci Seharusnya', rp(kasLaciSeharusnya), 'bi-safe2-fill', 'text-success', hasShift ? `Modal ${rp(opening)} + Masuk ${rp(kasirIn)} − Keluar ${rp(kasirOut)}` : 'Shift belum dibuka'],
    ['Arus Kas Owner', rp(ownerNet), 'bi-bank', ownerNet >= 0 ? 'text-success' : 'text-danger', `QRIS/Setor ${rp(ownerIn)} − Keluar ${rp(ownerOut)}`],
    ['Omzet Penjualan', rp(omzet), 'bi-receipt', '', `${sd.length} trx (${rp(cashSum)} Tunai · ${rp(qrisSum)} QRIS)`],
    ['Pengeluaran Laci (Barista)', rp(kasirBaristaOut), 'bi-cash-stack', 'text-warning', 'Diambil dari uang laci kasir'],
    ['Pengeluaran Owner', rp(ownerRealOut), 'bi-shield-lock', 'text-danger', 'Belanja owner, gaji & operasional'],
    ['Selisih Bersih Hari Ini', rp(labaBersih), 'bi-wallet2', labaBersih >= 0 ? 'text-success' : 'text-danger', 'Omzet − total pengeluaran'],
  ].map(([k, v, ic, cls, sub]) => `<div class="kpi-card">
    <span class="kpi-label"><i class="bi ${ic} ${cls}"></i> ${k}</span>
    <strong class="kpi-value ${cls}">${v}</strong>
    <span class="muted" style="font-size:0.75rem;">${sub}</span>
  </div>`).join('');

  const by = {};
  it.forEach(x => {
    const n = x.menus?.name || '?';
    by[n] = by[n] || { q: 0, t: 0 };
    by[n].q += x.qty;
    by[n].t += Number(x.subtotal);
  });
  const names = Object.keys(by);
  $('#rep-menu').innerHTML = names.length
    ? '<div class="scroll"><table class="table table-sm table-hover align-middle mb-0"><tr><th>Menu</th><th class="r">Qty</th><th class="r">Nilai</th></tr>' +
      names.map(n => `<tr><td class="fw-semibold">${esc(n)}</td><td class="r num">${by[n].q}</td><td class="r num">${rp(by[n].t)}</td></tr>`).join('') +
      '</table></div>'
    : '<div class="card-box muted">Tidak ada penjualan pada tanggal ini.</div>';

  renderRepCashTable(c);
  await loadOwnerFinances(d.slice(0, 7));
}

$('#rep-date').addEventListener('change', () => guard(renderLaporan));
$('#rep-today').addEventListener('click', () => {
  $('#rep-date').value = todayJkt();
  guard(renderLaporan);
});

$('#rep-wallet-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-wallet]');
  if (!b) return;
  state.repWallet = b.dataset.wallet;
  $$('#rep-wallet-tabs button').forEach(x => x.classList.toggle('active', x === b));
  renderRepCashTable(state.lastRepCash || []);
});

$('#owner-fin-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-ofin]');
  if (b) setOwnerFinTab(b.dataset.ofin);
});

$('#form-payroll').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    ok(await db.from('cash_entries').insert({
      type: 'expense',
      amount: Number($('#pay-amount').value),
      entry_date: $('#pay-date').value || todayJkt(),
      employee_name: $('#pay-emp').value.trim(),
      description: $('#pay-desc').value.trim(),
      wallet: 'kas_owner',
      category: 'gaji',
      user_id: state.profile.id,
    }));
    $('#pay-emp').value = '';
    $('#pay-amount').value = '';
    $('#pay-desc').value = '';
    toast('Catatan gaji tersimpan');
    await renderLaporan();
  });
});

$('#form-expense').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const file = $('#exp-receipt').files?.[0];
    let receiptUrl = null;
    if (file) {
      receiptUrl = await uploadPhotoToStorage(file, 'receipts');
    }
    ok(await db.from('cash_entries').insert({
      type: 'expense',
      amount: Number($('#exp-amount').value),
      entry_date: $('#exp-date').value || todayJkt(),
      description: $('#exp-desc').value.trim(),
      wallet: 'kas_owner',
      category: $('#exp-cat').value || 'operasional_owner',
      user_id: state.profile.id,
      receipt_url: receiptUrl,
    }));
    $('#exp-amount').value = '';
    $('#exp-desc').value = '';
    $('#exp-receipt').value = '';
    toast('Pengeluaran owner tersimpan');
    await renderLaporan();
  });
});

$('#form-transfer').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    ok(await db.rpc('transfer_cash', {
      p_direction: $('#trf-dir').value,
      p_amount: Number($('#trf-amount').value),
      p_date: $('#trf-date').value || todayJkt(),
      p_note: $('#trf-note').value.trim() || null,
    }));
    $('#trf-amount').value = '';
    $('#trf-note').value = '';
    toast('Perpindahan kas berhasil dicatat');
    await renderLaporan();
  });
});

$('#owner-finance-list').addEventListener('click', e => {
  const b = e.target.closest('[data-del-cash]');
  if (!b) return;
  if (!confirm('Hapus catatan keuangan ini?')) return;
  guard(async () => {
    ok(await db.from('cash_entries').delete().eq('id', Number(b.dataset.delCash)));
    toast('Catatan dihapus');
    await renderLaporan();
  });
});

/* ---------- PENGATURAN (PROFIL & PEMILIK) ---------- */
function renderReceiptSettingsPreview() {
  const box = $('#receipt-settings-preview');
  if (!box) return;
  const name = $('#set-cafe-name').value.trim() || 'BREW AND BLOOM';
  const sub = $('#set-cafe-sub').value.trim();
  const phone = $('#set-cafe-phone').value.trim();
  const footer = esc($('#set-rc-footer').value || '').replace(/\n/g, '<br>');
  const showCashier = $('#set-rc-cashier').checked;
  const showMethod = $('#set-rc-method').checked;

  box.innerHTML = `
    <div class="rc-head">
      <h4>${esc(name)}</h4>
      ${sub ? `<div>${esc(sub)}</div>` : ''}
      ${phone ? `<div>${esc(phone)}</div>` : ''}
    </div>
    <div class="rc-meta">
      <div class="rc-row"><span>No. Struk</span><span>#128</span></div>
      <div class="rc-row"><span>Tanggal</span><span>23/12/2026 10:15</span></div>
      ${showCashier ? `<div class="rc-row"><span>Kasir</span><span>${esc(state.profile?.name || 'Budi')}</span></div>` : ''}
    </div>
    <div class="rc-items">
      <div><strong>Caramel Latte</strong></div>
      <div class="rc-row"><span>1 × Rp22.000</span><span>Rp22.000</span></div>
    </div>
    <div class="rc-row fw-bold"><span>TOTAL</span><span>Rp22.000</span></div>
    ${showMethod ? '<div class="rc-row mt-1"><span>Metode Bayar</span><span>QRIS</span></div>' : ''}
    <div class="rc-foot">${footer || 'Terima kasih!'}</div>
  `;
}

function renderAtur() {
  $('#prof-name').value = state.profile?.name || '';
  $('#prof-email').value = state.userEmail || '';
  $('#prof-role').value = state.profile?.role === 'owner' ? 'Pemilik (Owner)' : 'Karyawan (Barista/Kasir)';

  if (state.profile?.role !== 'owner') return Promise.resolve();

  const cfg = state.appSettings || {};
  $('#set-cafe-name').value = cfg.cafe_name || 'BREW AND BLOOM';
  $('#set-cafe-sub').value = cfg.cafe_subtitle || '';
  $('#set-cafe-phone').value = cfg.cafe_phone || '';
  $('#set-rc-footer').value = cfg.receipt_footer || '';
  $('#set-rc-cashier').checked = cfg.receipt_show_cashier !== false;
  $('#set-rc-method').checked = cfg.receipt_show_method !== false;
  renderReceiptSettingsPreview();

  $('#tbl-menu').innerHTML =
    '<tr><th>Menu</th><th>Harga Jual (Rp)</th><th class="r">HPP Total</th><th class="r">Margin</th><th>Aktif</th><th class="r">Aksi</th></tr>' +
    state.menus.map(m => {
      const hpp = menuHPP(m);
      const margin = Number(m.price) - hpp;
      return `<tr>
        <td class="fw-semibold">${esc(m.name)}</td>
        <td><input type="number" min="0" step="any" value="${m.price}" data-price="${m.id}"></td>
        <td class="r num">${rp(hpp)}</td>
        <td class="r num ${margin >= 0 ? 'text-success' : 'text-danger'} fw-semibold">${rp(margin)}</td>
        <td><input type="checkbox" ${m.is_active ? 'checked' : ''} data-active="${m.id}"></td>
        <td class="r"><button type="button" class="btn btn-outline-secondary btn-sm" data-savemenu="${m.id}">Simpan</button></td>
      </tr>`;
    }).join('');

  const ms = $('#recipe-menu');
  const cur = ms.value;
  ms.innerHTML = state.menus.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  if (cur) ms.value = cur;
  $('#recipe-ing').innerHTML = state.ingredients.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('');
  renderRecipe();

  $('#form-tol').innerHTML = ['solid', 'liquid', 'supplies'].map(c => {
    const t = state.tolerance.find(x => x.category === c);
    return `<label class="field">${CAT[c]} (%) <input type="number" min="0" step="any" data-tol="${c}" value="${t ? t.percent : 0}"></label>`;
  }).join('') + '<button class="btn btn-primary" type="submit"><i class="bi bi-save"></i> Simpan Toleransi</button>';

  return Promise.all([loadSignupSetting(), loadUsersList()]);
}

$('#tbl-menu').addEventListener('click', e => {
  const b = e.target.closest('[data-savemenu]');
  if (!b) return;
  guard(async () => {
    const id = b.dataset.savemenu;
    ok(await db.from('menus').update({
      price: Number($(`[data-price="${id}"]`).value) || 0,
      is_active: $(`[data-active="${id}"]`).checked,
    }).eq('id', id));
    toast('Menu tersimpan');
    await loadMaster();
    renderAtur();
  });
});

$('#form-menu').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    ok(await db.from('menus').insert({
      name: $('#menu-name').value.trim(),
      price: Number($('#menu-price').value) || 0,
    }));
    $('#menu-name').value = '';
    $('#menu-price').value = 0;
    toast('Menu ditambahkan');
    await loadMaster();
    renderAtur();
  });
});

function renderRecipe() {
  const mid = Number($('#recipe-menu').value);
  const rows = state.recipes.filter(r => r.menu_id === mid);
  $('#tbl-recipe').innerHTML =
    '<tr><th>Bahan</th><th class="r">Takaran</th><th class="r">Harga/Satuan</th><th class="r">Subtotal</th><th class="r">Aksi</th></tr>' +
    (rows.length
      ? rows.map(r => {
          const i = ingById(r.ingredient_id);
          const uc = unitCost(i);
          const sub = Number(r.qty) * uc;
          return `<tr>
            <td class="fw-semibold">${esc(i?.name)}</td>
            <td class="r num">${num(r.qty)} ${i?.unit || ''}</td>
            <td class="r num muted">${uc > 0 ? rp(uc) + '/' + (i?.unit || '') : '—'}</td>
            <td class="r num fw-semibold">${sub > 0 ? rp(sub) : '—'}</td>
            <td class="r"><button type="button" class="btn btn-outline-danger btn-sm" data-delrec="${r.id}"><i class="bi bi-trash"></i></button></td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="5" class="muted text-center py-3">Resep masih kosong.</td></tr>');
  updateRecipeUnit();

  const menu = state.menus.find(m => m.id === mid);
  if (menu) {
    $('#menu-op-cost').value = Number(menu.operational_cost || 0);
    $('#menu-sell-price').value = Number(menu.price || 0);
    renderHPPPreview();
  }
}

function renderHPPPreview() {
  const mid = Number($('#recipe-menu').value);
  const ingCost = menuRecipeCost(mid);
  const opCost = Number($('#menu-op-cost').value) || 0;
  const totalHpp = ingCost + opCost;
  const sellPrice = Number($('#menu-sell-price').value) || 0;
  const margin = sellPrice - totalHpp;
  const marginPct = sellPrice > 0 ? (margin / sellPrice) * 100 : 0;

  $('#hpp-summary').innerHTML = [
    ['Biaya Bahan', rp(ingCost), ''],
    ['Biaya Operasional', rp(opCost), ''],
    ['Total HPP / Porsi', rp(totalHpp), 'text-warning'],
    ['Laba Kotor / Porsi', rp(margin), margin >= 0 ? 'text-success' : 'text-danger'],
  ].map(([k, v, cls]) => `<div class="kpi-card" style="padding:12px;">
    <span class="kpi-label">${k}</span>
    <strong class="kpi-value ${cls}" style="font-size:1.1rem;">${v}</strong>
  </div>`).join('');

  const badge = $('#hpp-margin-badge');
  badge.className = `status-pill ${margin >= 0 ? 'ok' : 'err'} num`;
  badge.textContent = sellPrice > 0 ? `Margin: ${num(marginPct)}%` : 'Isi harga jual';
}

$('#menu-op-cost').addEventListener('input', renderHPPPreview);
$('#menu-sell-price').addEventListener('input', renderHPPPreview);

$('#form-hpp').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const mid = Number($('#recipe-menu').value);
    if (!mid) return;
    ok(await db.from('menus').update({
      operational_cost: Number($('#menu-op-cost').value) || 0,
      price: Number($('#menu-sell-price').value) || 0,
    }).eq('id', mid));
    toast('Biaya operasional & harga jual tersimpan');
    await loadMaster();
    renderAtur();
  });
});

function updateRecipeUnit() {
  const i = ingById($('#recipe-ing').value);
  $('#recipe-unit').textContent = i ? `(${i.unit})` : '';
}
$('#recipe-menu').addEventListener('change', renderRecipe);
$('#recipe-ing').addEventListener('change', updateRecipeUnit);

$('#tbl-recipe').addEventListener('click', e => {
  const b = e.target.closest('[data-delrec]');
  if (!b) return;
  guard(async () => {
    ok(await db.from('recipe_items').delete().eq('id', b.dataset.delrec));
    toast('Bahan dihapus dari resep');
    await loadMaster();
    renderRecipe();
  });
});

$('#form-recipe').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    ok(await db.from('recipe_items').upsert({
      menu_id: Number($('#recipe-menu').value),
      ingredient_id: Number($('#recipe-ing').value),
      qty: Number($('#recipe-qty').value),
    }, { onConflict: 'menu_id,ingredient_id' }));
    $('#recipe-qty').value = '';
    toast('Resep tersimpan');
    await loadMaster();
    renderRecipe();
  });
});

$('#form-tol').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const rows = $$('[data-tol]').map(x => ({ category: x.dataset.tol, percent: Number(x.value) || 0 }));
    ok(await db.from('tolerance_settings').upsert(rows, { onConflict: 'category' }));
    toast('Batas toleransi tersimpan');
    await loadMaster();
  });
});

async function loadSignupSetting() {
  try {
    const r = await db.from('app_settings').select('allow_staff_signup').eq('id', 1).maybeSingle();
    $('#signup-open').checked = r.data ? !!r.data.allow_staff_signup : true;
    $('#signup-open').disabled = !!r.error;
  } catch (_) {
    $('#signup-open').disabled = true;
  }
}

$('#signup-open').addEventListener('change', e => guard(async () => {
  ok(await db.from('app_settings').update({ allow_staff_signup: e.target.checked }).eq('id', 1));
  toast(e.target.checked ? 'Pendaftaran karyawan DIBUKA' : 'Pendaftaran karyawan DITUTUP');
}));

async function loadUsersList() {
  const r = await db.from('profiles').select('name,role,created_at').order('created_at');
  if (r.error) return;
  const rows = r.data || [];
  $('#users-list').innerHTML = rows.length
    ? '<div class="scroll mt-2"><table class="table table-sm mb-0"><tr><th>Nama</th><th>Peran</th></tr>' +
      rows.map(u => `<tr><td>${esc(u.name)}</td><td>${u.role === 'owner' ? '<span class="status-pill warn">Pemilik</span>' : '<span class="status-pill ok">Karyawan</span>'}</td></tr>`).join('') +
      '</table></div>'
    : '';
}

$('#form-my-profile').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const newName = $('#prof-name').value.trim();
    if (newName.length < 2) return toast('Nama minimal 2 karakter', true);
    ok(await db.rpc('update_my_profile', { p_name: newName }));
    state.profile.name = newName;
    $('#who-name').textContent = newName;
    $('#who-avatar').textContent = newName.charAt(0).toUpperCase();
    toast('Profil berhasil diperbarui');
  });
});

['#set-cafe-name', '#set-cafe-sub', '#set-cafe-phone', '#set-rc-footer', '#set-rc-cashier', '#set-rc-method'].forEach(sel => {
  $(sel)?.addEventListener('input', renderReceiptSettingsPreview);
  $(sel)?.addEventListener('change', renderReceiptSettingsPreview);
});

$('#form-receipt-settings').addEventListener('submit', e => {
  e.preventDefault();
  guard(async () => {
    const payload = {
      cafe_name: $('#set-cafe-name').value.trim() || 'BREW AND BLOOM',
      cafe_subtitle: $('#set-cafe-sub').value.trim(),
      cafe_phone: $('#set-cafe-phone').value.trim(),
      receipt_footer: $('#set-rc-footer').value.trim(),
      receipt_show_cashier: $('#set-rc-cashier').checked,
      receipt_show_method: $('#set-rc-method').checked,
    };
    ok(await db.from('app_settings').update(payload).eq('id', 1));
    state.appSettings = { ...state.appSettings, ...payload };
    toast('Pengaturan kafe & struk tersimpan');
  });
});

boot();
