import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRemoteKbArticles,
  deleteKbArticle,
  getKbArticles,
  upsertKbArticle,
} from './kbService.ts';
import { findSuggestedSolutions } from './deflectionService.ts';
import { getOutbox, setOutbox } from './storageService.ts';

test('kbService supports CRUD operations, outbox sync, and deflection lookup', () => {
  setOutbox([]);
  const created = upsertKbArticle(
    {
      appId: 'snackloop',
      title: 'Cara Mengatasi Kertas Kasir Macet Thermal',
      summary: 'Panduan cepat membuka penutup rol thermal printer kasir.',
      steps: ['Buka tuas pengunci atas.', 'Ratakan ujung gulungan kertas thermal.', 'Tutup hingga bunyi klik.'],
    },
    { id: 'ag-1', name: 'Rian Agent' },
  );

  assert.ok(getKbArticles().some((a) => a.id === created.id));
  assert.ok(getOutbox().some((op) => op.collection === 'kb_articles' && op.item.id === created.id));

  const suggestions = findSuggestedSolutions('snackloop', 'Kertas printer thermal kasir macet', '', 3);
  assert.ok(suggestions.some((s) => s.article.id === created.id));

  const updated = upsertKbArticle({
    id: created.id,
    appId: 'snackloop',
    title: 'Cara Mengatasi Kertas Kasir Macet (Revisi)',
    summary: created.summary,
    steps: created.steps,
  });
  assert.equal(updated.id, created.id);
  assert.equal(getKbArticles().find((a) => a.id === created.id)?.title, 'Cara Mengatasi Kertas Kasir Macet (Revisi)');

  assert.equal(deleteKbArticle(created.id), true);
  assert.equal(getKbArticles().some((a) => a.id === created.id), false);

  // Remote merge respects outbox deletion cleanly
  applyRemoteKbArticles([created]);
  assert.equal(getKbArticles().some((a) => a.id === created.id), false);

  setOutbox([]);
});
