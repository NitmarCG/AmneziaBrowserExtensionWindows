# Источники интерфейса

Компоненты DesignBookmark реализованы на HTML, CSS и JavaScript по опубликованным примерам и инструкциям интеграции. Сохранены назначение и ключевые взаимодействия. Движение сведено к коротким двухмерным переходам.

| Источник | Интеграция |
| --- | --- |
| [Bottom Bar](https://designbookmark.com/motion/bottom-bar) и [Tab Pill](https://designbookmark.com/motion/tab-pill) | Три постоянные вкладки и подвижный индикатор. Подписи сохраняют ширину. |
| [Segmented Control](https://designbookmark.com/motion/segmented-control) | Переключатели маршрутизации и импорта с нативными radio и скользящей активной поверхностью. |
| [Tag Input](https://designbookmark.com/motion/tag-input) | Ввод по Enter, вставка списка, удаление отдельной записи или последнего тега по Backspace. |
| [Springy Input](https://designbookmark.com/motion/springy-input) | Плавная реакция поля на фокус. Ввод, каретка и отображение чувствительного текста остаются нативными. |
| [Loading to Success](https://designbookmark.com/motion/loading-success) | Подтверждение после выполнения запроса, индикатор ожидания и галочка. Ширина кнопки постоянна. |
| [Dynamic Menu](https://designbookmark.com/motion/dynamic-menu) | Контекстное меню профиля с нативным раскрытием, закрытием по Escape и переходом фокуса. |

При реализации не копировался демонстрационный код DesignBookmark. Изучены показанные на страницах фрагменты и поведение компонентов. Публичные страницы предлагают копирование примера для адаптации и не указывают отдельную лицензию на распространяемый код.

Механики горизонтального входа из [Animated Content](https://reactbits.dev/animations/animated-content) и изменения прозрачности из [Fade Content](https://reactbits.dev/animations/fade-content) перенесены в Web Animations API. Использованы простые ветки этих компонентов из [React Bits](https://github.com/DavidHDev/react-bits/tree/5427a690fb5f489113f83cbfbde0f29e7f345e0c/src/content/Animations). Условия распространения указаны в [REACT-BITS-LICENSE.txt](REACT-BITS-LICENSE.txt).

[Оригинальный цветной PNG AmneziaVPN](https://github.com/amnezia-vpn/amnezia-client/blob/83932d654fab005ced49f0b5e75ee6404b15f6a1/deploy/data/linux/AmneziaVPN.png) включён без изменений. Лицензия исходного репозитория приложена в [AMNEZIA-LOGO-LICENSE.txt](AMNEZIA-LOGO-LICENSE.txt).
