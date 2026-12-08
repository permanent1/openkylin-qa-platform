import { useState } from 'react';

const pageSize = 7;

export function useTaskPagination(total: number, expandedIndex: number, closeDetails: () => void) {
  const [requestedPage, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = expandedIndex >= 0 ? Math.floor(expandedIndex / pageSize) + 1 : Math.min(requestedPage, pageCount);
  const start = (page - 1) * pageSize;
  const end = Math.min(total, start + pageSize);

  function navigate(target: number) {
    closeDetails();
    setPage(target);
  }

  return { start, end, total, page, pageCount, setPage, reset: () => navigate(1),
    previous: () => navigate(page - 1), next: () => navigate(page + 1) };
}
