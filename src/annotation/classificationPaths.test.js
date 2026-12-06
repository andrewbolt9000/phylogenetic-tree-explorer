import test from 'node:test';
import assert from 'node:assert/strict';
import { extractClassificationPath, CLASSIFICATION_SOURCE_KEYS } from './classificationPaths.js';

// Shaped like data/working-314/classifications/<candidate>.json
function record() {
  return {
    candidate_id: '1',
    providers: {
      NCBI: {
        NCBI_rank: 'species',
        NCBI_accepted_scientific_name: 'Ornithorhynchus anatinus',
        NCBI_order: 'Monotremata',
        NCBI_family: 'Ornithorhynchidae',
        NCBI_lineage_genus: 'Ornithorhynchus',
        NCBI_lineage_class: 'Mammalia'
      },
      MDD: { MDD_scientific_name: 'Ornithorhynchus anatinus', MDD_order: 'Monotremata', MDD_family: 'Ornithorhynchidae' },
      AviList: { AviList_order: '', AviList_family: '' },
      'Reptile Database': {},
      ASW: {}
    },
    col_base: [{
      accepted_records: [{
        class: 'Mammalia', order: 'Monotremata', family: 'Ornithorhynchidae',
        genus: 'Ornithorhynchus', species: 'Ornithorhynchus anatinus'
      }]
    }]
  };
}

test('CoL base path is ordered broadest to most specific and keeps missing ranks absent', () => {
  const path = extractClassificationPath(record(), 'col_base');
  assert.deepEqual(path, [
    { rank: 'class', name: 'Mammalia' },
    { rank: 'order', name: 'Monotremata' },
    { rank: 'family', name: 'Ornithorhynchidae' },
    { rank: 'genus', name: 'Ornithorhynchus' },
    { rank: 'species', name: 'Ornithorhynchus anatinus' }
  ]);
  // subclass/suborder/subfamily were absent in the source and stay absent
  assert.ok(!path.some(entry => ['subclass', 'suborder', 'subfamily'].includes(entry.rank)));
});

test('provider sources stay distinct and empty provider blocks yield empty paths', () => {
  const ncbi = extractClassificationPath(record(), 'NCBI');
  assert.deepEqual(ncbi.map(entry => entry.rank), ['class', 'order', 'family', 'genus', 'species']);
  assert.equal(ncbi[0].name, 'Mammalia');
  const mdd = extractClassificationPath(record(), 'MDD');
  assert.deepEqual(mdd.map(entry => entry.rank), ['order', 'family', 'species']);
  // Empty AviList fields and missing reptile/amphibian records produce no entries,
  // never values borrowed from another provider.
  assert.deepEqual(extractClassificationPath(record(), 'AviList'), []);
  assert.deepEqual(extractClassificationPath(record(), 'Reptile Database'), []);
  assert.deepEqual(extractClassificationPath(record(), 'col_extended'), []);
  assert.deepEqual(extractClassificationPath(null, 'col_base'), []);
});

test('CoL base path appends the record\'s own level from rank and scientificName (ColDP shape)', () => {
  // Real ColDP accepted records leave the `species` column empty; the record's
  // own level is carried by `rank` + `scientificName`.
  const coldp = {
    col_base: [{
      accepted_records: [{
        kingdom: 'Animalia', class: 'Mammalia', order: 'Monotremata',
        family: 'Ornithorhynchidae', genus: 'Ornithorhynchus', species: '',
        rank: 'species', scientificName: 'Ornithorhynchus anatinus'
      }]
    }]
  };
  const path = extractClassificationPath(coldp, 'col_base');
  assert.deepEqual(path.at(-1), { rank: 'species', name: 'Ornithorhynchus anatinus' });
  // An already-present own-rank column is not duplicated, and unplaceable own
  // ranks are not appended.
  const dup = { col_base: [{ accepted_records: [{ genus: 'Mus', species: 'Mus musculus', rank: 'species', scientificName: 'Mus musculus' }] }] };
  assert.deepEqual(extractClassificationPath(dup, 'col_base').filter(e => e.rank === 'species').length, 1);
  const weird = { col_base: [{ accepted_records: [{ genus: 'Mus', rank: 'unranked clade', scientificName: 'X' }] }] };
  assert.ok(!extractClassificationPath(weird, 'col_base').some(e => e.rank === 'unranked clade'));
});

test('source keys cover CoL releases and the provider blocks', () => {
  assert.deepEqual([...CLASSIFICATION_SOURCE_KEYS],
    ['col_base', 'col_extended', 'NCBI', 'MDD', 'AviList', 'Reptile Database', 'ASW']);
});
