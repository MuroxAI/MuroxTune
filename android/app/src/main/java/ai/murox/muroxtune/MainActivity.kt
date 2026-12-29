package ai.murox.muroxtune

import ai.murox.muroxtune.ble.BleDeviceItem
import ai.murox.muroxtune.ble.NinebotBleManager
import ai.murox.muroxtune.data.AppPrefs
import ai.murox.muroxtune.ui.TermsScreen
import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream

class MainActivity : ComponentActivity() {
    private lateinit var prefs: AppPrefs
    private lateinit var bleManager: NinebotBleManager
    private var webViewRef: WebView? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingBleCallback = false
    private var scanDialogJob: Job? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val uris: Array<Uri>? = when {
            result.resultCode != RESULT_OK || data == null -> null
            data.clipData != null -> {
                val count = data.clipData!!.itemCount
                Array(count) { i -> data.clipData!!.getItemAt(i).uri }
            }
            data.data != null -> arrayOf(data.data!!)
            else -> null
        }
        filePathCallback?.onReceiveValue(uris)
        filePathCallback = null
    }

    private val blePermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted = grants.values.all { it }
        if (granted && pendingBleCallback) {
            pendingBleCallback = false
            openBlePickerDialog()
        } else if (!granted) {
            pendingBleCallback = false
            evalJs("window.__muroxBlePickCancel && window.__muroxBlePickCancel('Bluetooth-Berechtigung verweigert')")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        prefs = AppPrefs(this)
        bleManager = NinebotBleManager(this)

        bleManager.onRawNotify = { bytes ->
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            runOnUiThread {
                evalJs("window.__muroxBleNotify && window.__muroxBleNotify('$b64')")
            }
        }
        bleManager.onRawConnected = { ok, name ->
            runOnUiThread {
                val safeName = name.replace("'", "\\'")
                if (ok) {
                    evalJs("window.__muroxBleConnected && window.__muroxBleConnected('$safeName')")
                } else {
                    evalJs("window.__muroxBleDisconnected && window.__muroxBleDisconnected('$safeName')")
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webViewRef
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    finish()
                }
            }
        })

        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                var termsAccepted by mutableStateOf(prefs.termsAccepted)

                if (!termsAccepted) {
                    TermsScreen(
                        readOnly = false,
                        onAccept = {
                            prefs.termsAccepted = true
                            termsAccepted = true
                        }
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(androidx.compose.ui.graphics.Color.Black)
                            .statusBarsPadding()
                            .navigationBarsPadding()
                    ) {
                        AndroidView(
                            modifier = Modifier.fillMaxSize(),
                            factory = { ctx ->
                                WebView(ctx).apply {
                                    webViewRef = this
                                    setBackgroundColor(Color.BLACK)
                                    settings.apply {
                                        javaScriptEnabled = true
                                        domStorageEnabled = true
                                        databaseEnabled = true
                                        allowFileAccess = true
                                        mediaPlaybackRequiresUserGesture = false
                                        cacheMode = WebSettings.LOAD_NO_CACHE
                                        userAgentString = "$userAgentString MuroxTuneAPK/2.0"
                                    }
                                    clearCache(true)
                                    addJavascriptInterface(MuroxBleBridge(), "MuroxNativeBle")
                                    webViewClient = object : WebViewClient() {
                                        override fun shouldOverrideUrlLoading(
                                            view: WebView,
                                            request: WebResourceRequest
                                        ): Boolean {
                                            val url = request.url.toString()
                                            if (url.startsWith("https://muroxtune.pages.dev")) {
                                                return false
                                            }
                                            startActivity(Intent(Intent.ACTION_VIEW, request.url))
                                            return true
                                        }

                                        override fun onPageFinished(view: WebView, url: String?) {
                                            super.onPageFinished(view, url)
                                            injectWebBluetoothPolyfill(view)
                                        }
                                    }
                                    webChromeClient = object : WebChromeClient() {
                                        override fun onShowFileChooser(
                                            webView: WebView?,
                                            callback: ValueCallback<Array<Uri>>?,
                                            fileChooserParams: FileChooserParams?
                                        ): Boolean {
                                            filePathCallback?.onReceiveValue(null)
                                            filePathCallback = callback
                                            val intent = fileChooserParams?.createIntent()
                                                ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                                    addCategory(Intent.CATEGORY_OPENABLE)
                                                    type = "*/*"
                                                }
                                            fileChooserLauncher.launch(intent)
                                            return true
                                        }
                                    }
                                    setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                                        if (url.startsWith("blob:")) {
                                            val safeMime = (mimeType ?: "application/octet-stream").replace("'", "")
                                            val guessed = Regex("filename=\"?([^\";]+)\"?").find(contentDisposition ?: "")?.groupValues?.getOrNull(1)
                                                ?: "muroxtune-download.zip"
                                            val safeName = guessed.replace("'", "")
                                            evalJs("""
                                                (async function() {
                                                  try {
                                                    const r = await fetch('$url');
                                                    const b = await r.blob();
                                                    const rd = new FileReader();
                                                    rd.onloadend = () => {
                                                      const b64 = String(rd.result).split(',')[1] || '';
                                                      window.MuroxNativeBle.saveBase64File('$safeName', '$safeMime', b64);
                                                    };
                                                    rd.readAsDataURL(b);
                                                  } catch(e) {}
                                                })();
                                            """.trimIndent())
                                        }
                                    }
                                    loadUrl("https://muroxtune.pages.dev/")
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    private fun evalJs(script: String) {
        webViewRef?.post { webViewRef?.evaluateJavascript(script, null) }
    }

    private fun injectWebBluetoothPolyfill(view: WebView) {
        val js = """
            (function() {
              if (!window.MuroxNativeBle || window.__muroxBlePolyfilled) return;
              window.__muroxBlePolyfilled = true;

              const listeners = [];
              let activeName = 'Ninebot Scooter';
              let isConnected = false;
              let pendingPick = null;
              let pendingConnect = null;

              function b64ToBytes(b64) {
                const bin = atob(b64);
                const out = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                return out;
              }
              function bytesToB64(buf) {
                const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer || buf);
                let s = '';
                for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
                return btoa(s);
              }

              window.__muroxBlePicked = function(name) {
                activeName = name || 'Ninebot Scooter';
                if (pendingPick) { pendingPick.resolve(deviceObj); pendingPick = null; }
              };
              window.__muroxBlePickCancel = function(reason) {
                if (pendingPick) { pendingPick.reject(new Error(reason || 'Abgebrochen')); pendingPick = null; }
              };
              window.__muroxBleConnected = function(name) {
                activeName = name || activeName;
                isConnected = true;
                if (pendingConnect) { pendingConnect.resolve(serverObj); pendingConnect = null; }
              };
              window.__muroxBleDisconnected = function(reason) {
                isConnected = false;
                if (pendingConnect) { pendingConnect.reject(new Error(reason || 'Getrennt')); pendingConnect = null; }
                if (deviceObj._onDisconnect) deviceObj._onDisconnect();
              };
              window.__muroxBleNotify = function(b64) {
                const bytes = b64ToBytes(b64);
                const ev = { target: { value: new DataView(bytes.buffer) } };
                listeners.forEach(fn => { try { fn(ev); } catch(e) {} });
              };

              const txCharObj = {
                writeValueWithoutResponse: (data) => Promise.resolve(window.MuroxNativeBle.writeBase64(bytesToB64(data))),
                writeValue: (data) => Promise.resolve(window.MuroxNativeBle.writeBase64(bytesToB64(data)))
              };
              const rxCharObj = {
                startNotifications: () => Promise.resolve(rxCharObj),
                addEventListener: (ev, fn) => { if (ev === 'characteristicvaluechanged') listeners.push(fn); }
              };
              const serviceObj = {
                getCharacteristic: (uuid) => {
                  const u = String(uuid).toLowerCase();
                  if (u.includes('0002')) return Promise.resolve(txCharObj);
                  return Promise.resolve(rxCharObj);
                }
              };
              const serverObj = {
                get connected() { return isConnected; },
                connect: () => new Promise((resolve, reject) => {
                  if (isConnected) return resolve(serverObj);
                  pendingConnect = { resolve, reject };
                  setTimeout(() => {
                    if (pendingConnect) { pendingConnect.reject(new Error('BLE Timeout')); pendingConnect = null; }
                  }, 15000);
                }),
                disconnect: () => { isConnected = false; window.MuroxNativeBle.disconnect(); },
                getPrimaryService: () => Promise.resolve(serviceObj)
              };
              const deviceObj = {
                get name() { return activeName; },
                gatt: serverObj,
                _onDisconnect: null,
                addEventListener: (ev, fn) => { if (ev === 'gattserverdisconnected') deviceObj._onDisconnect = fn; }
              };

              navigator.bluetooth = {
                requestDevice: () => new Promise((resolve, reject) => {
                  pendingPick = { resolve, reject };
                  window.MuroxNativeBle.requestDevice();
                })
              };
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun hasBlePermissions(): Boolean {
        val needed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        return needed.all { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }
    }

    private fun openBlePickerDialog() {
        if (!hasBlePermissions()) {
            pendingBleCallback = true
            val needed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
            } else {
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            blePermissionLauncher.launch(needed)
            return
        }

        bleManager.startScan()
        var currentList: List<BleDeviceItem> = emptyList()
        val adapter = android.widget.ArrayAdapter<String>(this, android.R.layout.simple_list_item_1)
        val dialog = AlertDialog.Builder(this)
            .setTitle("Scooter per Bluetooth wählen")
            .setAdapter(adapter) { _, which ->
                scanDialogJob?.cancel()
                bleManager.stopScan()
                val picked = currentList.getOrNull(which)
                if (picked != null) {
                    val safeName = picked.name.replace("'", "\\'")
                    evalJs("window.__muroxBlePicked && window.__muroxBlePicked('$safeName')")
                    bleManager.connectDevice(picked, NinebotBleManager.MODELS.first())
                } else {
                    evalJs("window.__muroxBlePickCancel && window.__muroxBlePickCancel('Kein Gerät gewählt')")
                }
            }
            .setNegativeButton("Abbrechen") { _, _ ->
                scanDialogJob?.cancel()
                bleManager.stopScan()
                evalJs("window.__muroxBlePickCancel && window.__muroxBlePickCancel('Abgebrochen')")
            }
            .setOnCancelListener {
                scanDialogJob?.cancel()
                bleManager.stopScan()
                evalJs("window.__muroxBlePickCancel && window.__muroxBlePickCancel('Abgebrochen')")
            }
            .show()

        scanDialogJob = CoroutineScope(Dispatchers.Main).launch {
            while (dialog.isShowing) {
                currentList = bleManager.scanResults.value
                adapter.clear()
                if (currentList.isEmpty()) {
                    adapter.add("Suche nach Scootern in der Nähe…")
                } else {
                    currentList.forEach { adapter.add("${it.name} (${it.rssi} dBm)") }
                }
                adapter.notifyDataSetChanged()
                delay(700)
            }
        }
    }

    inner class MuroxBleBridge {
        @JavascriptInterface
        fun requestDevice() {
            runOnUiThread { openBlePickerDialog() }
        }

        @JavascriptInterface
        fun writeBase64(b64: String): Boolean {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            return bleManager.writeRawBytes(bytes)
        }

        @JavascriptInterface
        fun disconnect() {
            runOnUiThread { bleManager.disconnect() }
        }

        @JavascriptInterface
        fun saveBase64File(filename: String, mimeType: String, b64: String) {
            runOnUiThread {
                try {
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val cv = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, filename)
                            put(MediaStore.Downloads.MIME_TYPE, mimeType)
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        }
                        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv)
                        if (uri != null) {
                            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                        }
                    } else {
                        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        FileOutputStream(File(dir, filename)).use { it.write(bytes) }
                    }
                    Toast.makeText(this@MainActivity, "Gespeichert: $filename", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "Download fehlgeschlagen", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
}
