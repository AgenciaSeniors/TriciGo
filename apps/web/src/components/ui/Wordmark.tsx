import Image from 'next/image';

/** CSS picks the visible mark before hydration, including the system preference. */
export function Wordmark() {
  return (
    <>
      <Image
        className="theme-light-only"
        src="/logo-wordmark.png"
        alt="TriciGo"
        width={117}
        height={28}
        style={{ width: 'auto', height: 28, verticalAlign: 'middle' }}
      />
      <Image
        className="theme-dark-only"
        src="/logo-wordmark-white.png"
        alt="TriciGo"
        width={117}
        height={28}
        style={{ width: 'auto', height: 28, verticalAlign: 'middle' }}
      />
    </>
  );
}
