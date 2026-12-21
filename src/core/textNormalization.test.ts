import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assemblePdfTextItems,
  extractSearchExcerpt,
  findMatchingTextRunIndices,
  isRtlText,
  normalizeForSearch,
  sanitizeOutlineTitle,
} from './textNormalization';

test('normalizeForSearch strips Latin accents, Greek polytonic diacritics, and normalizes final sigma', () => {
  assert.equal(normalizeForSearch('Hermenêutica Bíblica'), 'hermeneutica biblica');
  assert.equal(normalizeForSearch('ΛΌΓΟΣ ἀρχή'), 'λογοσ αρχη');
  assert.equal(normalizeForSearch('λόγος'), normalizeForSearch('λογος'));
  assert.equal(normalizeForSearch('ᾍδης'), normalizeForSearch('αδης'));
});

test('normalizeForSearch strips Hebrew niqqud, cantillation marks, and maqaf', () => {
  const withNiqqud = 'בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֶת־הַשָּׁמַ֖יִם';
  const plain = 'בראשית ברא אלהים את השמים';
  assert.equal(normalizeForSearch(withNiqqud), normalizeForSearch(plain));
  assert.equal(isRtlText(withNiqqud), true);
  assert.equal(isRtlText('Texto em português'), false);
});

test('extractSearchExcerpt preserves original diacritics in snippet and flags RTL direction', () => {
  const raw = '1:1 בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ';
  const hit = extractSearchExcerpt(raw, 'ברא אלהים');
  assert.ok(hit);
  assert.equal(hit.isRtl, true);
  assert.ok(hit.match.includes('בָּרָ֣א'));
  assert.ok(hit.snippet.includes('בְּרֵאשִׁ֖ית'));
});

test('sanitizeOutlineTitle tolerates Hebrew, Greek, math symbols, and strips control bytes safely', () => {
  const dirty = '\u0000\uFEFF  Περὶ ἀρχῶν — § 12 (בְּרֵאשִׁית) \u0007\n ';
  const cleaned = sanitizeOutlineTitle(dirty);
  assert.equal(cleaned, 'Περὶ ἀρχῶν — § 12 (בְּרֵאשִׁית)');
  assert.equal(sanitizeOutlineTitle('\u0001\u0002'), 'Marcador sem título');
});

test('assemblePdfTextItems orders RTL spans visually right-to-left and findMatchingTextRunIndices matches across split Greek/Hebrew runs', () => {
  const rtlAssembled = assemblePdfTextItems([
    { str: 'אֱלֹהִ֑ים', width: 45, height: 12, transform: [12, 0, 0, 12, 200, 700] },
    { str: 'בָּרָ֣א', width: 35, height: 12, transform: [12, 0, 0, 12, 260, 700] },
    { str: 'בְּרֵאשִׁ֖ית', width: 55, height: 12, transform: [12, 0, 0, 12, 310, 700] },
  ]);
  assert.equal(rtlAssembled, 'בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים');

  const indices = findMatchingTextRunIndices(
    [{ str: 'O conceito de ' }, { str: 'λό' }, { str: 'γος' }, { str: ' antigo' }],
    'λογος',
  );
  assert.deepEqual(indices, [1, 2]);
});
