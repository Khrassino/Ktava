import type {
  BookRecord,
  CollectionRecord,
  OrganizerKind,
  OrganizerPaletteId,
  OrganizerTexture,
} from '../types/ktava';

export interface OrganizerKindMeta {
  id: OrganizerKind;
  label: string;
  description: string;
}

export const ORGANIZER_KINDS: OrganizerKindMeta[] = [
  {
    id: 'pasta',
    label: 'Pasta',
    description: 'Pasta suspensa de escritório com aba de índice.',
  },
  {
    id: 'caixa',
    label: 'Caixa',
    description: 'Caixa organizadora com tampa móvel e porta-etiqueta.',
  },
  {
    id: 'box',
    label: 'Box',
    description: 'Box rígido de livros mostrando as lombadas internas.',
  },
];

export interface OrganizerPalette {
  id: OrganizerPaletteId;
  label: string;
  base: string;
  dark: string;
  light: string;
  ink: string;
  labelBg: string;
  labelInk: string;
  metal: string;
  border: string;
}

export const ORGANIZER_PALETTES: OrganizerPalette[] = [
  {
    id: 'kraft',
    label: 'Kraft',
    base: '#B88F63',
    dark: '#8C6842',
    light: '#CFA97E',
    ink: '#2E1F11',
    labelBg: '#F6EFE2',
    labelInk: '#36271A',
    metal: '#C7A972',
    border: 'rgba(72, 48, 24, 0.42)',
  },
  {
    id: 'ardosia',
    label: 'Ardósia',
    base: '#474D57',
    dark: '#30343C',
    light: '#5B626F',
    ink: '#F2F4F7',
    labelBg: '#F1EEE7',
    labelInk: '#2B2F36',
    metal: '#A6ACB5',
    border: 'rgba(20, 22, 28, 0.5)',
  },
  {
    id: 'oliva',
    label: 'Oliva',
    base: '#4D6150',
    dark: '#364538',
    light: '#627966',
    ink: '#F2F6F2',
    labelBg: '#F3EEE3',
    labelInk: '#2A362C',
    metal: '#BFA97E',
    border: 'rgba(24, 34, 26, 0.48)',
  },
  {
    id: 'bordo',
    label: 'Bordô',
    base: '#6E353C',
    dark: '#4D2328',
    light: '#87454D',
    ink: '#FAF2F3',
    labelBg: '#F5EDE4',
    labelInk: '#3B1B1F',
    metal: '#C4A572',
    border: 'rgba(40, 14, 18, 0.5)',
  },
  {
    id: 'marinho',
    label: 'Marinho',
    base: '#2D4058',
    dark: '#1D2B3D',
    light: '#3E5573',
    ink: '#F1F5FA',
    labelBg: '#F4F0E6',
    labelInk: '#1D2B3D',
    metal: '#C5B084',
    border: 'rgba(14, 22, 34, 0.52)',
  },
  {
    id: 'creme',
    label: 'Linho',
    base: '#DCD3C1',
    dark: '#B8AE9A',
    light: '#EAE3D4',
    ink: '#2F2A22',
    labelBg: '#FBF8F1',
    labelInk: '#362F24',
    metal: '#A99672',
    border: 'rgba(120, 108, 86, 0.42)',
  },
  {
    id: 'terracota',
    label: 'Terracota',
    base: '#A45E47',
    dark: '#7A4230',
    light: '#BD755D',
    ink: '#FAF3EF',
    labelBg: '#F7F0E6',
    labelInk: '#4A2519',
    metal: '#CBB187',
    border: 'rgba(68, 30, 18, 0.46)',
  },
  {
    id: 'carvao',
    label: 'Carvão',
    base: '#2E3035',
    dark: '#1E1F23',
    light: '#40434A',
    ink: '#ECEEF2',
    labelBg: '#F0ECE3',
    labelInk: '#202226',
    metal: '#9B9FA8',
    border: 'rgba(10, 11, 14, 0.58)',
  },
];

export const ORGANIZER_TEXTURES: Array<{
  id: OrganizerTexture;
  label: string;
}> = [
  { id: 'papel', label: 'Papelão' },
  { id: 'linho', label: 'Linho' },
  { id: 'couro', label: 'Couro' },
];

export function resolveOrganizerKind(
  kind?: OrganizerKind,
): OrganizerKind {
  if (kind && ORGANIZER_KINDS.some((k) => k.id === kind)) {
    return kind;
  }
  return 'pasta';
}

export function resolveOrganizerTexture(
  texture?: OrganizerTexture,
): OrganizerTexture {
  if (texture && ORGANIZER_TEXTURES.some((t) => t.id === texture)) {
    return texture;
  }
  return 'papel';
}

export function getOrganizerPalette(
  paletteId?: OrganizerPaletteId,
): OrganizerPalette {
  return (
    ORGANIZER_PALETTES.find((p) => p.id === paletteId) ??
    ORGANIZER_PALETTES[0]
  );
}

export function getOrganizerKindLabel(kind?: OrganizerKind): string {
  const resolved = resolveOrganizerKind(kind);
  return ORGANIZER_KINDS.find((k) => k.id === resolved)?.label ?? 'Pasta';
}

export function formatOrganizerItemCount(count: number): string {
  if (count <= 0) return 'Vazia';
  if (count === 1) return '1 livro';
  return `${count} livros`;
}

export interface OrganizerWithBooks {
  collection: CollectionRecord;
  books: BookRecord[];
}

export interface MainShelfSplit {
  organizers: OrganizerWithBooks[];
  ungroupedBooks: BookRecord[];
}

/**
 * Divide os livros da estante principal entre os organizadores visuais
 * e os livros avulsos (que não pertencem a nenhuma pasta/caixa/box existente).
 */
export function splitShelfOrganizersAndBooks(
  books: BookRecord[],
  collections: CollectionRecord[],
): MainShelfSplit {
  const validIds = new Set(collections.map((c) => c.id));
  const booksByCollection = new Map<string, BookRecord[]>();
  for (const col of collections) {
    booksByCollection.set(col.id, []);
  }

  const ungroupedBooks: BookRecord[] = [];
  for (const book of books) {
    const matchedIds = book.collectionIds.filter((id) => validIds.has(id));
    if (matchedIds.length === 0) {
      ungroupedBooks.push(book);
    } else {
      for (const id of matchedIds) {
        booksByCollection.get(id)?.push(book);
      }
    }
  }

  const organizers: OrganizerWithBooks[] = collections.map((collection) => ({
    collection,
    books: booksByCollection.get(collection.id) ?? [],
  }));

  return { organizers, ungroupedBooks };
}

/**
 * Calcula um código curto automático para a etiqueta quando o usuário
 * não preenche um personalizado (ex: "MAT", "FIS", "C01").
 */
export function deriveDefaultLabelCode(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim();
  if (!clean) return 'GRP';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0] + (words[2]?.[0] ?? words[1][1] ?? ''))
      .slice(0, 3)
      .toUpperCase();
  }
  return clean.slice(0, 3).toUpperCase();
}
