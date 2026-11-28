# @repo/app-version

## 1.5.2 (2026-11-28)

### Poprawki

- Po zalogowaniu nie widać już na chwilę pustego formularza logowania: od razu pokazuje się ekran „Zalogowano. Otwieramy Ambrę…”, aż otworzy się wybór aplikacji albo aplikacja domyślna. Wybór aplikacji na stronie wyboru i w kafelku aplikacji w nagłówku (ERP, Zgłoszenia, VMI) od razu pokazuje ekran „Otwieramy …” z ikoną aplikacji i blokuje ponowne kliknięcia, dopóki nowa aplikacja się nie wczyta.

## 1.5.1 (2026-11-28)

### Poprawki

- Komunikator: w „Nowej wiadomości” i w kontaktach nie pojawiają się już osoby bez dostępu do ERP (np. doradca, który ma tylko aplikację Zgłoszenia), więc nie da się do nich napisać.

- Profil: imię może mieć najwyżej 20 znaków, a nazwisko 30 (wcześniej 30 i 50). Długie imiona i nazwiska na czacie, w zadaniach i w Help Desku skracają się teraz z wielokropkiem, a pełne imię widać po najechaniu kursorem.

- VMI ma teraz przełącznik aplikacji Ambra (kafelki) w panelu bocznym i w nagłówku na telefonie, tak jak ERP i Zgłoszenia. Można z niego przejść do innych aplikacji, na stronę Ambra i ustawić aplikację otwieraną po zalogowaniu.

## 1.5.0 (2026-11-27)

### Nowe funkcje

- Powiadomienia push i licznik na ikonie aplikacji. W Konto → Powiadomienia można włączyć powiadomienia systemowe na każdym urządzeniu (komputer, Android, iPhone z Ambrą dodaną do ekranu początkowego) i zobaczyć listę takich urządzeń. Nowa wiadomość na czacie i wybrane zdarzenia (np. przypisanie zgłoszenia lub zadania, wzmianka) przychodzą jako powiadomienie systemowe, gdy Ambra nie jest otwarta, a na ikonie zainstalowanej aplikacji widać liczbę nieprzeczytanych rozmów i powiadomień. W dzwonku pojawia się jednorazowa zachęta do włączenia powiadomień, a w nagłówku przycisk „Zainstaluj aplikację”. Pasek okna zainstalowanej aplikacji ma teraz kolor zgodny z wybranym motywem (jasnym lub ciemnym i kolorystycznym) zamiast zielonego.

## 1.4.0 (2026-11-27)

### Nowe funkcje

- Zgłoszenia: lista zgłoszeń wygląda i działa jak widok zgłoszeń w ERP (ta sama tabela z kolumnami do przesuwania i ukrywania, zakładki statusów, filtry, podgląd zgłoszenia obok listy, karty na telefonie), a nowe zgłoszenie zakłada się w takim samym oknie jak w ERP.

### Poprawki

- W przełączniku aplikacji w nagłówku przy każdej aplikacji jest gwiazdka: zaznaczona aplikacja otwiera się od razu po zalogowaniu, a ponowne kliknięcie to wyłącza i przywraca ekran wyboru. Zniknęła pozycja „Wybór aplikacji po zalogowaniu”. „Strona Ambra” wygląda jak pozostałe pozycje i otwiera się w nowej karcie.

## 1.3.2 (2026-11-27)

### Poprawki

- Aplikacja VMI nie ma już własnego, przykładowego ekranu logowania. Korzysta ze wspólnego logowania Ambry: po wejściu z ekranu wyboru aplikacji otwiera się od razu, a niezalogowany użytkownik trafia do logowania Ambry i wraca do VMI. Wylogowanie w VMI wylogowuje ze wszystkich aplikacji Ambry.

## 1.3.1 (2026-11-26)

### Poprawki

- Ekran wyboru aplikacji po zalogowaniu ma teraz jasny i ciemny motyw (w jasnym motywie panel powitalny jest jasny). W przełączniku aplikacji w nagłówku doszła pozycja „Wybór aplikacji po zalogowaniu”, która otwiera ekran wyboru także wtedy, gdy włączone jest otwieranie ostatniej aplikacji, więc można to ustawienie wyłączyć.

## 1.3.0 (2026-11-26)

### Nowe funkcje

- Jedno logowanie do wszystkich aplikacji Ambra: po zalogowaniu w ERP jesteś zalogowany także w Zgłoszeniach i VMI. Na stronie Ambra jest jeden przycisk „Zaloguj się”, a linki w e-mailach prowadzą prosto do aplikacji. Przycisk „Start” w ERP prowadzi do strony startowej aplikacji, a stronę Ambra otwiera osobny link.

## 1.2.0 (2026-11-26)

### Nowe funkcje

- Po zalogowaniu wybierasz aplikację: Ambra ERP, Zgłoszenia lub VMI. Widać tylko te, które ma plan Twojej firmy i do których masz uprawnienia. Jeśli masz jedną aplikację, otwiera się od razu, a zaznaczenie „otwieraj od razu ostatnią aplikację” pomija ekran wyboru. W nagłówku ERP i Zgłoszeń jest nowy przełącznik aplikacji.

## 1.1.0 (2026-11-26)

### Nowe funkcje

- Portal zgłoszeń ma nowy wygląd, spójny z Ambrą: tabela zgłoszeń z podglądem obok listy, wybór liczby wierszy, nowe zgłoszenie w oknie z edytorem opisu, a na telefonie karty i formularz na cały ekran. Dochodzi motyw jasny, ciemny i kolory Ambry, zapisywane na koncie. Aplikacja nazywa się teraz „Zgłoszenia” i będzie dostępna pod adresem zgloszenia.ambra-system.com.

## 1.0.1 (2026-11-26)

### Poprawki

- Portal zgłoszeń: lista i karta zgłoszenia wczytują się szybciej (jedno zapytanie do bazy), przejścia między nimi nie czekają na serwer, a zamknięcie zgłoszenia widać od razu.

## 1.0.0 (2026-11-26)

### Nowe funkcje

- Ambra ma numer wersji. Aktualną wersję widać w menu bocznym, a okno „Co nowego” pokazuje zmiany z kolejnych wydań. Gdy w otwartej karcie działa starsza wersja, pojawia się prośba o odświeżenie strony.
