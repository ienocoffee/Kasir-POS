let cart = [];
let selectedCategory = 'ALL';
let searchKeyword = '';
let selectedPromoId = '';
let activeOnlineOrderId = null;

function formatRupiah(num) {
  return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID');
}

// Mengambil semua kemungkinan nilai PIN dari objek karyawan
function extractEmployeePins(emp) {
  if (!emp || typeof emp !== 'object') return [];
  const candidates = [
    emp.pin,
    emp.cashierPin,
    emp.pinKasir,
    emp.kodePin,
    emp.kode_pin,
    emp.password,
    emp.passcode,
    emp.PIN
  ];

  const validPins = new Set();
  candidates.forEach(val => {
    if (val !== undefined && val !== null) {
      const str = String(val).trim();
      if (str !== '') {
        validPins.add(str);
        // Antisipasi Google Sheets yang menghapus angka 0 di depan (misal "0123" -> "123")
        if (/^\d+$/.test(str)) {
          validPins.add(str.padStart(4, '0'));
          validPins.add(String(Number(str)));
        }
      }
    }
  });
  return Array.from(validPins);
}

// Fallback membaca data karyawan dari localStorage HPP jika berada di browser yang sama
function loadEmployeesFromLocalHppFallback() {
  if (posState.employees && posState.employees.length > 0) return;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key === POS_STORAGE_KEY) continue;
      const raw = localStorage.getItem(key);
      if (!raw || !raw.startsWith('{')) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.employees) && parsed.employees.length > 0) {
        posState.employees = parsed.employees;
        if (!posState.syncUrl && parsed.syncUrl) posState.syncUrl = parsed.syncUrl;
        if (parsed.shopProfile) posState.shopProfile = { ...posState.shopProfile, ...parsed.shopProfile };
        savePosState();
        break;
      }
    }
  } catch (e) {
    console.warn('Fallback HPP localStorage dilewati:', e);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  loadPosState();
  loadEmployeesFromLocalHppFallback();
  bindPosEvents();
  updateLoginScreenBranding();
  checkLoginSession();

  if (posState.syncUrl) {
    const urlInput = document.getElementById('pos-sync-url');
    if (urlInput) urlInput.value = posState.syncUrl;
    await syncWithCloud(true);
    updateLoginScreenBranding();
  }

  setInterval(() => {
    if (posState.syncUrl) syncWithCloud(true);
  }, 30000);
});

function updateLoginScreenBranding() {
  const nameEl = document.getElementById('login-shop-name');
  const addrEl = document.getElementById('login-shop-address');
  const logoEl = document.getElementById('login-shop-logo');
  const infoEl = document.getElementById('login-sync-info');

  if (nameEl && posState.shopProfile?.name) {
    nameEl.textContent = posState.shopProfile.name;
  }
  if (addrEl && posState.shopProfile?.address) {
    addrEl.textContent = posState.shopProfile.address;
  }
  if (logoEl && posState.shopProfile?.logo) {
    logoEl.innerHTML = `<img src="${posState.shopProfile.logo}" alt="Logo" />`;
  }
  if (infoEl) {
    const empCount = (posState.employees || []).length;
    infoEl.textContent = empCount > 0
      ? `Siap digunakan • ${empCount} karyawan terdaftar.`
      : (posState.syncUrl ? 'Terhubung Cloud • Menunggu data karyawan dari HPP.' : 'URL Cloud belum diatur.');
  }
}

function checkLoginSession() {
  const loginScreen = document.getElementById('login-screen');
  const appContainer = document.getElementById('app-container');

  if (posState.currentCashier) {
    if (loginScreen) loginScreen.style.display = 'none';
    if (appContainer) appContainer.style.display = 'block';
    renderAllPosViews();
  } else {
    if (loginScreen) loginScreen.style.display = 'flex';
    if (appContainer) appContainer.style.display = 'none';
  }
}

function bindPosEvents() {
  document.getElementById('btn-toggle-cloud')?.addEventListener('click', () => {
    const box = document.getElementById('cloud-setup-box');
    if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
  });

  document.getElementById('btn-save-cloud')?.addEventListener('click', async () => {
    const urlVal = document.getElementById('pos-sync-url')?.value.trim();
    if (!urlVal) return alert('Tempel URL Web App terlebih dahulu.');
    posState.syncUrl = urlVal;
    savePosState();
    const ok = await syncWithCloud(false);
    updateLoginScreenBranding();
    if (ok) {
      alert(`Berhasil! Ditemukan ${(posState.employees || []).length} data karyawan.`);
    } else {
      alert('Gagal terhubung ke Cloud. Periksa URL Web App Anda.');
    }
  });

  document.getElementById('btn-login')?.addEventListener('click', handleLogin);
  document.getElementById('pin-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleLogin();
  });

  document.getElementById('btn-logout')?.addEventListener('click', () => {
    if (!confirm('Keluar dari akun kasir?')) return;
    posState.currentCashier = null;
    savePosState();
    checkLoginSession();
  });

  document.getElementById('btn-manual-sync')?.addEventListener('click', () => syncWithCloud(false));

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.pos-page').forEach(p => (p.style.display = 'none'));

      btn.classList.add('active');
      const pageId = btn.getAttribute('data-page');
      const target = document.getElementById(pageId);
      if (target) target.style.display = 'block';

      if (pageId === 'page-history') {
        renderPosHistory();
      }
    });
  });

  document.getElementById('menu-search')?.addEventListener('input', (e) => {
    searchKeyword = e.target.value.toLowerCase();
    renderMenuGrid();
  });

  document.getElementById('btn-clear-cart')?.addEventListener('click', () => {
    cart = [];
    selectedPromoId = '';
    activeOnlineOrderId = null;
    const promoSel = document.getElementById('promo-select');
    if (promoSel) promoSel.value = '';
    const custInput = document.getElementById('customer-name');
    if (custInput) custInput.value = '';
    renderCart();
  });

  document.getElementById('promo-select')?.addEventListener('change', (e) => {
    selectedPromoId = e.target.value;
    renderCart();
  });

  document.querySelectorAll('input[name="payMethod"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const isCash = e.target.value === 'Tunai';
      document.getElementById('cash-payment-box').style.display = isCash ? 'block' : 'none';
      document.getElementById('qris-payment-box').style.display = isCash ? 'none' : 'block';
    });
  });

  document.getElementById('cash-received')?.addEventListener('input', updateCashChange);
  document.querySelectorAll('.quick-cash-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-val');
      const { total } = calculateCartTotals();
      const input = document.getElementById('cash-received');
      if (!input) return;
      input.value = val === 'exact' ? total : Number(val);
      updateCashChange();
    });
  });

  document.getElementById('btn-checkout')?.addEventListener('click', processCheckout);

  document.getElementById('btn-check-online')?.addEventListener('click', openOnlineOrdersModal);
  document.getElementById('btn-close-online')?.addEventListener('click', () => {
    document.getElementById('online-orders-modal').style.display = 'none';
  });

  document.getElementById('btn-export-daily-csv')?.addEventListener('click', exportDailyHistoryCSV);
}

async function handleLogin() {
  const pinInput = document.getElementById('pin-input');
  const errEl = document.getElementById('login-error');
  const btnLogin = document.getElementById('btn-login');
  const rawPin = (pinInput?.value || '').trim();

  if (errEl) errEl.style.display = 'none';

  if (!rawPin) {
    if (errEl) {
      errEl.textContent = 'Masukkan PIN terlebih dahulu.';
      errEl.style.display = 'block';
    }
    return;
  }

  // Jika data karyawan belum ada, coba tarik dari cloud dulu saat tombol masuk ditekan
  if ((!posState.employees || posState.employees.length === 0) && posState.syncUrl) {
    if (btnLogin) btnLogin.textContent = 'Memeriksa PIN...';
    await syncWithCloud(true);
    if (btnLogin) btnLogin.textContent = 'Masuk Kasir';
  }

  const employees = posState.employees || [];
  const normalizedInput = /^\d+$/.test(rawPin) ? String(Number(rawPin)) : rawPin;

  let foundEmp = employees.find(emp => {
    const pins = extractEmployeePins(emp);
    return pins.includes(rawPin) || pins.includes(normalizedInput);
  });

  // Fallback PIN 1234 hanya jika belum ada karyawan sama sekali
  if (!foundEmp && employees.length === 0 && rawPin === '1234') {
    foundEmp = { id: 'EMP-01', name: 'Kasir Utama', role: 'Kasir', pin: '1234' };
  }

  if (!foundEmp) {
    if (errEl) {
      if (employees.length === 0) {
        errEl.textContent = 'Data karyawan belum masuk. Klik tombol "Sinkronisasi Data Karyawan (Cloud)" di bawah.';
      } else {
        errEl.textContent = `PIN tidak cocok (${employees.length} karyawan terdaftar). Periksa PIN di Aplikasi HPP.`;
      }
      errEl.style.display = 'block';
    }
    return;
  }

  posState.currentCashier = {
    id: foundEmp.id || 'EMP-' + Date.now(),
    name: foundEmp.name || foundEmp.nama || 'Kasir',
    role: foundEmp.role || foundEmp.jabatan || 'Kasir',
    loginTime: new Date().toISOString()
  };

  const attendanceRecord = {
    id: 'ATT-' + Date.now(),
    employeeId: posState.currentCashier.id,
    employeeName: posState.currentCashier.name,
    date: getTodayDateString(),
    checkIn: new Date().toISOString(),
    status: 'Hadir'
  };

  posState.attendance = posState.attendance || [];
  posState.attendance.push(attendanceRecord);

  savePosState();
  sendAttendanceToCloud(attendanceRecord);

  if (pinInput) pinInput.value = '';
  checkLoginSession();
}

function renderAllPosViews() {
  cleanupDailyLocalHistory(true);

  const shopNameEl = document.getElementById('topbar-shop-name');
  const cashierEl = document.getElementById('topbar-cashier');
  if (shopNameEl) shopNameEl.textContent = posState.shopProfile?.name || 'Coffee Shop';
  if (cashierEl) cashierEl.textContent = `Kasir: ${posState.currentCashier?.name || '-'}`;

  const qrisImg = document.getElementById('qris-image');
  const qrisPlaceholder = document.getElementById('qris-placeholder');
  if (posState.shopProfile?.qrisImage && qrisImg) {
    qrisImg.src = posState.shopProfile.qrisImage;
    qrisImg.style.display = 'block';
    if (qrisPlaceholder) qrisPlaceholder.style.display = 'none';
  }

  renderCategoryTabs();
  renderMenuGrid();
  renderPromoSelect();
  renderCart();
  renderPosHistory();
}

function renderCategoryTabs() {
  const container = document.getElementById('category-tabs');
  if (!container) return;

  const cats = new Set(['ALL']);
  (posState.products || []).forEach(p => {
    if (p.category) cats.add(p.category);
  });

  container.innerHTML = Array.from(cats).map(cat => {
    const label = cat === 'ALL' ? 'Semua' : cat;
    const active = selectedCategory === cat ? 'active' : '';
    return `<button type="button" class="cat-btn pill ${active}" data-cat="${cat}">${label}</button>`;
  }).join('');

  container.querySelectorAll('.cat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedCategory = btn.getAttribute('data-cat');
      renderCategoryTabs();
      renderMenuGrid();
    });
  });
}

function renderMenuGrid() {
  const grid = document.getElementById('menu-grid');
  if (!grid) return;

  const list = (posState.products || []).filter(p => {
    const okCat = selectedCategory === 'ALL' || p.category === selectedCategory;
    const okSearch = !searchKeyword || (p.name || '').toLowerCase().includes(searchKeyword);
    return okCat && okSearch;
  });

  if (list.length === 0) {
    grid.innerHTML = `<p class="muted">Menu tidak ditemukan.</p>`;
    return;
  }

  grid.innerHTML = list.map(prod => {
    const thumb = prod.image
      ? `<img src="${prod.image}" alt="${prod.name}" />`
      : `<div class="no-img">☕</div>`;

    return `
      <div class="menu-item menu-card" onclick="addToCart('${prod.id}')">
        ${thumb}
        <div class="menu-item-body menu-info">
          <small class="muted">${prod.category || 'Menu'}</small>
          <h4>${prod.name}</h4>
          <div class="price">${formatRupiah(prod.price)}</div>
        </div>
      </div>
    `;
  }).join('');
}

function addToCart(productId) {
  const prod = (posState.products || []).find(p => String(p.id) === String(productId));
  if (!prod) return;

  const found = cart.find(c => String(c.productId) === String(productId));
  if (found) {
    found.qty += 1;
  } else {
    cart.push({
      productId: prod.id,
      name: prod.name,
      price: Number(prod.price) || 0,
      hpp: Number(prod.hpp) || 0,
      qty: 1
    });
  }
  renderCart();
}

function changeCartQty(productId, delta) {
  const idx = cart.findIndex(c => String(c.productId) === String(productId));
  if (idx === -1) return;

  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  renderCart();
}

function renderPromoSelect() {
  const select = document.getElementById('promo-select');
  if (!select) return;

  const promos = (posState.promos || []).filter(pr => {
    const isActive = pr.active !== false;
    const isOfflineOk = !pr.channel || pr.channel === 'all' || pr.channel === 'offline';
    return isActive && isOfflineOk;
  });

  select.innerHTML = `<option value="">-- Tanpa Promo --</option>` + promos.map(pr => {
    const discLabel = pr.discountType === 'percent' ? `${pr.discountValue}%` : formatRupiah(pr.discountValue);
    return `<option value="${pr.id}">${pr.name} (-${discLabel})</option>`;
  }).join('');

  select.value = selectedPromoId;
}

function calculateCartTotals() {
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  let discount = 0;

  if (selectedPromoId) {
    const promo = (posState.promos || []).find(p => String(p.id) === String(selectedPromoId));
    if (promo) {
      let eligible = 0;
      if (!promo.targetType || promo.targetType === 'all') {
        eligible = subtotal;
      } else if (promo.targetType === 'single' && promo.productId) {
        const item = cart.find(i => String(i.productId) === String(promo.productId));
        if (item) eligible = item.price * item.qty;
      } else if (promo.targetType === 'bundle' && Array.isArray(promo.bundleItems)) {
        const hasAll = promo.bundleItems.every(bId =>
          cart.some(c => String(c.productId) === String(bId) && c.qty > 0)
        );
        if (hasAll) {
          eligible = cart
            .filter(c => promo.bundleItems.some(bId => String(bId) === String(c.productId)))
            .reduce((s, c) => s + c.price * c.qty, 0);
        }
      }

      if (eligible > 0) {
        discount = promo.discountType === 'percent'
          ? Math.round((eligible * Number(promo.discountValue || 0)) / 100)
          : Math.min(eligible, Number(promo.discountValue || 0));
      }
    }
  }

  return {
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount)
  };
}

function renderCart() {
  const container = document.getElementById('cart-items');
  if (!container) return;

  if (cart.length === 0) {
    container.innerHTML = `<p class="muted" style="text-align:center; padding:16px 0;">Keranjang kosong</p>`;
  } else {
    container.innerHTML = cart.map(item => `
      <div class="cart-row cart-item-row">
        <div>
          <strong>${item.name}</strong><br/>
          <small>${formatRupiah(item.price)} x ${item.qty}</small>
        </div>
        <div class="qty-controls cart-item-controls">
          <button type="button" onclick="changeCartQty('${item.productId}', -1)">-</button>
          <span>${item.qty}</span>
          <button type="button" onclick="changeCartQty('${item.productId}', 1)">+</button>
        </div>
      </div>
    `).join('');
  }

  const { subtotal, discount, total } = calculateCartTotals();
  document.getElementById('subtotal-amount').textContent = formatRupiah(subtotal);
  document.getElementById('discount-amount').textContent = `- ${formatRupiah(discount)}`;
  document.getElementById('total-amount').textContent = formatRupiah(total);

  updateCashChange();
}

function updateCashChange() {
  const { total } = calculateCartTotals();
  const received = Number(document.getElementById('cash-received')?.value) || 0;
  const changeEl = document.getElementById('cash-change');
  if (changeEl) changeEl.textContent = formatRupiah(Math.max(0, received - total));
}

async function processCheckout() {
  if (cart.length === 0) return alert('Keranjang pesanan masih kosong.');

  const { subtotal, discount, total } = calculateCartTotals();
  const paymentMethod = document.querySelector('input[name="payMethod"]:checked')?.value || 'Tunai';
  const cashReceived = paymentMethod === 'Tunai'
    ? (Number(document.getElementById('cash-received')?.value) || 0)
    : total;

  if (paymentMethod === 'Tunai' && cashReceived < total) {
    return alert('Uang tunai yang diterima kurang.');
  }

  const customerName = (document.getElementById('customer-name')?.value || '').trim() || 'Pelanggan Umum';
  const txId = `TRX-${Date.now().toString().slice(-6)}-POS`;
  const totalHpp = cart.reduce((sum, item) => sum + (item.hpp || 0) * item.qty, 0);

  const transaction = {
    id: txId,
    date: new Date().toISOString(),
    cashier: posState.currentCashier?.name || 'Kasir',
    customerName,
    items: cart.map(c => ({ ...c })),
    subtotal,
    discount,
    total,
    totalHpp,
    profit: total - totalHpp,
    paymentMethod,
    cashReceived,
    change: Math.max(0, cashReceived - total),
    source: activeOnlineOrderId ? 'Online-POS' : 'POS'
  };

  posState.transactions = posState.transactions || [];
  posState.transactions.unshift(transaction);

  posState.pendingQueue = posState.pendingQueue || [];
  posState.pendingQueue.push(transaction);

  if (activeOnlineOrderId) {
    markOnlineOrderProcessed(activeOnlineOrderId);
  }

  cleanupDailyLocalHistory(true);
  printThermalReceipt(transaction);

  cart = [];
  selectedPromoId = '';
  activeOnlineOrderId = null;
  document.getElementById('promo-select').value = '';
  document.getElementById('customer-name').value = '';
  document.getElementById('cash-received').value = '';

  renderCart();
  renderPosHistory();
  syncWithCloud(true);
}

// ==========================================
// PESANAN ONLINE MASUK
// ==========================================
async function openOnlineOrdersModal() {
  const modal = document.getElementById('online-orders-modal');
  const listEl = document.getElementById('online-orders-list');
  if (!modal || !listEl) return;

  modal.style.display = 'flex';
  listEl.innerHTML = `<p>Memuat pesanan online baru...</p>`;

  if (!posState.syncUrl) {
    listEl.innerHTML = `<p style="color:#dc2626;">URL Cloud Sync belum diatur.</p>`;
    return;
  }

  try {
    const url = `${posState.syncUrl}${posState.syncUrl.includes('?') ? '&' : '?'}action=getAllData&t=${Date.now()}`;
    const res = await fetch(url);
    const json = await res.json();

    const allTx = json?.data?.transactions || [];
    const cloudProcessed = json?.data?.processedOnlineIds || [];
    const localProcessed = posState.processedOnlineIds || [];
    const processedSet = new Set([...cloudProcessed, ...localProcessed]);
    const todayStr = getTodayDateString();

    const newOrders = allTx.filter(tx => {
      const isPos = String(tx.id || '').endsWith('-POS') || tx.source === 'POS';
      const isDone = processedSet.has(tx.id);
      const isToday = isTransactionToday(tx.date, todayStr);
      return !isPos && !isDone && isToday;
    });

    if (newOrders.length === 0) {
      listEl.innerHTML = `<p class="muted" style="text-align:center; padding:16px;">Tidak ada pesanan online baru hari ini.</p>`;
      return;
    }

    listEl.innerHTML = newOrders.map(order => {
      const timeStr = new Date(order.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const itemsText = (order.items || []).map(i => `${i.name} x${i.qty}`).join(', ');
      return `
        <div class="card" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div>
            <strong>${order.customerName || 'Pelanggan Online'}</strong> <small>(${timeStr})</small>
            <div style="font-size:13px;">${itemsText}</div>
            <strong>${formatRupiah(order.total)}</strong>
          </div>
          <button type="button" class="btn btn-primary btn-sm" onclick='loadOnlineOrderToCart(${JSON.stringify(order).replace(/'/g, "&#39;")})'>
            Proses
          </button>
        </div>
      `;
    }).join('');
  } catch (e) {
    listEl.innerHTML = `<p style="color:#dc2626;">Gagal memuat pesanan: ${e.message}</p>`;
  }
}

function loadOnlineOrderToCart(order) {
  cart = (order.items || []).map(i => {
    const prod = (posState.products || []).find(p => String(p.id) === String(i.productId) || p.name === i.name);
    return {
      productId: prod ? prod.id : i.productId,
      name: i.name,
      price: Number(i.price) || 0,
      hpp: prod ? Number(prod.hpp) || 0 : 0,
      qty: Number(i.qty) || 1
    };
  });

  activeOnlineOrderId = order.id;
  const custInput = document.getElementById('customer-name');
  if (custInput) custInput.value = order.customerName || 'Pesanan Online';

  if (order.promoId) {
    selectedPromoId = order.promoId;
    const promoSel = document.getElementById('promo-select');
    if (promoSel) promoSel.value = order.promoId;
  }

  document.getElementById('online-orders-modal').style.display = 'none';
  renderCart();
}

async function markOnlineOrderProcessed(orderId) {
  posState.processedOnlineIds = posState.processedOnlineIds || [];
  if (!posState.processedOnlineIds.includes(orderId)) {
    posState.processedOnlineIds.push(orderId);
    savePosState();
  }

  if (posState.syncUrl) {
    try {
      await fetch(posState.syncUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'markOnlineProcessed', orderId })
      });
    } catch (e) {
      console.warn('Gagal update status pesanan online:', e);
    }
  }
}

// ==========================================
// RIWAYAT TRANSAKSI HARIAN (OTOMATIS RESET TIAP HARI)
// ==========================================
function renderPosHistory() {
  cleanupDailyLocalHistory(true);

  const tbody = document.getElementById('pos-history-tbody');
  const summaryEl = document.getElementById('pos-history-summary');
  if (!tbody) return;

  const todayStr = getTodayDateString();
  const list = (posState.transactions || []).filter(tx => isTransactionToday(tx.date, todayStr));

  const totalOmzet = list.reduce((sum, tx) => sum + (Number(tx.total) || 0), 0);
  if (summaryEl) {
    summaryEl.textContent = `Tanggal ${todayStr} • ${list.length} Transaksi • Omzet Hari Ini: ${formatRupiah(totalOmzet)}`;
  }

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:16px;" class="muted">Belum ada transaksi hari ini (${todayStr}). Riwayat hari sebelumnya otomatis dibersihkan.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(tx => {
    const timeStr = new Date(tx.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const itemsText = (tx.items || []).map(i => `${i.name} (${i.qty}x)`).join(', ');
    const isPending = (posState.pendingQueue || []).some(p => p.id === tx.id);
    const statusHtml = isPending
      ? '<span style="color:#d97706; font-weight:600;">Menunggu Sync</span>'
      : '<span style="color:#15803d; font-weight:600;">Terkirim HPP</span>';

    return `
      <tr>
        <td><strong>${tx.id}</strong></td>
        <td>${timeStr}</td>
        <td>${tx.customerName || '-'}</td>
        <td>${itemsText}</td>
        <td>${tx.paymentMethod || 'Tunai'}</td>
        <td><strong>${formatRupiah(tx.total)}</strong></td>
        <td>${statusHtml}</td>
        <td><button type="button" class="btn btn-sm btn-secondary" onclick='reprintTransaction("${tx.id}")'>Cetak</button></td>
      </tr>
    `;
  }).join('');
}

function reprintTransaction(txId) {
  const tx = (posState.transactions || []).find(t => t.id === txId);
  if (tx) printThermalReceipt(tx);
}

function exportDailyHistoryCSV() {
  cleanupDailyLocalHistory(true);
  const todayStr = getTodayDateString();
  const list = (posState.transactions || []).filter(tx => isTransactionToday(tx.date, todayStr));

  if (list.length === 0) return alert('Belum ada transaksi hari ini untuk diunduh.');

  const headers = ['No Struk', 'Tanggal', 'Waktu', 'Kasir', 'Pelanggan', 'Menu', 'Metode', 'Subtotal', 'Diskon', 'Total'];
  const rows = list.map(tx => {
    const dt = new Date(tx.date);
    const timeStr = dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const menuStr = (tx.items || []).map(i => `${i.name} x${i.qty}`).join('; ');
    return [
      tx.id,
      todayStr,
      timeStr,
      `"${(tx.cashier || '').replace(/"/g, '""')}"`,
      `"${(tx.customerName || '').replace(/"/g, '""')}"`,
      `"${menuStr.replace(/"/g, '""')}"`,
      tx.paymentMethod || 'Tunai',
      tx.subtotal || 0,
      tx.discount || 0,
      tx.total || 0
    ].join(',');
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const link = document.createElement('a');
  link.setAttribute('href', encodeURI(csvContent));
  link.setAttribute('download', `Riwayat_Kasir_${todayStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ==========================================
// CETAK STRUK 58MM
// ==========================================
function printThermalReceipt(tx) {
  const area = document.getElementById('receipt-print-area');
  if (!area) return;

  const shop = posState.shopProfile || {};
  const dt = new Date(tx.date);
  const dateFormatted = dt.toLocaleDateString('id-ID') + ' ' + dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  const itemsHtml = (tx.items || []).map(item => `
    <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:2px;">
      <span>${item.name} x${item.qty}</span>
      <span>${(item.price * item.qty).toLocaleString('id-ID')}</span>
    </div>
  `).join('');

  area.innerHTML = `
    <div style="width:58mm; font-family:monospace; font-size:11px; color:#000; padding:4px;">
      <div style="text-align:center; border-bottom:1px dashed #000; padding-bottom:6px; margin-bottom:6px;">
        <strong style="font-size:13px;">${shop.name || 'COFFEE SHOP'}</strong><br/>
        ${shop.address ? `<span>${shop.address}</span><br/>` : ''}
        ${shop.whatsapp ? `<span>WA: ${shop.whatsapp}</span>` : ''}
      </div>
      <div style="font-size:10px; margin-bottom:6px;">
        No: ${tx.id}<br/>
        Tgl: ${dateFormatted}<br/>
        Kasir: ${tx.cashier}<br/>
        Pelanggan: ${tx.customerName}
      </div>
      <div style="border-top:1px dashed #000; border-bottom:1px dashed #000; padding:6px 0; margin-bottom:6px;">
        ${itemsHtml}
      </div>
      <div style="font-size:11px;">
        <div style="display:flex; justify-content:space-between;"><span>Subtotal</span><span>${Number(tx.subtotal).toLocaleString('id-ID')}</span></div>
        ${tx.discount > 0 ? `<div style="display:flex; justify-content:space-between;"><span>Diskon</span><span>-${Number(tx.discount).toLocaleString('id-ID')}</span></div>` : ''}
        <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:12px; margin-top:2px;"><span>TOTAL</span><span>Rp ${Number(tx.total).toLocaleString('id-ID')}</span></div>
        <div style="display:flex; justify-content:space-between; margin-top:4px;"><span>Bayar (${tx.paymentMethod})</span><span>${Number(tx.cashReceived).toLocaleString('id-ID')}</span></div>
        <div style="display:flex; justify-content:space-between;"><span>Kembali</span><span>${Number(tx.change).toLocaleString('id-ID')}</span></div>
      </div>
      <div style="text-align:center; border-top:1px dashed #000; margin-top:8px; padding-top:6px; font-size:10px;">
        Terima kasih atas kunjungan Anda!
        ${shop.instagram ? `<br/>IG: ${shop.instagram}` : ''}
      </div>
    </div>
  `;

  window.print();
}
