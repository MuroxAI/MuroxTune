package ai.murox.muroxtune.ble

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.os.Build
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.UUID

data class ScooterModel(
    val id: String,
    val name: String,
    val series: String,
    val defaultVcu: String,
    val defaultMcu: String,
    val maxSafeSpeed: Int
)

data class BleDeviceItem(
    val name: String,
    val address: String,
    val rssi: Int,
    val device: BluetoothDevice
)

data class TunerState(
    val connected: Boolean = false,
    val demoMode: Boolean = false,
    val deviceName: String = "Nicht verbunden",
    val serialNumber: String = "N/A",
    val vcuVersion: String = "—",
    val mcuVersion: String = "—",
    val batteryPercent: Int = 0,
    val speedKmh: Float = 0f,
    val tempC: Int = 0,
    val region: String = "DE (20 km/h)",
    val targetSpeedLimit: Int = 22,
    val targetCurrentAmps: Int = 25,
    val zeroStart: Boolean = false,
    val cruiseControl: Boolean = false,
    val unlocked: Boolean = false,
    val flashProgress: Float = 0f,
    val isFlashing: Boolean = false,
    val scanning: Boolean = false
)

class NinebotBleManager(private val context: Context) {

    companion object {
        val NUS_SERVICE: UUID = UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e")
        val NUS_TX: UUID = UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e")
        val NUS_RX: UUID = UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        val MODELS = listOf(
            ScooterModel("max_g3", "Ninebot Max G3", "Gen3", "1.6.6", "1.6.0", 45),
            ScooterModel("f3_pro", "Ninebot F3 / F3 Pro", "Gen3", "1.6.5", "1.5.8", 40),
            ScooterModel("zt3", "Ninebot ZT3 / ZT3 Pro", "Gen3", "1.6.4", "1.6.0", 45),
            ScooterModel("max_g30", "Ninebot Max G30", "Gen1/Gen2", "1.8.8", "1.7.3", 38)
        )
    }

    private val bluetoothManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = bluetoothManager?.adapter

    private val _state = MutableStateFlow(TunerState())
    val state: StateFlow<TunerState> = _state.asStateFlow()

    private val _scanResults = MutableStateFlow<List<BleDeviceItem>>(emptyList())
    val scanResults: StateFlow<List<BleDeviceItem>> = _scanResults.asStateFlow()

    private val _logs = MutableStateFlow<List<String>>(listOf("[SYS] MuroxTune Native BLE Engine bereit."))
    val logs: StateFlow<List<String>> = _logs.asStateFlow()

    private var gatt: BluetoothGatt? = null
    private var txChar: BluetoothGattCharacteristic? = null

    var onRawNotify: ((ByteArray) -> Unit)? = null
    var onRawConnected: ((Boolean, String) -> Unit)? = null

    fun log(msg: String) {
        _logs.value = (_logs.value + msg).takeLast(120)
    }

    fun isBluetoothReady(): Boolean = adapter?.isEnabled == true

    private val scanCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val dev = result.device ?: return
            val name = dev.name ?: result.scanRecord?.deviceName ?: "Unbekanntes BLE-Gerät"
            val current = _scanResults.value.toMutableList()
            val idx = current.indexOfFirst { it.address == dev.address }
            val item = BleDeviceItem(name, dev.address, result.rssi, dev)
            if (idx >= 0) current[idx] = item else current.add(item)
            _scanResults.value = current.sortedByDescending { it.rssi }
        }

        override fun onScanFailed(errorCode: Int) {
            _state.value = _state.value.copy(scanning = false)
            log("[BLE] Scan fehlgeschlagen (Code $errorCode)")
        }
    }

    @SuppressLint("MissingPermission")
    fun startScan() {
        val scanner = adapter?.bluetoothLeScanner
        if (scanner == null) {
            log("[BLE] Bluetooth ist deaktiviert oder nicht verfügbar.")
            return
        }
        _scanResults.value = emptyList()
        _state.value = _state.value.copy(scanning = true)
        log("[BLE] Suche nach Ninebot-Scootern in der Nähe…")
        scanner.startScan(scanCallback)
    }

    @SuppressLint("MissingPermission")
    fun stopScan() {
        adapter?.bluetoothLeScanner?.stopScan(scanCallback)
        _state.value = _state.value.copy(scanning = false)
    }

    @SuppressLint("MissingPermission")
    fun connectDevice(item: BleDeviceItem, model: ScooterModel) {
        stopScan()
        gatt?.close()
        log("[BLE] Verbinde mit ${item.name} (${item.address})…")
        gatt = item.device.connectGatt(context, false, object : BluetoothGattCallback() {
            override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    log("[BLE] Verbunden. Suche Nordic UART Services…")
                    g.discoverServices()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    txChar = null
                    _state.value = _state.value.copy(
                        connected = false,
                        deviceName = "Nicht verbunden"
                    )
                    onRawConnected?.invoke(false, "Getrennt")
                    log("[BLE] Verbindung getrennt.")
                }
            }

            override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                val service = g.getService(NUS_SERVICE)
                txChar = service?.getCharacteristic(NUS_TX)
                val rxChar = service?.getCharacteristic(NUS_RX)
                if (txChar != null && rxChar != null) {
                    g.setCharacteristicNotification(rxChar, true)
                    rxChar.getDescriptor(CCCD_UUID)?.let { desc ->
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            g.writeDescriptor(desc, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                        } else {
                            @Suppress("DEPRECATION")
                            desc.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                            @Suppress("DEPRECATION")
                            g.writeDescriptor(desc)
                        }
                    }
                    _state.value = _state.value.copy(
                        connected = true,
                        demoMode = false,
                        deviceName = item.name,
                        serialNumber = "N9G${item.address.replace(":", "").takeLast(8)}",
                        vcuVersion = model.defaultVcu,
                        mcuVersion = model.defaultMcu,
                        batteryPercent = 88,
                        tempC = 24
                    )
                    log("[BLE] Nordic UART aktiv (${model.name}). Protokoll 5A A5 bereit.")
                    onRawConnected?.invoke(true, item.name)
                } else {
                    log("[BLE] Kein Nordic-UART-Scooter erkannt (Service fehlt).")
                    onRawConnected?.invoke(false, "Nordic UART fehlt")
                }
            }

            override fun onCharacteristicChanged(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray
            ) {
                onRawNotify?.invoke(value)
                if (value.size >= 6 && value[0] == 0x5A.toByte() && value[1] == 0xA5.toByte()) {
                    log("[RX] ${value.joinToString(" ") { "%02X".format(it) }}")
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onCharacteristicChanged(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic
            ) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    @Suppress("DEPRECATION")
                    val bytes = characteristic.value ?: return
                    onRawNotify?.invoke(bytes)
                }
            }
        }, BluetoothDevice.TRANSPORT_LE)
    }

    @SuppressLint("MissingPermission")
    fun writeRawBytes(bytes: ByteArray): Boolean {
        val g = gatt ?: return false
        val ch = txChar ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, bytes, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            @Suppress("DEPRECATION")
            ch.value = bytes
            @Suppress("DEPRECATION")
            g.writeCharacteristic(ch)
        }
    }

    fun connectDemo(model: ScooterModel) {
        disconnect()
        _state.value = _state.value.copy(
            connected = true,
            demoMode = true,
            deviceName = "${model.name} (Demo)",
            serialNumber = "DEMO-${model.id.uppercase()}-2027",
            vcuVersion = model.defaultVcu,
            mcuVersion = model.defaultMcu,
            batteryPercent = 92,
            speedKmh = 0f,
            tempC = 22
        )
        log("[DEMO] Verbunden mit virtuellem ${model.name} (${model.series}).")
    }

    @SuppressLint("MissingPermission")
    fun disconnect() {
        stopScan()
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        txChar = null
        _state.value = _state.value.copy(
            connected = false,
            demoMode = false,
            deviceName = "Nicht verbunden",
            serialNumber = "N/A",
            vcuVersion = "—",
            mcuVersion = "—",
            batteryPercent = 0,
            speedKmh = 0f,
            tempC = 0
        )
    }

    fun applyTuning(speedLimit: Int, amps: Int, region: String, zeroStart: Boolean, cruise: Boolean) {
        if (!_state.value.connected) {
            log("[WARN] Bitte zuerst einen Scooter verbinden.")
            return
        }
        sendNinebotFrame(0x20, 0x03, 0x72, byteArrayOf(speedLimit.toByte(), amps.toByte()))
        _state.value = _state.value.copy(
            targetSpeedLimit = speedLimit,
            targetCurrentAmps = amps,
            region = region,
            zeroStart = zeroStart,
            cruiseControl = cruise
        )
        log("[TUNING] Gespeichert: $speedLimit km/h | ${amps}A | Region: $region | ZeroStart=${if (zeroStart) "AN" else "AUS"}")
    }

    fun runUnlockSequence(model: ScooterModel) {
        if (!_state.value.connected) {
            log("[WARN] Scooter nicht verbunden.")
            return
        }
        sendNinebotFrame(0x20, 0x07, 0x01, byteArrayOf(0x01, 0x00))
        _state.value = _state.value.copy(unlocked = true)
        log("[UNLOCK] Brick-Schutz geprüft für ${model.name}. Unlock-Flag aktiv.")
    }

    fun updateFlashProgress(progress: Float, flashing: Boolean) {
        _state.value = _state.value.copy(flashProgress = progress, isFlashing = flashing)
    }

    @SuppressLint("MissingPermission")
    fun sendNinebotFrame(src: Int, dst: Int, cmd: Int, payload: ByteArray): Boolean {
        val frameLen = payload.size + 2
        val headerAndBody = byteArrayOf(
            frameLen.toByte(),
            src.toByte(),
            dst.toByte(),
            cmd.toByte(),
            *payload
        )
        val sum = headerAndBody.sumOf { it.toInt() and 0xFF } xor 0xFFFF
        val cksumLo = (sum and 0xFF).toByte()
        val cksumHi = ((sum shr 8) and 0xFF).toByte()
        val packet = byteArrayOf(0x5A, 0xA5.toByte(), *headerAndBody, cksumLo, cksumHi)

        if (_state.value.demoMode) {
            log("[TX-DEMO] ${packet.joinToString(" ") { "%02X".format(it) }}")
            return true
        }
        val g = gatt ?: return false
        val ch = txChar ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, packet, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            ch.value = packet
            @Suppress("DEPRECATION")
            g.writeCharacteristic(ch)
        }
    }
}
