// TEMPEL URL WEB APP GOOGLE APPS SCRIPT ANDA DI SINI:
const DEFAULT_SYNC_URL = 'https://script.google.com/macros/s/AKfycbw1A0ljnnvm4aEVErc_WfMvn3Ul3L239E_Mx-sgHUgsZpuwKtRVS1Z0jajEt2keyE9SYA/exec';


const POS_STORAGE_KEY = 'coffeeshop_pos_data_v1';

let posState = {
  syncUrl: DEFAULT_SYNC_URL.startsWith('http') ? DEFAULT_SYNC_URL : '',
  shopProfile: {
    name: 'Coffee Shop',
    address: '',
    whatsapp: '',
    instagram: '',
    qrisImage: ''
  },
  ingredients: [],
  products: [],
  promos: [],
  employees: [],
  transactions: [],
  pendingQueue: [],
  attendance: [],
  processedOnlineIds: [],
  currentCashier: null,
  lastActiveDate: '',
  lastSync: null
};

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isTransactionToday(isoString, todayStr) {
  if (!isoString) return false;
  const dt = new Date(isoString);
  if (isNaN(dt.getTime())) return false;
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}` === todayStr;
}

// Normalisasi data karyawan dari berbagai struktur objek/array Google Sheets
function normalizeEmployeesList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item, idx) => {
      if (!item) return null;

      if (Array.isArray(item)) {
        const cells = item.map(v => String(v ?? '').trim());
        const pinCell = cells.find((v, i) => i > 0 && /^\d{3,8}$/.test(v)) || '';
        return {
          id: cells[0] || `EMP-${idx + 1}`,
          name: cells[1] || `Kasir ${idx + 1}`,
          role: cells[2] || 'Kasir',
          pin: pinCell
        };
      }

      const name = item.name || item.nama || item.Nama || item.employeeName || `Kasir ${idx + 1}`;
      const role = item.role || item.jabatan || item.Jabatan || item.posisi || 'Kasir';

      let pin = '';
      const directKeys = ['pin', 'PIN', 'cashierPin', 'pinKasir', 'PIN_Kasir', 'kodePin', 'kode_pin', 'password', 'passcode'];
      for (const k of directKeys) {
        if (item[k] !== undefined && item[k] !== null && String(item[k]).trim() !== '') {
          pin = String(item[k]).trim();
          break;
        }
      }

      if (!pin) {
        for (const [k, v] of Object.entries(item)) {
          if (k.toLowerCase().includes('pin') && v !== undefined && v !== null && String(v).trim() !== '') {
            pin = String(v).trim();
            break;
          }
        }
      }

      return {
        ...item,
        id: item.id || item.ID || `EMP-${idx + 1}`,
        name: String(name).trim(),
        role: String(role).trim(),
        pin
      };
    })
    .filter(emp => emp && emp.name && emp.name.toLowerCase() !== 'nama');
}

function cleanupDailyLocalHistory(saveAfter = true) {
  const todayStr = getTodayDateString();
  const isNewDay = posState.lastActiveDate && posState.lastActiveDate !== todayStr;

  const beforeCount = (posState.transactions || []).length;
  const pendingIds = new Set((posState.pendingQueue || []).map(p => p.id));

  posState.transactions = (posState.transactions || []).filter(tx => {
    return isTransactionToday(tx.date, todayStr) || pendingIds.has(tx.id);
  });

  if (isNewDay) {
    posState.processedOnlineIds = [];
  }

  posState.lastActiveDate = todayStr;

  if (saveAfter && (isNewDay || posState.transactions.length !== beforeCount)) {
    savePosState();
  }
}

function loadPosState() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      posState = { ...posState, ...parsed };
      posState.employees = normalizeEmployeesList(posState.employees);
    }

    // Prioritaskan DEFAULT_SYNC_URL jika diisi di file ini
    if (DEFAULT_SYNC_URL && DEFAULT_SYNC_URL.startsWith('http')) {
      posState.syncUrl = DEFAULT_SYNC_URL.trim();
    }

    const urlParams = new URLSearchParams(window.location.search);
    const paramUrl = urlParams.get('sync');
    if (paramUrl) {
      posState.syncUrl = decodeURIComponent(paramUrl);
    }

    cleanupDailyLocalHistory(true);
  } catch (e) {
    console.error('Gagal memuat data lokal POS:', e);
  }
}

function savePosState() {
  try {
    localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(posState));
  } catch (e) {
    console.error('Gagal menyimpan data lokal POS:', e);
  }
}

function updateSyncBadge(status, text) {
  const badge = document.getElementById('pos-sync-status');
  if (!badge) return;
  badge.className = `sync-badge ${status}`;
  badge.textContent = text;
}

async function syncWithCloud(silent = false) {
  cleanupDailyLocalHistory(false);

  if (!posState.syncUrl) {
    updateSyncBadge('offline', 'URL Cloud Kosong');
    return false;
  }

  if (!silent) updateSyncBadge('syncing', 'Menyinkronkan...');

  try {
    // 1. Kirim transaksi yang tertunda
    if (posState.pendingQueue && posState.pendingQueue.length > 0) {
      const queueCopy = [...posState.pendingQueue];
      for (const tx of queueCopy) {
        const resPush = await fetch(posState.syncUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'addTransaction',
            transaction: tx
          })
        });
        const pushJson = await resPush.json();
        if (pushJson && (pushJson.status === 'success' || pushJson.ok === true)) {
          posState.pendingQueue = posState.pendingQueue.filter(item => item.id !== tx.id);
        }
      }
    }

    // 2. Tarik data dari Apps Script (mendukung format json.data maupun json langsung)
    const pullUrl = `${posState.syncUrl}${posState.syncUrl.includes('?') ? '&' : '?'}action=getAllData&t=${Date.now()}`;
    const res = await fetch(pullUrl);
    const json = await res.json();
    const cloud = (json && json.data) ? json.data : json;

    if (cloud && typeof cloud === 'object') {
      if (cloud.shopProfile) posState.shopProfile = { ...posState.shopProfile, ...cloud.shopProfile };
      if (Array.isArray(cloud.ingredients)) posState.ingredients = cloud.ingredients;
      if (Array.isArray(cloud.products)) posState.products = cloud.products;
      if (Array.isArray(cloud.promos)) posState.promos = cloud.promos;
      if (Array.isArray(cloud.employees)) {
        posState.employees = normalizeEmployeesList(cloud.employees);
      }

      if (Array.isArray(cloud.transactions)) {
        const todayStr = getTodayDateString();
        const todayCloudTx = cloud.transactions.filter(tx => isTransactionToday(tx.date, todayStr));
        const txMap = new Map();

        todayCloudTx.forEach(tx => txMap.set(tx.id, tx));
        (posState.transactions || []).forEach(tx => {
          if (isTransactionToday(tx.date, todayStr) || (posState.pendingQueue || []).some(p => p.id === tx.id)) {
            txMap.set(tx.id, tx);
          }
        });

        posState.transactions = Array.from(txMap.values()).sort(
          (a, b) => new Date(b.date) - new Date(a.date)
        );
      }

      posState.lastSync = new Date().toISOString();
      cleanupDailyLocalHistory(false);
      savePosState();

      updateSyncBadge('online', 'Terhubung Cloud');
      if (typeof updateLoginScreenBranding === 'function') updateLoginScreenBranding();
      if (typeof renderAllPosViews === 'function') renderAllPosViews();
      return true;
    }
  } catch (err) {
    console.warn('Sync POS gagal:', err);
    updateSyncBadge('offline', 'Gagal Sync');
  }
  return false;
}

async function sendAttendanceToCloud(record) {
  if (!posState.syncUrl) return;
  try {
    await fetch(posState.syncUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'addAttendance',
        attendance: record
      })
    });
  } catch (e) {
    console.warn('Gagal mengirim absensi kasir:', e);
  }
}

setInterval(() => {
  const prevDate = posState.lastActiveDate;
  cleanupDailyLocalHistory(true);
  if (prevDate && prevDate !== posState.lastActiveDate) {
    if (typeof renderAllPosViews === 'function') renderAllPosViews();
  }
}, 60000);
