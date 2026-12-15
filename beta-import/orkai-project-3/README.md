# Ninebot Max G3 – Unlock-Konsole

Web-basiertes Werkzeug, um den Ninebot Max G3 Scooter freizuschalten:

1. **Scooter auslesen** → MCU-Firmware-Version abrufen.
2. **Spoof-Tabelle prüfen** →ekannte Versions-Mismatches (`1.6.7` ↔ `1.6.0`) werden automatisch erkannt.
3. **Downgrade** →falls die neue FW die Akzeptanzgrenze überschreitet, wird erst zurückgeflashet.
4. **Spoof schreiben** →MCU wird gezwungen, die alte Versionsnummer zu melden.
5. **Neue FW flashen** →DFU-Übertragung mit Fortschrittsanzeige.

## Bauen
