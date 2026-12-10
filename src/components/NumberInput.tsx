import React, { useEffect, useState } from 'react';
import { parseNumberDraft, settleNumberDraft } from '../utils/userSettings';

interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  integer?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * Numeric field the user can empty and retype freely: what they type stays as
 * text, only complete values in range reach `onChange`, and on blur the text
 * settles to the clamped value (or the last valid one when left empty).
 */
export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onChange,
  min,
  max,
  integer = false,
  className,
  'aria-label': ariaLabel,
}) => {
  const limits = { min, max, integer };
  const [draft, setDraft] = useState(() => String(value));

  // A value set from outside (import, modal reopened) replaces the text,
  // unless the text already says the same number.
  useEffect(() => {
    setDraft((current) => (parseNumberDraft(current, { min, max, integer }) === value ? current : String(value)));
  }, [value, min, max, integer]);

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      aria-label={ariaLabel}
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        if (!(integer ? /^[0-9]*$/ : /^[0-9]*([.,][0-9]*)?$/).test(raw.trim())) return;
        setDraft(raw);
        const parsed = parseNumberDraft(raw, limits);
        if (parsed !== null && parsed !== value) onChange(parsed);
      }}
      onBlur={() => {
        const settled = settleNumberDraft(draft, value, limits);
        setDraft(String(settled));
        if (settled !== value) onChange(settled);
      }}
      className={className}
    />
  );
};
