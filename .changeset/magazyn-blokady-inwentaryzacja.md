---
"@repo/app-version": minor
---

Zwrot do dostawcy i likwidacja zablokowanego towaru oraz zatwierdzenie inwentaryzacji wymagają wyboru magazynu, gdy oddział ma magazyny. Formularz od razu ostrzega, jeśli wybrany magazyn ma za mało części, a baza odrzuca rozchód większy niż jego stan. Nadwyżki z inwentaryzacji trafiają do wybranego magazynu, a niedobory schodzą z jego stanu. Bez wskazania magazynu można zdjąć tylko towar „bez magazynu”, tak jak przy każdym innym wydaniu.
