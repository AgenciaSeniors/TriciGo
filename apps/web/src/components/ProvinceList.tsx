'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { MapThemeStyle } from './MapThemeStyle';

// Approximate positions on the island illustration. These dots locate places,
// never vehicles, boundaries or the extent of live coverage.
const points: Record<string, [number, number]> = {
  pinar_del_rio: [60, 63],
  artemisa: [99, 48],
  la_habana: [121, 32],
  mayabeque: [143, 45],
  matanzas: [180, 52],
  villa_clara: [237, 49],
  cienfuegos: [229, 74],
  sancti_spiritus: [271, 73],
  ciego_de_avila: [311, 87],
  camaguey: [357, 107],
  las_tunas: [409, 132],
  holguin: [456, 140],
  granma: [412, 166],
  santiago_de_cuba: [455, 173],
  guantanamo: [501, 167],
  isla_de_la_juventud: [110, 105],
};

type Province = { value: string; name: string };

export function ProvinceList({ provinces, children }: { provinces: Province[]; children: ReactNode }) {
  const [selected, select] = useState('la_habana');
  function highlight({ target }: { target: EventTarget }) {
    if (target instanceof Element) {
      const province = target.closest<HTMLElement>('[data-province]')?.dataset.province;
      if (province) select(province);
    }
  }
  return (
    <>
      <MapThemeStyle />
      <div className="island-preview" aria-hidden="true">
        <svg viewBox="0 0 560 208" focusable="false" data-region={selected}>
          <g fill="var(--map-land)" stroke="var(--map-secondary)" strokeWidth="1.5" strokeLinejoin="round">
            <path d="M12 90L29 74 35 62 59 52 70 40 98 34 113 24 145 26 150 32 166 29 184 34 199 29 216 32 239 33 266 44 285 58 309 62 332 79 361 82 378 93 408 102 415 112 444 113 463 125 482 128 486 136 521 144 534 154 547 157 538 164 520 170 500 183 482 178 474 187 441 184 416 190 384 185 370 175 397 162 391 146 370 143 345 129 327 107 310 109 291 101 283 89 263 90 237 84 224 83 204 72 190 66 187 79 156 75 172 67 158 61 129 55 117 48 101 56 94 69 67 71 52 83 38 80Z" />
            <path d="M96 102L101 92 114 91 125 99 122 117 101 119Z" />
          </g>
          {provinces.map(({ value }) => {
            const point = points[value];
            if (!point) return null;
            return (
              <circle
                key={value}
                cx={point[0]}
                cy={point[1]}
                r={value === selected ? 9 : 4}
                stroke="var(--map-label)"
                strokeWidth="1.5"
                fill={value === selected ? 'var(--primary)' : 'var(--bg-card)'}
              />
            );
          })}
        </svg>
        <strong>{provinces.find((p) => p.value === selected)?.name}</strong>
      </div>
      <div onFocus={highlight} onPointerOver={highlight}>
        {children}
      </div>
    </>
  );
}
