# Зміни ITA WorkHours

## [0.6.0](https://github.com/trnvdn/ItaWorkHours/compare/v0.5.0...v0.6.0) (2026-12-31)


### Нові можливості

* блокувати записи, передані в ITA ([5ca432e](https://github.com/trnvdn/ItaWorkHours/commit/5ca432e2246011247922f0cdd8bbb5907e8de488))
* оновлювати базу під час запису через MCP ([0b06b4b](https://github.com/trnvdn/ItaWorkHours/commit/0b06b4b6c935eaacf0d02619c58f95f16ea1f08b))
* позначати всі записи з MCP і за дозволом змінювати їх через MCP ([4aa8eeb](https://github.com/trnvdn/ItaWorkHours/commit/4aa8eebce1d93946a484a07319317cab8b90887d))
* показувати історію змін запису ([f83695c](https://github.com/trnvdn/ItaWorkHours/commit/f83695c9cf93baadc0fe8a4d75dbd4fd34d37d8d))

## [0.5.0](https://github.com/trnvdn/ItaWorkHours/compare/v0.4.0...v0.5.0) (2026-12-24)


### Нові можливості

* вибирати записи для перенесення прямо в журналі ([ecbec55](https://github.com/trnvdn/ItaWorkHours/commit/ecbec55a49b133c7b44888ce162a4bf994ad8f19))
* перевіряти записи знову й не вести обліку перенесень у PLU ([ec684ff](https://github.com/trnvdn/ItaWorkHours/commit/ec684fff835535fa6d8013681e0bf36201b01ac7))
* перевіряти строки й умови задачі перед перенесенням у PLU ([444661e](https://github.com/trnvdn/ItaWorkHours/commit/444661e3b05f0b463dfffe3bcd8dd0600c301cb2))
* переносити записи журналу в PLU ([fcf56e7](https://github.com/trnvdn/ItaWorkHours/commit/fcf56e725b925d947aa6d95d90bc2e9e1fc5691b))
* підписувати місцевий і київський час та розрізняти причини кольором ([f219b4c](https://github.com/trnvdn/ItaWorkHours/commit/f219b4c37a5d5fe7a4c83f60c1223b844ba4477a))
* показувати замовлення задачі перед перенесенням у PLU ([dbd4c7f](https://github.com/trnvdn/ItaWorkHours/commit/dbd4c7f06cfd5060f08b01ebda166cb31d435c05))
* читати строки задачі з ITA перед перенесенням у PLU ([2b2a2d0](https://github.com/trnvdn/ItaWorkHours/commit/2b2a2d02ad93ff62f62bcf9dbc9fb0b5e6700f81))


### Виправлення

* дозволяти повторне перенесення, якщо рядок видалено в ITA ([88a2e24](https://github.com/trnvdn/ItaWorkHours/commit/88a2e2481aefda3130b0edaa7e96aa5e2e751f30))
* завжди передавати в PLU київський час ([d91914e](https://github.com/trnvdn/ItaWorkHours/commit/d91914e5ce755ae7abea99f8867ae6cf2c2eb830))
* знімати «Перевірено» разом із видаленим рядком PLU ([a92f8a2](https://github.com/trnvdn/ItaWorkHours/commit/a92f8a26df13dc69fd8425ce488a2ee946676e46))
* переводити час журналу в київський для PLU ([4084d22](https://github.com/trnvdn/ItaWorkHours/commit/4084d2215ba864d6ff99b382ec11e084b0d8c4b6))
* упізнавати записи PLU за описом і задачею, а час лише порівнювати ([49e45b2](https://github.com/trnvdn/ItaWorkHours/commit/49e45b2314e25bd886ff84fb588e375bec65fe5d))

## [0.4.0](https://github.com/trnvdn/ItaWorkHours/compare/v0.3.3...v0.4.0) (2026-12-24)


### Нові можливості

* **copy:** налаштовуване поле копіювання для рядка (Ctrl+C) і картки ([cb85e63](https://github.com/trnvdn/ItaWorkHours/commit/cb85e630d3c3e34ad4fd9251ce88250ee42f2216))
* **record-editor:** кнопки копіювання номера й опису задачі в картці запису ([71cb462](https://github.com/trnvdn/ItaWorkHours/commit/71cb4622afb1672af0896aed331ddb1afb282d8d))
* **record-editor:** окрема іконка для копіювання опису задачі ([0496638](https://github.com/trnvdn/ItaWorkHours/commit/0496638150845a4b407869f2c4c0ad2ec539ea08))
* **stats:** власні вирази в показниках статистики ([a20afbc](https://github.com/trnvdn/ItaWorkHours/commit/a20afbc31abe2edb3e36bb87fb29cd8b864902f2))
* автоматично підставляти префікс для PLU під час копіювання ([ee55f72](https://github.com/trnvdn/ItaWorkHours/commit/ee55f72c1b7865bb58d6653dd2286e7c65b29d09))
* брати префікс для PLU з найменування для журналу в ITA ([ce0fa28](https://github.com/trnvdn/ItaWorkHours/commit/ce0fa2809c68f8b82fe2ac0cb41b2c6fc4d9e926))
* додавати посилання на звернення до опису під час копіювання ([c04eb20](https://github.com/trnvdn/ItaWorkHours/commit/c04eb203548d6376ce459cb8124ad3a04409be71))
* зберігати префікс для PLU в задачі ([1566103](https://github.com/trnvdn/ItaWorkHours/commit/1566103a6ea50a1df01eb459431dad124698fc77))
* порівнювати журнал із PLU і вибирати задачі з ITA ([23122b2](https://github.com/trnvdn/ItaWorkHours/commit/23122b24711b7da79188fec34226adb56fd3141d)), closes [#52](https://github.com/trnvdn/ItaWorkHours/issues/52)


### Виправлення

* повідомляти, коли даних СКД немає або їх не розпізнано ([3584cf2](https://github.com/trnvdn/ItaWorkHours/commit/3584cf22e1965699741bfce2f13db570a8a2d1b3))

## [0.3.3](https://github.com/trnvdn/ItaWorkHours/compare/v0.3.2...v0.3.3) (2026-12-16)


### Нові можливості

* **client:** вибір каскадного видалення або заміни у діалозі видалення задачі ([f984b96](https://github.com/trnvdn/ItaWorkHours/commit/f984b968e12887c9a605ea04f831a2ad70c4a696)), closes [#5](https://github.com/trnvdn/ItaWorkHours/issues/5)
* **header:** показати поточний час перед датою ([5558aa1](https://github.com/trnvdn/ItaWorkHours/commit/5558aa1b69eb13e1a1c0f9cdc3e890fe35af64d7)), closes [#12](https://github.com/trnvdn/ItaWorkHours/issues/12)
* **server:** каскадне видалення й заміна зв’язків при видаленні запису ([30b7abb](https://github.com/trnvdn/ItaWorkHours/commit/30b7abbf48696140d31da14a687a9f1e26636ebe))
* **table:** додати кнопку копіювання коду задачі в клітинку задачі ([174d35f](https://github.com/trnvdn/ItaWorkHours/commit/174d35f727f3a8cfae8727d32494c5be1e9dbc68)), closes [#27](https://github.com/trnvdn/ItaWorkHours/issues/27)
* **ui:** додати переміщення діалогів за заголовок ([f5b05ed](https://github.com/trnvdn/ItaWorkHours/commit/f5b05edbe900c3d72f099389586eaa1163ffa110)), closes [#24](https://github.com/trnvdn/ItaWorkHours/issues/24)


### Документація

* описати видалення з пов'язаними записами, годинник, копіювання коду й переміщення діалогів ([b78cf8a](https://github.com/trnvdn/ItaWorkHours/commit/b78cf8ae527dc83240bb426f3e5d76d6560a6f5e))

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
- Додано локальний MCP-конектор для роботи з журналом. Конектор читає актуальну схему, додає записи пакетами й перевіряє перетини під час деталізації.
- Windows-версія отримала нову іконку та вибір поведінки при закритті вікна. Повторний запуск повертає відкритий екземпляр. Для завершення роботи з трея є команда **Вийти**.

Оновлення зберігає локальну SQLite-базу. Міграція додає колонку витраченого часу до базового подання задач і налаштовує групування за днем для базових подань журналу без заданого групування.
