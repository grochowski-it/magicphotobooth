# KARTA RATUNKOWA — PLAN B (A5 · DO DRUKU I PRZYKLEJENIA W BUDCE)

> **MagicPhotobooth · Magiczny Moment Event** — *Wydrukuj na 1 stronie A5, zalaminuj i przyklej wewnątrz drzwiczek fotobudki.*
> **Zasada spokoju:** Uśmiechnij się do gości (*„Chwileczkę, odświeżam aparat!”*) i idź po kolei od **Poziomu 1 do 4**.

---

## POZIOM 1 — 10 s · Miękki restart z pilota / ekranu
*Kiedy:* zawieszona sesja, czarny podgląd Live View, zasłonięte okno na ekranie.

1. **Z telefonu (Pilot LAN `:3000`)** odśwież stronę pilota lub kliknij miękki reset / wywołaj nową sesję.
2. **Na ekranie budki** otwórz panel operatora (przytrzymaj **3 s** ikonę ustawień w prawym górnym rogu lub skrót `Ctrl+Shift+O`).
3. Kliknij **`Minimalizuj okna`** → **`Test strzału`** i sprawdź zielone kontrolki aparatu i drukarki.
4. Zamknij panel — jeśli działa, wracasz do gości!

---

## POZIOM 2 — 30 s · Reset kabla Mini-USB + klapka dummy battery
*Kiedy:* błąd `Aparat offline` / brak połączenia z **Canon EOS 1300D** lub brak wydruku z **DNP DS-RX1HS**.

1. **Kabel Mini-USB (Canon EOS 1300D):** wypnij i mocno wepnij z powrotem kabel Mini-USB przy aparacie i w porcie komputera. Jeśli aparat nadal nie reaguje → **podmień na zapasowy kabel Mini-USB** z torby serwisowej.
2. **Klapka baterii (`dummy battery` / zasilacz sieciowy):** sprawdź, czy klapka komory baterii w aparacie jest **domknięta do wyraźnego kliknięcia** i czy gumowa zaślepka nie blokuje zatrzasku (niedomknięta klapka natychmiast odcina zasilanie Canona!).
3. **Szybki wzrok na body aparatu:** włącznik **`ON`** · obiektyw na **`MF`** · `MENU → 🔧1 → Auto power off: Disable` · `Wi-Fi: Disable`.
4. **Drukarka DNP DS-RX1HS:** sprawdź, czy świeci zielona dioda `POWER` (czerwona = skończyła się rolka papieru/folii) oraz czy wtyczka USB drukarki siedzi ciasno.

---

## POZIOM 3 — 45 s · Logi na WhatsApp + hotspot + RustDesk / AnyDesk
*Kiedy:* kable i zasilanie OK, a błąd wciąż wraca — potrzebujesz zdalnego wsparcia technicznego.

1. **Wyślij logi na WhatsApp:** w panelu operatora kliknij **`Kopiuj logi diagnostyczne`** (albo zrób telefonem wyraźne zdjęcie komunikatu błędu) i wyślij na WhatsApp wsparcia.
2. **Włącz internet na komputerze budki:** uruchom **Hotspot Wi-Fi** lub **tethering USB** na telefonie operatora i połącz z nim komputer budki.
3. **Zdalny dostęp:** otwórz **RustDesk** (lub **AnyDesk**), wyślij **ID + jednorazowe hasło** na WhatsApp — wsparcie naprawi system zdalnie w 1–2 minuty.

---

## POZIOM 4 — 60 s · Wyjście do pulpitu Windowsa (restart usług / tryb ręczny)
*Kiedy:* aplikacja nie odpowiada albo wymaga czystego restartu wszystkich programów.

1. W panelu operatora kliknij **`Wyjdź do pulpitu`** *(z klawiaturą awaryjną: `Alt+F4` lub klawisz `Win`)*.
2. Uruchom kolejno z pulpitu (odczekaj po 5 s):
   - **1) `digiCamControl`** — sprawdź, czy wykrył **Canon EOS 1300D**, zminimalizuj.
   - **2) `DNP Hot Folder Print`** — sprawdź zielony status drukarki (`Ready`).
   - **3) `MagicPhotobooth`** — wróć do normalnej pracy.
3. Jeśli Windows całkowicie wisi: **`Start → Uruchom ponownie`** *(nie wyrywaj kabla z gniazdka przy włączonej drukarce!)*.
4. **Ostateczny tryb ręczny (gdyby kiosk nie wstał):** zrób zdjęcie przyciskiem `Capture` w `digiCamControl` i przeciągnij plik `.jpg` prosto do folderu `C:\DNP\HotFolderPrint\Prints\s4x6` — drukarka DNP wydrukuje portret 10×15 w kilka sekund.

---

## ŚCIĄGA OPERATORA *(wypełnij długopisem przed weselem)*

| Pozycja | Dane kontaktowe / lokalizacja w sprzęcie |
| :--- | :--- |
| **Wsparcie techniczne (tel. / WhatsApp):** | `________________________________________` |
| **RustDesk / AnyDesk ID komputera budki:** | `________________________________________` |
| **PIN / hasło logowania do Windows:** | `________________________________________` |
| **Zapasowy kabel Mini-USB i mini-klawiatura:** | `________________________________________` |
