import { getOnce } from '../../services/database';
import { variantSummary, recordUrl } from './helpers';
import { APP_NAME } from './constants';

export async function searchRecords(query: string, limit: number) {
  const maxLimit = Math.min(limit || 10, 50);
  const qLower = (query || '').toLowerCase();
  const results: any[] = [];

  try {
    const variants: any[] = (await getOnce('kalkulator_emerytalny_warianty', 'all')) || [];

    variants.forEach((v: any) => {
      const name = v.name || 'Wariant';
      const searchable = [name, v.user || ''].filter(Boolean).join(' ').toLowerCase();
      if (!qLower || searchable.includes(qLower)) {
        results.push({
          id: v.id,
          title: name,
          description: variantSummary(v) || 'Wariant kalkulatora emerytalnego',
          type: 'variant',
          source: APP_NAME,
          url: recordUrl('kalkulator_emerytalny_warianty', v.id),
          icon: '💰',
          date: v.savedAt || '',
        });
      }
    });

    results.sort((a: any, b: any) => (b.date || '').localeCompare(a.date || ''));
    results.splice(maxLimit);

    return { success: true, data: results };
  } catch (e: any) {
    return { success: false, error: e.message || 'BĹ‚Ä…d wyszukiwania' };
  }
}