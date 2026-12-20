let activeCashier = null;
let selectedCategory = 'Semua';
let cart = [];
let activeOnlineOrderMeta = null;

function formatRp(num) {
  return 'Rp ' + Math.round(Number(num) || 0).toLocaleString('id-ID');
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3200);
}

function toggleFullScreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

function dismissOrderBanner() {
  document.getElementById('banner-online-order').classList.add('hidden');
}

function dismissStockBanner() {
  sessionStorage.setItem('dismiss_stock_banner', '1');
  document.getElementById('banner-low-stock').classList.add('hidden');
}

function applyShopBranding() {
  const s = PosCloudData.settings || {};
  document.getElementById('login-shop-title').textContent = (s.shopName || 'IENO COFFEE') + ' POS';
  document.getElementById('header-shop-name').textContent = s.shopName || 'IENO COFFEE';
  if (s.logoBase64) {
    document.getElementById('login-logo').src = s.logoBase64;
    document.getElementById('login-logo').classList.remove('hidden');
    document.getElementById('login-logo-fallback').classList.add('hidden');
    document.getElementById('header-logo').src = s.logoBase64;
    document.getElementById('header-logo').classList.remove('hidden');
  }
}

document.getElementById('pin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = document.getElementById('kasir-pin-input').value.trim();
  const emp = (PosCloudData.employees || []).find(x => String(x.cashierPin) === pin);
  if (!emp) {
    document.getElementById('pin-error').classList.remove('hidden');
    return;
  }
  document.getElementById('pin-error').classList.add('hidden');
  activeCashier = emp;
  sessionStorage.setItem('ieno_active_cashier', JSON.stringify(emp));

  await sendAttendanceToCloud({
    id: 'att-' + Date.now(),
    employeeId: emp.id,
    employeeName: emp.name,
    date: new Date().toISOString().slice(0, 10),
    clockIn: new Date().toTimeString().slice(0, 5),
    clockOut: '-',
    status: 'Hadir (Login Kasir POS)'
  });

  enterApp();
});

function enterApp() {
  document.getElementById('pos-login-screen').classList.add('hidden');
  document.getElementById('pos-app').classList.remove('hidden');
  document.getElementById('active-cashier-name').textContent = activeCashier.name;

  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  }

  switchPage('kasir');
  renderCategoryTabs();
  renderMenuGrid();
  populatePromoDropdown();
  renderCart();
  checkLowStockAlertBanner();
  checkIncomingOnlineOrders();
}

function logoutCashier() {
  sessionStorage.removeItem('ieno_active_cashier');
  location.reload();
}

function switchPage(pageName) {
  document.querySelectorAll('.top-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === pageName);
  });
  document.querySelectorAll('.page-section').forEach(sec => sec.classList.add('hidden'));
  const target = document.getElementById('page-' + pageName);
  if (target) target.classList.remove('hidden');

  if (pageName === 'pesan-cepat') renderOnlineOrdersPage();
  if (pageName === 'riwayat') renderHistoryTable();
  if (pageName === 'promo') renderPromoPage();
}

function renderCategoryTabs() {
  const cats = ['Semua', ...(PosCloudData.productCategories || [])];
  document.getElementById('category-tabs').innerHTML = cats.map(c => `
    <button class="cat-pill ${selectedCategory === c ? 'active' : ''}" onclick="selectCategory('${c}')">${c}</button>
  `).join('');
}

function selectCategory(cat) {
  selectedCategory = cat;
  renderCategoryTabs();
  renderMenuGrid();
}

// Tampilan Menu Produk Tanpa Foto (Teks Saja)
function renderMenuGrid() {
  const key = (document.getElementById('search-menu').value || '').toLowerCase();
  const list = (PosCloudData.products || []).filter(p => {
    const matchCat = selectedCategory === 'Semua' || p.category === selectedCategory;
    const matchName = p.name.toLowerCase().includes(key);
    return matchCat && matchName;
  });

  document.getElementById('menu-grid').innerHTML = list.map(p => `
    <div class="small-menu-card" onclick="addToCart('${p.id}')">
      <div>
        <div class="small-menu-cat">${p.category}</div>
        <div class="small-menu-title">${p.name}</div>
      </div>
      <div class="small-menu-price">${formatRp(p.price)}</div>
    </div>
  `).join('');
}

function populatePromoDropdown() {
  const sel = document.getElementById('selected-promo');
  const currentVal = sel.value;
  const activePromos = (PosCloudData.promos || []).filter(p => p.active);
  sel.innerHTML = `<option value="">Tanpa Promo</option>` +
    activePromos.map(pr => {
      const labelDisc = pr.discountType === 'percent' ? `${pr.discountValue}%` : formatRp(pr.discountValue);
      return `<option value="${pr.id}">${pr.name} (-${labelDisc})</option>`;
    }).join('');
  sel.value = currentVal;
}

function addToCart(productId) {
  const prod = (PosCloudData.products || []).find(p => p.id === productId);
  if (!prod) return;
  const existing = cart.find(c => c.productId === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      productId: prod.id,
      name: prod.name,
      price: Number(prod.price),
      hpp: Number(prod.hpp || 0),
      qty: 1
    });
  }
  renderCart();
}

function updateCartQty(productId, delta) {
  const item = cart.find(c => c.productId === productId);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) cart = cart.filter(c => c.productId !== productId);
  renderCart();
}

function resetOrderForm() {
  cart = [];
  activeOnlineOrderMeta = null;
  document.getElementById('order-source-tag').textContent = 'Kasir Offline';
  document.getElementById('cust-name').value = '';
  document.getElementById('cust-wa').value = '';
  document.getElementById('selected-promo').value = '';
  document.getElementById('pay-type').value = 'Cash';
  document.getElementById('cash-received').value = '';
  document.getElementById('cash-change').value = 'Rp 0';
  renderCart();
}

function computeTotals() {
  let subtotal = 0;
  let totalHpp = 0;
  cart.forEach(item => {
    subtotal += item.price * item.qty;
    totalHpp += item.hpp * item.qty;
  });

  let discount = 0;
  const promoId = document.getElementById('selected-promo').value;

  if (promoId) {
    const pr = (PosCloudData.promos || []).find(x => x.id === promoId);
    if (pr) {
      if (pr.type === 'all' || pr.type === 'bundle') {
        discount = pr.discountType === 'percent'
          ? subtotal * (Number(pr.discountValue) / 100)
          : Number(pr.discountValue);
      } else {
        cart.forEach(item => {
          if ((pr.productIds || []).includes(item.productId)) {
            const line = item.price * item.qty;
            discount += pr.discountType === 'percent'
              ? line * (Number(pr.discountValue) / 100)
              : Number(pr.discountValue) * item.qty;
          }
        });
      }
    }
  } else if (activeOnlineOrderMeta && Number(activeOnlineOrderMeta.presetDiscount) > 0) {
    discount = Number(activeOnlineOrderMeta.presetDiscount);
  }

  discount = Math.min(subtotal, Math.round(discount));
  const total = Math.max(0, subtotal - discount);
  return { subtotal, discount, total, totalHpp };
}

function renderCart() {
  const wrap = document.getElementById('cart-items');
  if (cart.length === 0) {
    wrap.innerHTML = '<p class="muted small" style="text-align:center;margin-top:18px;">Klik menu produk untuk menambah pesanan.</p>';
  } else {
    wrap.innerHTML = cart.map(c => `
      <div class="cart-row-item">
        <div>
          <div style="font-weight:600;font-size:0.8rem;">${c.name}</div>
          <div class="small muted">${formatRp(c.price)} x ${c.qty}</div>
        </div>
        <div class="qty-box">
          <button class="qty-btn" onclick="updateCartQty('${c.productId}', -1)">-</button>
          <strong style="font-size:0.82rem;">${c.qty}</strong>
          <button class="qty-btn" onclick="updateCartQty('${c.productId}', 1)">+</button>
        </div>
      </div>
    `).join('');
  }
  renderCartTotals();
}

function renderCartTotals() {
  const { subtotal, discount, total } = computeTotals();
  document.getElementById('sum-subtotal').textContent = formatRp(subtotal);
  document.getElementById('sum-discount').textContent = '- ' + formatRp(discount);
  document.getElementById('sum-total').textContent = formatRp(total);

  const payType = document.getElementById('pay-type').value;
  if (payType === 'QRIS' || activeOnlineOrderMeta) {
    document.getElementById('cash-received').value = total;
    document.getElementById('cash-change').value = formatRp(0);
  } else {
    updateChangeOnly();
  }
}

function handlePaymentTypeChange() {
  const payType = document.getElementById('pay-type').value;
  const { total } = computeTotals();
  if (payType === 'QRIS' || activeOnlineOrderMeta) {
    document.getElementById('cash-received').value = total;
    document.getElementById('cash-change').value = formatRp(0);
  } else {
    updateChangeOnly();
  }
}

function updateChangeOnly() {
  const { total } = computeTotals();
  const received = Number(document.getElementById('cash-received').value || 0);
  const change = Math.max(0, received - total);
  document.getElementById('cash-change').value = formatRp(change);
}

// Halaman Pesan Cepat: hanya antrian baru yang BELUM diproses
function renderOnlineOrdersPage() {
  const processed = getProcessedOnlineIds();
  const allTx = PosCloudData.transactions || [];
  const allIds = new Set(allTx.map(t => String(t.id || '').trim()));
  const seenIds = new Set();

  const list = allTx.filter(tx => {
    const id = String(tx.id || '').trim();
    if (!id || seenIds.has(id)) return false;
    seenIds.add(id);

    if (id.endsWith('-POS')) return false;
    const isWeb = id.startsWith('WEB-') || (tx.channel || '').toLowerCase().includes('pesan cepat');
    if (!isWeb) return false;
    if (processed.has(id) || allIds.has(id + '-POS')) return false;

    return true;
  });

  const grid = document.getElementById('online-orders-grid');
  if (list.length === 0) {
    grid.innerHTML = '<p class="muted">Belum ada antrian pesanan baru dari Aplikasi Pesan Cepat.</p>';
    return;
  }

  grid.innerHTML = list.map(tx => {
    const wa = tx.waNumber || tx.customerWa || '-';
    const pickup = tx.pickupTime || tx.waktuAmbil || 'Segera';
    const proofImg = tx.paymentProofBase64 || tx.proofBase64 || '';
    const txDiscount = Number(tx.discount || 0);
    return `
      <div class="online-order-card">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong>${tx.customerName || 'Pelanggan Online'}</strong>
            <span class="source-pill">${tx.id}</span>
          </div>
          <div class="small muted" style="margin-bottom:4px;">${tx.date || ''}</div>
          <div class="small"><b>No. WA:</b> ${wa}</div>
          <div class="small"><b>Waktu Ambil:</b> ${pickup}</div>
          <div class="small"><b>Metode:</b> ${tx.channel || 'QRIS'}</div>
          <hr style="margin:8px 0;border:none;border-top:1px dashed var(--border);" />
          <div class="small">
            ${(tx.items || []).map(i => `<div>- ${i.name} (${i.qty}x)</div>`).join('')}
          </div>
          ${txDiscount > 0 ? `<div class="small" style="color:var(--success);margin-top:4px;">Promo Terpakai: -${formatRp(txDiscount)}</div>` : ''}
          <div style="margin-top:6px;font-weight:700;color:var(--forest-green);">Total (Setelah Promo): ${formatRp(tx.total)}</div>

          ${proofImg
            ? `<div style="margin-top:8px;">
                <div class="small muted" style="margin-bottom:4px;">Bukti Pembayaran Pelanggan (klik perbesar):</div>
                <img src="${proofImg}" class="proof-thumb" onclick="viewPaymentProof('${proofImg}')" />
               </div>`
            : `<div class="small muted" style="margin-top:8px;"><i>Tidak ada lampiran foto bukti transfer.</i></div>`
          }
        </div>

        <button class="btn btn-primary btn-block" onclick="loadOnlineOrderToCart('${tx.id}')">
          Proses ke Keranjang Kasir
        </button>
      </div>
    `;
  }).join('');
}

function viewPaymentProof(base64Url) {
  document.getElementById('proof-full-img').src = base64Url;
  document.getElementById('proof-modal').classList.remove('hidden');
}

async function loadOnlineOrderToCart(txId) {
  const cleanId = String(txId || '').trim();
  const tx = (PosCloudData.transactions || []).find(t => String(t.id || '').trim() === cleanId);
  if (!tx) return;

  cart = (tx.items || []).map(it => {
    const prod = (PosCloudData.products || []).find(p => p.id === it.productId || p.name === it.name);
    return {
      productId: it.productId || (prod ? prod.id : 'item-' + Date.now()),
      name: it.name,
      price: Number(it.price || (prod ? prod.price : 0)),
      hpp: Number(prod ? prod.hpp : 0),
      qty: Number(it.qty || 1)
    };
  });

  const rawSubtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
  const savedDiscount = Number(tx.discount || 0) > 0
    ? Number(tx.discount)
    : Math.max(0, rawSubtotal - Number(tx.total || rawSubtotal));

  activeOnlineOrderMeta = {
    isOnline: true,
    sourceId: cleanId,
    pickupTime: tx.pickupTime || tx.waktuAmbil || 'Segera',
    presetDiscount: savedDiscount
  };

  document.getElementById('order-source-tag').textContent = 'Pesan Cepat';
  document.getElementById('cust-name').value = tx.customerName || '';
  document.getElementById('cust-wa').value = tx.waNumber || tx.customerWa || '';
  document.getElementById('selected-promo').value = '';
  document.getElementById('pay-type').value = (tx.channel || '').toLowerCase().includes('cash') ? 'Cash' : 'QRIS';

  await markOnlineOrderProcessed(cleanId);

  checkIncomingOnlineOrders();
  renderOnlineOrdersPage();

  switchPage('kasir');
  renderCart();

  const { total } = computeTotals();
  document.getElementById('cash-received').value = total;
  document.getElementById('cash-change').value = formatRp(0);
  showToast('Pesanan Pesan Cepat dimuat (harga sudah termasuk promo) dan dihapus dari antrian.');
}

function buildReceiptData() {
  const { subtotal, discount, total, totalHpp } = computeTotals();
  const payType = document.getElementById('pay-type').value;
  const received = Number(document.getElementById('cash-received').value || total);
  const change = Math.max(0, received - total);
  const custName = document.getElementById('cust-name').value.trim() || 'Umum';
  const custWa = document.getElementById('cust-wa').value.trim();

  return {
    id: activeOnlineOrderMeta ? activeOnlineOrderMeta.sourceId + '-POS' : 'POS-' + Date.now().toString().slice(-7),
    date: new Date().toLocaleString('id-ID'),
    channel: activeOnlineOrderMeta ? `Pesan Cepat (${payType})` : `Kasir POS (${payType})`,
    cashier: activeCashier ? activeCashier.name : 'Kasir',
    customerName: custName,
    waNumber: custWa,
    isOnlineOrder: Boolean(activeOnlineOrderMeta),
    pickupTime: activeOnlineOrderMeta ? activeOnlineOrderMeta.pickupTime : '',
    payType,
    received,
    change,
    items: cart.map(c => ({ productId: c.productId, name: c.name, qty: c.qty, price: c.price })),
    subtotal,
    discount,
    totalHpp,
    total,
    stockDeducted: false
  };
}

function formatReceiptText58mm(tx) {
  const s = PosCloudData.settings || {};
  const line = '--------------------------------\n';
  let out = '';
  out += `${(s.shopName || 'IENO COFFEE').toUpperCase()}\n`;
  if (s.address) out += `${s.address}\n`;
  if (s.waNumber) out += `WA: ${s.waNumber}\n`;
  out += line;
  out += `No   : ${tx.id}\n`;
  out += `Tgl  : ${tx.date}\n`;
  out += `Kasir: ${tx.cashier}\n`;
  out += `Nama : ${tx.customerName}\n`;

  if (tx.isOnlineOrder) {
    out += `No WA: ${tx.waNumber || '-'}\n`;
    out += `Ambil: ${tx.pickupTime || 'Segera'}\n`;
  }

  out += line;
  tx.items.forEach(i => {
    out += `${i.name}\n`;
    out += `  ${i.qty} x ${formatRp(i.price)} = ${formatRp(i.qty * i.price)}\n`;
  });
  out += line;
  out += `Subtotal : ${formatRp(tx.subtotal)}\n`;
  if (tx.discount > 0) out += `Promo    : -${formatRp(tx.discount)}\n`;
  out += `TOTAL    : ${formatRp(tx.total)}\n`;
  out += `Bayar(${tx.payType}): ${formatRp(tx.received)}\n`;
  out += `Kembali  : ${formatRp(tx.change)}\n`;
  out += line;
  out += `Terima kasih sudah berkunjung!\n`;
  return out;
}

function openReceiptReview() {
  if (cart.length === 0) {
    showToast('Keranjang belanja masih kosong.');
    return;
  }
  const tx = buildReceiptData();
  document.getElementById('receipt-preview-paper').innerText = formatReceiptText58mm(tx);
  document.getElementById('review-modal').classList.remove('hidden');
}

function closeReviewModal() {
  document.getElementById('review-modal').classList.add('hidden');
}

async function processAndPrintOrder() {
  if (cart.length === 0) {
    showToast('Keranjang masih kosong.');
    return;
  }
  const tx = buildReceiptData();
  if (tx.payType === 'Cash' && !tx.isOnlineOrder && tx.received < tx.total) {
    showToast('Nominal uang diterima kurang dari total bayar.');
    return;
  }

  closeReviewModal();

  PosCloudData.transactions = [tx, ...(PosCloudData.transactions || [])];
  localStorage.setItem(POS_CACHE_KEY, JSON.stringify(PosCloudData));
  await sendTransactionToCloud(tx);

  const receiptText = formatReceiptText58mm(tx);
  const printedViaBt = await printEscPos58mm(receiptText);
  if (!printedViaBt) {
    document.getElementById('browser-print-area').innerText = receiptText;
    window.print();
  }

  resetOrderForm();
  showToast('Transaksi selesai dan struk 58mm dicetak.');
}

function getFilteredMonthlyTransactions() {
  const list = PosCloudData.transactions || [];
  const monthInput = document.getElementById('filter-history-month');
  if (!monthInput) return list;

  if (!monthInput.value) {
    const now = new Date();
    monthInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  const [yearStr, monthStr] = monthInput.value.split('-');
  const targetYear = Number(yearStr);
  const targetMonth = Number(monthStr);

  return list.filter(tx => {
    const rawDate = String(tx.date || '');
    const matchId = rawDate.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (matchId) {
      return Number(matchId[2]) === targetMonth && Number(matchId[3]) === targetYear;
    }
    const parsed = new Date(rawDate);
    if (!isNaN(parsed.getTime())) {
      return (parsed.getMonth() + 1) === targetMonth && parsed.getFullYear() === targetYear;
    }
    return true;
  });
}

function renderHistoryTable() {
  const tbody = document.getElementById('history-tbody');
  const list = getFilteredMonthlyTransactions();
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted">Belum ada transaksi pada bulan yang dipilih.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map(tx => `
    <tr>
      <td><strong>${tx.id}</strong></td>
      <td>${tx.date}</td>
      <td>${tx.channel || 'Kasir POS'}</td>
      <td>${tx.customerName || '-'}<div class="small muted">${tx.waNumber || ''}</div></td>
      <td>${tx.pickupTime || '-'}</td>
      <td>${(tx.items || []).map(i => `${i.name} (${i.qty}x)`).join(', ')}</td>
      <td>${tx.payType || '-'}</td>
      <td><strong>${formatRp(tx.total)}</strong></td>
      <td><button class="btn btn-outline btn-xs" onclick="reprintHistoryById('${tx.id}')">Cetak Ulang</button></td>
    </tr>
  `).join('');
}

async function reprintHistoryById(txId) {
  const tx = (PosCloudData.transactions || []).find(t => String(t.id) === String(txId));
  if (!tx) return;
  const text = formatReceiptText58mm(tx);
  const ok = await printEscPos58mm(text);
  if (!ok) {
    document.getElementById('browser-print-area').innerText = text;
    window.print();
  }
}

function downloadTransactionsCSV() {
  const list = getFilteredMonthlyTransactions();
  if (list.length === 0) {
    showToast('Tidak ada data transaksi pada bulan yang dipilih untuk diunduh.');
    return;
  }

  const monthLabel = document.getElementById('filter-history-month')?.value || new Date().toISOString().slice(0, 7);
  const headers = ['No_Struk', 'Waktu', 'Sumber', 'Kasir', 'Nama_Pelanggan', 'No_WA', 'Waktu_Ambil', 'Item', 'Subtotal', 'Diskon', 'HPP_Modal', 'Total_Bayar', 'Laba_Kotor'];

  let sumOmzet = 0;
  let sumHpp = 0;

  const rows = list.map(t => {
    const sub = Number(t.subtotal || t.total || 0);
    const disc = Number(t.discount || 0);
    const hpp = Number(t.totalHpp || 0);
    const tot = Number(t.total || 0);
    const laba = tot - hpp;
    sumOmzet += tot;
    sumHpp += hpp;

    return [
      t.id,
      `"${t.date}"`,
      `"${t.channel || 'Kasir POS'}"`,
      `"${t.cashier || '-'}"`,
      `"${t.customerName || '-'}"`,
      `"${t.waNumber || '-'}"`,
      `"${t.pickupTime || '-'}"`,
      `"${(t.items || []).map(i => `${i.name} x${i.qty}`).join('; ')}"`,
      sub,
      disc,
      hpp,
      tot,
      laba
    ];
  });

  rows.push(['', '', '', '', '', '', '', 'TOTAL BULANAN', '', '', sumHpp, sumOmzet, sumOmzet - sumHpp]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Laporan_Bulanan_Kasir_${monthLabel}.csv`;
  a.click();
  showToast('Laporan bulanan ' + monthLabel + ' berhasil diunduh.');
}

function renderPromoPage() {
  const grid = document.getElementById('promo-list-grid');
  const promos = PosCloudData.promos || [];
  if (promos.length === 0) {
    grid.innerHTML = '<p class="muted">Belum ada promo aktif dari Aplikasi HPP.</p>';
    return;
  }

  grid.innerHTML = promos.map(pr => {
    const discLabel = pr.discountType === 'percent' ? `${pr.discountValue}%` : formatRp(pr.discountValue);
    return `
      <div class="promo-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>${pr.name}</strong>
          <span class="source-pill">${pr.active ? 'Aktif' : 'Nonaktif'}</span>
        </div>
        <div class="small">Diskon: <b>${discLabel}</b></div>
        <div class="small">Jenis: ${pr.type === 'all' ? 'Semua Menu' : pr.type === 'bundle' ? 'Paket Bundling' : 'Satuan'}</div>
        <div class="small">Channel: ${pr.channel}</div>
      </div>
    `;
  }).join('');
}

applyShopBranding();
if (getScriptUrl()) syncPosData(false);

const savedCashier = sessionStorage.getItem('ieno_active_cashier');
if (savedCashier) {
  activeCashier = JSON.parse(savedCashier);
  enterApp();
}
