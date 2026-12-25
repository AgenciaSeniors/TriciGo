import type { ReactNode } from 'react';
import { useShownAddress } from '@/lib/useShownAddress';

/** The place and its address, each thing once: an address often starts with the name of the place. */
export function endpointLines(name: string, full?: string | null): { name: string; line: string | null } {
  if (!full || name === full || name.startsWith(`${full},`)) return { name, line: null };
  return { name, line: full.startsWith(`${name}, `) ? full.slice(name.length + 2) : full };
}

interface EndpointCardProps {
  side: 'pickup' | 'dropoff' | 'stop';
  /** Of a stop: its number on the map. */
  number?: number;
  label: string;
  name: string;
  address?: string | null;
  action?: ReactNode;
  children?: ReactNode;
}

/** Where the ride starts, stops or ends, with the note for the driver below. */
export function EndpointCard({ side, number, label, name, address, action, children }: EndpointCardProps) {
  const { shownAddress } = useShownAddress();
  const lines = endpointLines(name, address ? shownAddress(address) : null);
  return (
    <div className="book-endpoint">
      <div className="book-endpoint-head">
        {number
          ? <span aria-hidden="true" className="map-key-stop">{number}</span>
          : <span aria-hidden="true" className={`book-endpoint-dot book-endpoint-dot--${side}`} />}
        <div>
          <span className="book-endpoint-label">{label}</span>
          <p className="book-endpoint-name">{lines.name}</p>
          {lines.line && <p className="book-endpoint-line">{lines.line}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}
