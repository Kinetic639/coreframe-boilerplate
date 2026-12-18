# @repo/app-version

## 1.36.0 (2026-12-18)

### Nowe funkcje

- Kombo: nowa zakładka „Sprawdź zamówienie”. Wklej numery katalogowe albo wczytaj plik zamówienia z AutoStacji, a Kombo pokaże, które pozycje AutoStacja odrzuci, gdzie część zalega w grupie i z którego oddziału ją wziąć: partie, wiek, ilość do dyspozycji, osobę kontaktową z telefonem i gotowy e-mail z prośbą o przesunięcie. Wynik można skopiować do Excela. Działa też na telefonie.

### Poprawki

- Panel zadań na Pulpicie otwiera się teraz na zakładce Wszystkie, która jest pierwsza. Napisy w zakładkach paneli są wyśrodkowane w pionie, lupa jest widoczna na hoverze, a przycisk zamykania wyszukiwania ma ten sam rozmiar co inne. Tytuł przypiętej notatki przyjmuje jej kolor po najechaniu na całą kartę, tak jak zadania.

## 1.35.0 (2026-12-18)

### Nowe funkcje

- Panele planowania na Pulpicie mają przełączniki pod nagłówkiem i przewijaną listę. Zadania: Moje, Wszystkie i Przypięte oraz zapisane widoki z listy zadań. Zadanie przypniesz pinezką przy wierszu, a lupa w nagłówku rozwija pole „Wyszukaj zadania”. Kalendarz: Dziś, Jutro i 7 dni. Kanban: wybór tablicy, który jest zapamiętywany.

### Poprawki

- Odznaka administratora Ambry pokazuje pełne logo Ambry, razem z jasnym „V” u dołu, którego wcześniej brakowało.

- Odznaka administratora Ambry jest czytelniejsza: logo Ambry wypełnia całą odznakę (bez ciemnego tła i pustego marginesu), a sama odznaka ma rozmiar znaczka statusu.

## 1.34.1 (2026-12-18)

### Poprawki

- Naprawiono błąd „Nie udało się wczytać tego podglądu” na Pulpicie (i na liście zadań) po ostatniej zmianie kolorów na hoverze.

## 1.34.0 (2026-12-18)

### Nowe funkcje

- Odznaka administratora Ambry: na awatarze administratora Ambry, w rogu naprzeciwko statusu aktywności, widać małe logo Ambry (z podpowiedzią „Administrator Ambry”). Odznaka pokazuje się wszędzie, gdzie jest awatar: w menu użytkownika, czacie, kontaktach, zadaniach, komentarzach, zgłoszeniach, na liście członków i w profilu. Administrator może ją ukryć w Panelu administratora.

- Kombo: oddziały grupy w CRM. W Kombo → Zapas grupy → Magazyny i oddziały jest import książki oddziałów z pliku CSV z podglądem: Ambra zakłada oddziały pod jedną centralą w CRM (albo uzupełnia istniejące), dodaje osoby z działu części i przypina magazyny z pliku NDC. Nowe magazyny znanych oddziałów przypinają się same przy każdym imporcie. Karta oddziału w CRM ma zakładkę Kombo: kontakty działu części z potwierdzaniem i zgłaszaniem nieaktualnych, magazyny z pliku NDC i to, co u nich zalega.

- Narzędzia → Kombo: nowy ekran „Zapas grupy”. Wgrywasz plik NDC z dysku wspólnego (Ambra pomija plik już wczytany i starszy od obecnego), widzisz historię importów ze zmianami dzień do dnia, aktualność danych, magazyny z pliku z przypisaniem do oddziałów w CRM (nasz / uwzględniaj) oraz reguły Kombo (270 dni, 300 zł, ostrzeżenia).

- Panel admina: w ustawieniach strony można wyłączyć prośbę o odświeżenie po wdrożeniu nowej wersji oraz informację „Co nowego” po aktualizacji. Zmiana dociera też do otwartych kart.

### Poprawki

- Tytuł zadania lub notatki z własną ikoną przyjmuje na hoverze jej kolor (Start, listy zadań i notatek, kanban). Zadania na Starcie mają separatory na całą szerokość i kolorową lewą krawędź, która pogrubia się na hoverze, tak jak w notatkach. Panele Startu mają w nagłówkach ikonę otwierającą moduł zamiast linków tekstowych na dole.

## 1.33.0 (2026-12-18)

### Nowe funkcje

- Gry: komendy z czatu działają też w wyszukiwarce Ctrl+K. Wpisz „/”, żeby zobaczyć listę (/gra, /gry, /lancuch, /ranking), i zatwierdź Enterem. /gra otwiera lobby bez przypisanej rozmowy, a /pojedynek zostaje w rozmowie dwóch osób.

- Zadania mogą mieć własną ikonę i kolor, tak jak notatki: gotowe presety, własne presety (wspólne z notatkami), paleta kolorów z próbnikiem i bogaty zestaw ikon. Wygląd zadania widać na karcie kanbanu (ikona i kolorowa krawędź), na liście zadań, w otwartym zadaniu, w widżecie na Starcie i w kalendarzu. Kopie i kolejne powtórzenia zadania zachowują jego wygląd.

### Poprawki

- Większa ikona i nieco większy tytuł w otwartej notatce, na kartach notatek na Start i w podglądzie notatki.

## 1.32.0 (2026-12-17)

### Nowe funkcje

- Magazyn: nowy raport JPK_MAG. Wybierasz magazyn i okres, a Ambra przygotowuje plik JPK_MAG(2) w formacie Ministerstwa Finansów z dokumentami PZ, PW, WZ, RW i MM (korekty i storna jako ilości ujemne). Dane firmy do pliku (NIP, adres, urząd skarbowy, sposób prowadzenia ewidencji) wpisujesz na tej samej stronie. Do zaksięgowanych PZ, WZ i RW można też raz dopisać numer faktury, numer KSeF i datę faktury; trafiają one do pliku JPK_MAG.

- Korekta WZ / zwrot od klienta (KWZ): na zaksięgowanym WZ jest przycisk „Korekta / zwrot (KWZ)”. Zwrócone części wracają na półkę i do magazynu, z których wydał je WZ, a oryginalny WZ zostaje bez zmian. Dokumentu z zaksięgowaną korektą (KPZ lub KWZ) nie da się już stornować, zamiast tego wystawia się kolejną korektę.

- Notatkom można nadać własny wygląd: ikonę i kolor. Do wyboru są gotowe presety (Informacja, Ostrzeżenie, Ważne, Sukces, Pomysł i inne), paleta kolorów z własnym kolorem (próbnik i kod HEX) oraz około 200 ikon w grupach z wyszukiwaniem po polsku. Własne połączenia ikony i koloru można zapisać jako presety. Wygląd widać na liście notatek, w notatce, w przełączniku notatek oraz na kartach i w podglądzie na Start.

- Komplet dokumentów magazynowych z Etapu 2:
  - PW (przychód wewnętrzny) i RW ogólne (rozchód na własne potrzeby, bez zlecenia). Oba wymagają celu w notatce.
  - BO (bilans otwarcia) dla stanów sprzed Ambry.
  - Zwrot do dostawcy (ZWD) i likwidacja (LIK) także z wolnego stanu, prosto z edytora ruchów. Powód jest obowiązkowy, a ZWD wymaga dostawcy z CRM.
  - Zwrot niezużytych części ze zlecenia (ZWU): przycisk na dokumencie WU przyjmuje części z powrotem na półkę, a wydana ilość na zleceniu maleje.

  Każdy dokument ma numerację TYP(magazyn)/nr/rr/jednostka.

### Poprawki

- Naprawiono korektę WZ / zwrot od klienta (KWZ): księgowanie było odrzucane z błędem „system-managed”. Próba storna dokumentu z korektą pokazuje teraz jasny komunikat zamiast ogólnego błędu.

## 1.31.0 (2026-12-16)

### Nowe funkcje

- Nowy dokument WZ (wydanie zewnętrzne, ruch 201): w nowym ruchu magazynowym można wydać części klientowi wybranemu z CRM. Stan schodzi z półki i magazynu, numer ma postać WZ(magazyn)/nr/rr/jednostka, a pomyłkę cofa storno.

### Poprawki

- Edytor tekstu: uchwyt do przeciągania nie znika już, gdy najeżdżasz na niego myszką, przesuwa całą listę (podświetla to, co przeniesie), a pojedyncze pozycje listy przesuwasz skrótem Alt+Shift+↑/↓. Menu nad zaznaczonym tekstem pozwala zmienić styl, kolor i dodać link bez znikania. Pasek narzędzi w wąskich polach mieści się w jednym wierszu, a resztę opcji znajdziesz w „Więcej”. Sekcja zwijana otwiera się od razu po wstawieniu, pusta linia podpowiada „/”, a podczas wysyłania pliku widać komunikat o postępie.

## 1.30.0 (2026-12-16)

### Nowe funkcje

- Etykiety QR: w szablonie ZPL można ustawić, ile etykiet ma się zmieścić na jednej naklejce (np. 4 etykiety półek na jednej naklejce 50×70, do rozcięcia).

- Gry: nowa zagadka „Łańcuch dnia” dla jednego gracza. Każdego dnia jedna plansza dla wszystkich i 10 ruchów, by wywołać jak najdłuższe reakcje łańcuchowe. Liczy się najlepszy wynik dnia, a ranking organizacji pokazuje dzień, tydzień i wszech czasów. Otwierasz ją z okna gier albo komendami /lancuch i /ranking.

## 1.29.1 (2026-12-15)

### Poprawki

- Lokalizacje: na liście znów można zaznaczać wiersze i drukować etykiety tylko dla zaznaczonych lokalizacji.

## 1.29.0 (2026-12-15)

### Nowe funkcje

- Edytor tekstu: ten sam edytor z tymi samymi opcjami w notatkach, opisach, komentarzach, zgłoszeniach i czacie. Zaznaczony fragment zamienia się w cytat, nagłówek lub listę bez zabierania całego akapitu, a pasek narzędzi pokazuje formatowanie tam, gdzie stoi kursor. Doszły wcięcia (Tab i Shift+Tab), menu bloków pod „/”, pływające menu nad zaznaczeniem, kolory tekstu i zakreślenia, ramki z informacją, ostrzeżeniem lub wskazówką, sekcje zwijane, bloki kodu z kolorowaniem składni, spis treści, emoji pod „:”, szukaj i zamień (Ctrl+F), wklejanie Markdownu, przeciąganie bloków w notatkach oraz wklejanie i upuszczanie obrazów i plików. W notatkach działają też wzmianki „@”.

## 1.28.0 (2026-12-15)

### Nowe funkcje

- Gry: nowa komenda /pojedynek w rozmowie dwóch osób. Wyzwanie, mała plansza Chain Reaction 6 × 6 i wynik pokazują się w samym czacie, z opcjonalnym limitem 3 minut na gracza. W historii rozmowy zostają tylko krótkie linijki o wyzwaniu i wyniku, a pod nazwą rozmowy pojawia się „Twoja tura!” z przewinięciem do planszy.

- Gry: można ponaglić gracza, który zwleka z ruchem, a po dobie bez ruchu zakończyć jego udział walkowerem. Lobby nieużywane przez 12 godzin zamyka się samo. Osoby, które odrzuciły rewanż, wypadają z czatu gry, a w czacie lobby nie ma już komend „/”.

- Gry: po zakończeniu gry wszyscy gracze wracają do tego samego lobby (ten sam host, ustawienia i czat), a host rozpoczyna rewanż bez wysyłania nowych wyzwań. Każdy gracz może poprosić hosta o rewanż, a gdy host opuści lobby, inny gracz może przejąć jego rolę.

### Poprawki

- Gry: ruchy docierają do serwera od razu, bez czekania w kolejce za innymi akcjami, a wykonany ruch nie cofa się już na chwilę na planszy, gdy zapis trwa dłużej.

- Komenda /gra nie otwiera już starego lobby sprzed zmian (bez czatu), tylko tworzy nowe.

## 1.27.0 (2026-12-15)

### Nowe funkcje

- Lobby gier w komunikatorze działa jak pokój. Komenda /gra otwiera puste lobby, bez narzucania uczestników. Gospodarz wybiera grę i jej ustawienia (dla Chain Reaction kształt i rozmiar planszy albo dobór automatyczny i długość gry), wyzywa wybrane osoby (najpierw podpowiadane są osoby z rozmowy, w której otwarto lobby) i może je zamknąć w każdej chwili. Lobby ma pełny czat, taki jak w zwykłej rozmowie (emoji, GIF-y, załączniki, reakcje). Nie pojawia się on na liście rozmów i nie wysyła powiadomień, a znika po zamknięciu lobby albo godzinę po końcu gry. Wyzwanie pokazuje się zaproszonemu jako okienko z odliczaniem. Po zamknięciu lobby przez gospodarza pozostali wracają do listy gier.

### Poprawki

- Chain Reaction: ostatnia reakcja łańcuchowa w grze rozgrywa się do końca na planszy, a ekran wyniku pojawia się chwilę po niej, a nie w trakcie.

## 1.26.0 (2026-12-14)

### Nowe funkcje

- Gry w komunikatorze nie zostawiają śladów w czacie. Komenda /gra wysyła wyzwanie, które przez 2 minuty widać nad polem wiadomości w rozmowie, z przyciskami Przyjmij i Odrzuć. Znika po odpowiedzi albo po czasie. Gospodarz widzi w lobby, kto odrzucił, a kto nie odpowiedział, i może wyzwać go ponownie. Stare karty zaproszeń znikają z rozmów. Gracze mają własny czat w oknie gry, który nigdzie się nie zapisuje. Kulki w Chain Reaction płynnie przelatują na sąsiednie pola, a ruch przeciwnika pojawia się od razu.

## 1.25.0 (2026-12-14)

### Nowe funkcje

- Komunikator: komendy `/gra` i `/gry` (także `/play` i `/games`) w polu wiadomości otwierają nowe okno gier. Zaproszenie do gry pojawia się w rozmowie jako karta z przyciskiem „Otwórz”, a na pasku Wiadomości pojawia się ikona gier z kropką, gdy czeka na Ciebie ruch lub zaproszenie. Funkcja jest dostępna dla osób z uprawnieniem „Gry w komunikatorze”.

- Gry w komunikatorze: w oknie gier są statystyki: rozegrane i wygrane partie, średnie miejsce, „wygrane ponad oczekiwania” (uwzględniają liczbę graczy), bilans z poszczególnymi osobami i ostatnie partie. Administrator z prawem edycji organizacji może w Organizacja › Profil wyłączyć gry oraz zdecydować o rankingu. Okno gier wczytuje się dopiero przy pierwszym otwarciu, więc nie spowalnia aplikacji osobom, które nie grają.

- Gry w komunikatorze: okno gier ma teraz pełną rozgrywkę Chain Reaction. Jest lista gier z sekcjami „Czeka na Ciebie”, „W toku” i „Zakończone” oraz lobby z kolorami graczy. Plansza ma trzy kształty (kwadrat, heksagon, trójkąt), a wybuchy są animowane także przy ruchach innych graczy. Można się poddać. Po grze jest ekran wyniku z rewanżem, w którym zaczyna kolejna osoba. Na telefonie okno zajmuje cały ekran, a planszę obsłużysz też klawiaturą.

### Poprawki

- Gry w komunikatorze: długie reakcje łańcuchowe w Chain Reaction animują się szybciej, a cała animacja trwa najwyżej około dwóch sekund.

## 1.24.0 (2026-12-14)

### Nowe funkcje

- Inwentaryzacja działa szybciej: zapis pozycji to jedno wywołanie bazy i nie przeładowuje całej sesji, szczegóły sesji wczytują się jednym zapytaniem bez limitu 1000 pozycji, a zatwierdzanie hurtowe działa jednym poleceniem. W przeglądzie różnic pozycje, na których był ruch po policzeniu, mają oznaczenie „Ruch po policzeniu”.

- Inwentaryzacja: różnica liczy się teraz od stanu z chwili liczenia, więc przyjęcia i wydania w trakcie inwentaryzacji nie psują już korekty. Inwentaryzację można anulować z podaniem powodu, a „nie znaleziono” zapisuje własny powód zamiast „uszkodzenie”. Towaru liczonego w otwartej inwentaryzacji nie da się zmienić w polach, które wpływają na liczenie (jednostka, rodzaj, status, SKU), a nazwę, opisy, zdjęcia i ceny można edytować dalej. Zatwierdzenie i dane inwentaryzacji są chronione przed zmianą poza procesem.

- Liczenie inwentaryzacji działa bez zasięgu: każda policzona pozycja zapisuje się najpierw w telefonie i wysyła w tle, a przy braku sieci czeka w telefonie (także po odświeżeniu strony lub zamknięciu karty) i wysyła się sama po powrocie połączenia. Na górze ekranu widać, ile zapisów czeka na wysłanie, z przyciskiem „Wyślij teraz”. Zakończenie liczenia najpierw wysyła wszystkie zapisy; jeśli to się nie uda, liczenie nie przejdzie do przeglądu.

- Na ekranie liczenia można zeskanować dowolny kod (EAN, QR lokalizacji, SKU, czytnik lub kamera) i od razu przejść do pozycji albo lokalizacji. Towar znaleziony poza listą da się dodać z ilością i notatką. Z ekranu liczenia można otworzyć edycję towaru (pola wpływające na liczenie pozostają zablokowane) i dodać zdjęcie aparatem. Przegląd różnic pokazuje wartość nadwyżek, braków i saldo według średniego kosztu.

- SVWMS Matcher: pliki PDF, z których utworzono sesję, zapisują się razem z nią od razu przy tworzeniu. W podglądzie sesji przy każdym pliku można go otworzyć albo pobrać, także dla starszych sesji.

### Poprawki

- Inwentaryzacja liczy tylko ilość: każdy towar ma w lokalizacji jedną pozycję z łączną ilością, bez podziału na partie i numery seryjne, a zatwierdzenie nie blokuje już różnic na takich towarach.

## 1.23.0 (2026-12-13)

### Nowe funkcje

- Rozlokowanie: prostszy widok zlecenia. Nagłówek jak na liście (numer z jednostką i magazynem, ile części zostało z całości, pasek postępu). Kontenery zlecenia rozwijają się i pokazują części, które w nich leżą. Kontener bez lokalizacji ma czerwony napis „Bez lokalizacji”. Na dole dwa przyciski: „Nowy kontener” i „Skanuj” (tylko gdy zlecenie ma kontenery).

- Rozlokowanie na telefonie: nowa, prosta lista. U góry wyszukiwarka (numer części lub zlecenia) i przycisk skanowania, pod nią zakładki Zlecenia, Wolne i Stałe. Każdy wiersz pokazuje liczbę porządkową, numer zlecenia z jednostką i magazynem, gdzie zlecenie już leży oraz ile części zostało z całości.

- Rozlokowanie: jeden widok skanowania dla wszystkich przypadków. Podgląd kamery to cienki pasek z ramką do celowania. Na górze pasek „co trzymasz” (zlecenie albo część), pod nim wynik skanu. Kontener bez lokalizacji odkładasz, skanując półkę. Nowy kontener: skan etykiety, potem półki, z podpowiedzią, gdzie zlecenie już leży. Części wolne i stałe odkładasz w tym samym widoku, z liczbą do odłożenia.

## 1.22.1 (2026-12-11)

### Poprawki

- Naprawiono błąd, przez który wydanie z nowym widokiem rozkładania dostaw nie mogło się zbudować i wdrożyć.

## 1.22.0 (2026-12-11)

### Nowe funkcje

- Rozlokowanie od zlecenia: ekran „Do rozlokowania” to teraz jedna lista (tabela na komputerze, karty na telefonie), z wierszem na każde zlecenie. Lista pokazuje jednostkę i magazyn zlecenia (np. 3112 Volkswagen · 115) oraz to, gdzie zlecenie już leży. Można ją filtrować po tym, co trzeba zrobić, po jednostce i po dostawie, a zlecenie znaleźć po końcówce numeru. Po otwarciu zlecenia widać jego kontenery i części, wszystkie zaznaczone. Jeden przycisk otwiera skaner: zeskanuj kontener albo półkę, a zaznaczone części się odłożą. Pusta etykieta zaczyna nowe miejsce, tak samo dla kartonu sprzed Ambry, który już stoi na półce. Po odłożeniu skaner wraca do zlecenia i pokazuje, co jeszcze zostało.

- Role i uprawnienia: każda organizacja ma gotowe role do wyboru: Administrator, Kierownik, Pracownik, Magazynier, Obsługa klienta, Tylko podgląd i Zgłaszający. Zgłaszający ma dostęp tylko do aplikacji Zgłoszenia, bez ERP. Osoba zaproszona bez wybranej roli dostaje rolę Pracownik, a dotychczasowi członkowie przeszli na nią automatycznie i zachowali swój dostęp.

- Role i uprawnienia w nowej odsłonie. Rolę edytujesz na osobnej stronie, wybierając poziom dostępu dla każdego modułu (szczegółowe uprawnienia są w sekcji „Zaawansowane”), a pasek u dołu pokazuje, ilu osób dotknie zmiana. Zaproszenie pozwala wybrać rolę z opisem i miejsce: całą organizację albo wybrane oddziały; role, których nie możesz nadać, są zablokowane z wyjaśnieniem. Na liście członków zmienisz rolę od razu w tabeli i przefiltrujesz osoby po roli i oddziale, a karta osoby ma zakładkę „Dostęp” z tabelą „Co ta osoba może”. Właściciel może przekazać własność organizacji po wpisaniu jej nazwy. Ekran braku dostępu podpowiada potrzebny poziom i do kogo się zwrócić, moduły spoza planu są oznaczone, limit użytkowników planu jest pilnowany przy zapraszaniu, a na stronie Start pojawiła się karta „Pierwsze kroki”.

### Poprawki

- Magazyn: historia ruchów (dziennik stanów, log dokumentów, zdarzenia rezerwacji i blokad) jest lepiej chroniona przed usunięciem i zmianą, a log zmian jest przechowywany 6 lat zamiast 2.

- Role i uprawnienia: nikt nie może już nadać innym (ani sobie) roli lub uprawnienia, którego sam nie ma, a organizacja nie może zostać bez właściciela. Właściciel zawsze ma komplet uprawnień, także po dodaniu nowych do systemu. Role systemowe mają czytelne nazwy „Właściciel” i „Członek (podstawowy)”, a odmowy są wyjaśnione po polsku.

- Role przypisane w oddziale działają teraz w każdym module. Osoba z rolą tylko w jednym oddziale widzi wspólne dane organizacji (katalog produktów, kontrahentów, kody QR) oraz dane swojego oddziału w magazynie, CRM, planowaniu, helpdesku i WDD, ale nie widzi danych innych oddziałów. Ustawienia modułów i zarządzanie zespołem nadal wymagają roli dla całej organizacji. Przy okazji usunęliśmy nieużywane wyjątki uprawnień dla pojedynczych osób, więc dostęp zawsze wynika z ról.

## 1.21.0 (2026-12-11)

### Nowe funkcje

- Czat: oprócz GIF-ów można wysyłać naklejki i memy z KLIPY (osobne zakładki w wyszukiwarce). Wyszukiwarka pokazuje też kategorie, ostatnio wysłane pozycje, podpowiedzi podczas pisania i podobne wyszukiwania.

## 1.20.1 (2026-12-11)

### Poprawki

- Czat: wyszukiwarka GIF-ów działa zgodnie z wymogami KLIPY. Wyniki pobierają się bezpośrednio z KLIPY i pokazują w kolejności, w jakiej je zwróciło, pole wyszukiwania ma podpowiedź „Search KLIPY”, w wyszukiwarce widać oficjalne logo „Powered by KLIPY”, a wysłany GIF ma w rogu mały znak wodny KLIPY.

## 1.20.0 (2026-12-11)

### Nowe funkcje

- Notatki mają własne numery (NT-000001), tak jak zadania i zgłoszenia: numer widać na liście i w notatce, a adresy i linki do notatek używają numeru zamiast długiego identyfikatora (stare linki dalej działają). Notatki można też znaleźć w wyszukiwarce Ctrl+K po numerze, tytule lub treści, a prefiks `nt:` zawęża wyszukiwanie do notatek.

## 1.19.2 (2026-12-11)

### Poprawki

- Czat: odpowiedzi i ich cytaty nie znikają już po odświeżeniu strony.

- Lista notatek: kolumna „Na Start” jest wąska i pokazuje same ikony (pinezka, Ważne), a pełny opis pojawia się po najechaniu. Podgląd notatki na Start nie pokazuje już przy otwarciu podpowiedzi przycisku w rogu.

- Kropka statusu przy avatarze w zwiniętym panelu bocznym wystaje poza róg avatara i nie jest już przycinana.

## 1.19.1 (2026-12-11)

### Poprawki

- Notatki: treść stoi prosto w karcie, bez napisu „Treść” i bez dodatkowej ramki. Osoba bez prawa edycji nie widzi już znacznika „Niezapisane zmiany”. „Przypnij na moim Start” i „Ukryj na moim Start” się wykluczają: notatkę przypiętą dla wszystkich można tylko ukryć, a pozostałe tylko przypiąć u siebie. Na liście notatek nie ma już ikony pinezki przy tytule, a stan przypięcia pokazuje kolumna „Na Start”, z ikoną Ważne obok.

## 1.19.0 (2026-12-11)

### Nowe funkcje

- Notatki: kto nie może edytować notatki, widzi jej ustawienia jako zwykły tekst. Nie zmieni ważności ani przypięcia notatki ustawionej na „Tylko autor”, nawet jako kierownik. W górnym pasku notatki są klikalne okruszki z listą notatek do szybkiego przełączania, a Start i Ważne to ikony z podpowiedzią. Na Start notatki są pod panelem Dzisiaj/Zadania/Kanban, a kliknięcie otwiera podgląd w oknie z przyciskiem „Otwórz w notatkach”.

### Poprawki

- Czat: czytelniejsze dymki wiadomości. Nie mają już ramek, są bardziej zaokrąglone, mają większy tekst i więcej odstępu. Cytat odpowiedzi to teraz jedna szara linia „↳ Autor: tekst” nad dymkiem zamiast ciemnego pudełka w środku. Kliknięcie tej linii nadal przewija do oryginalnej wiadomości.

- Czat: osoba, której ktoś odpowiedział na wiadomość, dostaje push „… odpowiedział(a) na Twoją wiadomość” zamiast zwykłego „nowa wiadomość”, także jeśli wcześniej zmieniała ustawienia powiadomień. Kliknięcie otwiera rozmowę przy odpowiedzi. Nowe odpowiedzi od razu pojawiają się też w zakładce „Wzmianki” w dzwonku.

- Czat: rozmowa trzyma się najnowszych wiadomości. Gdy jesteś na dole, widok zostaje na dole także wtedy, gdy obrazki, GIF-y, reakcje czy „pisze…” doczytują się chwilę później. Własna wiadomość zawsze przewija na dół. Jeśli przewinąłeś wyżej, nowe wiadomości nie przerywają czytania: na dole pojawia się przycisk „↓ N nowe wiadomości”, a gdy jesteś daleko od końca, przycisk „Najnowsze”.

- Przypięte notatki na Start wypełniają całą szerokość panelu: jedna notatka zajmuje cały wiersz, a kolejne dzielą go między siebie. Ikona „Ważne” stoi teraz przed tytułem, bez dodatkowych napisów „Ważne” i „Zaktualizowano”.

- Notatki: „Nowa notatka” od razu otwiera pełny edytor (tytuł, treść z tabelą, kto widzi, przypięcie na Start) zamiast osobnego okienka z samym tytułem. Pusta notatka zamknięta bez zmian nie zostaje na liście. Naprawiony błąd, przez który nikt (także właściciel organizacji) nie mógł utworzyć notatki i widział komunikat o braku uprawnień.

  Przypięte notatki na Start wyglądają jak pozostałe panele pulpitu (Dzisiaj, Zadania, Kanban): jeden panel z nagłówkiem, komórki rozdzielone cienką linią, mniejsze pismo, „Ważne” jako znacznik z boku zamiast kolorowej ramki.

- Statusy są prostsze: przy osobach nie ma już napisów „Dostępny” czy „Niedostępny”, a stan widać po kropce przy avatarze i w podpowiedzi po najechaniu na nią. Pod nazwiskiem widać tylko status, który ktoś sam sobie ustawił. Zniknął pasek ze statusem nad polem wiadomości, a kropka przy avatarze w zwiniętym panelu bocznym nie jest już ucinana.

  Emoji, których brakuje w czcionce systemu (np. nowsze emoji na Windowsie), wyświetlają się teraz zamiast pustego kwadracika.

## 1.18.0 (2026-12-10)

### Nowe funkcje

- Czat: można odpowiedzieć na konkretną wiadomość. Przycisk „Odpowiedz” pojawia się obok reakcji po najechaniu na wiadomość (na telefonie po dotknięciu albo po przesunięciu dymka w prawo). Odpowiedź pokazuje cytat oryginału na górze dymka, a kliknięcie cytatu przewija do oryginału i na chwilę go podświetla. Autor wiadomości, na którą ktoś odpowiedział, dostaje powiadomienie w dzwonku i push (także w wyciszonej rozmowie); powiadomienie otwiera rozmowę od razu przy odpowiedzi. Odpowiedzi widać w zakładce „Wzmianki”, a w ustawieniach powiadomień jest nowe zdarzenie „Odpowiedź na moją wiadomość na czacie”.

- Planowanie → Notatki: nowe miejsce na listy i ogłoszenia, np. „ile jakich materiałów dorzucać do zleceń”. Notatka może mieć tekst, tabelę i listę do odhaczenia. Widzi ją tylko autor, cały oddział albo wybrane osoby, a autor decyduje, kto może ją edytować. Otwiera się tak samo jak zadanie: treść po lewej, a po prawej Szczegóły, Komentarze i Aktywność z historią wersji (każdą wersję można przywrócić). Gdy dwie osoby edytują naraz, nikt nikomu nie nadpisze zmian. Kierownicy i admini przypinają notatki na Start całego oddziału (najwyżej 6) i mogą oznaczyć je jako Ważne. Każdy może przypiąć notatkę na swoim Start. Na Start pojawiła się sekcja „Przypięte”: równe karty w dwóch rzędach z „Pokaż wszystkie”, własna kolejność po przeciągnięciu, a na telefonie galeria przesuwana palcem. Notatkę, która kogoś nie dotyczy, można ukryć u siebie, a wraca, gdy ktoś zmieni jej treść.

- Statusy aktywności: przy awatarach widać teraz, czy ktoś jest dostępny, zaraz wraca (po 10 minutach bez ruchu), ma włączone „Nie przeszkadzać” albo jest niedostępny. W menu pod swoim awatarem możesz ustawić „Zaraz wracam”, „Nie przeszkadzać” na wybrany czas (bez dźwięków, wyskakujących okienek, push i e-maili, wiadomości dalej dochodzą) oraz własny status z emoji i opisem, który sam zniknie o wybranej godzinie. Osoba pisząca do Ciebie widzi, że masz wyciszone powiadomienia.

## 1.17.0 (2026-12-10)

### Nowe funkcje

- CRM: lista kontaktów ma kolumnę „Tagi” i filtr po tagach kontaktów zewnętrznych. Wyszukiwarka listy znajduje też kontakty po tagu.

- Zwrot do dostawcy i likwidacja zablokowanego towaru oraz zatwierdzenie inwentaryzacji wymagają wyboru magazynu, gdy oddział ma magazyny. Formularz od razu ostrzega, jeśli wybrany magazyn ma za mało części, a baza odrzuca rozchód większy niż jego stan. Nadwyżki z inwentaryzacji trafiają do wybranego magazynu, a niedobory schodzą z jego stanu. Bez wskazania magazynu można zdjąć tylko towar „bez magazynu”, tak jak przy każdym innym wydaniu.

- Start: pulpit jest prostszy. Zniknął górny pasek z oddziałem, liczniki ticketów, zadań i towaru do rozlokowania są teraz na kafelkach skrótów (każda liczba raz), puste sekcje zajmują jedną linię, a „Twoja ostatnia aktywność” nie pokazuje samych logowań. Aktywny oddział widać na środku paska statusu na dole ekranu; kliknięcie w niego pozwala szybko zmienić oddział.

### Poprawki

- Zakładki w „Dokumentach” magazynu są teraz na jednym poziomie: Ruchy, Zamówienia wewnętrzne (ZW), Rezerwacje i Blokady. Rezerwacje i blokady nie są już ukryte pod wspólną zakładką. Zamówienia wewnętrzne, rezerwacje i blokady wyglądają i działają jak lista ruchów: tabela z filtrami, wyszukiwaniem, sortowaniem, wyborem kolumn i stronicowaniem, a kliknięty dokument otwiera się w panelu obok listy. W panelu rezerwacji i blokad można jak dotąd zwalniać, przenosić, blokować lub odblokowywać zaznaczone części.

- Warsztat: kliknięcie zlecenia na liście otwiera jego podgląd w panelu obok listy (nagłówek zlecenia i pozycje części), tak jak w Dokumentach magazynu. Pełną stronę zlecenia otwiera przycisk „Otwórz zlecenie naprawy” w panelu. Strzałki ↑/↓ przechodzą między zleceniami, Esc zamyka panel. Na telefonie lista zostaje kartami, a zlecenie otwiera się na całym ekranie.

## 1.16.1 (2026-12-09)

### Poprawki

- Usunięto zbędne widoki „Przegląd” z modułów Help Desk i CRM. Zniknęły z menu bocznego, a stare adresy otwierają teraz od razu listę zgłoszeń (Help Desk) i listę kontrahentów (CRM). Usunięto też puste strony-zaślepki w magazynie (alerty, klienci, dostawy, korekty, etykiety, zakupy, zamówienia zakupu, sprzedaż, skanowanie dostaw, dostawcy) oraz stronę Diagnostyka z menu użytkownika; adres „Magazyn” otwiera teraz listę produktów. Z menu magazynu zniknął też raport „Stany magazynów AS”; stan części w każdym magazynie nadal widać na karcie produktu. W menu magazynu „Ruchy magazynowe”, „Zamówienia wewnętrzne” i „Rezerwacje i blokady” połączono w jedną pozycję „Dokumenty” z zakładkami Ruchy, Zamówienia wewnętrzne (ZW) oraz Rezerwacje i blokady; adresy i funkcje list się nie zmieniły.

## 1.16.0 (2026-12-09)

### Nowe funkcje

- CRM: kontakty zewnętrzne mają tagi (w nagłówku karty i w formularzu kontaktu), a karty kontaktu zewnętrznego i kontrahenta mają nową zakładkę „Komentarze”, tak jak towary i zadania.

- Karta towaru: zakładka Stany pokazuje teraz najpierw stany według jednostek i magazynów (na stanie, zarezerwowane, dostępne, plus „bez magazynu”), a stany według lokalizacji są pod przełącznikiem. Działa to także w podglądzie towaru z listy. Nowa zakładka Dostępność pokazuje stany tej części we wszystkich oddziałach organizacji, z podziałem na magazyny.

- Kontrahent może być oddziałem innego kontrahenta (centrali). Każdy oddział ma własny numer, adres i osoby. Na karcie centrali jest zakładka „Oddziały” z przyciskiem „Dodaj oddział”, a nowy oddział dostaje dane firmy z centrali. Na liście kontrahentów jest kolumna „Centrala”, wyszukanie centrali pokazuje też jej oddziały, a jednym kliknięciem można zawęzić listę do centrali i jej oddziałów. Przy tym samym NIP formularz proponuje „Dodaj jako oddział”. Kontrahenta można też powiązać z oddziałem własnej organizacji.

- Wydanie towaru idzie z jednego magazynu i tylko do jego stanu. Baza odrzuca WU, korektę PZ i inne rozchody większe niż stan wybranego magazynu, nawet gdy oddział jako całość ma towar: brakującą część trzeba najpierw przenieść ruchem MM lub MMJ. Okno „Wydaj części” pokazuje magazyn i jego stan przy każdej części i wydaje jeden magazyn naraz, „Nowy ruch” pokazuje stan magazynu dokumentu przy pozycjach, przy MMJ najpierw wybiera się oddział docelowy, potem jego jednostkę i magazyn, a lista produktów ma filtry „Jednostka” i „Magazyn”, które przeliczają ilości na wybrane magazyny.

### Poprawki

- Naprawiono listę i kartę kontrahenta po dodaniu oddziałów: lista znów się wczytuje, a kolumna „Centrala” jest widoczna domyślnie.

## 1.15.2 (2026-12-09)

### Poprawki

- Osoby kontaktowe mają teraz osobne pola „Imię” i „Nazwisko” w formularzu kontaktu, w formularzu kontrahenta i w oknie „Nowa osoba” na karcie kontrahenta. Poprawiono też prawą kolumnę formularzy (długa nazwa prawna nie wychodzi już poza ekran) i usunięto zbędny suwak z paska zakładek na karcie kontrahenta. Domyślny adres kontrahenta jest widoczny w „Danych firmy” w zakładce Przegląd. Nagłówek karty kontrahenta jest prostszy: pod nazwą zostaje pełna nazwa prawna, „Edytuj” i „Odśwież z rejestru” są w menu ⋯, a belka z opiekunem i warunkami zniknęła. Status VAT z datą sprawdzenia i przyciskiem odświeżenia jest w „Danych firmy” i w zakładce Finanse, a opiekun w sekcji Osoby. Na liście kontrahentów kolumna „Nazwa” pokazuje tylko nazwę skróconą, a numer kontrahenta ma własną kolumnę „Nr”. Tagi i role w tabeli mieszczą się zawsze w jednej linii: widać najwyżej dwa, a resztę jako „+n”.
  Karty kontaktów (pracownika i osoby zewnętrznej) wyglądają teraz tak samo jak karta kontrahenta: ten sam nagłówek, zakładki i panele. Wszystkie akcje są w menu ⋯, przy e-mailu i telefonie są małe przyciski „napisz” i „zadzwoń”, a widoczność kontaktu pokazuje się jako znaczek w nagłówku (zmienia się ją w edycji). U pracownika obok menu jest przycisk czatu, a avatary w kontaktach są kwadratowe z zaokrąglonymi rogami, jak w czacie i u kontrahentów.

## 1.15.1 (2026-12-09)

### Poprawki

- Formularze produktu, kontrahenta i osoby kontaktowej mieszczą się na ekranie telefonu: pola nie wychodzą już poza ekran i nie trzeba przewijać w bok.

## 1.15.0 (2026-12-09)

### Nowe funkcje

- Nowe widoki CRM. Lista kontrahentów to teraz tabela z filtrami (rola, status VAT, tag, opiekun), akcjami zbiorczymi (tag, opiekun, scalanie, archiwizacja) i kartą kontrahenta z zakładkami: przegląd, osoby, adresy, finanse, dokumenty, produkty i historia. Kartę można otworzyć obok listy albo na całej stronie. Kontrahenta i osobę kontaktową dodaje się i edytuje w nowych formularzach na osobnej stronie, w tym samym stylu co formularz produktu. Lista kontaktów pokazuje kontrahentów danej osoby, a karta kontaktu pozwala zadzwonić, wysłać e-mail, pobrać vCard, zmienić widoczność i podpiąć osobę do kontrahenta. Panel CRM wygląda jak strona startowa i pokazuje liczby, status VAT, braki NIP, nowych kontrahentów i ostatnie dostawy. Ustawienia CRM mają zakładki: domyślne role i widoczność, widoczność osób, tagi, własne role osób oraz import i eksport CSV ze sprawdzeniem pliku przed zapisem.

- Wybór osób wygląda i działa tak samo w całej aplikacji. W formularzach zadań, edytorze zadania, checklistach i ich szablonach, kalendarzu (uczestnicy, nieobecności, filtr osoby), zgłoszeniach, udostępnianiu tablic i kontaktach CRM jest teraz jedno pole z wyszukiwaniem, avatarami, imieniem i nazwiskiem oraz adresem e-mail. Na górze listy jesteś Ty, a obok pola jest skrót „Przypisz do mnie”. Na telefonie lista otwiera się od dołu ekranu. Filtry osób na listach i tablicach pokazują avatary, a przy dłuższej liście mają wyszukiwarkę. Karta dodana szybko na tablicy jest od razu przypisana do Ciebie, tak jak zadania tworzone w innych miejscach.

- Kontrahenci: archiwizacja nie usuwa już kontrahenta. Zarchiwizowany znika z listy i wyboru, ale zostaje w filtrze „Zarchiwizowany” i można go przywrócić, zmieniając status na aktywny. Karta kontrahenta wczytuje się jednym zapytaniem razem z osobami, adresami, dostarczanymi produktami i ostatnimi dokumentami magazynowymi. Pod spodem doszły: opiekun kontrahenta, pracownicy organizacji jako osoby kontrahenta, dodanie nowej osoby od razu przy kontrahencie, zmiana roli osoby i edycja adresu bez usuwania. Nowe widoki tych funkcji pojawią się razem z nowym wyglądem kontrahentów.

- Kontrahenci: NIP z błędną cyfrą kontrolną nie zapisze się, a zamiast błędu pojawi się podpowiedź, że to literówka. Doszły pod spodem: pobieranie danych firmy po NIP z Białej listy VAT (nazwa, adres, REGON, KRS, status VAT, rachunki) i po numerze VAT UE z VIES, z zapamiętaniem odpowiedzi na dobę i pilnowaniem dziennego limitu ministerstwa; wykrywanie duplikatów po NIP i podobnej nazwie; scalanie duplikatów z przeniesieniem osób, adresów, rachunków i produktów; nowe pola (kraj, termin płatności, waluta, tagi, rachunki bankowe) oraz codzienne sprawdzanie statusu VAT dostawców po włączeniu harmonogramu. Przyciski tych funkcji pojawią się razem z nowym wyglądem kontrahentów.

- Ustawienia, import i eksport w CRM: organizacja ustala domyślne role nowego kontrahenta, domyślną widoczność nowej osoby, słownik tagów i własne role osób przy kontrahencie, a także to, czy zarządzający CRM widzą kontakty prywatne i czy kontakty oddziałowe widzi cała organizacja. Kontrahentów i osoby można wyeksportować do CSV (otwiera się w Excelu) i zaimportować z CSV z podglądem błędów; ten sam NIP lub e-mail jest pomijany albo uzupełniany. Pulpit CRM pobiera dane jednym zapytaniem (nowi kontrahenci, dostawcy bez NIP, problemy z VAT, ostatnie dostawy), a osobę można pobrać jako wizytówkę vCard.

- Kontrahenci w procesach: magazynier może dodać nowego kontrahenta prosto z PZ (NIP, dane z Białej listy VAT, adres), bez pełnych uprawnień do CRM. Ten sam NIP nie tworzy drugiego kontrahenta, tylko wybiera istniejącego. Dokumenty magazynowe, zlecenia napraw i zamówienia wewnętrzne są powiązane z kontrahentem z CRM (zlecenia same po dokładnej nazwie klienta), a karta kontrahenta pokazuje jego zlecenia. Stary rejestr dostawców został przeniesiony do CRM. Naprawiono też PZ księgowany od razu, który tracił kontrahenta i dane dostawcy.

### Poprawki

- Kontrahenci i kontakty: osobę odpiętą od kontrahenta i usuniętego dostawcę produktu można znów dodać bez błędu. Nowy kontrahent, zmiana jego ról, podpięcie głównej osoby i ustawienie głównego dostawcy produktu zapisują się w całości albo wcale. Zamiast technicznych komunikatów bazy danych widać czytelne wyjaśnienie, np. że kontrahenta nie można pozbawić roli dostawcy, póki dostarcza produkty. Wyszukiwanie na listach kontrahentów i kontaktów działa szybciej i poprawnie traktuje znaki % i \_.

- Naprawiono listę kontrahentów, która pokazywała błąd „Nie udało się załadować danych CRM”, oraz inne miejsca odczytujące role, osoby i adresy kontrahenta.

- Kontrahenci: poprawka wdrożenia szybkiego dodawania kontrahenta z PZ, które nie mogło się wgrać przy roli właściciela organizacji.

## 1.14.0 (2026-12-08)

### Nowe funkcje

- Tworzenie zadania: pola „Gdzie dodać” i „Zakres” zastąpiło jedno pole „Dodaj do” z opcjami: Moja skrzynka, lista oddziału, lista całej organizacji albo konkretna tablica z widocznością. Pod polem widać, kto zobaczy zadanie, a widoczność dla całej organizacji jest wyróżniona. Pole jest w każdym miejscu tworzenia zadania: na liście zadań, w kalendarzu (także w szybkim oknie), w menu „+” i przy kodzie QR. Na tablicy szybkie dodawanie karty pokazuje, kto ją zobaczy. Formularz zaczyna od miejsca, z którego go otwarto, a w innych przypadkach od ostatnio użytego miejsca, za pierwszym razem od skrzynki. Ostrzega też, gdy zadanie w skrzynce jest przypisane innej osobie, bo ona go nie zobaczy.

## 1.13.1 (2026-12-08)

### Poprawki

- Kalendarz: dodawanie, zmiana i usuwanie wydarzeń nie pokazuje już błędu „Cannot read properties of undefined”. Nowe zadanie pojawia się w kalendarzu od razu po kliknięciu „Utwórz”, zarówno z szybkiego okna, jak i z pełnego formularza, bez czekania na ponowne wczytanie.

## 1.13.0 (2026-12-08)

### Nowe funkcje

- Jeden formularz nowego zadania w całej aplikacji. W kalendarzu „Więcej opcji” otwiera pełny formularz z wpisanym tytułem, dniem, godziną, osobą i priorytetem, a zadanie nie zapisuje się już przed otwarciem formularza. Menu „+” w nagłówku (Zadanie i Karta na tablicy) używa tego samego pełnego formularza, z opisem, załącznikami, zakresem i wyborem tablicy oraz kolumny. Na tablicy szybkie dodawanie karty ma przycisk „Więcej opcji”, który otwiera pełny formularz z wybraną tablicą i kolumną. Pełny formularz pozwala też ustawić termin o konkretnej godzinie, a termin bez godziny nie przesuwa się na inny dzień w innej strefie czasowej.

## 1.12.0 (2026-12-08)

### Nowe funkcje

- Kalendarz planowania: godziny pracy organizacji (ustawiane w Ustawieniach planowania) są zaznaczone w widokach tygodnia i dnia oraz liczone w obciążeniu zespołu. Do wydarzeń można dodawać uczestników, a zaproszone osoby widzą je w nowym źródle „Zaproszenia”.

- Kalendarz planowania pokazuje terminy z magazynu: oczekiwane dostawy z zamówień zakupu (źródło „Dostawy”) i trwające inwentaryzacje (źródło „Inwentaryzacje”). Są tylko do odczytu, a z kalendarza można przejść do zamówienia lub do odpowiedniego etapu inwentaryzacji.

- Kalendarz pokazuje całe serie zadań powtarzalnych: oprócz bieżącego zadania widać jego kolejne wystąpienia w przyszłych dniach (co dzień, co tydzień w wybrane dni, co miesiąc, co rok, do daty końcowej). Zadania powtarzalne mają znak ↻. Przeciągnięcie kolejnego wystąpienia na inny dzień pyta, czy przesunąć tylko to wystąpienie (powstaje osobne zadanie, a seria je pomija), czy to i następne (seria kończy się wcześniej, a nowa zaczyna od nowego dnia).

- Kalendarz planowania ma wyszukiwanie po tytule, numerze zadania, zgłoszenia, zamówienia lub inwentaryzacji (skrót „/”) oraz skróty klawiszowe: T – dziś, J/K lub strzałki – dalej i wstecz, Y/M/W/D/L – widok roku, miesiąca, tygodnia, dnia i listy, Z – widok zespołu.

- Kalendarz planowania: subskrypcja w Google, Outlook lub Apple. Każda osoba tworzy w kalendarzu (przycisk „Subskrybuj”) osobisty link tylko do odczytu ze swoimi zadaniami, kartami i nieobecnościami; zadania powtarzalne przechodzą jako serie. Link można w każdej chwili unieważnić. Subskrypcje są domyślnie wyłączone i włącza je osoba zarządzająca ustawieniami planowania.

- Kalendarz otwiera się od razu z danymi, bez osobnego ładowania po wejściu na stronę. Zapamiętuje widok, datę (także w adresie strony, więc link prowadzi do tych samych dni) oraz ustawienia weekendów, numerów tygodni i listy „Bez terminu”. Przejście do kolejnego tygodnia lub miesiąca jest natychmiastowe, lista „Bez terminu” nie wczytuje się ponownie przy każdej zmianie miesiąca, a zmiany zadań, zgłoszeń i wydarzeń wprowadzone przez inne osoby pojawiają się bez odświeżania strony.

- Kalendarz: kliknięcie w dzień lub godzinę tworzy zadanie z terminem (z godziną albo na cały dzień), osobą i priorytetem, a przełącznik u góry okna pozwala zamiast tego dodać wydarzenie. Kliknięcie w zadanie pokazuje podgląd z terminem i szybkimi akcjami: Zakończ, Jutro, Za tydzień i Otwórz. Nowy przycisk Filtry pokazuje tylko moje zadania lub zadania wybranej osoby, wybrane priorytety i ukrywa ukończone; kalendarz pamięta te ustawienia. Na telefonie kalendarz otwiera się na agendzie przewiniętej do dzisiejszego dnia, a dni w agendzie nie przesuwają się już w strefach na zachód od Greenwich.

- W kalendarzu planowania można rezerwować zasoby: rampy, wózki, sale i pojazdy. Wydarzenie może zająć jeden zasób, a kalendarz ostrzega przed podwójną rezerwacją (także przy przeciąganiu) i pokazuje, co już zajmuje zasób. Listą zasobów zarządza się w ustawieniach planowania (nowe uprawnienie „planning.resources.manage”).

- Kalendarz planowania: święta państwowe są zaznaczone w każdym widoku (miesiąc, tydzień, dzień, lista, rok). Nowy widok „Zespół” pokazuje plan każdej osoby na tydzień z obciążeniem godzinowym i nieobecnościami. Nieobecności (urlop, L4, delegacja) można zgłaszać w kalendarzu; osoby z nowym uprawnieniem je zatwierdzają.

### Poprawki

- Kalendarz: dni w widoku miesiąca i roku stoją pod właściwymi nazwami dni tygodnia, a pierwsze i ostatnie dni siatki pokazują swoje zadania. Godziny, dni i „dziś” liczone są w jednej strefie czasowej, terminy z godziną widać o tej godzinie, ukończone zadania są przekreślone, a w widoku tygodnia i miesiąca widać numer tygodnia.

## 1.11.0 (2026-12-04)

### Nowe funkcje

- W pasku wiadomości po prawej, gdy są otwarte okna czatu, pojawiły się dwa nowe przyciski: „Zwiń wszystkie okna czatu” (drugie kliknięcie rozwija je z powrotem, okna pozostają otwarte) oraz „Zamknij wszystkie okna czatu”. Przyciski są zarówno w wąskim pasku, jak i w rozwiniętej liście rozmów.

## 1.10.0 (2026-12-04)

### Nowe funkcje

- Dziennik aktywności i audyt pokazują teraz także: dodawanie i usuwanie załączników w zleceniach warsztatowych, pracę z kontrahentami w CRM (dodawanie, zmiany, usuwanie, logo, adresy, osoby kontaktowe) oraz zmiany osób kontaktowych (widoczne tylko dla autora i audytu, bo kontakty mogą być prywatne), a także zmiany planu i modułów dodatkowych organizacji oraz ustawień serwisu.

- Dziennik aktywności i audyt pokazują teraz kolejne działania: tworzenie, zmianę i usuwanie stanowisk, przypisywanie i odbieranie stanowisk, aktywowanie i dezaktywowanie członków, porządkowanie wygasłych zaproszeń, zmiany jednostek i magazynów oddziału oraz pracę z kodami QR (generowanie, przypisywanie, odpinanie, unieważnianie, usuwanie i przywracanie kodów, ustawienia i szablony etykiet). Każdy wpis ma czytelny opis po polsku i link do odpowiedniej strony.

- Dziennik aktywności i audyt pokazują teraz także pozostałe operacje magazynowe: zmiany konfiguracji (grupy i rodzaje lokalizacji, stałe produkty na lokalizacjach, dostawcy produktów, ustawienia etykiet, publiczne mapy, domyślny kontrahent), zamówienia wewnętrzne (ZW) i przesunięcia między oddziałami (MM/MMJ) wraz z dotychczasową historią, szkice i anulowanie dokumentów, zmiany wariantów produktów, sposób przyjmowania produktów, propozycje zamówień, import dokumentów, mapy magazynu oraz kolejność lokalizacji. Naprawiono też wpisy o mapach magazynu, eksporcie etykiet lokalizacji i krokach inwentaryzacji, które wcześniej nie były zapisywane.

- Nowa galeria załączników w zadaniach, zgłoszeniach i zleceniach warsztatowych: duże miniatury z przyciskami pobierania, otwarcia w nowej karcie i zaznaczania w rogu. Kliknięcie otwiera podgląd pełnoekranowy, w którym widać dane pliku, można przechodzić między wszystkimi załącznikami (strzałki, miniatury, przesunięcie palcem) i przybliżać zdjęcia (kółko myszy, rozsunięcie palców, dwuklik).

- Dziennik aktywności i audyt pokazują teraz także historię zadań z planowania, zgłoszeń z helpdesku (tylko dla osób z dostępem do wrażliwej aktywności), blokad towaru i rezerwacji części, razem z wcześniejszą historią. Kilka pozycji zapisanych jedną akcją (np. rezerwacja wielu części) to jeden wpis.

- Galeria zdjęć na karcie towaru: kliknięcie w dowolną miniaturę otwiera podgląd pełnoekranowy od tego zdjęcia, a w podglądzie można przybliżać zdjęcia (kółko myszy, rozsunięcie palców, dwuklik, przyciski +/−) i przełączać je przesunięciem palca.

### Poprawki

- Naprawa: zaksięgowane i wycofane dokumenty magazynowe (PZ, WZ, MM, RW, KPZ i inne) znów trafiają do dziennika aktywności, niezależnie od tego, skąd zostały zaksięgowane (formularz, szybkie przyjęcie, rozlokowanie, zamówienia wewnętrzne, rezerwacje, zlecenia). Wcześniejsze dokumenty bez wpisu zostały uzupełnione.

- Nowe zadanie, tworzone szybko z nagłówka lub z pełnego formularza, jest teraz domyślnie przypisane do osoby, która je tworzy. Przed zapisaniem można zmienić przypisaną osobę albo wybrać „Nikt”.

## 1.9.0 (2026-12-03)

### Nowe funkcje

- Nowa zakładka „Historia zmian” w zleceniu warsztatowym i sekcja „Historia zmian” na karcie produktu: kto zmienił które pola, z jakiej wartości na jaką i kiedy. Dziennik audytu ma filtry (moduł, zakres dat) i eksport do pliku CSV; każdy eksport jest zapisywany w dzienniku. Widoczne dla osób z uprawnieniem do audytu.

- Produkty są szybsze i wygodniejsze w obsłudze:
  - Lista i karta towaru pobierają dane z bazy jednym zapytaniem zamiast kilkunastu, a uprawnienia do produktów są sprawdzane wydajniej.
  - Edycja produktu pokazuje u góry pasek „Niezapisane zmiany” z przyciskami Zapisz i Odrzuć. Sekcje zapisywane od razu (zdjęcia, inne kody, dostawcy) pokazują „Zapisano”.
  - Formularz dodawania i edycji pyta przed wyjściem, gdy zostały niezapisane zmiany.
  - Edycja otwarta z podglądu na liście wraca po zapisie do tej samej listy z otwartym produktem.
  - Nowy przycisk „Duplikuj” na karcie otwiera formularz dodawania wypełniony danymi produktu, z pustym SKU i EAN.
  - Formularz dodawania pokazuje najpierw podstawy, ceny, kody i warianty, a resztę pod „Więcej szczegółów”.
  - Karta jest spokojniejsza: przy nazwie tylko status i rodzaj, puste pola zebrane w jednej linii „Brakuje: …”, a wymiary, przeliczniki i księgowość zwinięte w „Pozostałe dane”.
  - Cenę sprzedaży, cenę zakupu, EAN i punkt zamówienia towaru bez wariantów można zmienić ołówkiem prosto na karcie.

### Poprawki

- Aktywność i dziennik audytu: wpisy z magazynu, kodów QR i warsztatu pokazują się po polsku, z nazwą lokalizacji, produktu lub zlecenia i linkiem do niego, zamiast tekstu z podwójnymi nawiasami, np. `{{location_name}}`.

  Historia aktywności jest lepiej chroniona: zwykły członek organizacji widzi tylko własną aktywność, a aktywność oddziału lub całej organizacji widzą osoby z odpowiednim uprawnieniem. Adres IP i przeglądarka są widoczne wyłącznie w module audytu, a wpisów w historii nie można zmieniać ani usuwać. Baza zapisuje też automatyczny ślad zmian w danych firmy (kto, co i kiedy zmienił), przechowywany przez 24 miesiące.

- Ślad zmian obejmuje teraz także nadawanie ról i uprawnień, pozycje zleceń warsztatowych, załączniki, komentarze, zgłoszenia helpdesk i sesje matchera. „Historia zmian” zlecenia pokazuje również zmiany jego pozycji.

## 1.8.0 (2026-12-02)

### Nowe funkcje

- Lokalizacje: wyszukiwanie, filtry (rodzaj, zachowanie, status) i zapisane widoki działają tak jak na innych listach, w drzewie i na liście.

- Edycja produktu: można dodawać nowe warianty do produktu z wariantami („Dodaj wariant”) oraz zamienić prosty towar na towar z wariantami. Obecny towar zostaje wtedy pierwszym wariantem i zachowuje SKU, EAN, stan i historię.

### Poprawki

- Lokalizacje: na liście ścieżka nad nazwą pokazuje się tylko przy otwartej karcie lokalizacji.

- Lokalizacje: strona wczytuje się jednym zapytaniem do bazy zamiast siedmiu, zakładka „Przypisane” otwiera się od razu, a panel zablokowanej lokalizacji pokazuje powód i datę blokady.

- Lokalizacje: drzewo ma mniejsze wcięcia między poziomami, a kody lokalizacji są wyrównane do prawej krawędzi kolumny.

- Start wraca do wcześniejszego układu: statystyki, skróty i widgety znów tworzą połączone bloki, a nie osobne kafelki z jasnymi ramkami. Zostaje tylko jedna poprawka: liczba kolumn pasuje do liczby kafelków, więc w siatce nie ma pustych szarych pól.

## 1.7.0 (2026-12-01)

### Nowe funkcje

- Karta produktu wygląda tak samo w podglądzie na liście i na stronie produktu: to samo zdjęcie z miniaturami, ceny, stany i zakładki Przegląd, Warianty, Stany i Dostawcy. Przegląd pokazuje wszystkie pola z formularza (śledzenie, grupę, etykiety, ceny z marżą i narzutem, kody, pola dodatkowe, wymiary, przeliczniki, księgowość i opis), a puste pola mają kreskę zamiast znikać. Sposób obsługi i stała lokalizacja są teraz wierszami w bloku „W oddziale” razem z punktem zamówienia, a nie osobną sekcją nad stanami.

### Poprawki

- Zdjęcia produktu przy tworzeniu i edycji wysyłają się tak jak załączniki w zadaniach: każde zdjęcie pojawia się od razu z paskiem postępu, a gdy wysyłanie się nie uda, można je wysłać ponownie. Zdjęcia idą prosto do magazynu plików, więc zapis produktu nie czeka już na ich przesłanie przez serwer.

- Lepsza czytelność wszystkich ekranów: panele, listy, karty i sekcje mają teraz wyraźnie różne odcienie tła, a nie jeden wspólny kolor. Tło za panelami jest ciemniejsze (w jasnym motywie lekko szare), boczne kolumny i nagłówki tabel są przygaszone, a sekcje w kartach zadania, produktu i zgłoszenia stoją na osobnych kartach. Na Starcie kafelki stoją osobno, bez pustych szarych pól. Zmiana działa w jasnym i ciemnym trybie oraz we wszystkich motywach kolorystycznych.

## 1.6.2 (2026-11-30)

### Poprawki

- Pod głównym zdjęciem na karcie produktu i w podglądzie zawsze widać cztery miejsca na miniatury. Puste miejsca są zaznaczone delikatną ramką, a pierwsze z nich prowadzi do dodania zdjęć. Gdy zdjęć jest więcej niż cztery, ostatnie miejsce pokazuje, ile jest pozostałych.

## 1.6.1 (2026-11-30)

### Poprawki

- Formularz edycji produktu ma teraz ten sam układ co formularz dodawania: lista sekcji z przyciskiem „Zapisz zmiany” z boku, karty sekcji, duże kafelki zdjęć, ceny z marżą, kody, warianty w tabeli i zwinięte sekcje dodatkowe. SKU, ceny i warianty zapisują się jednym przyciskiem razem z produktem. Naprawiono też rozjeżdżanie się strony po dodaniu zdjęć w formularzu dodawania produktu.

## 1.6.0 (2026-11-30)

### Nowe funkcje

- Stałe miejsca w rozlokowaniu: produkty ze stałym miejscem (własnym albo z grupy) są w osobnej tabeli z filtrem „Wszystko / Do stałych miejsc / Na magazyn”. Przy odkładaniu poza stałe miejsce albo do lokalizacji „Tylko przypisane” pojawia się ostrzeżenie. Ustawienia magazynu są podzielone na zakładki (Jednostki, Podatki, Tagi, Grupy produktów, Lokalizacje, Pola własne, Ogólne). Karta produktu pokazuje stałe miejsce wynikające z przypisania w lokalizacji lub z grupy. Naprawiono też błąd, przez który karta produktu się nie otwierała.

- Lokalizacje mają nowy wygląd: zwarte drzewo w stylu list aplikacji z kolumnami rodzaju, zachowania, SKU, ilości i statusu, strefą przyjęć przypiętą na górze i przełącznikiem drzewo/lista. Podgląd lokalizacji pokazuje stan, to co w środku, historię i szczegóły, pozwala zablokować przyjęcia lub wydania, a gdy archiwizacja jest niemożliwa, mówi dlaczego i proponuje blokadę. Nowa i edytowana lokalizacja ma własną stronę z wyborem miejsca z drzewa i podpowiedzią kodu. Rodzaje lokalizacji (tylko wygląd) i zachowania (zwykła, stała, przyjęcia) są w Ustawieniach jako tabela. Stałym lokalizacjom można przypisać produkty i grupy produktów; przy rozlokowaniu system podpowiada stałe miejsce także z grupy i ostrzega, gdy towar trafia gdzie indziej. Na telefonie lista otwiera się poziom po poziomie.

- PZ i jego korekta wymagają teraz kontrahenta wybranego z CRM (numer albo wyszukiwarka); bez niego dokumentu nie da się zaksięgować. Ruchy wewnętrzne nie wymagają kontrahenta. W ustawieniach magazynu można wskazać domyślnego kontrahenta dla PZ z importu SVWMS, który wpisze się sam.

- Publiczny profil osoby ma teraz czytelny adres z imieniem i nazwiskiem, np. `/dashboard/organizacja/profil-publiczny/czlonkowie/jan-kowalski`, zamiast długiego identyfikatora. Gdy w organizacji są dwie osoby o tym samym imieniu i nazwisku, druga dostaje numer (`jan-kowalski-2`). Adres nadawany jest raz i nie zmienia się po zmianie nazwiska, a stare linki z identyfikatorem nadal działają i przekierowują na nowy adres.

- Nowa karta produktu: galeria zdjęć z pełnoekranowym podglądem, stan w oddziale z podziałem na dostępne, zarezerwowane i zablokowane, sekcja kodów (SKU, EAN i inne kody) z możliwością dodania lub usunięcia kodu oraz nowy podgląd produktu w panelu obok listy.

- Nowy formularz produktu. Na start wybierasz grupę, która ustawia typ i jednostkę, dodaje swoje pola i może wymagać dostawcy. Typ to Magazynowy, Zużywalny albo Usługa, a Śledzenie to brak, numery seryjne albo partie. Formularz ma listę sekcji z postępem, ceny netto z wyliczeniem brutto, marży i narzutu, kody (EAN i inne kody) oraz warianty pod przełącznikiem. Dostawców wybierasz tylko z CRM albo dodajesz nowego do CRM wprost z formularza. Dostawca jest wymagany tylko w grupach, które mają to ustawione. Błędy są pokazane przy polach i w podsumowaniu z odnośnikami, a opcja „Potem dodaj kolejny” od razu otwiera nowy formularz w tej samej grupie.

- Grupy produktów w ustawieniach magazynu. Grupa główna działa jak szablon: ma domyślny typ i jednostkę, może wymagać dostawcy i dodaje pola do wypełnienia. Podgrupy dziedziczą jej ustawienia i mogą zmienić pojedyncze z nich. Na karcie produktu można wybrać jego grupę.

- Produkt może mieć kilka kodów, np. stary kod dostawcy albo numer OE. Szybki import z svwms rozpoznaje produkt także po tych kodach i nie tworzy duplikatu. Produkt utworzony przy imporcie dostawy dostaje kontrahenta z tej dostawy jako głównego dostawcę. Opis sprzedażowy i zakupowy zostały połączone z opisem produktu.
  Dostawcy wpisani w polu tekstowym „dostawca” stali się kontrahentami w CRM i są przypisani do swoich produktów jako główni dostawcy. Samo pole tekstowe zostało zarchiwizowane.

### Poprawki

- Ekran przy logowaniu i zmianie aplikacji pokazuje już tylko napis „Otwieramy …”, bez dopisku „To może potrwać kilka sekund”.

- Komunikator: lista osób w „Nowej wiadomości” nie jest już pusta, gdy baza nie ma jeszcze najnowszej aktualizacji komunikatora.

- Lokalizacje: formularz zapisuje typ, wymiary i nośność, a edycja nie nadpisuje już koloru ani miejsca na mapie. Archiwizacja wymaga potwierdzenia i nie pozwala usunąć lokalizacji z towarem, kontenerami, podlokalizacjami ani strefy przyjęć. Kod lokalizacji jest unikalny w oddziale. Strona lokalizacji ładuje się szybciej, a historia ruchów pokazuje pełną listę z przyciskiem „Pokaż starsze”.

- Wyszukiwarka (Ctrl+K), wzmianki i karty z awatarem otwierają teraz publiczny profil osoby zamiast strony zarządzania użytkownikiem. Osoby z uprawnieniem do zarządzania członkami widzą na profilu przycisk „Zarządzaj użytkownikiem”. Każdy członek organizacji widzi też publiczne profile współpracowników, razem z ich nazwą wyświetlaną i telefonem; wcześniej osoby bez uprawnień administracyjnych widziały tylko swój profil.

- Linki do profili osób we wzmiankach (czaty, komentarze), w wyszukiwarce Ctrl+K, w kartach z awatarem (zadania, zgłoszenia, komentarze) i na liście członków prowadzą od razu pod adres z imieniem i nazwiskiem w polskiej wersji, np. `/dashboard/organizacja/profil-publiczny/czlonkowie/jan-kowalski`, bez przekierowań po drodze.

- Formularz edycji produktu w nowym układzie: sekcje jako karty, Typ (Magazynowy, Zużywalny, Usługa) i Śledzenie (brak, numery seryjne, partie) zamiast listy typów, wybór grupy, stawka VAT jednym kliknięciem, osobne sekcje Księgowość i Dostawcy (tylko z CRM). Zniknęły osobne opisy sprzedaży i zakupu.

- Produkty: karta produktu wczytuje się szybciej, a szybki import z matchera svwms tworzy brakujące części jednym wywołaniem i nie zatrzymuje się na częściach, które ktoś właśnie dodał. Zapis edycji produktu z polami własnymi idzie jednym wywołaniem, zdjęcia wysyłają się równolegle, a usunięte zdjęcia znikają też z magazynu plików. Pole VAT zmienia się o 1%, wymiary i waga przyjmują ułamki, a puste pole liczbowe własne nie zapisuje się jako 0. Status i typ produktu na karcie są przetłumaczone.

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
