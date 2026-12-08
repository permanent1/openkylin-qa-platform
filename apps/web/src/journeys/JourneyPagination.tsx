import { useLayoutEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const maximumRows = 7;
const rowHeight = 44;

export function useJourneyPagination(total: number) {
  const [section, setSection] = useState<HTMLElement | null>(null);
  const [pageSize, setPageSize] = useState(maximumRows);
  const [anchor, showItem] = useState(0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.floor(anchor / pageSize) + 1, pageCount);
  const start = (page - 1) * pageSize;
  const end = Math.min(total, start + pageSize);

  useLayoutEffect(() => {
    if (!section) return;
    const main = section.closest('main');
    const header = section.querySelector('thead');
    const footer = section.querySelector('nav');
    const scroller = section.querySelector<HTMLElement>('[data-journey-table-scroll]');
    function measure() {
      if (!section || !header || !footer || !scroller) return;
      // Measure from the table's original position, even while the user is editing farther down.
      const top = section.getBoundingClientRect().top + (main?.scrollTop ?? 0);
      const bottom = Math.min(window.innerHeight, main?.getBoundingClientRect().bottom ?? window.innerHeight);
      const chrome = header.getBoundingClientRect().height + footer.getBoundingClientRect().height
        + scroller.offsetHeight - scroller.clientHeight + 4;
      setPageSize(Math.max(1, Math.min(maximumRows, Math.floor((bottom - top - chrome) / rowHeight))));
    }
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [main, section.previousElementSibling, header, footer, scroller]) {
      if (element) observer.observe(element);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [section]);

  return { sectionRef: setSection, start, end, total, page, pageCount, showItem,
    previous: () => showItem(Math.max(0, start - pageSize)),
    next: () => showItem(Math.min((pageCount - 1) * pageSize, start + pageSize)) };
}

export type JourneyPagination = ReturnType<typeof useJourneyPagination>;

type PageNavigation = Pick<JourneyPagination, 'start' | 'end' | 'total' | 'page' | 'pageCount' | 'previous' | 'next'>;

export function PageControls({ pagination, label }: { pagination: PageNavigation; label: string }) {
  const { start, end, total, page, pageCount, previous, next } = pagination;
  const button = 'inline-flex shrink-0 items-center gap-0.5 rounded-sm border border-[#DCDCDC] bg-white px-1.5 py-1 text-[#44566D] hover:bg-[#F2F6FF] disabled:opacity-45';
  return <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[#E7E7E7] bg-white px-3 py-2 text-xs text-[#5E6D82]">
    <span className="tabular-nums">{total ? `第 ${start + 1}–${end} 条，共 ${total} 条` : '共 0 条'}</span>
    <div className="flex items-center gap-2">
      <button type="button" className={button} onClick={previous} disabled={page === 1}>
        <ChevronLeft className="size-3.5" aria-hidden="true" />上一页
      </button>
      <span aria-live="polite" className="shrink-0 tabular-nums">第 {page} / {pageCount} 页</span>
      <button type="button" className={button} onClick={next} disabled={page === pageCount}>
        下一页<ChevronRight className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  </nav>;
}

export function JourneyPageControls({ pagination }: { pagination: JourneyPagination }) {
  return <PageControls pagination={pagination} label="旅程分页" />;
}
