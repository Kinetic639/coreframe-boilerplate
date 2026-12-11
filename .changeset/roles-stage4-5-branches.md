---
"@repo/app-version": patch
---

Role przypisane w oddziale działają teraz w każdym module. Osoba z rolą tylko w jednym oddziale widzi wspólne dane organizacji (katalog produktów, kontrahentów, kody QR) oraz dane swojego oddziału w magazynie, CRM, planowaniu, helpdesku i WDD, ale nie widzi danych innych oddziałów. Ustawienia modułów i zarządzanie zespołem nadal wymagają roli dla całej organizacji. Przy okazji usunęliśmy nieużywane wyjątki uprawnień dla pojedynczych osób, więc dostęp zawsze wynika z ról.
