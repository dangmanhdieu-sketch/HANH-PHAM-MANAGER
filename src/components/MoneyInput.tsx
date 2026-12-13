import React, { useLayoutEffect, useRef } from 'react';
import { formatMoneyInput } from '../utils/format';

type MoneyInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number;
  onValueChange: (value: number) => void;
};

/**
 * Ô nhập tiền hiển thị dấu chấm hàng nghìn (1.500.000) trong lúc gõ nhưng
 * luôn trả về số nguyên không âm. Giá trị 0 hiển thị ô trống để không sinh
 * số 0 thừa phía trước (VD "0500000").
 */
export const MoneyInput: React.FC<MoneyInputProps> = ({ value, onValueChange, readOnly, ...rest }) => {
  const ref = useRef<HTMLInputElement>(null);
  // Số chữ số đứng trước con trỏ, để giữ đúng vị trí con trỏ sau khi chèn dấu chấm.
  const digitsBeforeCaret = useRef<number | null>(null);
  const display = value > 0 ? formatMoneyInput(value) : '';

  useLayoutEffect(() => {
    const el = ref.current;
    const target = digitsBeforeCaret.current;
    if (!el || target === null || document.activeElement !== el) return;
    digitsBeforeCaret.current = null;
    let pos = 0;
    let seen = 0;
    while (pos < display.length && seen < target) {
      if (/\d/.test(display[pos])) seen += 1;
      pos += 1;
    }
    el.setSelectionRange(pos, pos);
  }, [display]);

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      readOnly={readOnly}
      value={display}
      onChange={(e) => {
        if (readOnly) return;
        const raw = e.target.value;
        const caret = e.target.selectionStart ?? raw.length;
        const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
        // Trừ đi các số 0 đầu đã bị bỏ khi tính lại vị trí con trỏ.
        const removedZeros = raw.replace(/\D/g, '').length - digits.length;
        digitsBeforeCaret.current = Math.max(0, raw.slice(0, caret).replace(/\D/g, '').length - removedZeros);
        onValueChange(digits ? Number(digits) : 0);
      }}
    />
  );
};
