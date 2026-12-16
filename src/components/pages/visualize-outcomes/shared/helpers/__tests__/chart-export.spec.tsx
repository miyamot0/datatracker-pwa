import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildChartSvg, saveChartImage, svgToPngDataUrl } from '../chart-export';

const SVG_NS = 'http://www.w3.org/2000/svg';

function createChartRoot() {
  const root = document.createElement('div');
  root.style.width = '300px';
  root.style.height = '200px';
  root.style.position = 'relative';
  root.innerHTML = `
    <svg class="recharts-surface" width="300" height="160" viewBox="0 0 300 160">
      <circle cx="20" cy="20" r="5" fill="#ff0000" />
    </svg>
    <ul class="recharts-default-legend" style="position: absolute; top: 170px; left: 0; margin: 0; padding: 0; list-style: none;">
      <li class="recharts-legend-item" style="display: inline-block;">
        <svg width="14" height="14" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="#00ff00" /></svg>
        <span class="recharts-legend-item-text">A &amp; B</span>
      </li>
    </ul>`;
  document.body.appendChild(root);
  return root;
}

function parseSvg(svg: string) {
  return new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
}

describe('buildChartSvg', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = createChartRoot();
  });

  afterEach(() => {
    root.remove();
    vi.restoreAllMocks();
  });

  it('returns null when the container has no chart surface', () => {
    const empty = document.createElement('div');
    expect(buildChartSvg(empty)).toBeNull();
  });

  it('strips keyboard focus attributes from the chart groups', () => {
    root.querySelector('svg.recharts-surface')!.setAttribute('tabindex', '0');
    root.querySelector('svg.recharts-surface')!.setAttribute('role', 'application');
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('tabindex', '-1');
    group.setAttribute('role', 'img');
    root.querySelector('svg.recharts-surface')!.appendChild(group);

    const doc = parseSvg(buildChartSvg(root)!.svg);

    expect(doc.querySelector('[tabindex]')).toBeNull();
    expect(doc.querySelector('[role]')).toBeNull();
  });

  it('produces a standalone svg sized to the container with a white background', () => {
    const result = buildChartSvg(root);

    expect(result).not.toBeNull();
    expect(result!.width).toBe(300);
    expect(result!.height).toBe(200);

    const doc = parseSvg(result!.svg);
    expect(doc.namespaceURI).toBe(SVG_NS);
    expect(doc.getAttribute('width')).toBe('300');
    expect(doc.getAttribute('height')).toBe('200');
    expect(doc.getAttribute('viewBox')).toBe('0 0 300 200');

    const background = doc.querySelector('rect');
    expect(background?.getAttribute('fill')).toBe('#ffffff');
  });

  it('includes the chart markup with inlined styles', () => {
    const doc = parseSvg(buildChartSvg(root)!.svg);

    const circles = doc.querySelectorAll('circle');
    expect(circles.length).toBeGreaterThanOrEqual(1);
    expect(circles[0].getAttribute('style')).toContain('fill');
  });

  it('renders legend labels as escaped text nodes', () => {
    const doc = parseSvg(buildChartSvg(root)!.svg);

    const label = Array.from(doc.querySelectorAll('text')).find((node) => node.textContent === 'A & B');
    expect(label).toBeDefined();
    expect(label!.getAttribute('dominant-baseline')).toBe('central');
  });

  it('includes legend icons as nested svg elements', () => {
    const doc = parseSvg(buildChartSvg(root)!.svg);

    const nested = Array.from(doc.querySelectorAll('svg')).filter((node) => node !== (doc as Element));
    expect(nested.length).toBe(2);
  });

  it('exports unnamed dashed aim line legend glyphs', () => {
    root.querySelector('.recharts-default-legend')!.insertAdjacentHTML(
      'beforeend',
      '<li class="recharts-legend-item"><svg width="16" height="16" viewBox="0 0 32 32"><line x1="0" x2="32" y1="16" y2="16" stroke="#ff0000" stroke-dasharray="2 3"/></svg><span class="recharts-legend-item-text"></span></li>',
    );
    const doc = parseSvg(buildChartSvg(root)!.svg);
    const line = doc.querySelector('line');
    expect(line?.getAttribute('stroke')).toBe('#ff0000');
    expect(line?.getAttribute('stroke-dasharray')).toBe('2 3');
  });
});

describe('svgToPngDataUrl', () => {
  it('skips legend items that have no icon or label', () => {
    const root = createChartRoot();
    root
      .querySelector('.recharts-default-legend')!
      .insertAdjacentHTML('beforeend', '<li class="recharts-legend-item"><span>Plain</span></li>');

    const doc = parseSvg(buildChartSvg(root)!.svg);
    root.remove();

    expect(doc.querySelectorAll('text')).toHaveLength(1);
    expect(doc.textContent).not.toContain('Plain');
  });

  it('rejects when the canvas has no 2d context', async () => {
    const root = createChartRoot();
    const chart = buildChartSvg(root)!;
    root.remove();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null as never);

    try {
      await expect(svgToPngDataUrl(chart)).rejects.toThrow('Canvas 2D context is unavailable');
    } finally {
      getContext.mockRestore();
    }
  });

  it('rejects when the svg cannot be decoded as an image', async () => {
    await expect(svgToPngDataUrl({ svg: 'not an svg', width: 10, height: 10 })).rejects.toThrow(
      'Failed to rasterize chart SVG',
    );
  });

  it('rasterizes the svg to a png at the requested scale', async () => {
    const root = createChartRoot();
    const chart = buildChartSvg(root)!;
    root.remove();

    const dataUrl = await svgToPngDataUrl(chart, 2);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    expect(image.naturalWidth).toBe(600);
    expect(image.naturalHeight).toBe(400);
  });
});

describe('saveChartImage', () => {
  let root: HTMLElement;
  let downloads: { href: string; download: string }[];

  beforeEach(() => {
    root = createChartRoot();
    downloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ href: this.href, download: this.download });
    });
  });

  afterEach(() => {
    root.remove();
    vi.restoreAllMocks();
  });

  it('downloads an svg file built from the chart', async () => {
    await saveChartImage(root, 'svg', 'figure.svg');

    expect(downloads).toHaveLength(1);
    expect(downloads[0].download).toBe('figure.svg');
    expect(downloads[0].href.startsWith('blob:')).toBe(true);

    const text = await (await fetch(downloads[0].href)).text();
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('downloads a png file rasterized from the same chart', async () => {
    await saveChartImage(root, 'png', 'figure.png');

    expect(downloads).toHaveLength(1);
    expect(downloads[0].download).toBe('figure.png');
    expect(downloads[0].href.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('does nothing when the chart surface is missing', async () => {
    await saveChartImage(document.createElement('div'), 'png', 'figure.png');

    expect(downloads).toHaveLength(0);
  });

  it('does nothing when the container is missing', async () => {
    await saveChartImage(null, 'svg', 'figure.svg');

    expect(downloads).toHaveLength(0);
  });
});
