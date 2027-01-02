import { ImageResponse } from 'next/og';
import { readFileSync } from 'fs';
import { join } from 'path';
import { codeLinkImageText, type CodeLinkKind } from './codeLinkShare';
import { shareImageFonts } from './shareImageFonts';

// Share image of a code link (TG-16, gap 7). Same composition as the site card
// (app/opengraph-image.tsx) and the blog card: deep navy, warm glow, green
// accent and the real wordmark. It shows the card's title and, when it is
// valid (shareCode), the code.
const NAVY_BG = 'linear-gradient(135deg, #0a0e1a 0%, #0f172a 55%, #131c30 100%)';
const WARM_GLOW = 'radial-gradient(circle, rgba(249,115,22,0.32) 0%, rgba(234,88,12,0.12) 38%, rgba(15,23,42,0) 66%)';
const GREEN_GLOW = 'radial-gradient(circle, rgba(5,150,105,0.16) 0%, rgba(5,150,105,0) 64%)';
const ACCENT_BAR = 'linear-gradient(90deg, rgba(249,115,22,0) 0%, #f97316 50%, rgba(249,115,22,0) 100%)';
const TOP_EDGE = 'linear-gradient(90deg, #ea580c 0%, #f97316 45%, rgba(249,115,22,0) 100%)';

// shareCode allows up to 24 characters: a long code gets a smaller font so it
// stays inside the card, even with wide letters.
export function codeFontSize(code: string): number {
  if (code.length <= 10) return 60;
  if (code.length <= 16) return 46;
  return 34;
}

export function codeLinkImage(
  kind: CodeLinkKind,
  param: string | null | undefined,
  size: { width: number; height: number },
): ImageResponse {
  const { headline, codeLabel, code, tagline } = codeLinkImageText(kind, param);
  const logo = readFileSync(join(process.cwd(), 'public', 'logo-wordmark-white.png'));
  const logoSrc = `data:image/png;base64,${logo.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: NAVY_BG,
          overflow: 'hidden',
        }}
      >
        <div style={{ position: 'absolute', top: -260, left: 100, width: 1000, height: 1000, background: WARM_GLOW }} />
        <div style={{ position: 'absolute', top: 340, left: -220, width: 760, height: 760, background: GREEN_GLOW }} />
        <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: 8, background: TOP_EDGE }} />

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 28, padding: 48 }}>
          <img src={logoSrc} width={380} height={90} alt="TriciGo" />
          <div style={{ display: 'flex', fontSize: 64, fontWeight: 800, color: '#f8fafc', letterSpacing: -0.5 }}>
            {headline}
          </div>
          <div style={{ width: 168, height: 5, borderRadius: 999, background: ACCENT_BAR }} />
          {code ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', fontSize: 28, fontWeight: 500, color: '#94a3b8', letterSpacing: 2 }}>
                {codeLabel}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontSize: codeFontSize(code),
                  fontWeight: 800,
                  color: '#fb923c',
                  letterSpacing: 4,
                  padding: '10px 36px',
                  borderRadius: 18,
                  border: '3px dashed rgba(249,115,22,0.7)',
                  background: 'rgba(249,115,22,0.08)',
                }}
              >
                {code}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', fontSize: 29, fontWeight: 500, color: '#94a3b8', letterSpacing: 2 }}>
              {tagline}
            </div>
          )}
        </div>
      </div>
    ),
    { ...size, fonts: shareImageFonts() },
  );
}
