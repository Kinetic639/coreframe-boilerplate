---
"@repo/app-version": minor
---

Wydanie towaru idzie z jednego magazynu i tylko do jego stanu. Baza odrzuca WU, korektę PZ i inne rozchody większe niż stan wybranego magazynu, nawet gdy oddział jako całość ma towar: brakującą część trzeba najpierw przenieść ruchem MM lub MMJ. Okno „Wydaj części” pokazuje magazyn i jego stan przy każdej części i wydaje jeden magazyn naraz, „Nowy ruch” pokazuje stan magazynu dokumentu przy pozycjach, przy MMJ najpierw wybiera się oddział docelowy, potem jego jednostkę i magazyn, a lista produktów ma filtry „Jednostka” i „Magazyn”, które przeliczają ilości na wybrane magazyny.
