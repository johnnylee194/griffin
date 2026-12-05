import React, { useEffect, useState, useMemo } from 'react';
import {
  MonthlyShareData,
  GeneratedShareImage,
  generateMonthlyShareImage,
  canNativeShareFile,
  canCopyImageToClipboard,
  downloadImageBlob,
} from '../utils/shareImage';

interface MonthlyShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: MonthlyShareData | null;
}

export const MonthlyShareModal: React.FC<MonthlyShareModalProps> = ({
  isOpen,
  onClose,
  data,
}) => {
  const [image, setImage] = useState<GeneratedShareImage | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const shareFile = useMemo(() => {
    if (!image) return null;
    try {
      return new File([image.blob], image.fileName, { type: 'image/png' });
    } catch {
      return null;
    }
  }, [image]);

  const supportsNativeShare = useMemo(
    () => (shareFile ? canNativeShareFile(shareFile) : false),
    [shareFile]
  );

  const supportsCopy = useMemo(() => canCopyImageToClipboard(), []);

  useEffect(() => {
    if (!isOpen || !data) {
      setImage(null);
      setError(null);
      setToast(null);
      return;
    }

    let cancelled = false;
    setGenerating(true);
    setError(null);

    generateMonthlyShareImage(data)
      .then((result) => {
        if (!cancelled) {
          setImage(result);
        }
      })
      .catch((err) => {
        console.error('Failed to generate share image:', err);
        if (!cancelled) {
          setError('生成分享图片失败，请重试');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setGenerating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, data]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  const handleNativeShare = async () => {
    if (!shareFile || !data) return;
    try {
      await navigator.share({
        files: [shareFile],
        title: `Griffin ${data.year}年${data.month}月利润战报`,
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast('系统分享失败，可尝试保存图片');
      }
    }
  };

  const handleDownload = () => {
    if (!image) return;
    downloadImageBlob(image.blob, image.fileName);
    showToast('图片已保存');
  };

  const handleCopy = async () => {
    if (!image || !supportsCopy) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': image.blob }),
      ]);
      showToast('已复制到剪贴板');
    } catch {
      showToast('复制失败，请长按或保存图片');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="分享月度利润战报"
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <h3 className="text-sm font-bold text-text">分享月度战报</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-full text-text-secondary hover:bg-gray-100 hover:text-text transition-colors text-lg leading-none"
            aria-label="关闭"
          >
            ×
          </button>
        </div>

        {/* Preview Area */}
        <div className="p-4 overflow-y-auto flex flex-col items-center bg-gray-50/70">
          {generating && (
            <div className="w-full aspect-[3/4] rounded-xl bg-gray-200 animate-pulse flex items-center justify-center text-xs text-text-light">
              正在生成战报图片...
            </div>
          )}

          {!generating && error && (
            <div className="w-full py-12 text-center space-y-3">
              <p className="text-xs text-accent-red">{error}</p>
              <button
                type="button"
                onClick={() => {
                  if (!data) return;
                  setGenerating(true);
                  setError(null);
                  generateMonthlyShareImage(data)
                    .then(setImage)
                    .catch(() => setError('生成分享图片失败，请重试'))
                    .finally(() => setGenerating(false));
                }}
                className="px-4 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-light transition-colors"
              >
                重新生成
              </button>
            </div>
          )}

          {!generating && image && (
            <>
              <img
                src={image.dataUrl}
                alt={`Griffin ${data?.year}年${data?.month}月利润战报`}
                className="w-full rounded-xl shadow-md border border-gray-100"
              />
              <p className="mt-2.5 text-[11px] text-text-light text-center">
                移动端可长按图片直接保存或转发给好友
              </p>
            </>
          )}

          {toast && (
            <div className="mt-2 px-3 py-1 rounded-full bg-bg-dark/85 text-white text-xs font-medium">
              {toast}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        {!generating && image && (
          <div className="px-4 py-3 bg-white border-t border-gray-100 flex items-center gap-2">
            {supportsNativeShare && (
              <button
                type="button"
                onClick={handleNativeShare}
                className="flex-1 py-2.5 px-3 rounded-xl bg-primary hover:bg-primary-light text-white text-xs font-semibold transition-colors shadow-sm"
              >
                系统分享
              </button>
            )}

            <button
              type="button"
              onClick={handleDownload}
              className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold transition-colors ${
                supportsNativeShare
                  ? 'bg-gray-100 hover:bg-gray-200 text-text'
                  : 'bg-primary hover:bg-primary-light text-white shadow-sm'
              }`}
            >
              保存图片
            </button>

            {supportsCopy && (
              <button
                type="button"
                onClick={handleCopy}
                className="py-2.5 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-text text-xs font-semibold transition-colors whitespace-nowrap"
              >
                复制图片
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
