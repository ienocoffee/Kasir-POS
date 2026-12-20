let btDevice = null;
let btCharacteristic = null;

async function connectBluetoothPrinter() {
  if (!navigator.bluetooth) {
    showToast('Browser ini tidak mendukung Web Bluetooth. Akan memakai cetak browser 58mm.');
    return;
  }

  try {
    showToast('Mencari printer Bluetooth 58mm...');
    btDevice = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [
        '000018f0-0000-1000-8000-00805f9b34fb',
        '49535343-fe7d-4ae5-8fa9-9fafd205e455',
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2'
      ]
    });

    const server = await btDevice.gatt.connect();
    const services = await server.getPrimaryServices();
    for (const service of services) {
      const chars = await service.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties.write || ch.properties.writeWithoutResponse) {
          btCharacteristic = ch;
          break;
        }
      }
      if (btCharacteristic) break;
    }

    if (btCharacteristic) {
      const btn = document.getElementById('btn-bt-printer');
      if (btn) {
        btn.textContent = 'BT 58mm Terhubung';
      }
      showToast('Printer Bluetooth 58mm terhubung: ' + (btDevice.name || 'Thermal 58'));
    } else {
      showToast('Karakteristik cetak tidak ditemukan pada perangkat ini.');
    }
  } catch (err) {
    showToast('Koneksi Bluetooth dibatalkan atau gagal.');
  }
}

async function printEscPos58mm(linesText) {
  if (!btCharacteristic) return false;
  try {
    const encoder = new TextEncoder();
    const initCmd = new Uint8Array([0x1B, 0x40]);
    const feedCut = new Uint8Array([0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x00]);
    const bodyBytes = encoder.encode(linesText);

    const fullData = new Uint8Array(initCmd.length + bodyBytes.length + feedCut.length);
    fullData.set(initCmd, 0);
    fullData.set(bodyBytes, initCmd.length);
    fullData.set(feedCut, initCmd.length + bodyBytes.length);

    const chunkSize = 20;
    for (let i = 0; i < fullData.length; i += chunkSize) {
      const slice = fullData.slice(i, i + chunkSize);
      if (btCharacteristic.properties.writeWithoutResponse) {
        await btCharacteristic.writeValueWithoutResponse(slice);
      } else {
        await btCharacteristic.writeValue(slice);
      }
    }
    return true;
  } catch (e) {
    btCharacteristic = null;
    return false;
  }
}
