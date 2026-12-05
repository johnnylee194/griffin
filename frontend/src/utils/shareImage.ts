import { DailyCumulativeStat } from '../components/MonthlyCumulativeChart';

export interface MonthlyShareOverall {
  totalIncome: number;
  totalExpense: number;
  profit: number;
  totalGames: number;
  winGames: number;
  loseGames: number;
  winRate: number;
}

export interface MonthlyShareData {
  year: number;
  month: number;
  locationName?: string;
  overall: MonthlyShareOverall;
  dailyCumulative: DailyCumulativeStat[];
}

export interface GeneratedShareImage {
  blob: Blob;
  dataUrl: string;
  fileName: string;
}

const COLORS = {
  primary: '#4285F4',
  primaryDark: '#1967D2',
  primaryBg: '#EEF4FF',
  red: '#EA4335',
  green: '#34A853',
  yellow: '#FBBC04',
  text: '#202124',
  textSecondary: '#5F6368',
  textLight: '#80868B',
  textMuted: '#9AA0A6',
  border: '#ECEFF1',
  divider: '#F1F3F4',
  surface: '#F8F9FA',
  white: '#FFFFFF',
};

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif';

export function formatShareProfit(amount: number): string {
  const sign = amount >= 0 ? '+' : '';
  return `${sign}${amount.toLocaleString()}`;
}

export function getCutoffDateLabel(dailyCumulative: DailyCumulativeStat[]): string | null {
  for (let i = dailyCumulative.length - 1; i >= 0; i--) {
    if (dailyCumulative[i].cumulativeProfit !== null) {
      const parts = dailyCumulative[i].date.split('-');
      if (parts.length === 3) {
        return `截至 ${parts[1]}月${parts[2]}日`;
      }
    }
  }
  return null;
}

export function getShareFileName(year: number, month: number): string {
  const mm = String(month).padStart(2, '0');
  return `griffin-${year}-${mm}.png`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Draws the Griffin logo vector directly from public/griffin-logo.svg (viewBox 0 0 200 200)
 * to avoid async SVG loading or canvas tainting issues across mobile browsers.
 */
function drawGriffinLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const scale = size / 200;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Top blue
  ctx.beginPath();
  ctx.moveTo(100, 20);
  ctx.bezierCurveTo(140, 20, 180, 40, 180, 80);
  ctx.lineTo(180, 90);
  ctx.bezierCurveTo(180, 100, 170, 110, 160, 110);
  ctx.lineTo(40, 110);
  ctx.bezierCurveTo(30, 110, 20, 100, 20, 90);
  ctx.lineTo(20, 80);
  ctx.bezierCurveTo(20, 40, 60, 20, 100, 20);
  ctx.closePath();
  ctx.fillStyle = COLORS.primary;
  ctx.fill();

  // Center yellow
  ctx.beginPath();
  ctx.arc(100, 120, 35, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.yellow;
  ctx.fill();

  // Left red
  ctx.beginPath();
  ctx.moveTo(30, 115);
  ctx.lineTo(50, 180);
  ctx.bezierCurveTo(52, 188, 60, 192, 68, 188);
  ctx.lineTo(85, 178);
  ctx.bezierCurveTo(90, 175, 92, 168, 90, 162);
  ctx.lineTo(70, 120);
  ctx.bezierCurveTo(68, 115, 62, 112, 57, 114);
  ctx.lineTo(35, 120);
  ctx.bezierCurveTo(32, 121, 30, 118, 30, 115);
  ctx.closePath();
  ctx.fillStyle = COLORS.red;
  ctx.fill();

  // Right green
  ctx.beginPath();
  ctx.moveTo(170, 115);
  ctx.lineTo(150, 180);
  ctx.bezierCurveTo(148, 188, 140, 192, 132, 188);
  ctx.lineTo(115, 178);
  ctx.bezierCurveTo(110, 175, 108, 168, 110, 162);
  ctx.lineTo(130, 120);
  ctx.bezierCurveTo(132, 115, 138, 112, 143, 114);
  ctx.lineTo(165, 120);
  ctx.bezierCurveTo(168, 121, 170, 118, 170, 115);
  ctx.closePath();
  ctx.fillStyle = COLORS.green;
  ctx.fill();

  ctx.restore();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

function drawTrendChart(
  ctx: CanvasRenderingContext2D,
  dailyCumulative: DailyCumulativeStat[],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  // Chart container
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 14);
  ctx.fillStyle = '#FCFDFE';
  ctx.fill();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const padLeft = 16;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 26;
  const plotX = boxX + padLeft;
  const plotY = boxY + padTop;
  const plotW = boxW - padLeft - padRight;
  const plotH = boxH - padTop - padBottom;

  const validPoints = dailyCumulative
    .map((d, idx) => ({ idx, val: d.cumulativeProfit }))
    .filter((item): item is { idx: number; val: number } => item.val !== null);

  let minVal = 0;
  let maxVal = 0;
  if (validPoints.length > 0) {
    const values = validPoints.map((p) => p.val);
    minVal = Math.min(0, ...values);
    maxVal = Math.max(0, ...values);
    if (minVal === 0 && maxVal === 0) {
      minVal = -100;
      maxVal = 100;
    } else {
      const range = maxVal - minVal;
      minVal -= range * 0.12;
      maxVal += range * 0.12;
    }
  } else {
    minVal = -100;
    maxVal = 100;
  }

  const yRange = maxVal - minVal;
  const getY = (val: number) => plotY + plotH - ((val - minVal) / yRange) * plotH;
  const totalDays = dailyCumulative.length;
  const getX = (index: number) => {
    if (totalDays <= 1) return plotX + plotW / 2;
    return plotX + (index / (totalDays - 1)) * plotW;
  };

  const zeroY = getY(0);

  // Zero line
  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([4, 4]);
  ctx.moveTo(plotX, zeroY);
  ctx.lineTo(plotX + plotW, zeroY);
  ctx.strokeStyle = '#D1D5DB';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  if (validPoints.length > 0) {
    const zeroRatio = Math.max(0, Math.min(1, (zeroY - plotY) / plotH));

    const createSplitGradient = () => {
      const grad = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
      grad.addColorStop(0, COLORS.red);
      grad.addColorStop(zeroRatio, COLORS.red);
      grad.addColorStop(zeroRatio, COLORS.green);
      grad.addColorStop(1, COLORS.green);
      return grad;
    };

    // Area fill
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(getX(validPoints[0].idx), getY(validPoints[0].val));
    for (let i = 1; i < validPoints.length; i++) {
      ctx.lineTo(getX(validPoints[i].idx), getY(validPoints[i].val));
    }
    ctx.lineTo(getX(validPoints[validPoints.length - 1].idx), zeroY);
    ctx.lineTo(getX(validPoints[0].idx), zeroY);
    ctx.closePath();
    ctx.fillStyle = createSplitGradient();
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.restore();

    // Line stroke
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(getX(validPoints[0].idx), getY(validPoints[0].val));
    for (let i = 1; i < validPoints.length; i++) {
      ctx.lineTo(getX(validPoints[i].idx), getY(validPoints[i].val));
    }
    ctx.strokeStyle = createSplitGradient();
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // Latest point dot
    const lastPoint = validPoints[validPoints.length - 1];
    const lastX = getX(lastPoint.idx);
    const lastY = getY(lastPoint.val);
    ctx.save();
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = lastPoint.val >= 0 ? COLORS.red : COLORS.green;
    ctx.fill();
    ctx.strokeStyle = COLORS.white;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // X-axis date labels
  if (totalDays > 0) {
    ctx.save();
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.textMuted;
    ctx.textBaseline = 'alphabetic';
    const labelY = boxY + boxH - 8;

    ctx.textAlign = 'left';
    ctx.fillText('1日', getX(0), labelY);

    if (totalDays > 9) {
      ctx.textAlign = 'center';
      ctx.fillText('10日', getX(9), labelY);
    }
    if (totalDays > 19) {
      ctx.textAlign = 'center';
      ctx.fillText('20日', getX(19), labelY);
    }

    ctx.textAlign = 'right';
    ctx.fillText(`${totalDays}日`, getX(totalDays - 1), labelY);
    ctx.restore();
  }
}

export async function generateMonthlyShareImage(
  data: MonthlyShareData
): Promise<GeneratedShareImage> {
  const width = 420;
  const height = 560;
  const scale = 3;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is not available');
  }

  ctx.scale(scale, scale);

  // 1. Subtle light gradient backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#EDF4FF');
  bgGrad.addColorStop(0.5, '#F8F9FA');
  bgGrad.addColorStop(1, '#EFF4F8');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Decorative soft glow
  const glow = ctx.createRadialGradient(width - 40, 40, 10, width - 40, 40, 180);
  glow.addColorStop(0, 'rgba(66, 133, 244, 0.12)');
  glow.addColorStop(1, 'rgba(66, 133, 244, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 2. Main white card with soft elevation shadow
  const cardX = 20;
  const cardY = 20;
  const cardW = width - 40;
  const cardH = height - 40;

  ctx.save();
  ctx.shadowColor = 'rgba(32, 33, 36, 0.08)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 22);
  ctx.fillStyle = COLORS.white;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 22);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.9)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 3. Card Header: Griffin Logo + Brand + Month & Location tags
  const innerX = cardX + 22;
  const innerRight = cardX + cardW - 22;

  drawGriffinLogo(ctx, innerX, cardY + 22, 30);

  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.primary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Griffin', innerX + 38, cardY + 21);

  ctx.font = `500 10px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textLight;
  ctx.fillText('月度利润战报', innerX + 38, cardY + 41);

  // Right pills: Month + Location
  const monthLabel = `${data.year}年${data.month}月`;
  ctx.font = `600 12px ${FONT_FAMILY}`;
  const monthTextW = ctx.measureText(monthLabel).width;
  const monthPillW = monthTextW + 18;
  const monthPillH = 24;
  const monthPillX = innerRight - monthPillW;
  const monthPillY = cardY + 20;

  drawRoundedRect(ctx, monthPillX, monthPillY, monthPillW, monthPillH, 12);
  ctx.fillStyle = COLORS.primaryBg;
  ctx.fill();

  ctx.fillStyle = COLORS.primaryDark;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(monthLabel, monthPillX + monthPillW / 2, monthPillY + monthPillH / 2 + 0.5);

  const locationText = data.locationName || '全部地点';
  ctx.font = `500 10px ${FONT_FAMILY}`;
  const displayLocation = truncateText(ctx, locationText, 120);
  ctx.fillStyle = COLORS.textLight;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(displayLocation, innerRight - 2, monthPillY + monthPillH + 5);

  // Header divider
  ctx.beginPath();
  ctx.moveTo(innerX, cardY + 70);
  ctx.lineTo(innerRight, cardY + 70);
  ctx.strokeStyle = COLORS.divider;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 4. Hero Profit Section
  const centerX = width / 2;

  ctx.font = `600 11px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textLight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('月度总利润', centerX, cardY + 90);

  const profitText = formatShareProfit(data.overall.profit);
  const profitFontSize = profitText.length > 10 ? 36 : profitText.length > 8 ? 40 : 46;
  ctx.font = `800 ${profitFontSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = data.overall.profit >= 0 ? COLORS.red : COLORS.green;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(profitText, centerX, cardY + 136);

  // Games & Win Rate pill
  const statsSummary = `共 ${data.overall.totalGames} 场   |   胜率 ${data.overall.winRate}%`;
  ctx.font = `500 12px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textSecondary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(statsSummary, centerX, cardY + 170);

  // 5. Win / Loss Summary Strip
  const stripX = innerX;
  const stripY = cardY + 198;
  const stripW = innerRight - innerX;
  const stripH = 62;

  drawRoundedRect(ctx, stripX, stripY, stripW, stripH, 14);
  ctx.fillStyle = COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const leftColX = stripX + stripW * 0.25;
  const rightColX = stripX + stripW * 0.75;

  // Total Win
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.red;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`+${data.overall.totalIncome.toLocaleString()}`, leftColX, stripY + 12);

  ctx.font = `500 10px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textLight;
  ctx.fillText('总赢', leftColX, stripY + 37);

  // Vertical divider
  ctx.beginPath();
  ctx.moveTo(centerX, stripY + 16);
  ctx.lineTo(centerX, stripY + stripH - 16);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Total Loss
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.green;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`-${data.overall.totalExpense.toLocaleString()}`, rightColX, stripY + 12);

  ctx.font = `500 10px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textLight;
  ctx.fillText('总输', rightColX, stripY + 37);

  // 6. Daily Cumulative Trend Chart
  const chartHeaderY = stripY + stripH + 22;
  ctx.font = `600 12px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textSecondary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('每日累计趋势', innerX, chartHeaderY);

  const cutoffLabel = getCutoffDateLabel(data.dailyCumulative);
  if (cutoffLabel) {
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.textLight;
    ctx.textAlign = 'right';
    ctx.fillText(cutoffLabel, innerRight, chartHeaderY + 1);
  }

  const chartBoxY = chartHeaderY + 22;
  const chartBoxH = 152;
  drawTrendChart(ctx, data.dailyCumulative, innerX, chartBoxY, stripW, chartBoxH);

  // 7. Footer
  const footerDividerY = cardY + cardH - 44;
  ctx.beginPath();
  ctx.moveTo(innerX, footerDividerY);
  ctx.lineTo(innerRight, footerDividerY);
  ctx.strokeStyle = COLORS.divider;
  ctx.lineWidth = 1;
  ctx.stroke();

  const footerTextY = footerDividerY + 16;
  ctx.font = `500 10px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.textMuted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Guard your fortune. Hunt your victory.', innerX, footerTextY);

  ctx.textAlign = 'right';
  ctx.fillText(cutoffLabel || `${data.year}年${data.month}月`, innerRight, footerTextY);

  // Export PNG Blob & Data URL
  const fileName = getShareFileName(data.year, data.month);
  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error('Failed to export share image blob'));
      }
    }, 'image/png');
  });

  return { blob, dataUrl, fileName };
}

export function canNativeShareFile(file: File): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function canCopyImageToClipboard(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

export function downloadImageBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
