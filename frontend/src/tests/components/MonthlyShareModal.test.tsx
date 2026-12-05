import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MonthlyShareModal } from '../../components/MonthlyShareModal';
import * as shareImageUtils from '../../utils/shareImage';

const sampleData: shareImageUtils.MonthlyShareData = {
  year: 2026,
  month: 12,
  overall: {
    totalIncome: 3000,
    totalExpense: 1000,
    profit: 2000,
    totalGames: 10,
    winGames: 6,
    loseGames: 4,
    winRate: 60,
  },
  dailyCumulative: [
    { date: '2026-12-01', dailyProfit: 2000, gameCount: 10, cumulativeProfit: 2000 },
  ],
};

describe('MonthlyShareModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('does not render when closed', () => {
    const { container } = render(
      <MonthlyShareModal isOpen={false} onClose={vi.fn()} data={sampleData} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('generates and previews image, and triggers download on click', async () => {
    const fakeBlob = new Blob(['fake'], { type: 'image/png' });
    vi.spyOn(shareImageUtils, 'generateMonthlyShareImage').mockResolvedValue({
      blob: fakeBlob,
      dataUrl: 'data:image/png;base64,AAA',
      fileName: 'griffin-2026-12.png',
    });
    const downloadSpy = vi
      .spyOn(shareImageUtils, 'downloadImageBlob')
      .mockImplementation(() => {});

    const onClose = vi.fn();
    render(<MonthlyShareModal isOpen={true} onClose={onClose} data={sampleData} />);

    const img = await screen.findByAltText('Griffin 2026年12月利润战报');
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AAA');

    const saveBtn = screen.getByText('保存图片');
    fireEvent.click(saveBtn);
    expect(downloadSpy).toHaveBeenCalledWith(fakeBlob, 'griffin-2026-12.png');

    const closeBtn = screen.getByLabelText('关闭');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows error state and allows retry when generation fails', async () => {
    const genSpy = vi
      .spyOn(shareImageUtils, 'generateMonthlyShareImage')
      .mockRejectedValueOnce(new Error('canvas error'))
      .mockResolvedValueOnce({
        blob: new Blob(['ok'], { type: 'image/png' }),
        dataUrl: 'data:image/png;base64,BBB',
        fileName: 'griffin-2026-12.png',
      });

    render(<MonthlyShareModal isOpen={true} onClose={vi.fn()} data={sampleData} />);

    await screen.findByText('生成分享图片失败，请重试');
    fireEvent.click(screen.getByText('重新生成'));

    await waitFor(() => {
      expect(screen.getByAltText('Griffin 2026年12月利润战报')).toBeTruthy();
    });
    expect(genSpy).toHaveBeenCalledTimes(2);
  });
});
