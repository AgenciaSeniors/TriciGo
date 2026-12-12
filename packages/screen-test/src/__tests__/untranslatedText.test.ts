// The untranslated-text scanner on planted sources: what it reports, what it
// leaves alone, and how the allowlist fails when it goes stale.

import { describe, expect, it } from 'vitest';
import { checkUntranslated, scanUntranslated, type Finding } from '../untranslatedText';

const scan = (source: string, file = 'screen.tsx') => scanUntranslated(source, file).map(({ kind, text }) => ({ kind, text }));

describe('what the scanner reports', () => {
  it('reports JSX text with letters, and leaves numbers and punctuation alone', () => {
    expect(scan(`const A = () => <Text>Pago seguro</Text>;`)).toEqual([{ kind: 'jsx', text: 'Pago seguro' }]);
    expect(scan(`const A = () => <Text>{n} · 42 %</Text>;`)).toEqual([]);
  });

  it('reports a string shown as a JSX child inside {}, also through ?:, ?? and &&', () => {
    // The web's /book showed `Descuento aplicado: -${amount}` this way, in Spanish in
    // every language, and the rule for loose strings did not see it (no accent and no
    // common word).
    expect(scan(`const A = ({ ok, d }) => <p>{ok ? (d ? t('k') : \`Descuento aplicado: -\${d}\`) : 'Total final'}</p>;`)).toEqual([
      { kind: 'jsx', text: 'Descuento aplicado: -${}' },
      { kind: 'jsx', text: 'Total final' },
    ]);
    expect(scan(`const A = ({ x }) => <><Text>{x && 'Pago pendiente'}</Text>{x ?? 'Recarga'}</>;`)).toEqual([
      { kind: 'jsx', text: 'Pago pendiente' },
      { kind: 'jsx', text: 'Recarga' },
    ]);
    // A value with no letters, a class list given as a prop, and the CSS of a <style> stay quiet.
    expect(scan(`const A = () => <style>{'.spin{animation:spin 1s linear infinite}'}</style>;`)).toEqual([]);
    expect(scan(`const A = ({ n }) => <Text className={n ? 'flex-1 text-sm' : 'p-2'}>{\`\${n} · \${n}\`}</Text>;`)).toEqual([]);
  });

  it('reports a string joined with + where it is shown: a JSX child, a prop, an alert, a title', () => {
    // A single word with no accent ('Origen') is reported only by where it goes, so the
    // scanner has to follow it through the concatenation to its place (cross-review R1-01).
    expect(scan(`const A = ({ name }) => <Text>{'Origen' + name}</Text>;`)).toEqual([{ kind: 'jsx', text: 'Origen' }]);
    expect(scan(`const A = ({ x, n }) => <Text>{x ? 'Viaje ' + n + ' listo' : n + ' viajes'}</Text>;`)).toEqual([
      { kind: 'jsx', text: 'Viaje' },
      { kind: 'jsx', text: 'listo' },
      { kind: 'jsx', text: 'viajes' },
    ]);
    expect(scan(`const A = ({ x, n }) => <Text>{x && (n + ' paradas')}</Text>;`)).toEqual([{ kind: 'jsx', text: 'paradas' }]);
    expect(scan(`const A = ({ n }) => <TextInput placeholder={'Buscar ' + n} />;`)).toEqual([{ kind: 'prop', text: 'Buscar' }]);
    expect(scan(`Alert.alert('Error: ' + msg);`)).toEqual([{ kind: 'call', text: 'Error:' }]);
    expect(scan(`const options = { headerTitle: 'Recibo ' + id };`, 'lib.ts')).toEqual([{ kind: 'prop', text: 'Recibo' }]);
    // A key built with +, a class list and a number stay quiet.
    expect(scan(`const A = ({ k, c, n }) => <Text className={'p-2 ' + c}>{t('ride.' + k)}{n + 1}</Text>;`)).toEqual([]);
  });

  it('reports a string given to a prop a person reads, also through ?: and ??', () => {
    expect(scan(`const A = () => <TextInput placeholder="Buscar dirección..." />;`)).toEqual([
      { kind: 'prop', text: 'Buscar dirección...' },
    ]);
    expect(scan(`const A = ({ x }) => <Pressable accessibilityLabel={x ? 'Cerrar pago' : 'Abrir'} />;`)).toEqual([
      { kind: 'prop', text: 'Cerrar pago' },
      { kind: 'prop', text: 'Abrir' },
    ]);
    expect(scan(`const A = ({ x }) => <Button title={x ?? \`Total: \${x}\`} />;`)).toEqual([{ kind: 'prop', text: 'Total: ${}' }]);
  });

  it('reports a title a screen or the share sheet shows, and leaves a map of style classes', () => {
    expect(
      scan(`
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Exportar historial' });
        const options = { headerTitle: 'Recibo' };
        const VARIANTS = { title: 'text-2xl font-bold', body: 'text-base font-normal dark:text-white' };
      `, 'lib.ts'),
    ).toEqual([
      { kind: 'prop', text: 'Exportar historial' },
      { kind: 'prop', text: 'Recibo' },
    ]);
  });

  it('reports what Alert.alert and Toast.show show, the buttons and text1/text2 included', () => {
    expect(
      scan(`Alert.alert('Cancelar el pago', 'Si sales ahora, se pierde.', [{ text: 'Seguir', style: 'cancel' }]);`),
    ).toEqual([
      { kind: 'call', text: 'Cancelar el pago' },
      { kind: 'call', text: 'Si sales ahora, se pierde.' },
      { kind: 'call', text: 'Seguir' },
    ]);
    expect(scan(`Toast.show({ type: 'error', text1: 'Error', text2: 'Intenta otra vez' });`)).toEqual([
      { kind: 'call', text: 'Error' },
      { kind: 'call', text: 'Intenta otra vez' },
    ]);
  });

  it('reports any other string with a Spanish letter, or with two words and a Spanish one', () => {
    expect(scan(`const title = done ? 'Recibimos tu solicitud' : 'Revisión';`, 'lib.ts')).toEqual([
      { kind: 'string', text: 'Recibimos tu solicitud' },
      { kind: 'string', text: 'Revisión' },
    ]);
    // Single words without accents, and English, are left to the props and JSX rules.
    expect(scan(`const a = 'Origen'; const b = 'Loading the map';`, 'lib.ts')).toEqual([]);
  });

  it('reports a Spanish value passed to t, which is shown as it is in every language', () => {
    expect(
      scan(`
        function A() {
          const { t } = useTranslation('rider');
          return <Text>{t('ride.last_seen', { defaultValue: 'Visto hace {{time}}', time: 'hace un momento' })}</Text>;
        }
      `),
    ).toEqual([{ kind: 'string', text: 'hace un momento' }]);
  });

  it('reads the values of a template on their own', () => {
    expect(scan(`const a = \`\${n} \${ok ? 'viajes de hoy' : ''}\`;`, 'lib.ts')).toEqual([{ kind: 'string', text: 'viajes de hoy' }]);
  });
});

describe('what the scanner leaves alone', () => {
  it('leaves text inside a translate call: t, an alias, a typed parameter, i18n.t', () => {
    expect(
      scan(`
        function A() {
          const { t } = useTranslation('rider');
          const { t: tc } = useTranslation('common');
          return <Text>{t('a', { defaultValue: 'Buscando conductor' })}{tc('b', { defaultValue: 'Cerrar el pago' })}</Text>;
        }
        function label(tr: TFunction) { return tr('c', { defaultValue: 'Método de pago' }); }
        const x = i18n.t('d', { defaultValue: 'Sin conexión' });
      `),
    ).toEqual([]);
  });

  it('leaves the key of a translate call, whatever it holds', () => {
    // Not a real key: it shows that the first argument of t is never text on screen.
    expect(scan(`function A() { const { t: tw } = useTranslation('web'); return tw('título de la sección'); }`, 'lib.ts')).toEqual([]);
    expect(scan(`function A() { return other('título de la sección'); }`, 'lib.ts')).toEqual([
      { kind: 'string', text: 'título de la sección' },
    ]);
  });

  it('leaves the defaults kept next to a key, and defaultValue outside a call', () => {
    expect(scan(`const FAQ = [{ qKey: 'faq.q1', defaultQ: '¿Cómo pido un viaje?' }]; const o = { defaultValue: 'Más tarde' };`, 'lib.ts')).toEqual([]);
  });

  it('leaves logs, errors thrown, comparisons, cases, keys, imports, types and props that are not text', () => {
    expect(
      scan(`
        import x from 'módulo de prueba';
        type Status = 'en revisión' | 'listo';
        console.warn('No se pudo leer el saldo');
        logger.error('Falló la recarga de la billetera');
        if (s === 'en revisión') throw new Error('Estado inválido de la billetera');
        switch (s) { case 'rechazada por el equipo': break; }
        const m = { 'clave con tilde á': 1 };
        const y = m['otra clave con ñ'];
        if (text.includes('de la')) {}
        const A = () => <View className="flex-1 de la" testID="botón de pago" />;
      `),
    ).toEqual([]);
  });
});

describe('Next.js page metadata', () => {
  it('leaves metadata and generateMetadata, and reports the page beside them', () => {
    expect(
      scan(`
        export const metadata = { title: 'Eliminar tu cuenta', description: 'Cómo borrar la cuenta de TriciGo' };
        export async function generateMetadata() { return { title: 'Viaje en curso de TriciGo' }; }
        export default function Layout() { return <p>Tu recarga en TriciGo</p>; }
      `, 'layout.tsx'),
    ).toEqual([{ kind: 'jsx', text: 'Tu recarga en TriciGo' }]);
  });
});

describe('checkUntranslated', () => {
  const findings: Finding[] = [
    { file: 'a.tsx', line: 3, kind: 'string', text: 'Cerca de ${}' },
    { file: 'b.tsx', line: 9, kind: 'jsx', text: 'Pago seguro' },
    { file: 'dev/spike.tsx', line: 1, kind: 'jsx', text: 'Proxy ON' },
  ];

  it('passes when every finding is allowed or in an ignored file', () => {
    expect(
      checkUntranslated(
        findings,
        [
          { text: 'Cerca de ${}', reason: 'the server reads it' },
          { text: 'Pago seguro', file: 'b.tsx', reason: 'test' },
        ],
        [{ file: 'dev/spike.tsx', reason: 'developers only' }],
      ),
    ).toEqual([]);
  });

  it('reports a finding not allowed, an entry for another file and stale entries', () => {
    expect(
      checkUntranslated(
        findings,
        [
          { text: 'Pago seguro', file: 'c.tsx', reason: 'other file' },
          { text: 'Ya no existe', reason: 'stale' },
        ],
        [{ file: 'dev/old.tsx', reason: 'stale' }],
      ),
    ).toEqual([
      'a.tsx:3 string "Cerca de ${}"',
      'b.tsx:9 jsx "Pago seguro"',
      'dev/spike.tsx:1 jsx "Proxy ON"',
      'allowed but not found: "Pago seguro" in c.tsx',
      'allowed but not found: "Ya no existe"',
      'ignored but has nothing to ignore: dev/old.tsx',
    ]);
  });
});
