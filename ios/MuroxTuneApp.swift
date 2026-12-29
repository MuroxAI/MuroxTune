import SwiftUI
import WebKit
import CoreBluetooth

@main
struct MuroxTuneApp: App {
    var body: some Scene {
        WindowGroup {
            MuroxWebView()
                .ignoresSafeArea(.container, edges: .bottom)
                .background(Color.black)
                .preferredColorScheme(.dark)
        }
    }
}

struct MuroxWebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let contentController = config.userContentController
        contentController.add(context.coordinator, name: "muroxBle")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black
        webView.navigationDelegate = context.coordinator
        context.coordinator.webView = webView

        if let url = URL(string: "https://muroxtune.pages.dev/") {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler, CBCentralManagerDelegate, CBPeripheralDelegate {
        weak var webView: WKWebView?
        private var central: CBCentralManager?
        private var activePeripheral: CBPeripheral?
        private var txChar: CBCharacteristic?
        private let nusService = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
        private let nusTx = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
        private let nusRx = CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E")

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            let polyfill = """
            (function() {
              if (!window.webkit?.messageHandlers?.muroxBle || window.__muroxIosBle) return;
              window.__muroxIosBle = true;
              const listeners = [];
              let isConnected = false;
              let pendingPick = null, pendingConn = null;
              window.__muroxBlePicked = (n) => { if (pendingPick) { pendingPick.resolve(devObj); pendingPick = null; } };
              window.__muroxBleConnected = () => { isConnected = true; if (pendingConn) { pendingConn.resolve(srvObj); pendingConn = null; } };
              window.__muroxBleDisconnected = () => { isConnected = false; if (devObj._onDisc) devObj._onDisc(); };
              window.__muroxBleNotify = (b64) => {
                const bin = atob(b64), u = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
                listeners.forEach(fn => fn({ target: { value: new DataView(u.buffer) } }));
              };
              const tx = {
                writeValueWithoutResponse: (d) => {
                  const u = d instanceof Uint8Array ? d : new Uint8Array(d.buffer || d);
                  let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
                  window.webkit.messageHandlers.muroxBle.postMessage({ action: 'write', b64: btoa(s) });
                  return Promise.resolve();
                },
                writeValue: (d) => tx.writeValueWithoutResponse(d)
              };
              const rx = {
                startNotifications: () => Promise.resolve(rx),
                addEventListener: (e, fn) => { if (e === 'characteristicvaluechanged') listeners.push(fn); }
              };
              const srvObj = {
                get connected() { return isConnected; },
                connect: () => new Promise((res, rej) => { pendingConn = { resolve: res, reject: rej }; }),
                disconnect: () => { isConnected = false; window.webkit.messageHandlers.muroxBle.postMessage({ action: 'disconnect' }); },
                getPrimaryService: () => Promise.resolve({
                  getCharacteristic: (u) => Promise.resolve(String(u).toLowerCase().includes('0002') ? tx : rx)
                })
              };
              const devObj = { name: 'Ninebot Scooter', gatt: srvObj, _onDisc: null, addEventListener: (e, fn) => { if (e === 'gattserverdisconnected') devObj._onDisc = fn; } };
              navigator.bluetooth = {
                requestDevice: () => new Promise((res, rej) => {
                  pendingPick = { resolve: res, reject: rej };
                  window.webkit.messageHandlers.muroxBle.postMessage({ action: 'scan' });
                })
              };
            })();
            """
            webView.evaluateJavaScript(polyfill, completionHandler: nil)
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
            if action == "scan" {
                central = CBCentralManager(delegate: self, queue: nil)
            } else if action == "write", let b64 = body["b64"] as? String, let data = Data(base64Encoded: b64), let p = activePeripheral, let ch = txChar {
                p.writeValue(data, for: ch, type: .withoutResponse)
            } else if action == "disconnect", let p = activePeripheral {
                central?.cancelPeripheralConnection(p)
            }
        }

        func centralManagerDidUpdateState(_ central: CBCentralManager) {
            if central.state == .poweredOn {
                central.scanForPeripherals(withServices: [nusService], options: nil)
            }
        }

        func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String : Any], rssi RSSI: NSNumber) {
            central.stopScan()
            activePeripheral = peripheral
            peripheral.delegate = self
            webView?.evaluateJavaScript("window.__muroxBlePicked('\(peripheral.name ?? "Ninebot")')", completionHandler: nil)
            central.connect(peripheral, options: nil)
        }

        func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
            peripheral.discoverServices([nusService])
        }

        func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
            peripheral.services?.forEach { peripheral.discoverCharacteristics([nusTx, nusRx], for: $0) }
        }

        func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
            for ch in service.characteristics ?? [] {
                if ch.uuid == nusTx { txChar = ch }
                if ch.uuid == nusRx { peripheral.setNotifyValue(true, for: ch) }
            }
            if txChar != nil {
                webView?.evaluateJavaScript("window.__muroxBleConnected()", completionHandler: nil)
            }
        }

        func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
            guard let data = characteristic.value else { return }
            let b64 = data.base64EncodedString()
            webView?.evaluateJavaScript("window.__muroxBleNotify('\(b64)')", completionHandler: nil)
        }
    }
}
