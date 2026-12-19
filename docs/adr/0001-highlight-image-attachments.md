# ADR-0001: Прикрепление изображений (файл и URL) с аннотациями к выделенным пассажам

- **Статус:** Proposed (Готово к реализации)
- **Дата:** 2026-12-15
- **Связанные документы:** [PRD.md](../PRD.md), [SDD.md](../SDD.md)

---

## 1. Контекст и мотивация

Сейчас к выделенному фрагменту текста (`highlights`) в Papyrus можно привязать только текстовый Q&A-тред (`threads` + `messages`).

При чтении книг по психологии (например, Юнга — символы, архетипы, мандалы, схемы, произведения искусства, ассоциативные образы) читателю часто нужно фиксировать рядом с цитатой **визуальный материал**:
1. Загрузить локальный файл (скриншот схемы, сохранённую картинку, вставку из буфера `Cmd+V`).
2. Прикрепить изображение по внешней ссылке (`https://...`).
3. Добавить собственную **аннотацию** (пояснение, почему это изображение относится к данному пассажу).

Решение должно соответствовать принципам Papyrus: **local-first**, минимальное число внешних зависимостей, полнотекстовый поиск EN+RU по заметкам, чистый экспорт в Markdown и безопасность локального сервера.

---

## 2. Рассмотренные варианты

### Вариант A (Выбран): Отдельная сущность `highlight_attachments` + локальная папка `data/attachments/`
- Метаданные, URL и аннотации хранятся в SQLite (`highlight_attachments` + FTS5-индекс `attachments_fts`).
- Загруженные файлы хранятся на диске в `data/attachments/<sha256>.<ext>` с дедупликацией по хешу (аналогично `data/books/<sha256>.pdf`).
- К одному `highlight` можно прикрепить `0..N` изображений независимо от того, открыт ли по нему Q&A-тред.

### Вариант B (Отклонён): Хранить бинарные изображения как `BLOB` в `papyrus.db`
- **Минусы:** быстро раздувает SQLite-файл, утяжеляет WAL/бэкапы и лишает браузер простого HTTP-стриминга и кэширования файлов.

### Вариант C (Отклонён): Хранить изображения как сообщения внутри `messages` (Markdown `![](...)`)
- **Минусы:** смешивает личные визуальные заметки читателя с историей диалога с LLM; невозможно прикрепить изображение к выделению без создания Q&A-треда; неудобно редактировать аннотацию и чистить файлы при удалении.

---

## 3. Архитектурное решение

### 3.1 Модель данных (`data/papyrus.db`)

Добавляется таблица `highlight_attachments` и FTS5-индекс по аннотациям (с существующим EN+RU стеммером `stemText` из `@papyrus/shared`):

```sql
CREATE TABLE IF NOT EXISTS highlight_attachments (
  id TEXT PRIMARY KEY,                      -- UUID v4
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('file', 'url')),
  file_path TEXT,                           -- Для 'file': '<sha256>.<ext>' в data/attachments/
  external_url TEXT,                        -- Для 'url': валидированный http(s) URL
  mime_type TEXT,                           -- image/png | image/jpeg | image/webp | image/gif
  file_size INTEGER,                        -- Размер в байтах (для 'file')
  original_name TEXT,                       -- Исходное имя файла (для отображения)
  annotation TEXT NOT NULL DEFAULT '',      -- Комментарий читателя
  stemmed_annotation TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (
    (source_type = 'file' AND file_path IS NOT NULL AND external_url IS NULL) OR
    (source_type = 'url'  AND external_url IS NOT NULL AND file_path IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_attachments_highlight
  ON highlight_attachments(highlight_id, sort_order, created_at);

CREATE VIRTUAL TABLE IF NOT EXISTS attachments_fts USING fts5(
  book_id UNINDEXED,
  highlight_id UNINDEXED,
  attachment_id UNINDEXED,
  annotation,
  stemmed_annotation,
  content='highlight_attachments',
  content_rowid='rowid',
  tokenize='porter unicode61'
);
```

Триггеры `AFTER INSERT / DELETE / UPDATE` автоматически синхронизируют `attachments_fts`.

В ответе `Highlight` (`@papyrus/shared`) добавляется поле `attachmentCount: number`, чтобы список заметок и тултипы сразу показывали наличие вложений без лишних запросов.

### 3.2 Хранение файлов и безопасность

- **Директория:** `data/attachments/` (добавлена в `.gitignore` вместе с `data/`).
- **Дедупликация и очистка:** файлы сохраняются как `<sha256>.<ext>`. При удалении вложения, хайлайта или книги выполняется проверка `SELECT COUNT(*) FROM highlight_attachments WHERE file_path = ?`; если ссылок больше нет (`0`), файл удаляется с диска.
- **Валидация загружаемых файлов:**
  - Проверка **magic bytes** (PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`, GIF `GIF87a`/`GIF89a`), а не только заголовка `Content-Type`.
  - **Запрет `image/svg+xml`** для исключения XSS при отдаче с того же origin (`127.0.0.1:4321`).
  - Максимальный размер одного изображения: **15 MB**.
  - При отдаче файла выставляются заголовки `X-Content-Type-Options: nosniff` и `Cache-Control: private, max-age=31536000, immutable`.
- **Валидация внешних ссылок (`url`):**
  - Разрешены только схемы `http:` и `https:` (запрет `javascript:`, `data:`, `file:`).
  - На клиенте `<img>` рендерится с `referrerPolicy="no-referrer"` и аккуратным fallback-блоком («Изображение недоступно по ссылке — открыть URL»), если внешний хост недоступен.

### 3.3 REST API (`@papyrus/server`)

| Метод и путь | Назначение |
|--------------|------------|
| `GET /api/highlights/:highlightId/attachments` | Список вложений для выделенного пассажа. |
| `POST /api/highlights/:highlightId/attachments/file` | Multipart-загрузка изображения + опциональное поле `annotation`. |
| `POST /api/highlights/:highlightId/attachments/url` | JSON `{ url, annotation? }` — привязка внешнего изображения. |
| `PATCH /api/attachments/:id` | Редактирование `annotation` или `sortOrder`. |
| `DELETE /api/attachments/:id` | Удаление вложения + очистка файла с диска, если нет других ссылок. |
| `GET /api/attachments/:id/file` | Стриминг локального изображения (для `source_type = 'file'`). |

### 3.4 UI/UX (`@papyrus/web`)

1. **SelectionPopover:** добавить кнопку **Image** (рядом с *Ask Gemini*, *Voice*, *Define*), которая создаёт highlight и открывает форму добавления изображения в правой панели.
2. **Блок вложений в `CompanionPanel`:** под цитатой активного пассажа отображается компактная полоса **Attachments (N)** с миниатюрами и кнопкой `+ Add image`.
3. **Модалка / форма добавления изображения:**
   - Вкладка **File:** drag-and-drop, выбор файла и **вставка из буфера обмена (`Cmd+V`)** прямо в форме.
   - Вкладка **URL:** поле ссылки + мгновенное превью картинки.
   - Поле **Annotation** (многострочный комментарий, опционально; можно дописать или отредактировать позже).
4. **Lightbox-просмотр:** клик по миниатюре открывает изображение в крупном виде с полным текстом аннотации, inline-редактированием аннотации, открытием оригинала и кнопкой удаления.
5. **Вкладка Notes:** на карточках хайлайтов отображается счётчик прикреплённых изображений; поиск по книге также находит совпадения по аннотациям изображений.

### 3.5 Интеграция с поиском, экспортом и LLM/MCP

- **Поиск (`GET /api/books/:id/search`):** результаты по `attachments_fts` возвращаются вместе с результатами по страницам и Q&A (переход сразу открывает нужный highlight и его вложения).
- **Экспорт в Markdown (`GET /api/books/:id/export`):**
  - Для `url`: `![<annotation>](<external_url>)` + строка с аннотацией.
  - Для `file`: `![<annotation>](attachments/<file_path>)` + строка с аннотацией (совместимо с локальным Obsidian/папкой заметок).
- **Контекст для Gemini (`agy-cli.ts`) и MCP (`papyrus-books`):**
  - В `buildCompanionPrompt` добавляется компактный блок `[ATTACHED IMAGE ANNOTATIONS]` (только текст аннотаций, без траты токенов на бинарники).
  - В MCP-инструменте `list_past_qa` возвращаются прикреплённые аннотации и URL/имена файлов.

---

## 4. Последствия и компромиссы

### Плюсы
- Единый чистый источник правды: изображения привязаны непосредственно к `highlight_id`, а не к Q&A-чату.
- Дедупликация по `SHA-256` не плодит копии одинаковых картинок.
- Полная совместимость с существующей базой `data/papyrus.db` через безопасную миграцию.
- Аннотации участвуют в EN+RU поиске, экспорте Markdown и контексте LLM.

### Ограничения и будущие улучшения (v2)
- Внешние URL могут со временем перестать открываться — в v2 можно добавить кнопку **«Save local copy»** (скачивает URL на сервер и конвертирует `url` → `file`).
- Передача самих изображений в мультимодальный ввод `agy` (vision) не входит в первую итерацию — сначала в контекст идут только текстовые аннотации.
- Экспорт Markdown со всеми локальными картинками одним архивом (`.zip`) — опциональное улучшение после базовой реализации.

---

## 5. План реализации

1. **Shared (`@papyrus/shared`):** схемы Zod и типы `HighlightAttachment`, `CreateUrlAttachmentInput`, `UpdateAttachmentInput`, поле `attachmentCount` в `Highlight`.
2. **Backend (`@papyrus/server`):** миграция `highlight_attachments` + `attachments_fts`, `AttachmentService` (magic bytes, SHA-256 storage, orphan cleanup), 6 REST-эндпоинтов, интеграция с `searchBook`, `exportMarkdown` и `buildCompanionPrompt`.
3. **MCP (`@papyrus/mcp-server`):** включить вложения/аннотации в `list_past_qa`.
4. **Frontend (`@papyrus/web`):** `AttachmentStrip`, `AddAttachmentModal` (File / Paste / URL + Annotation), `AttachmentLightbox`, кнопка в `SelectionPopover` и счётчик в `Notes`.
5. **Тесты:** интеграционные тесты на загрузку файла (валидный PNG + отклонение невалидного/SVG), добавление URL, редактирование аннотации, FTS5-поиск по русской аннотации, экспорт Markdown и очистку файла при удалении.
