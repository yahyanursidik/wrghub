import type { AidType, ExpenseDetails } from './cash-data';

export const expenseNatures = {
  ROUTINE: 'Rutin',
  SUDDEN: 'Dadakan',
  NON_ROUTINE: 'Nonrutin',
} as const;

export const expensePurposes = {
  HEALTH_AID: 'Bantuan kesehatan',
  POST_ELECTRICITY: 'Listrik pos',
  POST_WATER: 'Galon pos',
  POST_UTILITIES: 'Listrik dan galon pos',
  CLEANING_EQUIPMENT: 'Pembelian/perbaikan alat kebersihan',
  GREEN_WASTE: 'Pembuangan sampah pohon/ranting',
  OTHER: 'Pos lainnya',
} as const;

export type ExpenseNature = keyof typeof expenseNatures;
export type ExpensePurpose = keyof typeof expensePurposes;
export type ReportedExpenseNature = ExpenseNature | 'UNCLASSIFIED';

export function expenseNatureLabel(nature: ReportedExpenseNature) {
  return nature === 'UNCLASSIFIED' ? 'Belum diklasifikasikan' : expenseNatures[nature];
}

export const isRecurringExpense = (id?: string | null, recurringId?: string) =>
  Boolean(recurringId || /^exp-r-[0-9a-f]{32}$/.test(id || ''));

export const expensePurposeForAid = (aidType: AidType): ExpensePurpose =>
  aidType === 'SANTUNAN_KESEHATAN' ? 'HEALTH_AID' : 'OTHER';

export function parseExpenseDetails(value?: string | null): ExpenseDetails {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as ExpenseDetails : {};
  } catch {
    return {};
  }
}

function words(text?: string | null) {
  return (text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function legacyNature(categoryCode: string, category: string, title: string): ReportedExpenseNature {
  if (/\b(dadakan|mendadak|tak terduga|tidak terduga)\b/.test(title) || /\b(dadakan|tak terduga|tidak terduga)\b/.test(category)) return 'SUDDEN';
  if (/\bnon ?rutin\b/.test(title) || /\bnon ?rutin\b/.test(category)) return 'NON_ROUTINE';
  if (/\b(rutin|bulanan)\b/.test(title) || /\brutin\b/.test(category)) return 'ROUTINE';
  if (['gaji', 'iuran rt', 'iuran rw'].includes(categoryCode) || /^iuran\b.*\b(rt|rw)\b/.test(title)) return 'ROUTINE';
  return 'UNCLASSIFIED';
}

function legacyPurpose(text: string, isPost: boolean): ExpensePurpose {
  if (/\b(bantuan|dana|santunan)( biaya)? kesehatan\b/.test(text) || /^bantuan sosial kesehatan\b/.test(text)) return 'HEALTH_AID';
  if (isPost) {
    const electricity = /\b(listrik|pln)\b/.test(text);
    const water = /\bgalon\b/.test(text);
    if (electricity && water) return 'POST_UTILITIES';
    if (electricity) return 'POST_ELECTRICITY';
    if (water) return 'POST_WATER';
  }
  if (/\b(alat|peralatan|perlengkapan) kebersihan\b/.test(text)) return 'CLEANING_EQUIPMENT';
  if (/\bsampah (sisa )?(pohon|ranting|tumbuhan|tanaman)\b/.test(text)) return 'GREEN_WASTE';
  if (/\b(sampah|limbah)\b/.test(text) && /\b(pohon|ranting|tumbuhan|tanaman)\b/.test(text) &&
    /\b(buang|pembuangan|angkut|angkutan|pengangkutan)\b/.test(text)) return 'GREEN_WASTE';
  return 'OTHER';
}

export function classifyExpense(input: {
  expenseId?: string | null;
  details?: ExpenseDetails;
  detailsJson?: string | null;
  categoryCode?: string | null;
  categoryName?: string | null;
  title?: string | null;
}): {expenseNature: ReportedExpenseNature; expensePurpose: ExpensePurpose} {
  const details = input.details ?? parseExpenseDetails(input.detailsJson);
  const code = words(input.categoryCode);
  const category = code + ' ' + words(input.categoryName);
  const title = words(input.title);
  const explicitNature = details.expenseNature;
  const explicitPurpose = details.expensePurpose;
  const isPostCategory = /\b(pos|posko)\b/.test(category);
  const titlePurpose = legacyPurpose(title, isPostCategory || /\b(pos|posko)\b/.test(title));
  const expenseNature = isRecurringExpense(input.expenseId, details.recurringId)
    ? 'ROUTINE'
    : explicitNature && Object.hasOwn(expenseNatures, explicitNature) ? explicitNature : legacyNature(code, category, title);
  const expensePurpose = details.aidType
    ? expensePurposeForAid(details.aidType)
    : explicitPurpose && Object.hasOwn(expensePurposes, explicitPurpose) ? explicitPurpose :
    titlePurpose !== 'OTHER' ? titlePurpose : legacyPurpose(category.trim(), isPostCategory);
  return { expenseNature, expensePurpose };
}
