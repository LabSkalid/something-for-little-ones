import path from 'node:path';
import {
  buildAssets,
  buildPins,
  rebuildBadgeSinglesAsPlain,
  rebuildBadgeSinglesFromOverlay,
  rebuildPlainSingles,
  writePinCopyOnly,
} from './build-assets.ts';
import { buildKdpBook } from './kdp-book.ts';
import { buildDownloadPdfFromKdp } from './kdp-download-from-pdf.ts';
import { layoutCardSheets } from './card-sheets.ts';
import { overlayCardText } from './card-overlay.ts';
import { produceCards } from './produce-cards.ts';
import { produce } from './produce.ts';
import { renderColorVideos } from './color-video.ts';
import { redraw } from './redraw.ts';
import { factoryRoot } from './paths.ts';

const [command, ...rest] = process.argv.slice(2);

const help = `Фабрика раскрасок.

  npm run assets
      Собрать PNG, PDF и пины подборок из factory/art.

  npm run pins
      Собрать пины из уже готовых PNG. Картинки бесплатные.
      Текст для Pinterest — только с флагом --copy (дешёвая текстовая модель).
      Одна подборка:
      npm run pins -- halloween-coloring-pages
      Только бандлы (классика 9 клеток, по умолчанию):
      npm run pins -- halloween-coloring-pages --mode=collection
      Бандлы 4×2 + PNG-рамка (новый тип, не трогает classic):
      npm run pins -- halloween-coloring-pages --mode=collection --bundle=overlay
      Цвет рамки: blue|red|green|yellow|random (по умолчанию random):
      npm run pins -- thanksgiving-coloring-pages --mode=collection --bundle=overlay --overlay-color=blue
      С текстом (при сборке картинок):
      npm run pins -- halloween-coloring-pages --mode=collection --copy --keywords="thanksgiving, turkey"
      Ключи из файла (по одному в строке). На пин попадают только фразы,
      чьи слова есть в названии листа. Чужие бренды отбрасываются:
      npm run pins -- valentines-day-coloring-pages --copy-only --keywords-file="C:\\keys.txt"
      Только указанные листы:
      npm run pins -- valentines-day-coloring-pages --mode=single --slugs=puppy-holding-heart,kitten-with-yarn
      Только тексты, без перерисовки PNG (по умолчанию заполняет пустые поля):
      npm run pins -- halloween-coloring-pages --copy-only --keywords="fall coloring pages"
      Перезаписать уже написанные тексты:
      npm run pins -- halloween-coloring-pages --copy-only --overwrite
      Перерисовать -badge.png в обычный макет (без плашки рубрики), те же имена — для R2/таблицы:
      npm run pins -- religious-easter-coloring-pages --rebuild-badge-as-plain
      Убрать заголовок рубрики на обычных одиночных (имя без -badge), те же файлы для R2:
      npm run pins -- religious-easter-coloring-pages --rebuild-plain-no-heading
      Вернуть -badge.png с заводской плашкой (после ошибочного --rebuild-badge-as-plain):
      npm run pins -- religious-easter-coloring-pages --rebuild-badge-overlay
      Цвет плашки бандла:
      npm run pins -- christmas-coloring-pages --accent=#1d7ad6
      Одиночные с бейджем (не трогает обычные …-slug.png):
      npm run pins -- halloween-coloring-pages --mode=single --single=badge
      Другая плашка: --badge=red  (файл factory/assets/pin-badge-red.png)
      Сетка 4 без обводки / с тонкой скруглённой обводкой вокруг картинок:
      npm run pins -- halloween-coloring-pages --mode=collection --bundle=quad
      npm run pins -- halloween-coloring-pages --mode=collection --bundle=quad --outline --outline-color=#c45c26

  npm run produce -- briefs/animal-coloring-pages.yaml
      По заданию дорисовать новые страницы и положить их на сайт.
      Уже существующие страницы не перезаписываются.

  npm run produce -- briefs/animal-coloring-pages.yaml --dry-run
      Показать, какие страницы ещё не на сайте, без запросов к модели.

  npm run redraw
      Заново нарисовать уже опубликованные листы через OpenRouter.
      Тексты и пины не меняются. Можно указать одну тему и возраст:
      npm run redraw -- animal-coloring-pages
      npm run redraw -- rocket-coloring-pages --ages=4-5,5-6,6-8

  npm run studio
      Открыть локальную страницу: сток, рисование/пины, книга Amazon KDP.
      Удобнее запускать файлом Open Factory.bat (без npm run).

  npm run cards -- produce briefs/valentine-classroom-cards.yaml
      Раскрасочные открытки (не сайт, не KDP): рисунок 3.5×5" без текста и без футера сайта.
      npm run cards -- produce briefs/valentine-classroom-cards.yaml --dry-run
      Одна пробная карточка:
      npm run cards -- produce briefs/valentine-classroom-cards.yaml --only=puppy-pawsome
      Наложить подписи Chewy (белая заливка, чёрная обводка) + To/From:
      npm run cards -- text valentine-classroom-cards
      Собрать листы Letter (4 или 6 карточек на лист, 24 = 6 или 4 листа):
      npm run cards -- layout valentine-classroom-cards --per-page=4
      npm run cards -- layout valentine-classroom-cards --per-page=6

  npm run color-videos -- --line="D:\\COLORING\\Book\\line" --color="D:\\COLORING\\Book\\color"
      Ролики появления цвета, без модели. По умолчанию 10 секунд, в factory/out/color-videos.
      Одна папка с парами имя-line / имя-color или с подпапками line и color:
      npm run color-videos -- --line="D:\\COLORING\\Book"
      Размер: pin (1000×1500, по умолчанию) или story (1080×1920).
      Музыка — первые секунды файла, по длине ролика:
      npm run color-videos -- --line="..." --color="..." --seconds=10 --size=pin --audio="D:\\MUSIC\\soft.mp3"

  npm run kdp -- --folder="D:\\COLORING\\Garden\\SVG" --title="Adorable Garden Coloring Book"
      Собрать один PDF интерьера для Amazon KDP (8.5×11, без bleed, без футера сайта).
      Опции: --author=Name --no-blanks --no-front --out=path.pdf
      PDF для скачивания / печати дома (без пустых страниц, с обложками) из папки рисунков:
      npm run kdp -- --download --folder="..." --title="..." --front-cover=front.pdf --back-cover=back.pdf
      Из готового KDP PDF (убрать пустые страницы, добавить обложки — папка рисунков не нужна):
      npm run kdp -- --from-pdf="D:\\...\\book.pdf" --front-cover=front.pdf --back-cover=back.pdf
      Обложки: PNG/JPG/SVG/PDF (у PDF берётся первая страница).

Ключ один: factory/.env с OPENROUTER_API_KEY.
Картинки: OPENROUTER_IMAGE_MODEL (по умолчанию openai/gpt-image-2).
Текст: OPENROUTER_TEXT_MODEL (по умолчанию google/gemini-3.5-flash-lite).
Vision для названий стока: OPENROUTER_VISION_MODEL
(по умолчанию тот же текстовый).
Адрес внизу листа берётся из site/src/site.ts.
`;

async function main() {
  if (command === 'assets') {
    await buildAssets();
    return;
  }
  if (command === 'pins') {
    const theme = rest.find((arg) => !arg.startsWith('--'));
    if (
      rest.includes('--rebuild-badge-as-plain') ||
      rest.includes('--rebuild-plain-no-heading') ||
      rest.includes('--rebuild-badge-overlay')
    ) {
      if (!theme) {
        console.error(
          'Укажите тему, например: npm run pins -- religious-easter-coloring-pages --rebuild-plain-no-heading',
        );
        process.exit(1);
      }
      const slugsArg = rest.find((arg) => arg.startsWith('--slugs='))?.slice('--slugs='.length);
      const slugs = slugsArg
        ? slugsArg
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : undefined;
      const plainOpts = {
        slugs,
        showThemeHeading: rest.includes('--with-theme-heading'),
      };
      if (rest.includes('--rebuild-badge-overlay')) {
        const badgeArg = rest.find((arg) => arg.startsWith('--badge='))?.slice('--badge='.length);
        await rebuildBadgeSinglesFromOverlay(theme, { slugs, badgeId: badgeArg || 'default' });
      } else if (rest.includes('--rebuild-plain-no-heading')) {
        await rebuildPlainSingles(theme, plainOpts);
      } else {
        await rebuildBadgeSinglesAsPlain(theme, plainOpts);
      }
      return;
    }
    const modeArg = rest.find((arg) => arg.startsWith('--mode='))?.slice('--mode='.length);
    const keywords = rest.find((arg) => arg.startsWith('--keywords='))?.slice('--keywords='.length) ?? '';
    const keywordsFile = rest.find((arg) => arg.startsWith('--keywords-file='))?.slice('--keywords-file='.length);
    const slugsArg = rest.find((arg) => arg.startsWith('--slugs='))?.slice('--slugs='.length);
    const slugs = slugsArg
      ? slugsArg
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
      : undefined;
    const mode =
      modeArg === 'collection' || modeArg === 'single' || modeArg === 'both' ? modeArg : 'both';
    if (rest.includes('--copy-only')) {
      await writePinCopyOnly({
        theme,
        mode,
        keywords,
        keywordsFile,
        overwrite: rest.includes('--overwrite'),
      });
      return;
    }
    const accentArg = rest.find((arg) => arg.startsWith('--accent='))?.slice('--accent='.length);
    const headingArg = rest.find((arg) => arg.startsWith('--heading='))?.slice('--heading='.length);
    const bundleArg = rest.find((arg) => arg.startsWith('--bundle='))?.slice('--bundle='.length);
    const collectionBundles =
      bundleArg === 'classic' || bundleArg === 'overlay' || bundleArg === 'both' || bundleArg === 'quad'
        ? bundleArg
        : 'classic';
    const outlineColorArg = rest.find((arg) => arg.startsWith('--outline-color='))?.slice('--outline-color='.length);
    const badgeArg = rest.find((arg) => arg.startsWith('--badge='))?.slice('--badge='.length);
    const overlayColorArg = rest
      .find((arg) => arg.startsWith('--overlay-color='))
      ?.slice('--overlay-color='.length);
    const overlayColor =
      overlayColorArg === 'random' ||
      overlayColorArg === 'blue' ||
      overlayColorArg === 'red' ||
      overlayColorArg === 'green' ||
      overlayColorArg === 'yellow'
        ? overlayColorArg
        : 'random';
    const singleArg = rest.find((arg) => arg.startsWith('--single='))?.slice('--single='.length);
    const singleStyle = singleArg === 'badge' || singleArg === 'both' || singleArg === 'plain' ? singleArg : 'plain';
    await buildPins({
      theme,
      mode,
      writeCopy: rest.includes('--copy'),
      keywords,
      keywordsFile,
      slugs,
      removeOld: rest.includes('--remove-old'),
      heading: headingArg || undefined,
      accent: accentArg && /^#[0-9a-fA-F]{6}$/i.test(accentArg) ? accentArg : undefined,
      collectionBundles,
      overlayColor,
      quadOutline: rest.includes('--outline'),
      quadOutlineColor: outlineColorArg,
      rebuildClassic: rest.includes('--rebuild-classic'),
      singleStyle,
      badgeId: badgeArg || 'default',
    });
    return;
  }
  if (command === 'redraw') {
    const theme = rest.find((arg) => !arg.startsWith('--'));
    const agesArg = rest.find((arg) => arg.startsWith('--ages='))?.slice('--ages='.length);
    const ages = agesArg
      ? agesArg
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
      : undefined;
    await redraw(theme, ages);
    return;
  }
  if (command === 'cards') {
    const sub = rest.find((arg) => !arg.startsWith('--'));
    const target = rest.filter((arg) => !arg.startsWith('--'))[1];
    if (sub === 'produce') {
      if (!target) {
        console.log(help);
        process.exit(1);
      }
      const briefPath = path.isAbsolute(target) ? target : path.join(factoryRoot, target);
      const only = rest.find((arg) => arg.startsWith('--only='))?.slice('--only='.length);
      await produceCards(
        briefPath,
        rest.includes('--dry-run'),
        only ? only.split(',').map((s) => s.trim()) : undefined,
      );
      return;
    }
    if (sub === 'text') {
      if (!target) {
        console.log(help);
        process.exit(1);
      }
      const only = rest.find((arg) => arg.startsWith('--only='))?.slice('--only='.length);
      await overlayCardText(target, only ? only.split(',').map((s) => s.trim()) : undefined);
      return;
    }
    if (sub === 'layout') {
      if (!target) {
        console.log(help);
        process.exit(1);
      }
      const perArg = rest.find((arg) => arg.startsWith('--per-page='))?.slice('--per-page='.length);
      const perPage = perArg === '6' ? 6 : 4;
      await layoutCardSheets(target, perPage);
      return;
    }
    console.log(help);
    process.exit(1);
  }
  if (command === 'color-videos') {
    const line = rest.find((arg) => arg.startsWith('--line='))?.slice('--line='.length);
    if (!line) {
      console.log(help);
      process.exit(1);
    }
    const color = rest.find((arg) => arg.startsWith('--color='))?.slice('--color='.length);
    const outDir = rest.find((arg) => arg.startsWith('--out='))?.slice('--out='.length);
    const secondsArg = rest.find((arg) => arg.startsWith('--seconds='))?.slice('--seconds='.length);
    const orderArg = rest.find((arg) => arg.startsWith('--order='))?.slice('--order='.length);
    const order = orderArg === 'down' || orderArg === 'size' ? orderArg : 'diagonal';
    const sizeArg = rest.find((arg) => arg.startsWith('--size='))?.slice('--size='.length);
    const audio = rest.find((arg) => arg.startsWith('--audio='))?.slice('--audio='.length);
    const background = rest.find((arg) => arg.startsWith('--bg='))?.slice('--bg='.length);
    await renderColorVideos({
      lineDir: line,
      colorDir: color,
      outDir,
      seconds: secondsArg ? Number(secondsArg) : 10,
      order,
      size: sizeArg === 'story' ? 'story' : 'pin',
      audioPath: audio,
      backgroundPath: background,
    });
    return;
  }
  if (command === 'produce') {
    const brief = rest.find((arg) => !arg.startsWith('--'));
    if (!brief) {
      console.log(help);
      process.exit(1);
    }
    const briefPath = path.isAbsolute(brief) ? brief : path.join(factoryRoot, brief);
    await produce(briefPath, rest.includes('--dry-run'));
    return;
  }
  if (command === 'kdp') {
    const fromPdf = rest.find((arg) => arg.startsWith('--from-pdf='))?.slice('--from-pdf='.length);
    const frontCover = rest.find((arg) => arg.startsWith('--front-cover='))?.slice('--front-cover='.length);
    const backCover = rest.find((arg) => arg.startsWith('--back-cover='))?.slice('--back-cover='.length);
    const outFile = rest.find((arg) => arg.startsWith('--out='))?.slice('--out='.length);
    if (fromPdf) {
      await buildDownloadPdfFromKdp({
        pdfFile: fromPdf,
        frontCover,
        backCover,
        outFile,
      });
      return;
    }
    const folder = rest.find((arg) => arg.startsWith('--folder='))?.slice('--folder='.length);
    const title = rest.find((arg) => arg.startsWith('--title='))?.slice('--title='.length);
    if (!folder || !title) {
      console.log(help);
      process.exit(1);
    }
    const download = rest.includes('--download');
    const blankBacks = download ? false : !rest.includes('--no-blanks');
    await buildKdpBook({
      folder,
      title,
      subtitle: rest.find((arg) => arg.startsWith('--subtitle='))?.slice('--subtitle='.length),
      author: rest.find((arg) => arg.startsWith('--author='))?.slice('--author='.length),
      copyright: rest.find((arg) => arg.startsWith('--copyright='))?.slice('--copyright='.length),
      outFile,
      blankBacks,
      padEvenPages: download ? false : !rest.includes('--no-blanks'),
      frontMatter: download
        ? rest.includes('--front-matter')
        : !rest.includes('--no-front'),
      captions: !rest.includes('--no-captions'),
      frontCover,
      backCover,
      encodePreset: download || !blankBacks ? 'download' : undefined,
    });
    return;
  }
  console.log(help);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
