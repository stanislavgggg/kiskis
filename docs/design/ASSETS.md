# Фото-ассеты (GGG-147)

Лежат в `apps/web/public/images/home/`. Все — монохром (grayscale + лёгкий контраст), webp, ≤200 КБ, обработаны `sharp` из оригиналов. Лицензия каждого — **CC0 1.0** (public domain dedication): коммерческое использование без атрибуции разрешено; указываем источник для прослеживаемости. Unsplash/Pexels недоступны для автоматической загрузки (Unsplash закрыт антибот-защитой; обход не делался), поэтому взяты CC0-источники из индекса Openverse (Wikimedia Commons, StockSnap). Если Owner предпочтёт Unsplash/Pexels — заменить файл с тем же именем, обновить таблицу.

| Файл | Спорт | Размер | Автор | Источник | Лицензия |
|---|---|---|---|---|---|
| `football-match.webp` | футбол (матч, трибуны) | 1600 px, 175 КБ | Jove | https://commons.wikimedia.org/w/index.php?curid=117494476 | CC0 1.0 |
| `football-stadium-a.webp` | футбол (поле, стадион) | 1600 px, 181 КБ | Waka77 | https://commons.wikimedia.org/w/index.php?curid=19524313 | CC0 1.0 |
| `football-stadium-b.webp` | футбол (поле) | 1600 px, 95 КБ | Dɐ | https://commons.wikimedia.org/w/index.php?curid=25585308 | CC0 1.0 |
| `basketball-hoop-a.webp` | баскетбол (кольцо, небо) | 960 px, 19 КБ | Josh Willink | https://stocksnap.io/photo/basketball-hoop-K9H6V7KWAG | CC0 1.0 |
| `basketball-hoop-b.webp` | баскетбол (кольцо) | 960 px, 20 КБ | Matt Bango | https://stocksnap.io/photo/basketball-hoop-0Q0DLSHFRE | CC0 1.0 |
| `basketball-hoop-c.webp` | баскетбол (кольцо у стены) | 960 px, 13 КБ | Steve Johnson | https://stocksnap.io/photo/basketball-hoop-RJKY5WWS8V | CC0 1.0 |

Лицензия: https://creativecommons.org/publicdomain/zero/1.0/

## Правила использования
- Только как декор по бокам блока «Next deadline» (`aria-hidden`, `alt=""`), фон секций «Results»/hero — не более 1 фото на секцию. Никакого текста поверх без затемнения `#0E0E0E` ≥ 60 %.
- Не обрабатывать цветом (никакой лаймовой тонировки/duotone — лайм только в UI). `next/image`, `sizes` по колонке, `priority` только у hero-фото.
- Люди на `football-match` — толпа вдали, лица не различимы. Новые фото с узнаваемыми людьми не добавлять без release.
- Картинки и тексты Olympiq не копируются.
