---
"@repo/app-version": minor
---

Inwentaryzacja działa szybciej: zapis pozycji to jedno wywołanie bazy i nie przeładowuje całej sesji, szczegóły sesji wczytują się jednym zapytaniem bez limitu 1000 pozycji, a zatwierdzanie hurtowe działa jednym poleceniem. W przeglądzie różnic pozycje, na których był ruch po policzeniu, mają oznaczenie „Ruch po policzeniu”.
