# Правила розробки

## Гілки й злиття

- Одна фіча або виправлення — одна гілка від актуального `master`: `feat/<назва>`, `fix/<назва>`, `ci/<назва>`.
- Зміни потрапляють у `master` лише через pull request. Для злиття використовуйте **Rebase and merge**: кожен коміт гілки лишається окремим і лягає в кінець `master`. Squash і merge commit не використовуємо.
- Після злиття видаліть гілку. Перед новим pull request оновіть гілку через `git rebase master`.

## Коміти

Кожен коміт гілки має відповідати [Conventional Commits](https://www.conventionalcommits.org/): `тип(область): короткий опис`. Перевірку виконує CI для всіх комітів pull request, ті самі правила читає release-please.

| Тип | Коли | Вплив на версію |
|---|---|---|
| `feat` | нова можливість | мінорна (`0.3.0` → `0.4.0`) |
| `fix` | виправлення помилки | патч (`0.3.0` → `0.3.1`) |
| `perf` | прискорення без зміни поведінки | патч |
| `feat!`, `fix!` або `BREAKING CHANGE:` у футері | несумісна зміна | мінорна, поки версія нижча за `1.0.0` |
| `docs`, `style`, `refactor`, `test`, `build`, `ci`, `chore` | без змін для користувача | не створюють релізу й не потрапляють у `CHANGELOG.md` |

- Опис пишіть у наказовому способі, з малої літери, без крапки в кінці, до 100 символів у заголовку.
- Опис комітів `feat`, `fix` і `perf` потрапляє в `CHANGELOG.md` без змін, тому пишіть його **українською**, а CI відхиляє опис без кирилиці. Тип і область (`fix(journal):`) лишаються англійськими. Описи службових комітів (`docs`, `ci`, `chore` та інших) у журнал не потрапляють і можуть бути будь-якою мовою.
- Задачу, яку закриває коміт, вказуйте у футері: `Closes #28`.
- Тіло комітів пояснює, що й чому змінилося. Воно може бути українською або англійською.
- Вмістом `CHANGELOG.md`, номером у `desktop/ItaWorkHours.Desktop.csproj`, `version.txt` і `.release-please-manifest.json` керує release-please. Не змінюйте їх вручну.

## Перевірка

CI збирає інтерфейс (`npm run lint`, `npm run build`), потім збирає рішення командою `dotnet build ItaWorkHours.slnx -c Release` і запускає `dotnet test`. Тести на .NET лежать у `tests` і працюють із підставною ITA, без мережі. Локально:

```powershell
npm --prefix client ci
npm --prefix client run lint
npm --prefix client run build
dotnet build ItaWorkHours.slnx -c Release
dotnet test ItaWorkHours.slnx -c Release --no-build
```

## Релізи

1. Злиті в `master` коміти типів `feat`, `fix`, `perf` або зі знаком `!` змушують release-please відкрити (і оновлювати) pull request «chore(master): release X.Y.Z». У ньому нова версія й записи `CHANGELOG.md`.
2. Злиття цього pull request створює тег `vX.Y.Z` і GitHub Release.
3. Робота `publish` збирає `ITA WorkHours.exe`, пакує його в `ITA-WorkHours-vX.Y.Z-win-x64.zip` і додає архів до релізу. Застосунок бачить оновлення лише після цього кроку, зазвичай за кілька хвилин.

Release PR створює `GITHUB_TOKEN`, тому перевірки CI на ньому не запускаються. Вони вже виконані на гілках, чиї коміти він збирає.
