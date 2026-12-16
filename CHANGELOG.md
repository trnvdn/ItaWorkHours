# Зміни ITA WorkHours

## [0.3.2](https://github.com/trnvdn/ItaWorkHours/compare/v0.3.1...v0.3.2) (2026-12-16)


### Нові можливості

* **appearance:** налаштування шрифтів і розмірів тексту ([d3373f8](https://github.com/trnvdn/ItaWorkHours/commit/d3373f805df7513e66f68192b787f75661fa05e8))
* **grid:** перевірка обов'язкових полів і порожнього запису при додаванні в таблиці ([0b26b99](https://github.com/trnvdn/ItaWorkHours/commit/0b26b99bd3a9feb2b1bacc96d36c17bcb5138860)), closes [#18](https://github.com/trnvdn/ItaWorkHours/issues/18)
* **schema:** перемикач обов'язковості лише для звичайних полів ([199986f](https://github.com/trnvdn/ItaWorkHours/commit/199986f76bf8794c56dc020af727bed02f42aa2c))
* **server:** налаштування перевірки введення дати й часу ([5a59bba](https://github.com/trnvdn/ItaWorkHours/commit/5a59bbabf45b44857cc1a76c9a68602e533783a3))
* **shortcuts:** додати Ctrl+Tab для зміни сутності та Tab для рядків ([1162bba](https://github.com/trnvdn/ItaWorkHours/commit/1162bba63d446bcaad41af4cb55a077a36ba0ab1))
* **sidebar:** режими лівої панелі: відкрита, згорнута, розкривається при наведенні ([ce7faff](https://github.com/trnvdn/ItaWorkHours/commit/ce7faff45812eb1e2c10b4b8e112a693118d07bf))
* **stats:** налаштовувана панель статистики подання ([d8d6647](https://github.com/trnvdn/ItaWorkHours/commit/d8d6647df5be6f56bffe0eb6c1417d05a690499d))
* **table:** позиціонувати вибраний рядок після створення та переходу між сутностями ([8835290](https://github.com/trnvdn/ItaWorkHours/commit/883529067eb70574ad8d397ebf92d4a1d6d8c8a1)), closes [#21](https://github.com/trnvdn/ItaWorkHours/issues/21) [#22](https://github.com/trnvdn/ItaWorkHours/issues/22)
* **views:** стилі колонок у поданнях ([e0aae24](https://github.com/trnvdn/ItaWorkHours/commit/e0aae24c9442612e8fa04d100db71c42db89e9d4)), closes [#19](https://github.com/trnvdn/ItaWorkHours/issues/19)


### Виправлення

* **client:** поблочне введення дати й часу з перевіркою ([a9d3b19](https://github.com/trnvdn/ItaWorkHours/commit/a9d3b194fb73f9f35e2361959aca4b0eabefaf17)), closes [#25](https://github.com/trnvdn/ItaWorkHours/issues/25)
* **client:** ставити курсор на день при вході в порожнє поле дати з клавіатури ([1d7831f](https://github.com/trnvdn/ItaWorkHours/commit/1d7831f3e5256c7317f753facd04fdb80b620d29))
* **table:** додати пункт «Видалити» в меню дій запису ([eb8a5a5](https://github.com/trnvdn/ItaWorkHours/commit/eb8a5a564401377a87b42c81f92e5041dddbee8c))


### Документація

* описати нові налаштування і задати версію 0.3.2 ([2487e1f](https://github.com/trnvdn/ItaWorkHours/commit/2487e1f2bc845dce6d33cfa15cc2eae7b0d08913))

## [0.3.1](https://github.com/trnvdn/ItaWorkHours/compare/v0.3.0...v0.3.1) (2026-12-15)


### Виправлення

* **journal:** refresh the open journal after writes through the API and MCP ([4598052](https://github.com/trnvdn/ItaWorkHours/commit/4598052e5d0e16c562dd9e61874ca581237399f5)), closes [#28](https://github.com/trnvdn/ItaWorkHours/issues/28)

## 0.3.0

- Журнал підтримує додавання й редагування записів у таблиці. Повну форму можна відкрити подвійним кліком або клавішею F4. Стрілки переміщують вибір між рядками, коли фокус перебуває поза полем вводу.
- Опис, початок і кінець роботи можна залишити порожніми. У поданнях журналу записи групуються за календарним днем, а початкове подання задач показує сумарний час зі зв’язаних записів.
- Робочу область можна розширити. Ширина колонок зберігається для кожного подання, довгі описи переносяться, а порядок колонок редагується у вертикальному списку.
- Календар відкривається поверх форми. Час можна ввести вручну, вибрати зі списків або на циферблаті. Поточні дата й час беруться із системного часового поясу. Для тривалості доступні десятковий, текстовий і комбінований формати.
- Задачу можна створити зі списку пошуку в записі годин. У меню задачі є дії для копіювання коду й повного опису.
- Облікові дані для пошуку задач в ITA можна зберегти в налаштуваннях застосунку. Windows шифрує їх для поточного користувача. Наявний `.env` підтримується як резервне джерело.
- Додано локальний MCP-конектор та навичку `ita-worklog-entries` для роботи з журналом у Codex. Конектор читає актуальну схему, додає записи пакетами й перевіряє перетини під час деталізації.
- Windows-версія отримала нову іконку та вибір поведінки при закритті вікна. Повторний запуск повертає відкритий екземпляр. Для завершення роботи з трея є команда **Вийти**.

Оновлення зберігає локальну SQLite-базу. Міграція додає колонку витраченого часу до базового подання задач і налаштовує групування за днем для базових подань журналу без заданого групування.
