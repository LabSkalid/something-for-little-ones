# Печатные книги (Amazon KDP)

Планы здесь **не** идут в `npm run produce` и **не** создают страницы на сайте.

## Alaska Animals (6–8)

Файл: `alaska-animals-coloring-book-plan.txt`

1. `npm run studio` → вкладка **Нарисовать книгу**
2. Тип: **отдельные картинки** (не сказка)
3. Возраст **6–8**, страниц **20**
4. Скопировать блок **Визуальный стиль** из шапки плана
5. Вставить строки сцен в поле плана → **Разобрать таблицу**
6. **Сгенерировать только первую страницу** — сравнить с `site/public/print/woodland-animal-coloring-pages/woodland-fox.png` по плотности
7. Если ок — **Сгенерировать все страницы** → `factory/out/books/alaska-animals-coloring-book-for-kids/images/`
8. Вкладка **Amazon KDP** → PDF US Letter в `factory/out/kdp/`

Эталон плотности 6–8: woodland fox, secret spring garden (на диске в `site/public/print/…`).