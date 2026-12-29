"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  FiCheckCircle,
  FiChevronLeft,
  FiChevronRight,
  FiImage,
  FiRefreshCcw,
} from "react-icons/fi";

export type PostQueuePreviewItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  imageCount: number;
  postText: string;
  status: "active" | "upcoming" | "processing" | "confirmed";
};

type PostQueueContactOption = {
  id: string;
  text: string;
};

type PostQueueReviewPanelProps = {
  leftItem: PostQueuePreviewItem | null;
  rightItem: PostQueuePreviewItem | null;
  leftHeading: string;
  rightHeading: string;
  currentIndex: number;
  totalCount: number;
  confirmedCount: number;
  activeContactLabel: string;
  cycleContactLabels: string[];
  activeCycleIndex: number;
  selectedContactCount: number;
  contactOptions: PostQueueContactOption[];
  selectedContactIds: string[];
  contactRepeatCounts: Record<string, number>;
  isContactSettingsExpanded: boolean;
  onToggleContactSettings: () => void;
  onContactToggle: (contactId: string, isChecked: boolean) => void;
  onRepeatCountChange: (contactId: string, nextCount: number) => void;
  canNavigatePrevious: boolean;
  canNavigateNext: boolean;
  onNavigate: (direction: -1 | 1) => void;
  isProcessing: boolean;
  prefersReducedMotion: boolean;
};

const cardFrameClassName =
  "relative flex h-full min-h-[520px] min-w-0 flex-col overflow-hidden rounded-lg border p-3 transition-colors duration-200";

const cardStatusClassNames: Record<PostQueuePreviewItem["status"], string> = {
  active:
    "border-[#e6cf8b]/45 bg-[linear-gradient(155deg,rgba(230,207,139,0.09),rgba(8,20,30,0.96))]",
  upcoming: "border-white/15 bg-[linear-gradient(155deg,#102331,#07131d)]",
  processing:
    "border-cyan-300/75 bg-[linear-gradient(155deg,rgba(103,232,249,0.13),rgba(8,20,30,0.98))] shadow-[0_0_22px_rgba(103,232,249,0.11)]",
  confirmed:
    "border-emerald-300/80 bg-[linear-gradient(155deg,rgba(110,231,183,0.13),rgba(5,24,22,0.98))] shadow-[0_0_22px_rgba(52,211,153,0.12)]",
};

const cardBadgeClassNames: Record<PostQueuePreviewItem["status"], string> = {
  active: "border-[#e6cf8b]/35 bg-[#e6cf8b]/10 text-[#f1e5c2]",
  upcoming: "border-white/15 bg-white/[0.045] text-slate-300",
  processing: "border-cyan-200/45 bg-cyan-300/15 text-cyan-100",
  confirmed: "border-emerald-200/45 bg-emerald-300/15 text-emerald-100",
};

const getStatusDescription = (item: PostQueuePreviewItem): string => {
  switch (item.status) {
    case "confirmed":
      return "Đã xác nhận và hoàn tất bước này";
    case "processing":
      return "Đang copy nội dung và tải ảnh chính";
    case "active":
      return "Sẵn sàng xác nhận và tải ảnh";
    case "upcoming":
      return `Sẽ tải ${item.imageCount} ảnh chính khi tới lượt`;
    default:
      return "";
  }
};

function PostQueueProductCard({
  item,
  heading,
  isReducedMotion,
}: {
  item: PostQueuePreviewItem | null;
  heading: string;
  isReducedMotion: boolean;
}) {
  if (!item) {
    return (
      <article className={`${cardFrameClassName} items-center justify-center border-dashed border-white/15 bg-[#07131d]/70 text-center`}>
        <FiCheckCircle aria-hidden="true" className="h-8 w-8 text-emerald-200" />
        <h3 className="mt-3 text-xs font-black text-white">Không còn sản phẩm tiếp theo</h3>
        <p className="mt-1 text-[10px] text-slate-400">Danh sách đang ở sản phẩm cuối cùng.</p>
      </article>
    );
  }

  return (
    <article
      className={`${cardFrameClassName} ${cardStatusClassNames[item.status]}`}
      aria-label={`${heading}: ${item.name}`}
      aria-live={item.status === "processing" ? "polite" : undefined}
    >
      <header className="mb-2 flex min-w-0 items-center justify-between gap-1 border-b border-white/10 pb-2">
        <span className="min-w-0 truncate text-[9px] font-black tracking-[0.09em] text-white">
          {heading}
        </span>
        <span
          className={`shrink-0 rounded-md border px-1.5 py-1 text-[8px] font-black ${cardBadgeClassNames[item.status]}`}
        >
          {item.status === "confirmed"
            ? "DONE"
            : item.status === "processing"
              ? "PROCESSING"
              : item.status === "active"
                ? "CURRENT"
                : "NEXT"}
        </span>
      </header>

      <div className="mb-2 flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[9px] font-semibold text-[#e6cf8b]">
          {item.category}
        </span>
        <span className="max-w-[48%] truncate text-[8px] text-slate-400">
          {item.imageCount} ảnh chính
        </span>
      </div>

      <div className="flex h-[116px] w-full shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/10 bg-black/35">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt={item.name}
            width={1280}
            height={1280}
            loading="eager"
            decoding="async"
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-500">
            <FiImage aria-hidden="true" className="h-6 w-6" />
            <span className="text-[8px]">Chưa có ảnh</span>
          </div>
        )}
      </div>

      <h3 className="mt-2 line-clamp-2 break-words text-[10px] font-black leading-4 text-white">
        {item.name}
      </h3>
      <div className="mt-1 min-h-0 flex-1 overflow-hidden border-t border-white/[0.07] pt-1.5">
        <p
          className="overflow-hidden whitespace-pre-line break-words text-[9px] leading-[1.35rem] text-slate-200"
          style={{
            display: "-webkit-box",
            WebkitLineClamp: 8,
            WebkitBoxOrient: "vertical",
          }}
        >
          {item.postText || "Sản phẩm chưa có nội dung Post."}
        </p>
      </div>

      <footer className="mt-2 flex min-h-8 shrink-0 items-center border-t border-white/10 pt-2">
        <p className="line-clamp-2 text-[8px] font-semibold leading-3 text-slate-300">
          {getStatusDescription(item)}
        </p>
      </footer>

      <AnimatePresence>
        {item.status === "processing" ? (
          <motion.div
            key="post-queue-processing-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: isReducedMotion ? 0 : 0.18 }}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#03131c]/[0.86] px-3 text-center backdrop-blur-sm"
            role="status"
            aria-live="polite"
          >
            <motion.span
              animate={isReducedMotion ? undefined : { rotate: 360 }}
              transition={
                isReducedMotion
                  ? undefined
                  : { duration: 1.1, repeat: Infinity, ease: "linear" }
              }
              className="flex h-9 w-9 items-center justify-center rounded-full border border-cyan-200/35 bg-cyan-300/10 text-cyan-100"
            >
              <FiRefreshCcw aria-hidden="true" className="h-4 w-4" />
            </motion.span>
            <span className="text-[10px] font-black tracking-wide text-cyan-100">
              ĐANG COPY VÀ TẢI ẢNH
            </span>
            <div className="h-1 w-32 overflow-hidden rounded-full bg-white/10">
              <motion.div
                className="h-full w-1/2 rounded-full bg-cyan-200"
                initial={{ x: "-100%" }}
                animate={isReducedMotion ? undefined : { x: "200%" }}
                transition={
                  isReducedMotion
                    ? undefined
                    : { duration: 1.1, repeat: Infinity, ease: "linear" }
                }
              />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </article>
  );
}

export default function PostQueueReviewPanel({
  leftItem,
  rightItem,
  leftHeading,
  rightHeading,
  currentIndex,
  totalCount,
  confirmedCount,
  activeContactLabel,
  cycleContactLabels,
  activeCycleIndex,
  selectedContactCount,
  contactOptions,
  selectedContactIds,
  contactRepeatCounts,
  isContactSettingsExpanded,
  onToggleContactSettings,
  onContactToggle,
  onRepeatCountChange,
  canNavigatePrevious,
  canNavigateNext,
  onNavigate,
  isProcessing,
  prefersReducedMotion,
}: PostQueueReviewPanelProps) {
  const spreadKey = `${leftItem?.id ?? "empty"}:${rightItem?.id ?? "empty"}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 xl:p-3">
      <section className="shrink-0 rounded-lg border border-emerald-300/20 bg-emerald-300/[0.045] p-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="text-[10px] font-black text-emerald-100">
                Chu kỳ · Sắp copy liên hệ
              </h3>
              <span className="rounded-md border border-white/10 bg-black/20 px-2 py-0.5 text-[8px] font-semibold text-slate-300">
                {selectedContactCount > 0
                  ? `${selectedContactCount} liên hệ đã chọn`
                  : "Dùng liên hệ mặc định"}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-slate-300">
              Sẽ dùng: <span className="font-bold text-emerald-100">{activeContactLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleContactSettings}
            aria-expanded={isContactSettingsExpanded}
            className="min-h-8 shrink-0 rounded-md border border-emerald-200/25 bg-emerald-200/10 px-3 py-1.5 text-[9px] font-black text-emerald-100 transition hover:bg-emerald-200/20"
          >
            {isContactSettingsExpanded ? "Thu gọn" : "Chọn liên hệ"}
          </button>
        </div>

        <div className="mt-2 flex min-w-0 items-center gap-2 border-t border-emerald-200/10 pt-2">
          <span className="shrink-0 text-[8px] font-bold text-emerald-100/80">CHU KỲ</span>
          {cycleContactLabels.length > 0 ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-1.5">
              {cycleContactLabels.map((contactLabel, index) => (
                <span
                  key={`${contactLabel}-${index}`}
                  title={contactLabel}
                  className={`max-w-[280px] rounded-md border px-2 py-1 text-[9px] font-semibold leading-4 whitespace-normal break-words ${
                    index === activeCycleIndex
                      ? "border-emerald-200/45 bg-emerald-200/15 text-emerald-100"
                      : "border-white/10 bg-black/20 text-slate-300"
                  }`}
                >
                  {contactLabel}
                </span>
              ))}
            </div>
          ) : (
            <span className="min-w-0 truncate text-[8px] text-slate-400">
              Chưa chọn chu kỳ riêng; đang dùng liên hệ mặc định.
            </span>
          )}
        </div>

        {isContactSettingsExpanded ? (
          <div className="mt-2 max-h-32 overflow-y-auto border-t border-emerald-200/10 pt-2">
            <p className="mb-2 text-[9px] text-slate-400">
              Sau mỗi sản phẩm, tự chuyển sang liên hệ kế tiếp. Có thể đặt số lần lặp cho từng liên hệ.
            </p>
            {contactOptions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {contactOptions.map((option, index) => {
                  const isSelected = selectedContactIds.includes(option.id);
                  const repeatCount = contactRepeatCounts[option.id] ?? 1;

                  return (
                    <div
                      key={option.id}
                      className={`flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 ${
                        isSelected
                          ? "border-emerald-200/45 bg-emerald-200/10"
                          : "border-white/10 bg-black/20"
                      }`}
                    >
                      <label className="flex min-w-0 cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(event) => onContactToggle(option.id, event.currentTarget.checked)}
                          className="h-3.5 w-3.5 shrink-0 accent-emerald-300"
                        />
                        <span className="shrink-0 text-[9px] font-black text-emerald-100">
                          {index + 1}
                        </span>
                        <span className="max-w-[150px] truncate text-[9px] font-semibold text-slate-200">
                          {option.text.replace(/\s+/g, " ").trim() || `Liên hệ ${index + 1}`}
                        </span>
                      </label>
                      {isSelected ? (
                        <label className="flex shrink-0 items-center gap-1 text-[8px] text-slate-400">
                          Lặp
                          <input
                            type="number"
                            min={1}
                            max={99}
                            step={1}
                            value={repeatCount}
                            onChange={(event) => {
                              const parsedCount = Number(event.target.value);
                              const nextCount = Number.isFinite(parsedCount)
                                ? Math.min(99, Math.max(1, Math.round(parsedCount)))
                                : 1;
                              onRepeatCountChange(option.id, nextCount);
                            }}
                            className="w-10 rounded border border-white/10 bg-[#06111a] px-1 py-1 text-center text-[10px] font-bold text-white outline-none focus:border-emerald-300/50"
                            aria-label={`Số lần lặp liên tiếp của liên hệ ${index + 1}`}
                          />
                        </label>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[9px] text-amber-200">
                Chưa có liên hệ. Hãy thêm liên hệ trong phần Cài đặt.
              </p>
            )}
          </div>
        ) : null}
      </section>

      <div className="grid h-[min(68dvh,760px)] min-h-[520px] shrink-0 grid-cols-2 gap-3 overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={spreadKey}
            initial={
              prefersReducedMotion
                ? false
                : { opacity: 0, rotateY: 58, x: 14, scale: 0.985 }
            }
            animate={{ opacity: 1, rotateY: 0, x: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, rotateY: -58, x: -14, scale: 0.985 }
            }
            transition={{
              duration: prefersReducedMotion ? 0 : 0.42,
              ease: [0.22, 0.61, 0.36, 1],
            }}
            style={{
              transformOrigin: "left center",
              transformStyle: "preserve-3d",
              perspective: 1200,
              backfaceVisibility: "hidden",
            }}
            className="col-span-2 grid min-h-0 min-w-0 grid-cols-2 gap-3"
          >
            <PostQueueProductCard
              item={leftItem}
              heading={leftHeading}
              isReducedMotion={prefersReducedMotion}
            />
            <PostQueueProductCard
              item={rightItem}
              heading={rightHeading}
              isReducedMotion={prefersReducedMotion}
            />
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 pb-1">
        <button
          type="button"
          disabled={!canNavigatePrevious || isProcessing}
          onClick={() => onNavigate(-1)}
          className="flex min-h-8 items-center justify-center gap-1 rounded-md border border-white/15 bg-white/[0.045] px-3 py-1.5 text-[9px] font-bold text-white transition hover:border-[#e6cf8b]/45 hover:bg-[#e6cf8b]/10 disabled:cursor-not-allowed disabled:opacity-30"
          title="Sản phẩm trước"
          aria-label="Sản phẩm trước"
        >
          <FiChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
          Trước
        </button>
        <div className="min-w-0 text-center">
          <p className="text-[9px] font-black text-white">
            {currentIndex + 1} / {totalCount}
          </p>
          <p className="text-[8px] text-slate-400">{confirmedCount} sản phẩm đã xác nhận</p>
        </div>
        <button
          type="button"
          disabled={!canNavigateNext || isProcessing}
          onClick={() => onNavigate(1)}
          className="flex min-h-8 items-center justify-center gap-1 rounded-md border border-white/15 bg-white/[0.045] px-3 py-1.5 text-[9px] font-bold text-white transition hover:border-[#e6cf8b]/45 hover:bg-[#e6cf8b]/10 disabled:cursor-not-allowed disabled:opacity-30"
          title="Sản phẩm tiếp"
          aria-label="Sản phẩm tiếp"
        >
          Sau
          <FiChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
