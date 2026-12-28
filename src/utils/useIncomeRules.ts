import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { IncomeRule } from './incomeRules';

// Tải lại mỗi lần form được mở, để luôn thấy giá mới nhất Admin vừa đổi.
// Không có bảng dự phòng trong máy: thà báo lỗi còn hơn hiện giá cũ.
export const useIncomeRules = (active: boolean) => {
  const [rules, setRules] = useState<IncomeRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    setError(null);
    api.system.getIncomeRules()
      .then((table) => { if (!stale) setRules(table.rules); })
      .catch((err) => { if (!stale) setError(err?.message || 'Không tải được bảng giá công việc.'); });
    return () => { stale = true; };
  }, [active, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { rules, error, retry };
};
