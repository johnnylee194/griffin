import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  formatShareProfit,
  getCutoffDateLabel,
  getShareFileName,
  generateMonthlyShareImage,
  MonthlyShareData,
} from '../../utils/shareImage';

describe('shareImage utils', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats profit with sign and thousand separators', () => {
    expect(formatShareProfit(12500)).toBe('+12,500');
    expect(formatShareProfit(0)).toBe('+0');
    expect(formatShareProfit(-3400)).toBe('-3,400');
  });

  it('extracts cutoff date label from last valid daily cumulative entry', () => {
    expect(
      getCutoffDateLabel([
        { date: '2026-12-01', dailyProfit: 200, gameCount: 1, cumulativeProfit: 200 },
        { date: '2026-12-02', dailyProfit: -50, gameCount: 1, cumulativeProfit: 150 },
        { date: '2026-12-03', dailyProfit: 0, gameCount: 0, cumulativeProfit: null },
      ])
    ).toBe('截至 12月02日');

    expect(
      getCutoffDateLabel([
        { date: '2026-12-01', dailyProfit: 0, gameCount: 0, cumulativeProfit: null },
      ])
    ).toBeNull();
  });

  it('builds padded PNG file name', () => {
    expect(getShareFileName(2026, 3)).toBe('griffin-2026-03.png');
    expect(getShareFileName(2026, 12)).toBe('griffin-2026-12.png');
  });

  it('renders monthly share image to PNG blob and dataUrl', async () => {
    const gradientMock = { addColorStop: vi.fn() };
    const ctxMock = {
      scale: vi.fn(),
      createLinearGradient: vi.fn(() => gradientMock),
      createRadialGradient: vi.fn(() => gradientMock),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      translate: vi.fn(),
      setLineDash: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      lineCap: 'butt',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      globalAlpha: 1,
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    };

    const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctxMock as unknown as CanvasRenderingContext2D
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,ZmFrZQ=='
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(fakeBlob);
    });

    const sampleData: MonthlyShareData = {
      year: 2026,
      month: 12,
      locationName: '老友棋牌室',
      overall: {
        totalIncome: 5200,
        totalExpense: 1800,
        profit: 3400,
        totalGames: 12,
        winGames: 8,
        loseGames: 4,
        winRate: 66.7,
      },
      dailyCumulative: [
        { date: '2026-12-01', dailyProfit: 1200, gameCount: 3, cumulativeProfit: 1200 },
        { date: '2026-12-02', dailyProfit: 2200, gameCount: 4, cumulativeProfit: 3400 },
        { date: '2026-12-03', dailyProfit: 0, gameCount: 0, cumulativeProfit: null },
      ],
    };

    const result = await generateMonthlyShareImage(sampleData);

    expect(result.fileName).toBe('griffin-2026-12.png');
    expect(result.dataUrl).toBe('data:image/png;base64,ZmFrZQ==');
    expect(result.blob).toBe(fakeBlob);
    expect(ctxMock.fillText).toHaveBeenCalledWith('+3,400', expect.any(Number), expect.any(Number));
    expect(ctxMock.fillText).toHaveBeenCalledWith('2026年12月', expect.any(Number), expect.any(Number));
    expect(ctxMock.fillText).toHaveBeenCalledWith('老友棋牌室', expect.any(Number), expect.any(Number));
  });
});
