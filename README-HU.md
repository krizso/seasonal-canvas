# Seasonal Canvas

**v0.4.0-beta.1**

A Seasonal Canvas teljes képernyős hóesést ad a Home Assistant kiválasztott dashboardnézetéhez. A kártyák közben kattinthatók. Alul hótakaró gyűlik össze, amit a figura két menetben takarít el.

## A téli jelenet képekben

**Teljes képernyős hóesés**

![Teljes képernyős hóesés](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-snowfall.webp)

**Felgyűlt hótakaró a dashboard alján**

![Felgyűlt hótakaró a dashboard alján](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-accumulation.webp)

**A figura lapátolja a felgyűlt havat**

![A figura lapátolja a felgyűlt havat](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-shoveler.webp)

## Kézi telepítés

1. A ZIP-ből másold a `dist/seasonal-canvas.js` fájlt a Home Assistant `/config/www/seasonal-canvas/seasonal-canvas.js` útvonalára.
2. A **Beállítások → Irányítópultok → Erőforrások** alatt add hozzá JavaScript-modulként a `/local/seasonal-canvas/seasonal-canvas.js?v=0.4.0-beta.1` címet. Ha az Erőforrások menüpont rejtett, kapcsold be a profilodban a Haladó módot. Ha már telepítetted a korábbi Seasonal Canvas demót, a meglévő erőforrás URL-jét frissítsd.
3. Töltsd újra a böngészőoldalt, vagy nyisd meg újra a Companion appot. A kiválasztott nézetbe adj hozzá egy kézi kártyát [a téli példa YAML-jával](examples/winter.yaml). Nézetenként egy overlay kártyát adj hozzá.

Ha most hoztad létre a `www` könyvtárat, a modul betöltése előtt indítsd újra egyszer a Home Assistantot.

## Telepítés repositoryból

Amint elkészült a projekt külön nyilvános GitHub-repositoryja, annak URL-jét a Marketplace linkről történő hozzáadásával lehet megadni. A Seasonal Canvas **Dashboard** típusú csomag. A kártyához ugyanaz a YAML használható. Ha kézi telepítésről váltasz, töröld a korábban kézzel regisztrált Seasonal Canvas erőforrást, hogy egyetlen modul maradjon a kártyához.

## A téli ciklus kipróbálása

A példában a havazás véletlenszerűen 45–90 percig tart, a szünet 60–180 perc. A figura havazás közben 60 percenként takaríthat, a havazás végén pedig az utolsó pelyhek leesése után eltakarítja a maradék havat. A ciklus minden kliensen külön fut.

Rövid próbához adj `1` percet a `snowfall.duration_minutes` és `0.5` percet a `snowfall.pause_minutes` mezőnek. A képernyőn megjelenő diagnosztikát a `debug: true` kapcsolja be. A modul alapértelmezésben figyelembe veszi a készülék csökkentett mozgás beállítását.
