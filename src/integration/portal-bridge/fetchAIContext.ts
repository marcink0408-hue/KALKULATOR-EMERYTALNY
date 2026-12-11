import { getOnce } from '../../services/database';
import { variantSummary } from './helpers';
import { APP_NAME } from './constants';

export async function fetchAIContext(query: string, limit: number) {
  const maxLimit = Math.min(limit || 10, 50);
  const qLower = (query || '').toLowerCase();

  try {
    const variants: any[] = (await getOnce('kalkulator_emerytalny_warianty', 'all')) || [];

    const totalVariants = variants.length;
    const variantsWithResult = variants.filter((v) => v.summary).length;
    const avgFinalNom =
      variantsWithResult > 0
        ? Math.round(
            variants
              .filter((v) => v.summary?.finalNom != null)
              .map((v) => v.summary.finalNom)
              .reduce((sum: number, v: number) => sum + v, 0) / variantsWithResult
          )
        : 0;

    const matchingVariants = qLower
      ? variants.filter(
          (v: any) =>
            String(v.name || '').toLowerCase().includes(qLower) ||
            String(v.user || '').toLowerCase().includes(qLower)
        )
      : [];

    const lines: string[] = [];
    lines.push('KALKULATOR EMERYTALNY â€“ dane wariantĂłw (aktualne dla wĹ‚aĹ›ciciela):');
    lines.push('- ŁÄcznie wariantĂłw: ' + totalVariants);
    lines.push('- Warianty z wynikami obliczeĹ„: ' + variantsWithResult);
    lines.push('\u015aredni ko\u0144cowy nominal: ' + avgFinalNom.toLocaleString('pl-PL') + ' z\u0142');
    lines.push('');

    if (matchingVariants.length) {
      lines.push('Warianty pasujÄ…ce do zapytania (pierwsze ' + Math.min(matchingVariants.length, maxLimit) + '):');
      matchingVariants.slice(0, maxLimit).forEach((v: any) => {
        lines.push('- ' + (v.name || 'Wariant') + ' (' + (v.user || 'nieznany') + ') â€“ ' + variantSummary(v));
      });
      lines.push('');
    }

    const recent = variants
      .slice()
      .sort((a: any, b: any) => new Date(b.savedAt || 0).getTime() - new Date(a.savedAt || 0).getTime())
      .slice(0, 5)
      .map((v: any) => ({
        id: v.id,
        name: v.name || 'Wariant',
        user: v.user || '',
        savedAt: v.savedAt || '',
      }));

    if (recent.length) {
      lines.push('Ostatnio zapisane warianty:');
      recent.forEach((v) => {
        lines.push('- ' + v.name + ' (' + v.user + ') â€“ ' + v.savedAt);
      });
    }

    return { success: true, data: lines.join('\n') };
  } catch (e: any) {
    return { success: false, error: e.message || 'BĹ‚Ä…d pobierania kontekstu AI' };
  }
}