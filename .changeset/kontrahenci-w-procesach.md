---
"@repo/app-version": minor
---

Kontrahenci w procesach: magazynier może dodać nowego kontrahenta prosto z PZ (NIP, dane z Białej listy VAT, adres), bez pełnych uprawnień do CRM. Ten sam NIP nie tworzy drugiego kontrahenta, tylko wybiera istniejącego. Dokumenty magazynowe, zlecenia napraw i zamówienia wewnętrzne są powiązane z kontrahentem z CRM (zlecenia same po dokładnej nazwie klienta), a karta kontrahenta pokazuje jego zlecenia. Stary rejestr dostawców został przeniesiony do CRM. Naprawiono też PZ księgowany od razu, który tracił kontrahenta i dane dostawcy.
