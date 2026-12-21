import { useEffect, useState } from 'react';
import {
  searchIndexer,
  type SearchIndexerSnapshot,
} from '../pdf/searchIndexer';

export function useSearchIndexerSnapshot(): SearchIndexerSnapshot {
  const [snapshot, setSnapshot] = useState<SearchIndexerSnapshot>(() =>
    searchIndexer.getSnapshot(),
  );

  useEffect(() => {
    return searchIndexer.subscribe(setSnapshot);
  }, []);

  return snapshot;
}
