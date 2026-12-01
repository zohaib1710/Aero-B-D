import { useEffect, useState } from 'react';
export function useSettled<T>(value: T) {
  const [settled, set] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => set(value), 300);
    return () => clearTimeout(timer);
  }, [JSON.stringify(value)]);
  return settled;
}
