// MASUKKAN URL WEB APP GOOGLE APPS SCRIPT ANDA DI SINI:
const WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbw1A0ljnnvm4aEVErc_WfMvn3Ul3L239E_Mx-sgHUgsZpuwKtRVS1Z0jajEt2keyE9SYA/exec';

const POS_CACHE_KEY = 'ieno_pos_cloud_cache_v5';
const PROCESSED_ONLINE_KEY = 'ieno_pos_processed_online_ids_v5';

let PosCloudData = loadPosCache();
let knownOnlineOrderIds = new Set();
let isFirstSync = true;

function loadPosCache() {
  try {
    const raw = localStorage.getItem(POS_CACHE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return {
    settings: { shopName: 'IENO COFFEE', address: '', waNumber: '', socialMedia: '', logoBase64: '', qrisBase64: '' },
    ingredients: [],
    productCategories: ['Signature Coffee', 'Milk Based'],
    products: [
      { id: 'prod-1', name: 'Es Kopi Susu Aren 16oz', category: 'Signature Coffee', price: 20000, hpp: 5500, photoBase64: '' }
    ],
    promos: [],
    employees: [
      { id: 'emp-1', name: 'Raka Pratama', role: 'Head Barista', cashierPin: '1122' }
    ],
    transactions: [],
    processedOnlineIds: []
  };
}

function getScriptUrl() {
  if (!WEB_APP_URL || WEB_APP_URL.includes('GANTI_DENGAN_ID_DEPLOYMENT_ANDA')) return '';
  return WEB_APP_URL.trim();
}

function getProcessedOnlineIds() {
  const combined = new Set();
  try {
    const localList = JSON.parse(localStorage.getItem(PROCESSED_ONLINE_KEY) || '[]');
    localList.forEach(id => combined.add(String(id).trim()));
  } catch (e) {}

  if (Array.isArray(PosCloudData.processedOnlineIds)) {
    PosCloudData.processedOnlineIds.forEach(id => combined.add(String(id).trim()));
  }

  // Juga cek jika sudah ada transaksi kasir dengan akhiran -POS (misal WEB-1234567-POS)
  (PosCloudData.transactions || []).forEach(tx => {
    const tid = String(tx.id || '');
    if (tid.startsWith('WEB-') && tid.endsWith('-POS')) {
      combined.add(tid.replace('-POS', ''));
    }
  });

  return combined;
}

async function markOnlineOrderProcessed(orderId) {
  const cleanId = String(orderId || '').trim();
  if (!cleanId) return;

  const set = getProcessedOnlineIds();
  set.add(cleanId);
  localStorage.setItem(PROCESSED_ONLINE_KEY, JSON.stringify(Array.from(set)));

  if (!Array.isArray(PosCloudData.processedOnlineIds)) {
    PosCloudData.processedOnlineIds = [];
  }
  if (!PosCloudData.processedOnlineIds.includes(cleanId)) {
    PosCloudData.processedOnlineIds.push(cleanId);
  }
  localStorage.setItem(POS_CACHE_KEY, JSON.stringify(PosCloudData));

  // Simpan permanen ke Google Sheets agar tidak muncul lagi saat sync berikutnya
  const url = getScriptUrl();
  if (url) {
    try {
      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'markProcessed', orderId: cleanId })
      });
    } catch (e) {}
  }
}

async function syncPosData(manual = false) {
  const url = getScriptUrl();
  if (!url) {
    if (manual) showToast('Isi variabel WEB_APP_URL di file js/pos-sync.js terlebih dahulu.');
    return;
  }

  try {
    const res = await fetch(url + '?action=getAll&t=' + Date.now());
    const json = await res.json();
    if (json && json.status === 'ok' && json.data) {
      // Gabungkan processedOnlineIds lokal & cloud agar tidak pernah ter-reset
      const localProcessed = getProcessedOnlineIds();
      if (Array.isArray(json.data.processedOnlineIds)) {
        json.data.processedOnlineIds.forEach(id => localProcessed.add(String(id).trim()));
      }
      localStorage.setItem(PROCESSED_ONLINE_KEY, JSON.stringify(Array.from(localProcessed)));

      // Deduplikasi transaksi berdasarkan ID unik
      const txMap = new Map();
      (json.data.transactions || []).forEach(t => {
        if (t && t.id) txMap.set(String(t.id).trim(), t);
      });

      PosCloudData = {
        ...PosCloudData,
        ...json.data,
        transactions: Array.from(txMap.values()),
        processedOnlineIds: Array.from(localProcessed)
      };
      localStorage.setItem(POS_CACHE_KEY, JSON.stringify(PosCloudData));

      applyShopBranding();
      checkLowStockAlertBanner();
      checkIncomingOnlineOrders();

      if (typeof renderCategoryTabs === 'function') renderCategoryTabs();
      if (typeof renderMenuGrid === 'function') renderMenuGrid();
      if (typeof populatePromoDropdown === 'function') populatePromoDropdown();
      if (typeof renderOnlineOrdersPage === 'function') renderOnlineOrdersPage();
      if (typeof renderHistoryTable === 'function') renderHistoryTable();
      if (typeof renderPromoPage === 'function') renderPromoPage();

      if (manual) showToast('Data menu, promo, stok dan pesanan berhasil disinkronkan.');
    }
  } catch (err) {
    if (manual) showToast('Gagal terhubung ke Google Sheet, memakai data cache.');
  }
}

function checkLowStockAlertBanner() {
  const lowItems = (PosCloudData.ingredients || []).filter(i => Number(i.stock) <= Number(i.minStock));
  const banner = document.getElementById('banner-low-stock');
  const listEl = document.getElementById('banner-stock-list');
  if (!banner || !listEl) return;

  if (lowItems.length > 0 && !sessionStorage.getItem('dismiss_stock_banner')) {
    listEl.textContent = lowItems.map(i => `${i.name} (sisa ${i.stock} ${i.unit})`).join(', ');
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function checkIncomingOnlineOrders() {
  const processed = getProcessedOnlineIds();
  const pendingOnline = (PosCloudData.transactions || []).filter(tx => {
    const id = String(tx.id || '').trim();
    const isWeb = (id.startsWith('WEB-') && !id.endsWith('-POS')) ||
                  ((tx.channel || '').toLowerCase().includes('pesan cepat') && !id.endsWith('-POS'));
    return isWeb && !processed.has(id);
  });

  const badge = document.getElementById('badge-online-count');
  if (badge) {
    badge.textContent = pendingOnline.length;
    badge.classList.toggle('hidden', pendingOnline.length === 0);
  }

  let hasBrandNew = false;
  pendingOnline.forEach(tx => {
    if (!knownOnlineOrderIds.has(tx.id)) {
      knownOnlineOrderIds.add(tx.id);
      if (!isFirstSync) hasBrandNew = true;
    }
  });
  isFirstSync = false;

  const banner = document.getElementById('banner-online-order');
  const textEl = document.getElementById('banner-order-text');
  if (pendingOnline.length > 0 && banner && textEl) {
    const latest = pendingOnline[0];
    textEl.textContent = `Pesanan Baru dari Pesan Cepat (${pendingOnline.length} antrian): ${latest.customerName || 'Pelanggan'} — ${formatRp(latest.total)} (Ambil: ${latest.pickupTime || 'Segera'})`;
    banner.classList.remove('hidden');
    if (hasBrandNew) playNotificationBeep();
  } else if (banner) {
    banner.classList.add('hidden');
  }
}

function playNotificationBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch (e) {}
}

async function sendTransactionToCloud(tx) {
  const url = getScriptUrl();
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'addTransaction', transaction: tx })
    });
  } catch (e) {}
}

async function sendAttendanceToCloud(att) {
  const url = getScriptUrl();
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'addAttendance', attendance: att })
    });
  } catch (e) {}
}

setInterval(() => {
  if (getScriptUrl()) syncPosData(false);
}, 10000);
