---
"@repo/app-version": minor
---

Liczenie inwentaryzacji działa bez zasięgu: każda policzona pozycja zapisuje się najpierw w telefonie i wysyła w tle, a przy braku sieci czeka w telefonie (także po odświeżeniu strony lub zamknięciu karty) i wysyła się sama po powrocie połączenia. Na górze ekranu widać, ile zapisów czeka na wysłanie, z przyciskiem „Wyślij teraz”. Zakończenie liczenia najpierw wysyła wszystkie zapisy; jeśli to się nie uda, liczenie nie przejdzie do przeglądu.
