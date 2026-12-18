export function mapLabelLocale(language?: string): 'es' | 'en' | 'pt' {
  return language === 'en' || language === 'pt' ? language : 'es';
}
