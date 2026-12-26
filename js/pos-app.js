let cart = [];
let selectedCategory = 'ALL';
let searchKeyword = '';
let selectedPromoId = '';
let activeOnlineOrderId = null;

function formatRupiah(num) {
  return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID');
}

document.addEventListener('DOMContentLoaded', () => {
  loadPosState();
  initEventListeners();
  checkSessionState();

  if (posState.syncUrl) {
    const urlInput = document.getElementById('pos-sync-url-input');
    if (urlInput) urlInput.value = posState.syncUrl;
    syncWithCloud(false);
  }

  // Auto-sync latar belakang setiap 30 detik
  setInterval(() => {
    if (posState.syncUrl) syncWithCloud(true);
  }, 30000);
});

function checkSessionState() {
  const loginScreen = document.getElementById('pos-login-screen');
  const mainApp = document.getElementById('pos-main-app');
  const loginShopName = document.getElementById('login-shop-name');

  if (loginShopName && posState.shopProfile?.name) {
    loginShopName.textContent = `Kasir - ${posState.shopProfile.name}`;
  }

  if (posState.currentCashier) {
    loginScreen.style.display = 'none';
    mainApp.style.display = 'block';
    renderAllPosViews();
  } else {
    loginScreen.style.display = 'flex';
    mainApp.style.display = 'none';
  }
}

function initEventListeners() {
  // Toggle pengaturan URL Sync di halaman login
  document.getElementById('btn-toggle-sync-config')?.addEventListener('click', () => {
    const panel = document.getElementById('sync-config-panel');
    if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  });

  document.getElementById('btn-save-sync-url')?.addEventListener('click', async () => {
    const val = document.getElementById('pos-sync-url-input')?.value.trim();
    if (!val) return alert('Masukkan URL Web App terlebih dahulu.');
    posState.syncUrl = val;
    savePosState();
    const ok = await syncWithCloud(false);
    if (ok) alert('Berhasil terhubung dan menarik data dari Cloud!');
  });

  // Login PIN Kasir
  document.getElementById('btn-login-pin')?.addEventListener('click', handleCashierLogin);
  document.getElementById('cashier-pin-input')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') handleCashierLogin();
  });

  // Logout Kasir
  document.getElementById('btn-logout-cashier')?.addEventListener('click', () => {
    if (!confirm('Akhiri sesi kasir ini?')) return;
    posState.currentCashier = null;
    savePosState();
    checkSessionState();
  });

  // Tombol Sync Manual
  document.getElementById('btn-sync-now')?.addEventListener('click', () => syncWithCloud(false));

  // Navigasi Tab
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(t => (t.style.display = 'none'));

      btn.classList.add('active');
      const targetId = btn.getAttribute('data-tab');
      const targetEl = document.getElementById(targetId);
      if (targetEl) targetEl.style.display = 'block';

      if (targetId === 'tab-riwayat') {
        renderPosHistory();
      }
    });
  });

  // Pencarian Menu
  document.getElementById('pos-search-menu')?.addEventListener('input', (e) => {
    searchKeyword = e.target.value.toLowerCase();
    renderMenuGrid();
  });

  // Kosongkan Keranjang
  document.getElementById('btn-clear-cart')?.addEventListener('click', () => {
    cart = [];
    selectedPromoId = '';
    activeOnlineOrderId = null;
    const promoSel = document.getElementById('pos-promo-select');
    if (promoSel) promoSel.value = '';
    const custInput = document.getElementById('cart-customer-name');
    if (custInput) custInput.value = '';
    renderCart();
  });

  // Perubahan Promo
  document.getElementById('pos-promo-select')?.addEventListener('change', (e) => {
    selectedPromoId = e.target.value;
    renderCart();
  });

  // Metode Pembayaran (Tunai / QRIS)
  document.querySelectorAll('input[name="paymentMethod"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const isCash = e.target.value === 'Tunai';
      document.getElementById('cash-input-group').style.display = isCash ? 'block' : 'none';
      document.getElementById('qris-preview-group').style.display = isCash ? 'none' : 'block';
    });
  });

  // Input Uang Diterima & Tombol Nominal Cepat
  document.getElementById('cart-cash-received')?.addEventListener('input', updateChangeDisplay);
  document.querySelectorAll('.btn-quick-cash').forEach(btn => {
    btn.addEventListener('click', () => {
      const amount = btn.getAttribute('data-amount');
      const { total } = calculateCartTotals();
      const input = document.getElementById('cart-cash-received');
      if (!input) return;
      input.value = amount === 'exact' ? total : Number(amount);
      updateChangeDisplay();
    });
  });

  // Proses Bayar & Cetak
  document.getElementById('btn-process-checkout')?.addEventListener('click', processCheckout);

  // Cek Pesanan Online Baru
  document.getElementById('btn-check-online-orders')?.addEventListener('click', openOnlineOrdersModal);
  document.getElementById('btn-close-online-modal')?.addEventListener('click', () => {
    document.getElementById('online-orders-modal').style.display = 'none';
  });

  // Export CSV Harian Kasir
  document.getElementById('btn-export-daily-csv')?.addEventListener('click', exportDailyHistoryCSV);
}

function handleCashierLogin() {
  const pinInput = document.getElementById('cashier-pin-input');
  const pin = (pinInput?.value || '').trim();
  if (!pin) return alert('Masukkan PIN kasir.');

  const employees = posState.employees || [];
  let matched = employees.find(emp => String(emp.pin).trim() === pin);

  // Fallback PIN default 1234 jika daftar karyawan cloud belum ditarik
  if (!matched && employees.length === 0 && pin === '1234') {
    matched = { id: 'EMP-DEFAULT', name: 'Kasir Utama', role: 'Kasir', pin: '1234' };
  }

  if (!matched) {
    alert('PIN tidak ditemukan. Pastikan data karyawan sudah disinkronkan dari aplikasi HPP.');
    return;
  }

  posState.currentCashier = {
    id: matched.id,
    name: matched.name,
    role: matched.role || 'Kasir',
    loginTime: new Date().toISOString()
  };

  // Catat absensi masuk kasir
  const attRecord = {
    id: 'ATT-' + Date.now(),
    employeeId: matched.id,
    employeeName: matched.name,
    date: getTodayDateString(),
    checkIn: new Date().toISOString(),
    status: 'Hadir'
  };
  posState.attendance = posState.attendance || [];
  posState.attendance.push(attRecord);

  savePosState();
  sendAttendanceToCloud(attRecord);

  if (pinInput) pinInput.value = '';
  checkSessionState();
}

function renderAllPosViews() {
  cleanupDailyLocalHistory(true);

  const headerShop = document.getElementById('header-shop-name');
  const headerCashier = document.getElementById('header-cashier-name');
  if (headerShop) headerShop.textContent = posState.shopProfile?.name || 'Coffee Shop';
  if (headerCashier) headerCashier.textContent = `Kasir: ${posState.currentCashier?.name || '-'}`;

  // Tampilkan QRIS jika tersedia
  const qrisImg = document.getElementById('pos-qris-img');
  const qrisEmpty = document.getElementById('pos-qris-empty');
  if (posState.shopProfile?.qrisImage && qrisImg) {
    qrisImg.src = posState.shopProfile.qrisImage;
    qrisImg.style.display = 'block';
    if (qrisEmpty) qrisEmpty.style.display = 'none';
  }

  renderCategoryPills();
  renderMenuGrid();
  renderPromoDropdown();
  renderCart();
  renderPosHistory();
}

function renderCategoryPills() {
  const container = document.getElementById('pos-category-filters');
  if (!container) return;

  const categories = new Set(['ALL']);
  (posState.products || []).forEach(p => {
    if (p.category) categories.add(p.category);
  });

  container.innerHTML = Array.from(categories).map(cat => {
    const label = cat === 'ALL' ? 'Semua' : cat;
    const activeClass = selectedCategory === cat ? 'active' : '';
    return `<button class="pill ${activeClass}" data-cat="${cat}">${label}</button>`;
  }).join('');

  container.querySelectorAll('.pill').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedCategory = btn.getAttribute('data-cat');
      renderCategoryPills();
      renderMenuGrid();
    });
  });
}

function renderMenuGrid() {
  const grid = document.getElementById('pos-menu-grid');
  if (!grid) return;

  const filtered = (posState.products || []).filter(p => {
    const matchCat = selectedCategory === 'ALL' || p.category === selectedCategory;
    const matchKey = !searchKeyword || (p.name || '').toLowerCase().includes(searchKeyword);
    return matchCat && matchKey;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<p class="empty-text">Tidak ada menu yang sesuai.</p>`;
    return;
  }

  grid.innerHTML = filtered.map(prod => {
    const imgHtml = prod.image
      ? `<img src="${prod.image}" alt="${prod.name}" class="menu-thumb" />`
      : `<div class="menu-thumb placeholder">☕</div>`;

    return `
      <div class="menu-card" onclick="addToCart('${prod.id}')">
        ${imgHtml}
        <div class="menu-info">
          <div class="menu-cat">${prod.category || 'Menu'}</div>
          <div class="menu-title">${prod.name}</div>
          <div class="menu-price">${formatRupiah(prod.price)}</div>
        </div>
      </div>
    `;
  }).join('');
}

function addToCart(productId) {
  const prod = (posState.products || []).find(p => String(p.id) === String(productId));
  if (!prod) return;

  const existing = cart.find(item => String(item.productId) === String(productId));
  if (existing) {
    existing.qty += 1;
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

function updateCartQty(productId, delta) {
  const idx = cart.findIndex(item => String(item.productId) === String(productId));
  if (idx === -1) return;

  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) {
    cart.splice(idx, 1);
  }
  renderCart();
}

function renderPromoDropdown() {
  const select = document.getElementById('pos-promo-select');
  if (!select) return;

  const validPromos = (posState.promos || []).filter(pr => {
    const active = pr.active !== false;
    const channelOk = !pr.channel || pr.channel === 'all' || pr.channel === 'offline';
    return active && channelOk;
  });

  select.innerHTML = `<option value="">-- Tanpa Promo --</option>` + validPromos.map(pr => {
    const labelDisc = pr.discountType === 'percent' ? `${pr.discountValue}%` : formatRupiah(pr.discountValue);
    return `<option value="${pr.id}">${pr.name} (Diskon ${labelDisc})</option>`;
  }).join('');

  select.value = selectedPromoId;
}

function calculateCartTotals() {
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  let discount = 0;

  if (selectedPromoId) {
    const promo = (posState.promos || []).find(p => String(p.id) === String(selectedPromoId));
    if (promo) {
      let eligibleAmount = 0;

      if (promo.targetType === 'all' || !promo.targetType) {
        eligibleAmount = subtotal;
      } else if (promo.targetType === 'single' && promo.productId) {
        const targetItem = cart.find(i => String(i.productId) === String(promo.productId));
        if (targetItem) eligibleAmount = targetItem.price * targetItem.qty;
      } else if (promo.targetType === 'bundle' && Array.isArray(promo.bundleItems)) {
        const hasAllBundleItems = promo.bundleItems.every(bId =>
          cart.some(c => String(c.productId) === String(bId) && c.qty > 0)
        );
        if (hasAllBundleItems) {
          eligibleAmount = cart
            .filter(c => promo.bundleItems.some(bId => String(bId) === String(c.productId)))
            .reduce((s, c) => s + c.price * c.qty, 0);
        }
      }

      if (eligibleAmount > 0) {
        if (promo.discountType === 'percent') {
          discount = Math.round((eligibleAmount * Number(promo.discountValue || 0)) / 100);
        } else {
          discount = Math.min(eligibleAmount, Number(promo.discountValue || 0));
        }
      }
    }
  }

  const total = Math.max(0, subtotal - discount);
  return { subtotal, discount, total };
}

function renderCart() {
  const listEl = document.getElementById('pos-cart-items');
  if (!listEl) return;

  if (cart.length === 0) {
    listEl.innerHTML = `<p class="empty-text">Belum ada item dipilih</p>`;
  } else {
    listEl.innerHTML = cart.map(item => `
      <div class="cart-item-row">
        <div class="cart-item-info">
          <strong>${item.name}</strong>
          <span>${formatRupiah(item.price)} x ${item.qty}</span>
        </div>
        <div class="cart-item-controls">
          <button type="button" onclick="updateCartQty('${item.productId}', -1)">-</button>
          <span>${item.qty}</span>
          <button type="button" onclick="updateCartQty('${item.productId}', 1)">+</button>
        </div>
      </div>
    `).join('');
  }

  const { subtotal, discount, total } = calculateCartTotals();
  document.getElementById('cart-subtotal').textContent = formatRupiah(subtotal);
  document.getElementById('cart-discount').textContent = `- ${formatRupiah(discount)}`;
  document.getElementById('cart-total').textContent = formatRupiah(total);

  updateChangeDisplay();
}

function updateChangeDisplay() {
  const { total } = calculateCartTotals();
  const cashReceived = Number(document.getElementById('cart-cash-received')?.value) || 0;
  const change = Math.max(0, cashReceived - total);
  const changeEl = document.getElementById('cart-change');
  if (changeEl) changeEl.textContent = formatRupiah(change);
}

async function processCheckout() {
  if (cart.length === 0) return alert('Keranjang pesanan masih kosong.');

  const { subtotal, discount, total } = calculateCartTotals();
  const paymentMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'Tunai';
  const cashReceived = paymentMethod === 'Tunai'
    ? (Number(document.getElementById('cart-cash-received')?.value) || 0)
    : total;

  if (paymentMethod === 'Tunai' && cashReceived < total) {
    return alert('Uang tunai yang diterima kurang dari total pembayaran.');
  }

  const customerName = (document.getElementById('cart-customer-name')?.value || '').trim() || 'Pelanggan Umum';
  const nowIso = new Date().toISOString();
  const txId = `TRX-${Date.now().toString().slice(-6)}-POS`;

  const totalHpp = cart.reduce((sum, item) => sum + (item.hpp || 0) * item.qty, 0);

  const transaction = {
    id: txId,
    date: nowIso,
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

  // Simpan ke riwayat hari ini & antrean kirim ke HPP/Cloud
  posState.transactions = posState.transactions || [];
  posState.transactions.unshift(transaction);

  posState.pendingQueue = posState.pendingQueue || [];
  posState.pendingQueue.push(transaction);

  // Jika berasal dari pesanan online, tandai agar tidak muncul lagi
  if (activeOnlineOrderId) {
    markOnlineOrderProcessed(activeOnlineOrderId);
  }

  cleanupDailyLocalHistory(true);

  // Cetak struk
  printThermalReceipt(transaction);

  // Reset form keranjang
  cart = [];
  selectedPromoId = '';
  activeOnlineOrderId = null;
  document.getElementById('pos-promo-select').value = '';
  document.getElementById('cart-customer-name').value = '';
  document.getElementById('cart-cash-received').value = '';

  renderCart();
  renderPosHistory();

  // Sinkronkan langsung ke Google Sheets / HPP
  syncWithCloud(true);
}

// ==========================================
// PESANAN ONLINE MASUK (PESAN CEPAT)
// ==========================================
async function openOnlineOrdersModal() {
  const modal = document.getElementById('online-orders-modal');
  const listEl = document.getElementById('online-orders-list');
  if (!modal || !listEl) return;

  modal.style.display = 'flex';
  listEl.innerHTML = `<p style="padding:12px;">Memeriksa pesanan online baru...</p>`;

  if (!posState.syncUrl) {
    listEl.innerHTML = `<p style="padding:12px; color:#c0392b;">URL Cloud Sync belum diatur.</p>`;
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

    // Filter hanya pesanan hari ini yang bukan dari kasir (-POS) dan belum diproses
    const newOnlineOrders = allTx.filter(tx => {
      const isPosTx = String(tx.id || '').endsWith('-POS') || tx.source === 'POS';
      const isDone = processedSet.has(tx.id);
      const isToday = isTransactionToday(tx.date, todayStr);
      return !isPosTx && !isDone && isToday;
    });

    if (newOnlineOrders.length === 0) {
      listEl.innerHTML = `<p style="padding:16px; text-align:center; color:#666;">Tidak ada pesanan online baru hari ini.</p>`;
      return;
    }

    listEl.innerHTML = newOnlineOrders.map(order => {
      const timeStr = new Date(order.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const menuText = (order.items || []).map(i => `${i.name} x${i.qty}`).join(', ');
      return `
        <div class="online-order-card">
          <div>
            <strong>${order.customerName || 'Pelanggan Online'}</strong> <small>(${timeStr})</small>
            <div style="font-size:13px; margin:4px 0;">${menuText}</div>
            <div style="font-weight:700; color:#1b4332;">Total: ${formatRupiah(order.total)}</div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick='loadOnlineOrderToCart(${JSON.stringify(order).replace(/'/g, "&#39;")})'>
            Proses ke Kasir
          </button>
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<p style="padding:12px; color:#c0392b;">Gagal memuat pesanan online: ${err.message}</p>`;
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
  const custInput = document.getElementById('cart-customer-name');
  if (custInput) custInput.value = order.customerName || 'Pesanan Online';

  if (order.promoId) {
    selectedPromoId = order.promoId;
    const promoSel = document.getElementById('pos-promo-select');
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
        body: JSON.stringify({
          action: 'markOnlineProcessed',
          orderId
        })
      });
    } catch (e) {
      console.warn('Gagal menandai pesanan online di cloud:', e);
    }
  }
}

// ==========================================
// RIWAYAT TRANSAKSI HARIAN & EXPORT CSV
// ==========================================
function renderPosHistory() {
  cleanupDailyLocalHistory(true);

  const tbody = document.getElementById('pos-history-tbody');
  const summaryEl = document.getElementById('pos-history-summary');
  if (!tbody) return;

  const todayStr = getTodayDateString();
  const list = (posState.transactions || []).filter(tx => isTransactionToday(tx.date, todayStr));

  const totalOmzetHariIni = list.reduce((sum, tx) => sum + (Number(tx.total) || 0), 0);
  if (summaryEl) {
    summaryEl.textContent = `Tanggal ${todayStr} • ${list.length} Transaksi • Total Omzet: ${formatRupiah(totalOmzetHariIni)}`;
  }

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:18px; color:#666;">Belum ada transaksi hari ini (${todayStr}). Riwayat hari sebelumnya telah dibersihkan otomatis.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(tx => {
    const timeStr = new Date(tx.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const itemsText = (tx.items || []).map(i => `${i.name} (${i.qty}x)`).join(', ');
    const isPending = (posState.pendingQueue || []).some(p => p.id === tx.id);
    const statusBadge = isPending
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
        <td>${statusBadge}</td>
        <td>
          <button type="button" class="btn-secondary btn-sm" onclick='reprintTransaction("${tx.id}")'>Cetak</button>
        </td>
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

  if (list.length === 0) {
    return alert('Tidak ada data transaksi hari ini untuk diunduh.');
  }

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
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Riwayat_Kasir_${todayStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ==========================================
// CETAK STRUK THERMAL 58MM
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
