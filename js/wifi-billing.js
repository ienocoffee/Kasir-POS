// MASUKKAN URL WEB APP & API KEY DARI PENGATURAN APLIKASI WIFI ANDA:
const WIFI_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbwiCRrIRvSAVH8rXJ9xnI_uiA60CrsMlQZcfW56TBK6-PHaKmXe1Av5xDsOclRb2Fgs/exec';
const WIFI_API_KEY = '1UqU1hTdt3G9p9QgH5DyI1KQ';

let currentWifiCustomer = null;

function getWifiScriptUrl() {
  if (!WIFI_WEB_APP_URL || WIFI_WEB_APP_URL.includes('GANTI_DENGAN_URL')) return '';
  return WIFI_WEB_APP_URL.trim();
}

// Mengecek tagihan berdasarkan ID Pelanggan ke endpoint ?action=getPelanggan
async function checkWifiBill() {
  const custId = (document.getElementById('wifi-cust-id').value || '').trim();
  if (!custId) {
    showToast('Masukkan ID Pelanggan WiFi terlebih dahulu.');
    return;
  }

  const url = getWifiScriptUrl();
  if (!url) {
    showToast('Isi variabel WIFI_WEB_APP_URL di file js/wifi-billing.js terlebih dahulu.');
    return;
  }

  const btn = document.getElementById('btn-cek-wifi');
  btn.disabled = true;
  btn.textContent = 'Mengecek...';

  try {
    const res = await fetch(`${url}?action=getPelanggan&t=${Date.now()}`);
    const list = await res.json();

    if (Array.isArray(list)) {
      const found = list.find(item => String(item.id || '').trim() === custId);
      if (found) {
        currentWifiCustomer = {
          id: String(found.id).trim(),
          name: found.nama || '-',
          wa: found.wa || '-',
          paket: found.paket || '-',
          amount: Number(found.tagihan || 0),
          jatuhTempo: found.jatuhTempo || '-',
          status: found.status || 'Belum'
        };
        renderWifiBillCard();
      } else {
        currentWifiCustomer = null;
        document.getElementById('wifi-result-box').classList.add('hidden');
        showToast('ID Pelanggan WiFi ' + custId + ' tidak ditemukan.');
      }
    } else {
      showToast('Format data dari server WiFi tidak valid.');
    }
  } catch (err) {
    showToast('Gagal terhubung ke Google Sheet WiFi.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Cek Tagihan';
  }
}

function renderWifiBillCard() {
  const box = document.getElementById('wifi-result-box');
  if (!currentWifiCustomer) {
    box.classList.add('hidden');
    return;
  }

  const c = currentWifiCustomer;
  const isPaid = String(c.status).toLowerCase() === 'lunas';

  document.getElementById('wf-id').textContent = c.id;
  document.getElementById('wf-name').textContent = c.name;
  document.getElementById('wf-paket').textContent = c.paket;
  document.getElementById('wf-tempo').textContent = 'Tanggal ' + c.jatuhTempo;
  document.getElementById('wf-amount').textContent = formatRp(c.amount);
  document.getElementById('wf-status').textContent = isPaid ? 'Lunas' : 'Belum Lunas';
  document.getElementById('wf-status').style.background = isPaid ? 'var(--success)' : 'var(--danger)';

  document.getElementById('wifi-pay-controls').classList.toggle('hidden', isPaid);
  document.getElementById('wifi-cash-in').value = c.amount;
  document.getElementById('wifi-cash-change').value = formatRp(0);
  box.classList.remove('hidden');
}

function updateWifiChange() {
  if (!currentWifiCustomer) return;
  const payMethod = document.getElementById('wifi-pay-method').value;
  if (payMethod === 'QRIS') {
    document.getElementById('wifi-cash-in').value = currentWifiCustomer.amount;
    document.getElementById('wifi-cash-change').value = formatRp(0);
    return;
  }
  const cashIn = Number(document.getElementById('wifi-cash-in').value || 0);
  const change = Math.max(0, cashIn - currentWifiCustomer.amount);
  document.getElementById('wifi-cash-change').value = formatRp(change);
}

// Mengirim action: "konfirmasiKasir" ke Integrasi.gs WiFi & mencetak struk 58mm
async function payAndPrintWifiBill() {
  if (!currentWifiCustomer) return;

  const payMethod = document.getElementById('wifi-pay-method').value;
  const cashIn = Number(document.getElementById('wifi-cash-in').value || currentWifiCustomer.amount);

  if (payMethod === 'Cash' && cashIn < currentWifiCustomer.amount) {
    showToast('Uang diterima kurang dari nominal tagihan WiFi.');
    return;
  }

  const url = getWifiScriptUrl();
  if (!url) {
    showToast('URL Web App WiFi belum diisi.');
    return;
  }

  const btn = document.getElementById('btn-pay-wifi');
  btn.disabled = true;
  btn.textContent = 'Memproses pelunasan...';

  const cashierName = activeCashier ? activeCashier.name : 'Kasir';
  const paidDate = new Date().toLocaleString('id-ID');

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'konfirmasiKasir',
        apiKey: WIFI_API_KEY,
        id: currentWifiCustomer.id,
        kasir: cashierName + ' - ' + payMethod
      })
    });

    const json = await res.json();
    if (json.status === 'UNAUTHORIZED') {
      showToast('API Key WiFi salah! Periksa variabel WIFI_API_KEY di js/wifi-billing.js.');
      btn.disabled = false;
      btn.textContent = 'Proses Bayar Lunas & Cetak Struk';
      return;
    }
    if (json.status !== 'OK' && json.status !== 'SUDAH_LUNAS') {
      showToast(json.message || 'Gagal memproses pelunasan WiFi.');
      btn.disabled = false;
      btn.textContent = 'Proses Bayar Lunas & Cetak Struk';
      return;
    }
  } catch (err) {
    showToast('Gagal terhubung ke server WiFi.');
    btn.disabled = false;
    btn.textContent = 'Proses Bayar Lunas & Cetak Struk';
    return;
  }

  btn.disabled = false;
  btn.textContent = 'Proses Bayar Lunas & Cetak Struk';

  // Susun dan cetak struk pembayaran WiFi ukuran 58mm
  const s = PosCloudData.settings || {};
  const line = '--------------------------------\n';
  let receipt = '';
  receipt += `${(s.shopName || 'IENO COFFEE').toUpperCase()}\n`;
  receipt += `LOKET PEMBAYARAN WIFI\n`;
  receipt += line;
  receipt += `Tgl    : ${paidDate}\n`;
  receipt += `Kasir  : ${cashierName}\n`;
  receipt += `ID Pel : ${currentWifiCustomer.id}\n`;
  receipt += `Nama   : ${currentWifiCustomer.name}\n`;
  receipt += `Paket  : ${currentWifiCustomer.paket}\n`;
  receipt += `Tempo  : Tanggal ${currentWifiCustomer.jatuhTempo}\n`;
  receipt += line;
  receipt += `TAGIHAN: ${formatRp(currentWifiCustomer.amount)}\n`;
  receipt += `Bayar(${payMethod}): ${formatRp(cashIn)}\n`;
  receipt += `Kembali: ${formatRp(Math.max(0, cashIn - currentWifiCustomer.amount))}\n`;
  receipt += `Status : LUNAS\n`;
  receipt += line;
  receipt += `Terima kasih atas pembayaran Anda.\n`;

  const printed = await printEscPos58mm(receipt);
  if (!printed) {
    document.getElementById('browser-print-area').innerText = receipt;
    window.print();
  }

  currentWifiCustomer.status = 'Lunas';
  renderWifiBillCard();
  showToast('Tagihan WiFi berhasil dilunasi dan struk 58mm dicetak.');
}
