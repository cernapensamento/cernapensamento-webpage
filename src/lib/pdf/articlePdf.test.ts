import { describe, it, expect, vi } from 'vitest';
import { buildArticlePdf, formatMathText } from './articlePdf';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';
import sharp from 'sharp';

describe('formatMathText', () => {
  it('formats delimiters and comparisons', () => {
    expect(formatMathText('\\vert{}E_d\\vert{} &lt; 1')).toBe('|E_d| < 1');
    expect(formatMathText('IMg &lt; P')).toBe('IMg < P');
    expect(formatMathText('P &gt; CMg')).toBe('P > CMg');
    expect(formatMathText('P = IMg = CMg')).toBe('P = IMg = CMg');
    expect(formatMathText('P_m>P_c')).toBe('P_m > P_c');
    expect(formatMathText('P_{máx} &lt; P_e')).toBe('P_(máx) < P_e');
  });

  it('preserves nested subscript and superscript groups', () => {
    expect(formatMathText('x^{n_{i}+1}')).toBe('x^(n_(i)+1)');
    expect(formatMathText('x_{n^{i}+1}')).toBe('x_(n^(i)+1)');
    expect(formatMathText('x^{n_{i_{j}}+1}')).toBe('x^(n_(i_(j))+1)');
  });

  it('formats fractions and nested fractions with Greek letters and operators', () => {
    const formula1 =
      'E_d = \\frac{\\% \\Delta Q}{\\% \\Delta P} = \\frac{\\frac{dQ}{Q}}{\\frac{dP}{P}} = \\frac{dQ}{dP} \\cdot \\frac{P}{Q}';
    const formatted1 = formatMathText(formula1);
    expect(formatted1).toContain('(% delta Q) / (% delta P)');
    expect(formatted1).toContain('(dQ / Q) / (dP / P)');
    expect(formatted1).toContain('dQ / dP · P / Q');

    const formula2 =
      'IMg = \\frac{\\Delta IT}{\\Delta Q} = \\frac{IT_n - IT_{n-1}}{Q_n - Q_{n-1}}';
    const formatted2 = formatMathText(formula2);
    expect(formatted2).toContain('(delta IT) / (delta Q)');
    expect(formatted2).toContain('(IT_n - IT_(n-1)) / (Q_n - Q_(n-1))');
  });

  it('formats symbols, roots, and common algebra functions', () => {
    expect(formatMathText('\\sqrt{x^2 + y^2}')).toBe('sqrt(x^2 + y^2)');
    expect(formatMathText('\\sqrt{x^{2} + y^{2}}')).toBe('sqrt(x^(2) + y^(2))');
    expect(formatMathText('\\sqrt{\\frac{a}{b}}')).toBe('sqrt(a / b)');
    expect(formatMathText('\\sqrt[3]{8}')).toBe('root_3(8)');
    expect(formatMathText('a \\pm b \\times c \\approx d')).toBe('a ± b × c ~ d');
    expect(formatMathText('x \\le y \\ge z \\ne w')).toBe('x <= y >= z != w');
  });
});

describe('buildArticlePdf Typesetting', () => {
  it('preserves spaces around bold and italic tags without merging words', async () => {
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');

    const html = `
      <p>Siendo Ed la <strong>elasticidad del precio de la demanda</strong>, que se calcula como...</p>
      <p>En 1962, el economista austriaco Murray Rothbard publica <em>Man, Economy and State </em>(1962/2009)<em> </em>una obra de más de 1500 páginas, que pretendió actualizar la monumental <em>La</em> <em>Acción humana </em>de Mises.</p>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo de proba',
        subtitle: 'Subtítulo',
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: ['Filosofía'],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      expect(pdfBytes).toBeInstanceOf(Uint8Array);
      expect(pdfBytes.length).toBeGreaterThan(1000);

      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);

      const drawnStrings = drawTextSpy.mock.calls.map((c) => c[0]);
      // Verify adjacent words across bold and italic transitions were not merged
      expect(drawnStrings.some((s) => s.includes('laelasticidad'))).toBe(false);
      expect(drawnStrings.some((s) => s.includes('humanade'))).toBe(false);
      expect(drawnStrings.some((s) => s.includes('publicaMan'))).toBe(false);

      // Verify words are rendered with space tokens between them
      const laIdx = drawnStrings.indexOf('la');
      const elastIdx = drawnStrings.indexOf('elasticidad');
      expect(laIdx).toBeGreaterThan(-1);
      expect(elastIdx).toBe(laIdx + 2);
      expect(drawnStrings[laIdx + 1]).toBe(' ');

      const humanaIdx = drawnStrings.indexOf('humana');
      const deIdx = drawnStrings.indexOf('de', humanaIdx);
      expect(humanaIdx).toBeGreaterThan(-1);
      expect(deIdx).toBe(humanaIdx + 2);
      expect(drawnStrings[humanaIdx + 1]).toBe(' ');
    } finally {
      drawTextSpy.mockRestore();
    }
  });

  it('renders block-math and inline-math nodes without dropping formulas', async () => {
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');

    const html = `
      <p>Condición de equilibrio:</p>
      <div data-latex="\\vert{}E_d\\vert{} &lt; 1" data-type="block-math"></div>
      <p>Fórmula inline: <span data-type="inline-math" data-latex="E = mc^2">$E = mc^2$</span> no texto.</p>
      <div data-latex="E_d = \\frac{\\% \\Delta Q}{\\% \\Delta P}" data-type="block-math"></div>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo de fórmulas',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      expect(pdfBytes).toBeInstanceOf(Uint8Array);
      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);

      const drawnStrings = drawTextSpy.mock.calls.map((c) => c[0]);
      // Verify math nodes were rendered into formatted tokens on the PDF
      expect(drawnStrings).toContain('|E_d|');
      expect(drawnStrings).toContain('mc^2');
      expect(drawnStrings).toContain('delta');
      expect(drawnStrings).toContain('E_d');
    } finally {
      drawTextSpy.mockRestore();
    }
  });

  it('successfully embeds WebP cover images by converting them for pdf-lib', async () => {
    const webpBuffer = await sharp({
      create: {
        width: 10,
        height: 10,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 1 },
      },
    })
      .webp()
      .toBuffer();

    const originalFetch = global.fetch;
    const fetchSpy = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('cover.webp')) {
        return new Response(webpBuffer, {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        });
      }
      return new Response(null, { status: 404 });
    });
    global.fetch = fetchSpy;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con portada WebP',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: 'https://example.com/cover.webp',
        html: '<p>Contido do artigo con imaxe.</p>',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      expect(fetchSpy).toHaveBeenCalledWith('https://example.com/cover.webp', expect.anything());
      expect(pdfBytes).toBeInstanceOf(Uint8Array);

      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);

      // Verify the image was converted and embedded as an Image XObject stream in the PDF
      const imageObjects = doc.context.enumerateIndirectObjects().filter(([, obj]) => {
        return obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image');
      });
      expect(imageObjects.length).toBe(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('renders an editorial table of contents block in the PDF only when showIndex is true', async () => {
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');
    const html = '<h1>Primeira Sección</h1><p>Corpo inicial.</p><h2>Subsección</h2><p>Detalle.</p>';

    try {
      await buildArticlePdf({
        title: 'Artigo con Índice',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        showIndex: true,
        indexLabel: 'Índice de Contidos',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const withIndexStrings = drawTextSpy.mock.calls.map((c) => c[0]);
      expect(withIndexStrings).toContain('ÍNDICE DE CONTIDOS');
      expect(withIndexStrings).toContain('1.');
      expect(withIndexStrings).toContain('1.1.');

      drawTextSpy.mockClear();

      await buildArticlePdf({
        title: 'Artigo sen Índice',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        showIndex: false,
        indexLabel: 'Índice de Contidos',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const withoutIndexStrings = drawTextSpy.mock.calls.map((c) => c[0]);
      expect(withoutIndexStrings).not.toContain('ÍNDICE DE CONTIDOS');
    } finally {
      drawTextSpy.mockRestore();
    }
  });

  it('typesets coverImageCaption beneath the cover image in muted italic style and preserves spacing when absent', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 20,
        height: 10,
        channels: 4,
        background: { r: 20, g: 40, b: 80, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('cover-caption.png')) {
        return new Response(pngBuffer, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response(null, { status: 404 });
    });

    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');
    const drawImageSpy = vi.spyOn(PDFPage.prototype, 'drawImage');

    try {
      await buildArticlePdf({
        title: 'Artigo con pé de foto',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: ['Cultura'],
        coverImageUrl: 'https://example.com/cover-caption.png',
        coverImageCaption: 'Arquivo histórico de Compostela',
        html: '<p>Parágrafo inicial.</p>',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const imageCall = drawImageSpy.mock.calls[0];
      expect(imageCall).toBeDefined();
      const coverBottomY = imageCall[1]?.y ?? 0;

      const captionCall = drawTextSpy.mock.calls.find(([text]) => text === 'Arquivo');
      expect(captionCall).toBeDefined();
      const captionOpts = captionCall?.[1];
      expect(captionOpts?.size).toBe(8.5);
      expect(captionOpts?.font?.name).toMatch(/Italic/i);
      expect(captionOpts?.y ?? 0).toBeLessThan(coverBottomY);

      const drawnWithCaption = drawTextSpy.mock.calls.map(([text]) => text);
      expect(drawnWithCaption).toContain('Compostela');
      const tagWithCaptionY = drawTextSpy.mock.calls.find(([text]) => text === '#CULTURA')?.[1]?.y ?? 0;

      // Without caption: cover spacing remains unchanged (tag sits higher than with caption)
      drawTextSpy.mockClear();
      drawImageSpy.mockClear();

      await buildArticlePdf({
        title: 'Artigo con pé de foto',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: ['Cultura'],
        coverImageUrl: 'https://example.com/cover-caption.png',
        coverImageCaption: null,
        html: '<p>Parágrafo inicial.</p>',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const drawnWithoutCaption = drawTextSpy.mock.calls.map(([text]) => text);
      expect(drawnWithoutCaption).not.toContain('Arquivo');
      const tagWithoutCaptionY = drawTextSpy.mock.calls.find(([text]) => text === '#CULTURA')?.[1]?.y ?? 0;
      expect(tagWithoutCaptionY).toBeGreaterThan(tagWithCaptionY);

      // Without coverImageUrl: caption is never drawn
      drawTextSpy.mockClear();

      await buildArticlePdf({
        title: 'Artigo sen portada',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        coverImageCaption: 'Caption orfo',
        html: '<p>Parágrafo inicial.</p>',
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      expect(drawTextSpy.mock.calls.map(([text]) => text)).not.toContain('Caption');
    } finally {
      global.fetch = originalFetch;
      drawTextSpy.mockRestore();
      drawImageSpy.mockRestore();
    }
  });
});

interface ExtractedUriAnnotation {
  pageIndex: number;
  uri: string;
  rect: [number, number, number, number];
}

function extractUriAnnotations(doc: PDFDocument): ExtractedUriAnnotation[] {
  const results: ExtractedUriAnnotation[] = [];

  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) return;

    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (!annot) continue;
      if (annot.get(PDFName.of('Subtype')) !== PDFName.of('Link')) continue;

      const action = annot.lookupMaybe(PDFName.of('A'), PDFDict);
      if (!action || action.get(PDFName.of('S')) !== PDFName.of('URI')) continue;

      const uriObj = action.lookupMaybe(PDFName.of('URI'), PDFString);
      const rectObj = annot.lookupMaybe(PDFName.of('Rect'), PDFArray);
      if (!uriObj || !rectObj || rectObj.size() !== 4) continue;

      const rect = [0, 1, 2, 3].map((idx) => {
        const num = rectObj.lookupMaybe(idx, PDFNumber);
        return num ? num.asNumber() : NaN;
      }) as [number, number, number, number];

      results.push({
        pageIndex,
        uri: uriObj.decodeText(),
        rect,
      });
    }
  });

  return results;
}

describe('buildArticlePdf Hyperlinks', () => {
  it('emits clickable URI annotations and underlines for http, https, and mailto links in paragraphs', async () => {
    const drawLineSpy = vi.spyOn(PDFPage.prototype, 'drawLine');
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');

    const html = `
      <p>
        Visita <a href="https://rae.es/diccionario">o dicionario da RAE</a>,
        consulta <a href="http://example.org/arquivo">o arquivo</a> ou escribe a
        <a href="mailto:redaccion@cernapensamento.org">redacción</a>.
      </p>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con ligazóns',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      const annotations = extractUriAnnotations(doc);

      expect(annotations.map((a) => a.uri)).toEqual([
        'https://rae.es/diccionario',
        'http://example.org/arquivo',
        'mailto:redaccion@cernapensamento.org',
      ]);

      for (const annot of annotations) {
        const [x1, y1, x2, y2] = annot.rect;
        expect(x2).toBeGreaterThan(x1);
        expect(y2).toBeGreaterThan(y1);

        // Verify a subtle underline was drawn matching the linked span's horizontal bounds
        const matchingUnderline = drawLineSpy.mock.calls.some(([opts]) => {
          return (
            Math.abs(opts.start.x - x1) < 0.5 &&
            Math.abs(opts.end.x - x2) < 0.5 &&
            opts.start.y === opts.end.y &&
            opts.start.y >= y1 &&
            opts.start.y <= y2
          );
        });
        expect(matchingUnderline).toBe(true);
      }

      // Verify the bounding box of "redacción" starts at the exact x of the drawn text
      const redaccionCall = drawTextSpy.mock.calls.find(([text]) => text === 'redacción');
      expect(redaccionCall).toBeDefined();
      const mailtoAnnot = annotations.find((a) => a.uri === 'mailto:redaccion@cernapensamento.org');
      expect(mailtoAnnot).toBeDefined();
      expect(mailtoAnnot!.rect[0]).toBeCloseTo(redaccionCall![1]!.x!, 2);
    } finally {
      drawLineSpy.mockRestore();
      drawTextSpy.mockRestore();
    }
  });

  it('preserves clickable URI annotations in headings, lists, blockquotes, and inline figure captions', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 20,
        height: 10,
        channels: 4,
        background: { r: 200, g: 200, b: 200, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response(pngBuffer, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    );

    const html = `
      <h2>Sección con <a href="https://heading.example/doc">ligazón no título</a></h2>
      <ul>
        <li>Elemento de lista con <a href="https://list.example/item">referencia <strong>en grosa</strong></a></li>
      </ul>
      <blockquote>
        <p>Cita con <a href="http://quote.example/source">fonte citada</a>.</p>
      </blockquote>
      <figure>
        <img src="https://example.com/figure.png" alt="Figura de proba" />
        <figcaption>Arquivo fotográfico de <a href="https://caption.example/archive">Museo Galego</a>.</figcaption>
      </figure>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo multi-contexto',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      const annotations = extractUriAnnotations(doc);

      expect(annotations.map((a) => a.uri)).toEqual([
        'https://heading.example/doc',
        'https://list.example/item',
        'http://quote.example/source',
        'https://caption.example/archive',
      ]);

      for (const annot of annotations) {
        const [x1, y1, x2, y2] = annot.rect;
        expect(x2).toBeGreaterThan(x1);
        expect(y2).toBeGreaterThan(y1);
      }
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('ignores relative, fragment-only, empty, and unsafe links without emitting broken annotations', async () => {
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');

    const html = `
      <p>
        <a href="/gl/articulo/outro">Ligazón relativa</a>,
        <a href="#seccion-1">Sección interna</a>,
        <a href="javascript:alert(1)">Script perigoso</a>,
        <a href="data:text/html,hi">Data URI</a>,
        <a href="blob:https://example.org/id">Blob URI</a>,
        <a href="vbscript:msgbox(1)">VBScript</a>,
        <a href="">Baleira</a>,
        <a>Sen href</a>.
      </p>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con ligazóns non enlazables',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      const annotations = extractUriAnnotations(doc);
      expect(annotations).toEqual([]);

      // Visible anchor text is still rendered cleanly
      const renderedText = drawTextSpy.mock.calls.map(([text]) => text).join('');
      expect(renderedText).toContain('Ligazón relativa');
      expect(renderedText).toContain('Sección interna');
      expect(renderedText).toContain('Script perigoso');
    } finally {
      drawTextSpy.mockRestore();
    }
  });

  it('emits per-line URI annotations and underlines when links wrap across lines and page boundaries', async () => {
    const drawLineSpy = vi.spyOn(PDFPage.prototype, 'drawLine');

    const fillerParagraphs = Array.from(
      { length: 14 },
      (_, idx) =>
        `<p>Parágrafo de recheo número ${idx + 1} cun texto suficientemente longo para ocupar dúas liñas completas no documento PDF de Cerna Pensamento e achegar o fluxo ao final da primeira páxina.</p>`
    ).join('\n');

    const wrappedUrl = 'https://example.org/ensaio-longo/artículo';
    const longLinkedText =
      'Este é un texto de ligazón deliberadamente moi longo que debe dividirse en varias liñas consecutivas e continuar limpamente a través do salto de páxina mantendo subliñado e anotación clicable en cada segmento renderizado do documento editorial, engadindo máis palabras para garantir que atravesa exactamente o límite inferior da primeira páxina e continúa na segunda páxina sen perder o enlace.';

    const html = `
      ${fillerParagraphs}
      <p>Antes da ligazón: <a href="${wrappedUrl}">${longLinkedText}</a> Fin do parágrafo.</p>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con ligazón multilínea',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);

      const annotations = extractUriAnnotations(doc);
      // Should span multiple lines (at least 3 wrapped lines)
      expect(annotations.length).toBeGreaterThanOrEqual(3);

      // Non-ASCII URL should be cleanly percent-encoded for PDF URI action
      for (const annot of annotations) {
        expect(annot.uri).toBe('https://example.org/ensaio-longo/art%C3%ADculo');
        const [x1, y1, x2, y2] = annot.rect;
        expect(x2).toBeGreaterThan(x1);
        expect(y2).toBeGreaterThan(y1);

        const hasUnderline = drawLineSpy.mock.calls.some(([opts]) => {
          return (
            Math.abs(opts.start.x - x1) < 0.5 &&
            Math.abs(opts.end.x - x2) < 0.5 &&
            opts.start.y === opts.end.y &&
            opts.start.y >= y1 &&
            opts.start.y <= y2
          );
        });
        expect(hasUnderline).toBe(true);
      }

      // Link should span across the page boundary onto both page 0 and page 1
      const page0Annots = annotations.filter((a) => a.pageIndex === 0);
      const page1Annots = annotations.filter((a) => a.pageIndex === 1);
      expect(page0Annots.length).toBeGreaterThan(0);
      expect(page1Annots.length).toBeGreaterThan(0);
      expect(page0Annots.length + page1Annots.length).toBe(annotations.length);

      for (const pageGroup of [page0Annots, page1Annots]) {
        for (let i = 1; i < pageGroup.length; i++) {
          expect(pageGroup[i].rect[1]).toBeLessThan(pageGroup[i - 1].rect[1]);
        }
      }
    } finally {
      drawLineSpy.mockRestore();
    }
  });

  it('percent-encodes PDF literal string delimiters in URI annotations to prevent corruption and JavaScript injection', async () => {
    const payloads = [
      {
        raw: 'https://example.org/a(b',
        expected: 'https://example.org/a%28b',
        label: 'Paréntese sen pechar',
      },
      {
        raw: 'https://example.org/)/S/JavaScript/JS(app.alert(1))%',
        expected: 'https://example.org/%29/S/JavaScript/JS%28app.alert%281%29%29%',
        label: 'Intento de inxección',
      },
      {
        raw: 'https://example.org/path?q=a\\b',
        expected: 'https://example.org/path?q=a%5Cb',
        label: 'Barra invertida',
      },
    ];

    for (const payload of payloads) {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con delimitadores PDF en ligazóns',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html: `<p><a href="${payload.raw}">${payload.label}</a></p>`,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);

      const linkActions: { subtype: unknown; uri: string | undefined; hasJsKey: boolean }[] = [];
      for (const page of doc.getPages()) {
        const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
        if (!annots) continue;
        for (let i = 0; i < annots.size(); i++) {
          const annot = annots.lookupMaybe(i, PDFDict);
          if (!annot || annot.get(PDFName.of('Subtype')) !== PDFName.of('Link')) continue;
          const action = annot.lookupMaybe(PDFName.of('A'), PDFDict);
          expect(action).toBeDefined();
          linkActions.push({
            subtype: action!.get(PDFName.of('S')),
            uri: action!.lookupMaybe(PDFName.of('URI'), PDFString)?.decodeText(),
            hasJsKey:
              action!.has(PDFName.of('JS')) ||
              action!.has(PDFName.of('JavaScript')) ||
              action!.get(PDFName.of('S')) === PDFName.of('JavaScript'),
          });
        }
      }

      expect(linkActions).toHaveLength(1);
      expect(linkActions[0].subtype).toBe(PDFName.of('URI'));
      expect(linkActions[0].hasJsKey).toBe(false);
      expect(linkActions[0].uri).toBe(payload.expected);

      // Ensure no indirect object anywhere in the reloaded PDF contains /JavaScript or /JS keys
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFDict) {
          expect(obj.has(PDFName.of('JS'))).toBe(false);
          expect(obj.has(PDFName.of('JavaScript'))).toBe(false);
          expect(obj.get(PDFName.of('S'))).not.toBe(PDFName.of('JavaScript'));
        }
      }
    }
  });

  it('preserves existing valid percent escapes when encoding non-ASCII mailto URLs', async () => {
    const html = `
      <p>
        Escribe a
        <a href="mailto:info@example.org?subject=Información%20adicional">información adicional</a>
        ou sobre
        <a href="mailto:info@example.org?subject=100%_éxito%20total">éxito</a>.
      </p>
    `;

    const pdfBytes = await buildArticlePdf({
      title: 'Artigo con mailto Unicode',
      subtitle: null,
      typeLabel: 'Ensaio',
      authorName: 'Autor Proba',
      date: '28 de outubro de 2026',
      tags: [],
      coverImageUrl: null,
      html,
      siteName: 'Cerna Pensamento',
      siteUrl: 'https://cernapensamento.org',
    });

    const doc = await PDFDocument.load(pdfBytes);
    const annotations = extractUriAnnotations(doc);

    expect(annotations.map((a) => a.uri)).toEqual([
      'mailto:info@example.org?subject=Informaci%C3%B3n%20adicional',
      'mailto:info@example.org?subject=100%25_%C3%A9xito%20total',
    ]);
    expect(annotations[0].uri).not.toContain('%2520');
    expect(new URL(annotations[0].uri).searchParams.get('subject')).toBe('Información adicional');
    expect(new URL(annotations[1].uri).searchParams.get('subject')).toBe('100%_éxito total');
  });

  it('preserves clickable URI annotations and inline flow for bare links inside blockquotes', async () => {
    const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');
    const drawLineSpy = vi.spyOn(PDFPage.prototype, 'drawLine');

    const html = `
      <blockquote><a href="https://example.org/quote-source">Direct quote link</a></blockquote>
      <blockquote>Segundo <a href="https://example.org/mixed-quote">a fonte citada</a>, o texto continúa na mesma liña.</blockquote>
    `;

    try {
      const pdfBytes = await buildArticlePdf({
        title: 'Artigo con cita directa',
        subtitle: null,
        typeLabel: 'Ensaio',
        authorName: 'Autor Proba',
        date: '28 de outubro de 2026',
        tags: [],
        coverImageUrl: null,
        html,
        siteName: 'Cerna Pensamento',
        siteUrl: 'https://cernapensamento.org',
      });

      const doc = await PDFDocument.load(pdfBytes);
      const annotations = extractUriAnnotations(doc);

      expect(annotations.map((a) => a.uri)).toEqual([
        'https://example.org/quote-source',
        'https://example.org/mixed-quote',
      ]);

      for (const annot of annotations) {
        const [x1, y1, x2, y2] = annot.rect;
        expect(x2).toBeGreaterThan(x1);
        expect(y2).toBeGreaterThan(y1);

        const matchingUnderline = drawLineSpy.mock.calls.some(([opts]) => {
          return (
            Math.abs(opts.start.x - x1) < 0.5 &&
            Math.abs(opts.end.x - x2) < 0.5 &&
            opts.start.y === opts.end.y &&
            opts.start.y >= y1 &&
            opts.start.y <= y2
          );
        });
        expect(matchingUnderline).toBe(true);
      }

      // Bare quote text + link should remain on the same line in italic style (not split into separate paragraphs)
      const directCall = drawTextSpy.mock.calls.find(([text]) => text === 'Direct');
      expect(directCall).toBeDefined();
      expect(directCall?.[1]?.font?.name).toMatch(/Italic/i);

      const segundoCall = drawTextSpy.mock.calls.find(([text]) => text === 'Segundo');
      const fonteCall = drawTextSpy.mock.calls.find(([text]) => text === 'fonte');
      const continuaCall = drawTextSpy.mock.calls.find(([text]) => text === 'continúa');
      expect(segundoCall).toBeDefined();
      expect(fonteCall).toBeDefined();
      expect(continuaCall).toBeDefined();
      expect(segundoCall?.[1]?.font?.name).toMatch(/Italic/i);
      expect(fonteCall?.[1]?.font?.name).toMatch(/Italic/i);
      expect(fonteCall?.[1]?.y).toBe(segundoCall?.[1]?.y);
      expect(continuaCall?.[1]?.y).toBe(segundoCall?.[1]?.y);
    } finally {
      drawTextSpy.mockRestore();
      drawLineSpy.mockRestore();
    }
  });
});
