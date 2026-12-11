import { getOnce } from '../../services/database';
import { variantSummary, recordUrl } from './helpers';
import { APP_NAME } from './constants';

export async function fetchNotifications() {
  const notifications: any[] = [];

  try {
    const variants: any[] = (await getOnce('kalkulator_emerytalny_warianty', 'all')) || [];

    variants.forEach((v: any) => {
      const summary = v.summary || {};
      if (summary.finalPension != null || summary.totalPension != null) {
        notifications.push({
          id: 'variant-computed-' + (v.id || v.name),
          title: 'Obliczenia zakoĹczone: ' + (v.name || 'Wariant'),
          content:
            'Wariant "' +
            (v.name || 'Wariant') +
            '" â€“ emerytura ca\u0142kowita: ' +
            (summary.totalPension != null ? Number(summary.totalPension).toFixed(2) : 'n/d') +
            ' z\u0142/m-c.',
          date: v.savedAt || new Date().toISOString(),
          category: 'variant_computed',
          source: APP_NAME,
          recordId: v.id,
          url: recordUrl('kalkulator_emerytalny_warianty', v.id),
          read: false,
        });
      }
    });

    const seen = new Set<string>();
    const uniqueNotifications = notifications.filter((n: any) => {
      if (seen.has(n.id)) return false;
      seen.add(n.id);
      return true;
    });

    uniqueNotifications.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
    uniqueNotifications.splice(30);

    return { success: true, data: uniqueNotifications };
  } catch (e: any) {
    return { success: false, error: e.message || 'BĹ‚Ä…d pobierania powiadomieĹ„' };
  }
}