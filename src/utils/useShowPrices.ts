import { useEffect, useState } from 'react';
import { api } from '../api';
import { DEFAULT_SHOW_TASK_PRICES, type ShowTaskPrice } from './showPricing';

// Bảng giá tiền show lấy từ máy chủ, dùng chung cho mọi form trong tab hiện tại.
// Khi Admin lưu bảng giá mới, các form đang mở được cập nhật ngay.
const EVENT = 'hanhpham-show-prices-changed';
let cached: ShowTaskPrice[] | null = null;
let pending: Promise<ShowTaskPrice[]> | null = null;

const fetchShowPrices = () => {
  if (!pending) {
    pending = api.system
      .getShowPrices()
      .then((list) => {
        cached = list;
        window.dispatchEvent(new Event(EVENT));
        return list;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
};

export const setCachedShowPrices = (list: ShowTaskPrice[]) => {
  cached = list;
  window.dispatchEvent(new Event(EVENT));
};

// `active`: tải lại bảng giá mỗi lần form được mở.
export const useShowPrices = (active = true) => {
  const [prices, setPrices] = useState<ShowTaskPrice[]>(() => cached || [...DEFAULT_SHOW_TASK_PRICES]);
  const [loaded, setLoaded] = useState(Boolean(cached));

  useEffect(() => {
    const sync = () => {
      if (cached) {
        setPrices(cached);
        setLoaded(true);
      }
    };
    window.addEventListener(EVENT, sync);
    sync();
    return () => window.removeEventListener(EVENT, sync);
  }, []);

  useEffect(() => {
    if (!active) return;
    // Luôn tải lại khi mở form để thấy giá mới nhất Admin vừa đổi trên máy khác.
    fetchShowPrices().catch((err) => console.error('Không tải được bảng giá tiền show:', err));
  }, [active]);

  return { prices, loaded };
};
