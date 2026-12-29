!define MUI_BGCOLOR "0B0C14"
!define MUI_TEXTCOLOR "F4F4F8"

!define MUI_WELCOMEPAGE_TITLE "Добро пожаловать в Soundlex"
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TEXT "Музыкальный плеер нового поколения в тёмном неоновом стиле.$\r$\n$\r$\n• Онлайн-музыка без VPN (Cloud DE)$\r$\n• Slowed + Reverb, Nightcore и 10-полосный EQ$\r$\n• Локальное AI-караоке (удаление вокала)$\r$\n• Комнаты для совместного прослушивания$\r$\n• Импорт из Яндекс Музыки, Spotify, YouTube и TG$\r$\n$\r$\nСделано Wearlex. Нажмите «Далее» для установки."

!define MUI_FINISHPAGE_TITLE "Soundlex установлен!"
!define MUI_FINISHPAGE_TEXT "Soundlex готов к работе.$\r$\n$\r$\nОткройте любимые треки, попробуйте Slowed + Reverb, комнаты с друзьями и локальный AI-минус.$\r$\n$\r$\nСделано Wearlex."
!define MUI_FINISHPAGE_RUN_TEXT "Запустить Soundlex сейчас"

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customHeader
  BrandingText "Soundlex • Сделано Wearlex"
!macroend