# MuroxTune Lizenzdienst

Die Website braucht für Lizenzcodes Cloudflare Pages Functions mit einer D1-Datenbank. GitHub Pages kann keine serverseitigen Funktionen ausführen und ist laut GitHub nicht für Seiten gedacht, die Verkäufe kommerzieller Software ermöglichen.

## Enthalten

- Codes mit 192 Bit Zufall, gespeichert wird nur ein SHA-256-Hash.
- Laufzeit startet bei der ersten Aktivierung.
- Aktivierung bindet den Code an eine Browser-Gerätekennung.
- Server prüft Ablauf und Widerruf beim Öffnen und während der Nutzung.
- Admin-Seite **license-admin.html** erstellt Codes, zeigt Status und kann Codes widerrufen.
- Der Admin-Token wird als Cloudflare Secret gesetzt und weder in Git noch im HTML abgelegt.

## Einrichten vor Veröffentlichung

1. Cloudflare Pages mit diesem GitHub-Repository verbinden. Als Build-Befehl leer lassen und als Ausgabeverzeichnis den Repository-Stamm verwenden.
2. In Cloudflare D1 eine Datenbank **muroxtune-licenses** anlegen und **migrations/0001_init.sql** einmal ausführen.
3. In den Pages-Function-Einstellungen die D1-Bindung **LICENSE_DB** mit dieser Datenbank verbinden.
4. Ein starkes, zufälliges **ADMIN_TOKEN** als Pages Secret/Environment Secret setzen. Nicht in GitHub, diese Datei oder den Admin-Browsercode schreiben.
5. Die D1-ID in **wrangler.toml** eintragen, falls über Wrangler deployt wird.
6. Erst danach die Pages-Adresse veröffentlichen. Die bisherige **muroxai.github.io**-Adresse kann nicht als Cloudflare-URL weiterverwendet werden; dafür ist eine neue **pages.dev**-Adresse oder eine eigene Domain nötig.
7. Admin-Seite unter **/license-admin.html** öffnen, Token eingeben, Code erstellen und ihn nur einmal kopieren. Der Countdown beginnt, wenn der Kunde ihn erstmals aktiviert.

## Hinweise

GitHub Pages und die bisherige öffentliche Gist-Lizenzdatei werden für die neue Prüfung nicht verwendet. Die Browser-App kann technisch weiterhin von erfahrenen Nutzern verändert werden, weil ihr JavaScript an den Browser ausgeliefert wird. Die Serverprüfung verhindert das Auslesen der Code-Datenbank und blockiert abgelaufene oder widerrufene Lizenzen beim API-Zugriff; sie macht den ausgelieferten Frontend-Code nicht geheim.