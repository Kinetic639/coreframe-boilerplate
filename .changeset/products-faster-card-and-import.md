---
"@repo/app-version": patch
---

Produkty: karta produktu wczytuje się szybciej, a szybki import z matchera svwms tworzy brakujące części jednym wywołaniem i nie zatrzymuje się na częściach, które ktoś właśnie dodał. Zapis edycji produktu z polami własnymi idzie jednym wywołaniem, zdjęcia wysyłają się równolegle, a usunięte zdjęcia znikają też z magazynu plików. Pole VAT zmienia się o 1%, wymiary i waga przyjmują ułamki, a puste pole liczbowe własne nie zapisuje się jako 0. Status i typ produktu na karcie są przetłumaczone.
